"""Vector storage for the native memory: Elasticsearch kNN, SQLite fallback.

The bank itself is relational - units, chunks, links, audit - and lives in one
SQLite file per deployment. Vectors used to live there too and were compared
with a brute-force cosine inside the API process, which is O(N) on every recall
and is not how upstream Hindsight works: it dispatches approximate
nearest-neighbour search to a vector database (PostgreSQL + pgvector by
default). RAGFlow already operates Elasticsearch as its document store, so the
same vectors are mirrored into a per-tenant index with a 'dense_vector' field
and searched with kNN.

SQLite keeps its copy of every vector. That copy is the fallback: a deployment
that runs Infinity instead of Elasticsearch, or one whose index has fallen
behind, still recalls through the scan rather than losing the semantic arm - and
the index can be rebuilt from it without re-embedding anything.
"""

from __future__ import annotations

import logging
import os
import re
import time
from dataclasses import dataclass, field
from typing import Any, Sequence

from memory.hindsight.fusion import cosine

logger = logging.getLogger(__name__)

BACKEND_AUTO = "auto"
BACKEND_ELASTICSEARCH = "elasticsearch"
BACKEND_PGVECTOR = "pgvector"
BACKEND_SQLITE = "sqlite"
VECTOR_BACKENDS = (BACKEND_AUTO, BACKEND_PGVECTOR, BACKEND_ELASTICSEARCH, BACKEND_SQLITE)
_BACKEND_ALIASES = {
    "pg": BACKEND_PGVECTOR,
    "postgres": BACKEND_PGVECTOR,
    "postgresql": BACKEND_PGVECTOR,
    "es": BACKEND_ELASTICSEARCH,
}

DEFAULT_INDEX_PREFIX = "hindsight"
DEFAULT_PG_TABLE = "hindsight_vectors"
EMBEDDING_FIELD = "embedding"
BULK_BATCH = 500

# Retain runs in the request path for synchronous callers and just ahead of the
# next recall for queued ones: wait for the refresh so a fact remembered now is
# findable immediately, which is what the SQLite path gave for free.
REFRESH_POLICY = "wait_for"

_INDEX_UNSAFE = re.compile(r"[^a-z0-9_]+")


def normalize_backend(value: Any) -> str:
    """Accept a configured backend name, falling back to 'auto'."""
    name = str(value or BACKEND_AUTO).strip().lower()
    name = _BACKEND_ALIASES.get(name, name)
    return name if name in VECTOR_BACKENDS else BACKEND_AUTO


@dataclass(frozen=True)
class VectorItem:
    """One unit's vector, carried from retain to whichever index stores it."""

    unit_id: str
    vector: Sequence[float]
    kind: str = "fact"
    document_id: str = ""
    tags: tuple[str, ...] = field(default_factory=tuple)
    fact_type: str = "world"
    occurred_start: str | None = None
    occurred_end: str | None = None
    mentioned_at: str | None = None
    superseded_by: str | None = None


class BaseVectorIndex:
    """What the engine needs from a vector store."""

    backend = BACKEND_SQLITE

    def describe(self, tenant_id: str = "") -> dict[str, Any]:
        return {"backend": self.backend, "healthy": True, "index": ""}

    def available(self) -> bool:
        return True

    def lookup(self, tenant_id: str, bank_id: str) -> dict[str, Sequence[float]] | None:
        """Every vector in the bank, when the index can hand them over cheaply.

        None means "ask search per fact instead", which is what a real vector
        database does: shipping a bank's whole vector set into the API process is
        the cost this module exists to remove.
        """
        return None

    def upsert(self, tenant_id: str, bank_id: str, items: Sequence[VectorItem]) -> int:
        return 0

    def delete(self, tenant_id: str, bank_id: str, unit_ids: Sequence[str]) -> int:
        return 0

    def delete_bank(self, tenant_id: str, bank_id: str) -> int:
        return 0

    def count(self, tenant_id: str, bank_id: str = "") -> int:
        return 0

    def search(
        self,
        tenant_id: str,
        bank_id: str,
        vector: Sequence[float],
        limit: int,
        *,
        kind: str | None = None,
        document_id: str = "",
        tags: Sequence[str] = (),
        tags_match: str = "any",
        types: Sequence[str] = (),
        temporal_window: tuple[str | None, str | None] | None = None,
        exclude_superseded: bool = False,
    ) -> list[tuple[str, float]]:
        return []


class SqliteVectorIndex(BaseVectorIndex):
    """The scan kept as the fallback: cosine over the rows next to the units.

    A single-tenant bank is small enough that reading the vectors back is
    cheaper than operating another service, and a deployment on Infinity has no
    Elasticsearch to index into at all.
    """

    backend = BACKEND_SQLITE

    def __init__(self, store):
        self.store = store

    def describe(self, tenant_id: str = "") -> dict[str, Any]:
        return {"backend": self.backend, "healthy": True, "index": "sqlite:embeddings"}

    def lookup(self, tenant_id: str, bank_id: str) -> dict[str, Sequence[float]] | None:
        return self.store.embeddings(tenant_id, bank_id)

    def search(
        self,
        tenant_id: str,
        bank_id: str,
        vector: Sequence[float],
        limit: int,
        *,
        kind: str | None = None,
        document_id: str = "",
    ) -> list[tuple[str, float]]:
        if vector is None or limit <= 0:
            return []
        vectors = self.store.embeddings(tenant_id, bank_id)
        allowed = None
        if kind or document_id:
            allowed = {
                unit.id
                for unit in self.store.units(tenant_id, bank_id, kind=kind, document_id=document_id or None)
            }
        scored = [
            (unit_id, cosine(vector, other))
            for unit_id, other in vectors.items()
            if allowed is None or unit_id in allowed
        ]
        scored.sort(key=lambda item: -item[1])
        return [item for item in scored[:limit] if item[1] > 0]


class ElasticsearchVectorIndex(BaseVectorIndex):
    """Per-tenant kNN index in the Elasticsearch RAGFlow already runs.

    One index per tenant ('<prefix>_<tenant>') with a filterable 'bank_id', so a
    bank's vectors are one filtered query away and banks never see each other.
    Dimensions are taken from the first vector written: a vector of another size
    cannot be compared with those already indexed, so it is skipped and reported
    rather than silently corrupting similarity scores.
    """

    backend = BACKEND_ELASTICSEARCH
    HEALTH_TTL = 30.0

    def __init__(self, client, *, prefix: str = DEFAULT_INDEX_PREFIX, timeout: float = 10.0):
        self.client = client
        self.prefix = prefix or DEFAULT_INDEX_PREFIX
        self.timeout = timeout
        self._dims: dict[str, int] = {}
        self._created: set[str] = set()
        self._healthy = False
        self._checked_at = 0.0

    # -- naming and health --------------------------------------------

    def index_name(self, tenant_id: str) -> str:
        name = _INDEX_UNSAFE.sub("_", f"{self.prefix}_{tenant_id}".lower()).strip("_")
        return name or DEFAULT_INDEX_PREFIX

    def available(self) -> bool:
        now = time.monotonic()
        if self._checked_at and now - self._checked_at < self.HEALTH_TTL:
            return self._healthy
        try:
            self._healthy = bool(self.client.ping())
        except Exception as exc:  # noqa: BLE001 - an outage must degrade, not raise
            logger.warning("hindsight: vector index unreachable (%s)", exc)
            self._healthy = False
        self._checked_at = now
        return self._healthy

    def describe(self, tenant_id: str = "") -> dict[str, Any]:
        return {
            "backend": self.backend,
            "index": self.index_name(tenant_id) if tenant_id else f"{self.prefix}_<tenant>",
            "healthy": self.available(),
            "dims": sorted(set(self._dims.values())),
        }

    def _exists(self, name: str) -> bool:
        try:
            return bool(self.client.indices.exists(index=name))
        except Exception as exc:  # noqa: BLE001
            logger.warning("hindsight: cannot inspect vector index %s (%s)", name, exc)
            return False

    def _ensure_index(self, tenant_id: str, dims: int) -> str:
        name = self.index_name(tenant_id)
        known = self._dims.get(name)
        if known is not None and known != dims:
            raise ValueError(f"{name} holds {known}-dimensional vectors, refusing {dims}")
        if name not in self._created:
            if not self._exists(name):
                try:
                    self.client.indices.create(index=name, mappings=_mapping(dims))
                except Exception as exc:  # noqa: BLE001 - a concurrent create is fine
                    if "resource_already_exists" not in str(exc):
                        raise
            self._created.add(name)
        self._dims[name] = dims
        return name

    # -- writes --------------------------------------------------------

    def upsert(self, tenant_id: str, bank_id: str, items: Sequence[VectorItem]) -> int:
        rows = [item for item in items if item.vector]
        if not rows:
            return 0
        dims = len(rows[0].vector)
        try:
            name = self._ensure_index(tenant_id, dims)
        except Exception as exc:  # noqa: BLE001 - the caller falls back to the scan
            logger.warning("hindsight: vector index %s not writable (%s)", self.index_name(tenant_id), exc)
            return 0
        written = 0
        for start in range(0, len(rows), BULK_BATCH):
            written += self._bulk(name, bank_id, rows[start:start + BULK_BATCH], dims)
        return written

    def _bulk(self, name: str, bank_id: str, rows: Sequence[VectorItem], dims: int) -> int:
        operations: list[dict[str, Any]] = []
        accepted = 0
        for item in rows:
            if len(item.vector) != dims:
                logger.warning(
                    "hindsight: %s left out of %s: %d dimensions, index holds %d",
                    item.unit_id, name, len(item.vector), dims,
                )
                continue
            operations.append({"index": {"_index": name, "_id": item.unit_id}})
            operations.append({
                "unit_id": item.unit_id,
                "bank_id": bank_id,
                "kind": item.kind,
                "document_id": item.document_id,
                "tags": list(item.tags),
                EMBEDDING_FIELD: [float(value) for value in item.vector],
            })
            accepted += 1
        if not operations:
            return 0
        try:
            result = self.client.bulk(operations=operations, refresh=REFRESH_POLICY)
        except Exception as exc:  # noqa: BLE001
            logger.warning("hindsight: bulk index into %s failed (%s)", name, exc)
            return 0
        if isinstance(result, dict) and result.get("errors"):
            failed = sum(
                1 for entry in result.get("items") or []
                if (entry.get("index") or {}).get("error")
            )
            logger.warning("hindsight: %d of %d vectors rejected by %s", failed, accepted, name)
            return accepted - failed
        return accepted

    def delete(self, tenant_id: str, bank_id: str, unit_ids: Sequence[str]) -> int:
        ids = [unit_id for unit_id in unit_ids if unit_id]
        if not ids:
            return 0
        name = self.index_name(tenant_id)
        if name not in self._created and not self._exists(name):
            return 0
        removed = 0
        for start in range(0, len(ids), BULK_BATCH):
            operations: list[dict[str, Any]] = [
                {"delete": {"_index": name, "_id": unit_id}}
                for unit_id in ids[start:start + BULK_BATCH]
            ]
            try:
                result = self.client.bulk(operations=operations, refresh=REFRESH_POLICY)
            except Exception as exc:  # noqa: BLE001
                logger.warning("hindsight: cannot drop vectors from %s (%s)", name, exc)
                return removed
            removed += sum(
                1 for entry in (result or {}).get("items") or []
                if (entry.get("delete") or {}).get("result") == "deleted"
            )
        return removed

    def delete_bank(self, tenant_id: str, bank_id: str) -> int:
        name = self.index_name(tenant_id)
        if name not in self._created and not self._exists(name):
            return 0
        try:
            result = self.client.delete_by_query(
                index=name,
                query={"term": {"bank_id": bank_id}},
                refresh=True,
                conflicts="proceed",
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("hindsight: cannot clear bank %s from %s (%s)", bank_id, name, exc)
            return 0
        return int((result or {}).get("deleted") or 0)

    # -- reads ---------------------------------------------------------

    def count(self, tenant_id: str, bank_id: str = "") -> int:
        name = self.index_name(tenant_id)
        if name not in self._created and not self._exists(name):
            return 0
        kwargs: dict[str, Any] = {"index": name}
        if bank_id:
            kwargs["query"] = {"term": {"bank_id": bank_id}}
        try:
            return int((self.client.count(**kwargs) or {}).get("count") or 0)
        except Exception as exc:  # noqa: BLE001
            logger.warning("hindsight: cannot count %s (%s)", name, exc)
            return 0

    def search(
        self,
        tenant_id: str,
        bank_id: str,
        vector: Sequence[float],
        limit: int,
        *,
        kind: str | None = None,
        document_id: str = "",
    ) -> list[tuple[str, float]]:
        if vector is None or limit <= 0:
            return []
        name = self.index_name(tenant_id)
        if name not in self._created and not self._exists(name):
            return []
        self._created.add(name)
        filters: list[dict[str, Any]] = [{"term": {"bank_id": bank_id}}]
        if kind:
            filters.append({"term": {"kind": kind}})
        if document_id:
            filters.append({"term": {"document_id": document_id}})
        self._dims.setdefault(name, len(vector))
        try:
            result = self.client.search(
                index=name,
                knn={
                    "field": EMBEDDING_FIELD,
                    "query_vector": [float(value) for value in vector],
                    "k": int(limit),
                    "num_candidates": max(int(limit) * 4, 50),
                    "filter": {"bool": {"filter": filters}},
                },
                size=int(limit),
                source=["unit_id"],
            )
        except Exception as exc:  # noqa: BLE001 - recall degrades to the other arms
            logger.warning("hindsight: kNN search in %s failed (%s)", name, exc)
            return []
        hits = ((result or {}).get("hits") or {}).get("hits") or []
        found: list[tuple[str, float]] = []
        for hit in hits:
            unit_id = str(hit.get("_id") or (hit.get("_source") or {}).get("unit_id") or "")
            if unit_id:
                found.append((unit_id, from_es_score(hit.get("_score") or 0.0)))
        return found


def from_es_score(score: float) -> float:
    """Recover the raw cosine from an Elasticsearch 'cosine' score.

    Elasticsearch reports (1 + cosine) / 2 for a 'cosine' dense_vector, so the
    value has to be mapped back before it meets the thresholds the recall arm and
    the dedup guard are written against.
    """
    return 2.0 * float(score) - 1.0


def _mapping(dims: int) -> dict[str, Any]:
    return {
        "properties": {
            "unit_id": {"type": "keyword"},
            "bank_id": {"type": "keyword"},
            "kind": {"type": "keyword"},
            "document_id": {"type": "keyword"},
            "tags": {"type": "keyword"},
            EMBEDDING_FIELD: {
                "type": "dense_vector",
                "dims": int(dims),
                "index": True,
                "similarity": "cosine",
            },
        }
    }


def _document_store_conf() -> dict[str, Any]:
    """The es block of the deployment config, readable outside the API process.

    common.settings.ES only gets filled by settings.init_settings(), which the API
    server runs on startup but a script, a worker or a test importing the engine
    directly does not. get_base_config returns the same YAML block straight from
    the parsed config file, so the index still finds the document store there.
    """
    try:
        from common import settings

        conf = getattr(settings, "ES", None)
        if isinstance(conf, dict) and conf.get("hosts"):
            return conf
    except Exception:  # noqa: BLE001 - common.settings is not importable everywhere
        pass
    try:
        from common.config_utils import get_base_config

        conf = get_base_config("es", {}) or {}
    except Exception:  # noqa: BLE001 - the engine also runs without RAGFlow config
        return {}
    return conf if isinstance(conf, dict) else {}


def _es_config() -> tuple[str, str, str]:
    """Hosts and credentials of the document store RAGFlow is configured with."""
    hosts = str(os.getenv("HINDSIGHT_ES_HOSTS") or "").strip()
    if hosts:
        return (
            hosts,
            str(os.getenv("HINDSIGHT_ES_USERNAME") or "").strip(),
            str(os.getenv("HINDSIGHT_ES_PASSWORD") or "").strip(),
        )
    conf = _document_store_conf()
    return (
        str(conf.get("hosts") or "").strip(),
        str(conf.get("username") or "").strip(),
        str(conf.get("password") or "").strip(),
    )


def elasticsearch_client() -> Any:
    """Build a client for the configured document store, or None."""
    hosts, username, password = _es_config()
    if not hosts:
        return None
    try:
        from elasticsearch import Elasticsearch
    except Exception as exc:  # noqa: BLE001 - a slim image may not ship the client
        logger.warning("hindsight: the elasticsearch client is unavailable (%s); vectors stay in SQLite", exc)
        return None
    try:
        return Elasticsearch(
            [host.strip() for host in hosts.split(",") if host.strip()],
            basic_auth=(username, password) if username and password else None,
            verify_certs=False,
            timeout=10,
            max_retries=0,
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("hindsight: cannot create the elasticsearch client (%s)", exc)
        return None


def _pg_vector_literal(values: Sequence[float]) -> str:
    """Format a Python float sequence as a pgvector SQL literal '[...]'."""
    return "[" + ",".join(f"{float(v):.8g}" for v in values) + "]"


def _pg_dsn_from_env() -> str:
    return str(os.getenv("HINDSIGHT_PG_DSN") or "").strip()


def _safe_pg_table(prefix: str) -> str:
    slug = _INDEX_UNSAFE.sub("_", str(prefix or DEFAULT_INDEX_PREFIX).strip().lower()).strip("_")
    if not slug:
        return DEFAULT_PG_TABLE
    return f"{slug}_vectors" if not slug.endswith("_vectors") else slug


def _pg_conn_factory(dsn: str):
    """Build a psycopg2 connection factory, or None if psycopg2 is unavailable."""
    try:
        import psycopg2
    except Exception as exc:  # noqa: BLE001
        logger.warning("hindsight: psycopg2 is unavailable (%s); cannot use pgvector", exc)
        return None
    return lambda: psycopg2.connect(dsn)


class PgVectorIndex(BaseVectorIndex):
    """PostgreSQL + pgvector index with SQL-level pre-filtering and HNSW cosine search.

    Uses psycopg2 directly with pgvector SQL literals ('[...]'::vector) and the
    cosine distance operator (<=>), so no extra Python pgvector package is needed.
    """

    backend = BACKEND_PGVECTOR

    def __init__(
        self,
        dsn: str = "",
        *,
        table: str = DEFAULT_PG_TABLE,
        conn_factory=None,
    ):
        self.dsn = str(dsn or "").strip()
        self.table = _safe_pg_table(table)
        self._conn_factory = conn_factory or (_pg_conn_factory(self.dsn) if self.dsn else None)
        self._schema_ready = False
        self._dims: int | None = None

    def _connect(self):
        if self._conn_factory is None:
            raise RuntimeError("pgvector connection factory is not configured")
        return self._conn_factory()

    def describe(self, tenant_id: str = "") -> dict[str, Any]:
        return {
            "backend": self.backend,
            "healthy": self.available(),
            "index": self.table,
            "dims": self._dims,
        }

    def available(self) -> bool:
        if self._conn_factory is None:
            return False
        conn = None
        try:
            conn = self._connect()
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
            return True
        except Exception as exc:  # noqa: BLE001
            logger.debug("hindsight: pgvector ping failed (%s)", exc)
            return False
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:  # noqa: BLE001
                    pass

    def _ensure_schema(self, conn, dims: int) -> None:
        if self._schema_ready and (self._dims is None or self._dims == dims):
            return
        with conn.cursor() as cur:
            cur.execute("CREATE EXTENSION IF NOT EXISTS vector")
            cur.execute(
                f"""
                CREATE TABLE IF NOT EXISTS {self.table} (
                    unit_id TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    bank_id TEXT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'fact',
                    fact_type TEXT NOT NULL DEFAULT 'world',
                    document_id TEXT NOT NULL DEFAULT '',
                    tags TEXT[] NOT NULL DEFAULT '{{}}'::TEXT[],
                    occurred_start TEXT,
                    occurred_end TEXT,
                    mentioned_at TEXT,
                    superseded_by TEXT,
                    embedding vector({int(dims)}) NOT NULL
                )
                """
            )
            cur.execute(
                f"CREATE INDEX IF NOT EXISTS idx_{self.table}_scope ON {self.table} (tenant_id, bank_id)"
            )
            cur.execute(
                f"CREATE INDEX IF NOT EXISTS idx_{self.table}_kind ON {self.table} (tenant_id, bank_id, kind)"
            )
            cur.execute(
                f"CREATE INDEX IF NOT EXISTS idx_{self.table}_tags ON {self.table} USING GIN (tags)"
            )
            cur.execute(
                f"""
                CREATE INDEX IF NOT EXISTS idx_{self.table}_hnsw
                ON {self.table} USING hnsw (embedding vector_cosine_ops)
                """
            )
        conn.commit()
        self._schema_ready = True
        self._dims = int(dims)

    def upsert(self, tenant_id: str, bank_id: str, items: Sequence[VectorItem]) -> int:
        valid = [item for item in items if item.unit_id and item.vector]
        if not valid or self._conn_factory is None:
            return 0
        dims = len(valid[0].vector)
        conn = None
        try:
            conn = self._connect()
            self._ensure_schema(conn, dims)
            sql = f"""
                INSERT INTO {self.table} (
                    unit_id, tenant_id, bank_id, kind, fact_type, document_id,
                    tags, occurred_start, occurred_end, mentioned_at, superseded_by, embedding
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::vector)
                ON CONFLICT (unit_id) DO UPDATE SET
                    tenant_id = EXCLUDED.tenant_id,
                    bank_id = EXCLUDED.bank_id,
                    kind = EXCLUDED.kind,
                    fact_type = EXCLUDED.fact_type,
                    document_id = EXCLUDED.document_id,
                    tags = EXCLUDED.tags,
                    occurred_start = EXCLUDED.occurred_start,
                    occurred_end = EXCLUDED.occurred_end,
                    mentioned_at = EXCLUDED.mentioned_at,
                    superseded_by = EXCLUDED.superseded_by,
                    embedding = EXCLUDED.embedding
            """
            written = 0
            with conn.cursor() as cur:
                for item in valid:
                    if len(item.vector) != dims:
                        logger.warning(
                            "hindsight: skipping vector %s with mismatched dims (%d != %d)",
                            item.unit_id, len(item.vector), dims,
                        )
                        continue
                    cur.execute(
                        sql,
                        (
                            item.unit_id,
                            tenant_id,
                            bank_id,
                            item.kind or "fact",
                            item.fact_type or "world",
                            item.document_id or "",
                            list(item.tags or ()),
                            item.occurred_start,
                            item.occurred_end,
                            item.mentioned_at,
                            item.superseded_by,
                            _pg_vector_literal(item.vector),
                        ),
                    )
                    written += 1
            conn.commit()
            return written
        except Exception as exc:  # noqa: BLE001
            if conn is not None:
                try:
                    conn.rollback()
                except Exception:  # noqa: BLE001
                    pass
            logger.warning("hindsight: pgvector upsert into %s failed (%s)", self.table, exc)
            return 0
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:  # noqa: BLE001
                    pass

    def delete(self, tenant_id: str, bank_id: str, unit_ids: Sequence[str]) -> int:
        ids = [uid for uid in unit_ids if uid]
        if not ids or self._conn_factory is None:
            return 0
        conn = None
        try:
            conn = self._connect()
            with conn.cursor() as cur:
                cur.execute(
                    f"DELETE FROM {self.table} WHERE tenant_id = %s AND bank_id = %s AND unit_id = ANY(%s)",
                    (tenant_id, bank_id, ids),
                )
                deleted = int(cur.rowcount or 0)
            conn.commit()
            return deleted
        except Exception as exc:  # noqa: BLE001
            logger.warning("hindsight: pgvector delete from %s failed (%s)", self.table, exc)
            return 0
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:  # noqa: BLE001
                    pass

    def delete_bank(self, tenant_id: str, bank_id: str) -> int:
        if self._conn_factory is None:
            return 0
        conn = None
        try:
            conn = self._connect()
            with conn.cursor() as cur:
                cur.execute(
                    f"DELETE FROM {self.table} WHERE tenant_id = %s AND bank_id = %s",
                    (tenant_id, bank_id),
                )
                deleted = int(cur.rowcount or 0)
            conn.commit()
            return deleted
        except Exception as exc:  # noqa: BLE001
            logger.warning("hindsight: pgvector delete_bank on %s failed (%s)", self.table, exc)
            return 0
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:  # noqa: BLE001
                    pass

    def count(self, tenant_id: str, bank_id: str = "") -> int:
        if self._conn_factory is None:
            return 0
        conn = None
        try:
            conn = self._connect()
            with conn.cursor() as cur:
                if bank_id:
                    cur.execute(
                        f"SELECT COUNT(*) FROM {self.table} WHERE tenant_id = %s AND bank_id = %s",
                        (tenant_id, bank_id),
                    )
                else:
                    cur.execute(
                        f"SELECT COUNT(*) FROM {self.table} WHERE tenant_id = %s",
                        (tenant_id,),
                    )
                row = cur.fetchone()
                return int(row[0] if row else 0)
        except Exception as exc:  # noqa: BLE001
            logger.warning("hindsight: pgvector count on %s failed (%s)", self.table, exc)
            return 0
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:  # noqa: BLE001
                    pass

    def search(
        self,
        tenant_id: str,
        bank_id: str,
        vector: Sequence[float],
        limit: int,
        *,
        kind: str | None = None,
        document_id: str = "",
        tags: Sequence[str] = (),
        tags_match: str = "any",
        types: Sequence[str] = (),
        temporal_window: tuple[str | None, str | None] | None = None,
        exclude_superseded: bool = False,
    ) -> list[tuple[str, float]]:
        if vector is None or limit <= 0 or self._conn_factory is None:
            return []
        clauses = ["tenant_id = %s", "bank_id = %s"]
        params: list[Any] = [tenant_id, bank_id]

        if kind:
            clauses.append("kind = %s")
            params.append(kind)
        if document_id:
            clauses.append("document_id = %s")
            params.append(document_id)
        if exclude_superseded:
            clauses.append("(superseded_by IS NULL OR superseded_by = '')")
        wanted_types = [str(t).strip().lower() for t in (types or ()) if str(t).strip()]
        if wanted_types:
            clauses.append("(kind = ANY(%s) OR fact_type = ANY(%s))")
            params.extend([wanted_types, wanted_types])
        wanted_tags = [str(t).strip() for t in (tags or ()) if str(t).strip()]
        if wanted_tags:
            if tags_match == "all":
                clauses.append("tags @> %s::TEXT[]")
            else:
                clauses.append("tags && %s::TEXT[]")
            params.append(wanted_tags)
        if temporal_window:
            w_start, w_end = temporal_window
            if w_start:
                clauses.append("COALESCE(occurred_end, occurred_start, mentioned_at, '') >= %s")
                params.append(w_start)
            if w_end:
                clauses.append("COALESCE(occurred_start, mentioned_at, '') <= %s")
                params.append(w_end)

        vec_lit = _pg_vector_literal(vector)
        where_sql = " AND ".join(clauses)
        sql = (
            f"SELECT unit_id, 1.0 - (embedding <=> %s::vector) AS similarity "
            f"FROM {self.table} "
            f"WHERE {where_sql} "
            f"ORDER BY embedding <=> %s::vector ASC "
            f"LIMIT %s"
        )
        exec_params = [vec_lit, *params, vec_lit, int(limit)]
        conn = None
        try:
            conn = self._connect()
            with conn.cursor() as cur:
                cur.execute(sql, exec_params)
                rows = cur.fetchall()
            return [(str(uid), float(sim)) for uid, sim in rows if uid]
        except Exception as exc:  # noqa: BLE001
            logger.warning("hindsight: pgvector search on %s failed (%s)", self.table, exc)
            return []
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:  # noqa: BLE001
                    pass


def build_vector_index(
    store,
    *,
    backend: Any = BACKEND_AUTO,
    prefix: str = DEFAULT_INDEX_PREFIX,
    pg_dsn: str = "",
) -> BaseVectorIndex:
    """Pick the vector store for this deployment.

    Precedence for 'auto': PostgreSQL + pgvector when HINDSIGHT_PG_DSN / pg_dsn
    is configured, then Elasticsearch when configured, then the SQLite scan.
    Explicit 'pgvector' / 'elasticsearch' keeps the chosen index so outages
    surface in status while recall degrades cleanly to the SQLite fallback.
    """
    choice = normalize_backend(backend)
    if choice == BACKEND_SQLITE:
        return SqliteVectorIndex(store)

    dsn = str(pg_dsn or _pg_dsn_from_env()).strip()
    if choice == BACKEND_PGVECTOR:
        if not dsn:
            logger.warning(
                "hindsight: vector backend 'pgvector' is configured but HINDSIGHT_PG_DSN is empty; "
                "recall falls back to the SQLite scan"
            )
            return SqliteVectorIndex(store)
        return PgVectorIndex(dsn, table=_safe_pg_table(prefix))

    if choice == BACKEND_AUTO and dsn:
        return PgVectorIndex(dsn, table=_safe_pg_table(prefix))

    client = elasticsearch_client()
    if client is None:
        if choice == BACKEND_ELASTICSEARCH:
            logger.warning(
                "hindsight: vector backend 'elasticsearch' is configured but no document store client could be "
                "built; recall falls back to the SQLite scan"
            )
        return SqliteVectorIndex(store)
    return ElasticsearchVectorIndex(client, prefix=prefix)
