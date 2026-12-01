#
#  Copyright 2026 The InfiniFlow Authors. All Rights Reserved.
#
#  Licensed under the Apache License, Version 2.0 (the "License");
#  you may not use this file except in compliance with the License.
#  You may obtain a copy of the License at
#
#      http://www.apache.org/licenses/LICENSE-2.0
#
#  Unless required by applicable law or agreed to in writing, software
#  distributed under the License is distributed on an "AS IS" BASIS,
#  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
#  See the License for the specific language governing permissions and
#  limitations under the License.
#
"""Asset-catalog services of the agent data hub (P0 of docs/agent-data-hub-plan.md).

The hub describes the data surfaces an agent may reach and versions their schema;
it does not retrieve (RAGFlow still does) and it never writes to a business
database. Every read is tenant scoped and every schema change is append-only, so a
downstream metric definition can always be traced to the column set it was
compiled against.
"""

import hashlib
import json
import logging
import re
from datetime import datetime

from peewee import fn

from api.db.db_models import DB, DhAsset, DhAssetColumn, DhAssetVersion, DhConnection, DhSpaceMap, Knowledgebase
from api.db.services import datahub_discover
from api.db.services.common_service import CommonService
from api.db.services.datahub_query import asset_visible
from api.utils.crypt import crypt
from common.misc_utils import get_uuid

ASSET_TYPES = ("TABLE", "VIEW", "DOCSET", "API")
SOURCE_MYSQL = "MYSQL"
SOURCE_KNOWLEDGEBASE = "KNOWLEDGEBASE"
STATUS_ACTIVE = "ACTIVE"
STATUS_DEPRECATED = "DEPRECATED"
SENSITIVITY_NAMES = {0: "PUBLIC", 1: "INTERNAL", 2: "CONFIDENTIAL", 3: "RESTRICTED"}
SPACE_SCAN_LIMIT = 5000
DEPT_SPACE_PREFIX = "space:dept-"

SENSITIVE_COLUMN_PATTERN = re.compile(
    r"(passw|secret|token|salt|credential|id_?card|mobile|phone|tel|email|bank|acct|account_no|"
    r"address|salary|wage|price_cost|身份证|手机|电话|邮箱|地址|密码|薪资|工资)",
    re.IGNORECASE,
)

DEFAULT_PAGE_SIZE = 30
MAX_PAGE_SIZE = 200
MAX_SEARCH_LIMIT = 100


def now():
    return datetime.now()


def schema_fingerprint(columns: list[dict]) -> str:
    """Hash the parts of a schema that a query compiler depends on.

    Comments and ordinals are excluded on purpose: rewording a column comment must
    not create a new version, while renaming, retyping, or flipping a key does.
    """
    normalized = sorted(
        (
            str(column.get("column_name") or "").lower(),
            str(column.get("data_type") or "").lower(),
            int(column.get("is_pk") or 0),
            int(column.get("is_nullable") if column.get("is_nullable") is not None else 1),
        )
        for column in columns
    )
    payload = json.dumps(normalized, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def normalize_columns(columns) -> list[dict]:
    """Validate, de-duplicate, and sensitivity-mark the columns of one asset."""
    if columns is None:
        return []
    if not isinstance(columns, list):
        raise ValueError("columns must be a list")

    seen = set()
    result = []
    for index, raw in enumerate(columns):
        if isinstance(raw, str):
            raw = {"column_name": raw}
        if not isinstance(raw, dict):
            raise ValueError("each column must be a JSON object or a string")
        name = str(raw.get("column_name") or "").strip()
        if not name:
            raise ValueError("column_name is required for every column")
        key = name.lower()
        if key in seen:
            continue
        seen.add(key)

        explicit_sensitive = raw.get("is_sensitive")
        is_sensitive = 1 if explicit_sensitive else (1 if SENSITIVE_COLUMN_PATTERN.search(name) else 0)
        result.append(
            {
                "column_name": name[:128],
                "data_type": str(raw.get("data_type")).strip()[:128] if raw.get("data_type") else None,
                "column_comment": str(raw.get("column_comment")).strip()[:512] if raw.get("column_comment") else None,
                "is_pk": 1 if raw.get("is_pk") else 0,
                "is_nullable": 0 if str(raw.get("is_nullable")).strip().lower() in ("0", "false", "no") else 1,
                "is_sensitive": is_sensitive,
                "ordinal": int(raw.get("ordinal") or index + 1),
                "sample_values": list(raw.get("sample_values") or [])[:10],
            }
        )

    result.sort(key=lambda column: column["ordinal"])
    return result


def normalize_space_ids(space_ids) -> list[str]:
    if not space_ids:
        return []
    if isinstance(space_ids, str):
        space_ids = space_ids.split(",")
    return [str(space_id).strip() for space_id in space_ids if str(space_id).strip()][:200]


def normalize_tags(tags) -> list[str]:
    if not tags:
        return []
    if isinstance(tags, str):
        tags = tags.split(",")
    return [str(tag).strip()[:64] for tag in tags if str(tag).strip()][:50]


ALIAS_SEPARATORS = re.compile(r"[,，、;；\r\n]+")


def normalize_aliases(aliases) -> list[str]:
    """Spoken names the router matches; lower-cased and deduplicated."""
    if not aliases:
        return []
    if isinstance(aliases, str):
        # People paste aliases with Chinese commas, semicolons or newlines; only
        # splitting on "," silently produced one merged alias the router never matched.
        aliases = ALIAS_SEPARATORS.split(aliases)
    result = []
    for alias in aliases:
        text = str(alias).strip().lower()[:64]
        if text and text not in result:
            result.append(text)
    return result[:50]


class DhAssetService(CommonService):
    """CRUD, schema versioning, keyword search, and knowledge-base backfill."""

    model = DhAsset

    @staticmethod
    def _require_asset(tenant_id: str, asset_id: str) -> DhAsset:
        if not asset_id:
            raise ValueError("asset_id is required")
        asset = DhAsset.get_or_none((DhAsset.id == asset_id) & (DhAsset.tenant_id == tenant_id))
        if asset is None:
            raise ValueError(f"Asset not found: {asset_id}")
        return asset

    @staticmethod
    def _write_version(asset_id: str, version: int, columns: list[dict], ddl_text=None, note=None, user_id=None):
        DhAssetVersion.create(
            id=get_uuid(),
            asset_id=asset_id,
            version=version,
            fingerprint=schema_fingerprint(columns),
            schema_json={"columns": columns},
            ddl_text=ddl_text,
            change_note=(note or "")[:255] or None,
            created_by=user_id,
        )
        for column in columns:
            DhAssetColumn.create(id=get_uuid(), asset_id=asset_id, version=version, **column)

    @classmethod
    @DB.connection_context()
    def registered_refs(cls, tenant_id: str) -> dict:
        """Map physical_ref to the registered asset, so importers can skip re-creating."""
        rows = cls.model.select().where(cls.model.tenant_id == tenant_id).dicts()
        return {row["physical_ref"]: row for row in rows}

    @classmethod
    @DB.connection_context()
    def get_asset(cls, tenant_id: str, asset_id: str, with_columns: bool = True) -> dict:
        rows = list(cls.model.select().where((cls.model.id == asset_id) & (cls.model.tenant_id == tenant_id)).dicts())
        if not rows:
            raise ValueError(f"Asset not found: {asset_id}")
        asset = rows[0]
        asset["sensitivity_name"] = SENSITIVITY_NAMES.get(int(asset.get("sensitivity") or 0), "PUBLIC")
        asset["versions"] = list(
            DhAssetVersion.select(
                DhAssetVersion.version,
                DhAssetVersion.fingerprint,
                DhAssetVersion.change_note,
                DhAssetVersion.create_date,
                DhAssetVersion.created_by,
            )
            .where(DhAssetVersion.asset_id == asset_id)
            .order_by(DhAssetVersion.version.desc())
            .dicts()
        )
        asset["latest_version"] = asset.get("version")
        if with_columns:
            asset["columns"] = list(
                DhAssetColumn.select(
                    DhAssetColumn.column_name,
                    DhAssetColumn.data_type,
                    DhAssetColumn.column_comment,
                    DhAssetColumn.is_pk,
                    DhAssetColumn.is_nullable,
                    DhAssetColumn.is_sensitive,
                    DhAssetColumn.ordinal,
                )
                .where((DhAssetColumn.asset_id == asset_id) & (DhAssetColumn.version == asset.get("version")))
                .order_by(DhAssetColumn.ordinal.asc())
                .dicts()
            )
        if asset.get("asset_type") == "DOCSET":
            knowledgebase = cls._knowledgebase_for_ref(asset.get("physical_ref"), required=False)
            asset["document_count"] = knowledgebase.doc_num if knowledgebase else 0
            asset["chunk_count"] = knowledgebase.chunk_num if knowledgebase else 0
        return asset

    @classmethod
    @DB.connection_context()
    def list_assets(cls, tenant_id: str, filters: dict | None = None, page: int = 1, page_size: int = DEFAULT_PAGE_SIZE) -> dict:
        filters = filters or {}
        page = max(1, int(page or 1))
        page_size = max(1, min(int(page_size or DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE))
        request_spaces = [str(space_id).strip() for space_id in (filters.get("space_ids") or []) if str(space_id).strip()][:200]

        query = cls.model.select().where(cls.model.tenant_id == tenant_id)
        keyword = (filters.get("q") or "").strip().lower()
        if keyword:
            query = query.where(
                (fn.LOWER(cls.model.name).contains(keyword)) | (fn.LOWER(cls.model.physical_ref).contains(keyword)) | (fn.LOWER(fn.COALESCE(cls.model.description, "")).contains(keyword))
            )
        for field in ("asset_type", "source_type", "status", "domain", "connection_id"):
            value = filters.get(field)
            if not value:
                continue
            value = str(value).strip()
            if field in ("asset_type", "source_type", "status"):
                value = value.upper()
            query = query.where(getattr(cls.model, field) == value)

        if request_spaces:
            # Space scope lives in a JSON column, so it is applied in Python on the
            # tenant slice and then paginated; a single tenant's catalog fits in the cap.
            candidates = list(query.order_by(cls.model.update_time.desc()).limit(SPACE_SCAN_LIMIT).dicts())
            visible = [row for row in candidates if asset_visible(row.get("space_ids"), request_spaces)]
            total = len(visible)
            start = (page - 1) * page_size
            rows = visible[start : start + page_size]
        else:
            total = query.count()
            rows = list(query.order_by(cls.model.update_time.desc()).paginate(page, page_size).dicts())
        for row in rows:
            row["sensitivity_name"] = SENSITIVITY_NAMES.get(int(row.get("sensitivity") or 0), "PUBLIC")
        return {"total": total, "page": page, "page_size": page_size, "items": rows}

    @classmethod
    @DB.connection_context()
    def create_asset(cls, tenant_id: str, payload: dict, user_id: str | None = None) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("request body must be a JSON object")

        name = str(payload.get("name") or "").strip()
        asset_type = str(payload.get("asset_type") or "TABLE").strip().upper()
        if asset_type not in ASSET_TYPES:
            raise ValueError(f"asset_type must be one of {', '.join(ASSET_TYPES)}")
        if not name:
            raise ValueError("name is required")

        physical_ref = payload.get("physical_ref")
        if not physical_ref and asset_type == "DOCSET":
            knowledgebase_id = str(payload.get("kb_id") or "").strip()
            if knowledgebase_id:
                physical_ref = f"kb:{knowledgebase_id}"
        if not physical_ref:
            raise ValueError("physical_ref is required (for DOCSET use kb_id or physical_ref kb:<id>)")
        physical_ref = str(physical_ref).strip()[:512]

        existing = cls.model.get_or_none((cls.model.tenant_id == tenant_id) & (cls.model.physical_ref == physical_ref))
        if existing is not None:
            raise ValueError(f"Asset already registered for {physical_ref}: {existing.id}")

        source_type = str(payload.get("source_type") or (SOURCE_KNOWLEDGEBASE if asset_type == "DOCSET" else SOURCE_MYSQL)).strip().upper()
        sensitivity = int(payload.get("sensitivity") or 0)
        if sensitivity not in SENSITIVITY_NAMES:
            raise ValueError("sensitivity must be 0 (public), 1 (internal), 2 (confidential) or 3 (restricted)")

        columns = normalize_columns(payload.get("columns"))
        asset_id = get_uuid()
        cls.model.create(
            id=asset_id,
            tenant_id=tenant_id,
            name=name[:128],
            asset_type=asset_type,
            source_type=source_type,
            connection_id=payload.get("connection_id") or None,
            physical_ref=physical_ref,
            description=payload.get("description") or None,
            domain=(str(payload.get("domain")).strip()[:64] or None) if payload.get("domain") else None,
            owner_user_id=payload.get("owner_user_id") or None,
            space_ids=normalize_space_ids(payload.get("space_ids")),
            tags=normalize_tags(payload.get("tags")),
            sensitivity=sensitivity,
            status=STATUS_ACTIVE,
            version=1,
            column_count=len(columns),
            last_synced_at=now(),
            created_by=user_id,
        )
        cls._write_version(asset_id, 1, columns, payload.get("ddl_text"), "initial registration", user_id)
        return cls.get_asset(tenant_id, asset_id)

    @classmethod
    @DB.connection_context()
    def update_asset(cls, tenant_id: str, asset_id: str, payload: dict, user_id: str | None = None) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("request body must be a JSON object")
        cls._require_asset(tenant_id, asset_id)

        updates = {}
        for field in ("name", "description", "domain", "owner_user_id"):
            if field in payload:
                updates[field] = (str(payload[field]).strip() or None) if payload[field] is not None else None
        if "sensitivity" in payload:
            sensitivity = int(payload["sensitivity"])
            if sensitivity not in SENSITIVITY_NAMES:
                raise ValueError("sensitivity must be 0..3")
            updates["sensitivity"] = sensitivity
        if "status" in payload:
            status = str(payload["status"]).strip().upper()
            if status not in (STATUS_ACTIVE, STATUS_DEPRECATED):
                raise ValueError(f"status must be {STATUS_ACTIVE} or {STATUS_DEPRECATED}")
            updates["status"] = status
        if "space_ids" in payload:
            updates["space_ids"] = normalize_space_ids(payload["space_ids"])
        if "tags" in payload:
            updates["tags"] = normalize_tags(payload["tags"])

        if updates:
            cls.model.update(**updates).where(cls.model.id == asset_id).execute()
        if payload.get("columns") is not None:
            cls.refresh_schema(
                tenant_id,
                asset_id,
                payload["columns"],
                note=payload.get("change_note") or "manual schema update",
                user_id=user_id,
                ddl_text=payload.get("ddl_text"),
            )
        return cls.get_asset(tenant_id, asset_id)

    @classmethod
    @DB.connection_context()
    def deprecate_asset(cls, tenant_id: str, asset_id: str) -> dict:
        cls._require_asset(tenant_id, asset_id)
        cls.model.update(status=STATUS_DEPRECATED).where(cls.model.id == asset_id).execute()
        return {"asset_id": asset_id, "status": STATUS_DEPRECATED}

    @staticmethod
    def _knowledgebase_columns() -> list[dict]:
        return normalize_columns(
            [
                {"column_name": "document", "data_type": "document", "column_comment": "A parsed source document", "is_nullable": 0},
                {"column_name": "chunk", "data_type": "text_chunk", "column_comment": "A retrievable chunk with its embedding", "is_nullable": 0},
            ]
        )

    @staticmethod
    def _knowledgebase_for_ref(physical_ref: str, required: bool = True) -> Knowledgebase | None:
        knowledgebase_id = str(physical_ref or "").split(":", 1)[-1]
        knowledgebase = Knowledgebase.get_or_none(Knowledgebase.id == knowledgebase_id) if knowledgebase_id else None
        if knowledgebase is None and required:
            raise ValueError(f"Knowledge base {knowledgebase_id} no longer exists")
        return knowledgebase

    @classmethod
    @DB.connection_context()
    def refresh_schema(cls, tenant_id: str, asset_id: str, columns, note=None, user_id: str | None = None, ddl_text=None) -> dict:
        """Append a schema version only when the column set actually changed.

        Re-importing an unchanged table must not inflate the version history, because
        a metric definition pins the version it was compiled against.
        """
        asset = cls._require_asset(tenant_id, asset_id)
        columns = normalize_columns(columns)
        latest = DhAssetVersion.get_or_none((DhAssetVersion.asset_id == asset_id) & (DhAssetVersion.version == asset.version))
        fingerprint = schema_fingerprint(columns)
        if latest is not None and latest.fingerprint == fingerprint:
            cls.model.update(last_synced_at=now()).where(cls.model.id == asset_id).execute()
            return {"changed": False, "version": asset.version, "fingerprint": fingerprint}

        version = asset.version + 1
        cls._write_version(asset_id, version, columns, ddl_text, note or "schema refresh", user_id)
        cls.model.update(version=version, column_count=len(columns), last_synced_at=now()).where(cls.model.id == asset_id).execute()
        return {"changed": True, "previous_version": asset.version, "version": version, "fingerprint": fingerprint}

    @classmethod
    @DB.connection_context()
    def sync_asset(cls, tenant_id: str, asset_id: str, user_id: str | None = None) -> dict:
        """Re-read the source schema and append a version only when it actually changed."""
        asset = cls._require_asset(tenant_id, asset_id)

        if asset.source_type == SOURCE_KNOWLEDGEBASE:
            knowledgebase = cls._knowledgebase_for_ref(asset.physical_ref)
            columns = cls._knowledgebase_columns()
            source_stats = {"doc_num": knowledgebase.doc_num or 0, "chunk_num": knowledgebase.chunk_num or 0}
        else:
            connection = DhConnectionService.get_connection_row(tenant_id, asset.connection_id)
            table_name = str(asset.physical_ref).split(".")[-1]
            table = datahub_discover.describe_table(connection, table_name)
            columns = table.get("columns")
            source_stats = {"row_estimate": table.get("row_estimate"), "column_count": len(columns or [])}

        result = cls.refresh_schema(tenant_id, asset_id, columns, note="schema sync", user_id=user_id)
        result["asset_id"] = asset_id
        result["source_stats"] = source_stats
        return result

    @classmethod
    @DB.connection_context()
    def search_assets(cls, tenant_id: str, keyword: str, asset_type: str | None = None, limit: int = 20, space_ids=None) -> list[dict]:
        """Keyword search over asset names, refs, descriptions, and column names.

        This is the payload an agent tool returns, so each hit carries the matched
        columns and the physical handle a query compiler needs.
        """
        keyword = (keyword or "").strip()
        if not keyword:
            raise ValueError("keyword is required")
        limit = max(1, min(int(limit or 20), MAX_SEARCH_LIMIT))
        keyword = keyword.lower()
        request_spaces = [str(space_id).strip() for space_id in (space_ids or []) if str(space_id).strip()]
        fetch_limit = min(limit * 5, MAX_SEARCH_LIMIT * 5) if request_spaces else limit

        query = cls.model.select().where((cls.model.tenant_id == tenant_id) & (cls.model.status == STATUS_ACTIVE))
        if asset_type:
            normalized_type = str(asset_type).strip().upper()
            if normalized_type not in ASSET_TYPES:
                raise ValueError(f"asset_type must be one of {', '.join(ASSET_TYPES)}")
            query = query.where(cls.model.asset_type == normalized_type)

        matched = list(
            query.where((fn.LOWER(cls.model.name).contains(keyword)) | (fn.LOWER(cls.model.physical_ref).contains(keyword)) | (fn.LOWER(fn.COALESCE(cls.model.description, "")).contains(keyword)))
            .order_by(cls.model.name.asc())
            .limit(fetch_limit)
        )
        if request_spaces:
            matched = [asset for asset in matched if asset_visible(asset.space_ids, request_spaces)][:limit]

        column_rows = list(
            DhAssetColumn.select(
                DhAssetColumn.asset_id,
                DhAssetColumn.version,
                DhAssetColumn.column_name,
                DhAssetColumn.data_type,
                DhAssetColumn.is_sensitive,
            )
            .where(fn.LOWER(DhAssetColumn.column_name).contains(keyword))
            .limit(MAX_SEARCH_LIMIT * 5)
            .dicts()
        )
        by_asset: dict = {}
        for row in column_rows:
            by_asset.setdefault(row["asset_id"], []).append(row)

        hits = [cls._search_hit(asset, by_asset.get(asset.id, [])) for asset in matched]
        remaining = limit - len(hits)
        matched_ids = {asset.id for asset in matched}
        if remaining > 0 and by_asset:
            extra_ids = [asset_id for asset_id in by_asset if asset_id not in matched_ids][:remaining]
            if extra_ids:
                extra = list(cls.model.select().where((cls.model.id.in_(extra_ids)) & (cls.model.tenant_id == tenant_id) & (cls.model.status == STATUS_ACTIVE)).order_by(cls.model.name.asc()))
                if request_spaces:
                    extra = [asset for asset in extra if asset_visible(asset.space_ids, request_spaces)]
                hits.extend(cls._search_hit(asset, by_asset.get(asset.id, [])) for asset in extra[:remaining])
        return hits

    @staticmethod
    def _search_hit(asset: DhAsset, column_matches: list[dict]) -> dict:
        current_columns = [column for column in column_matches if column.get("version") == asset.version]
        return {
            "asset_id": asset.id,
            "name": asset.name,
            "asset_type": asset.asset_type,
            "source_type": asset.source_type,
            "physical_ref": asset.physical_ref,
            "description": asset.description,
            "domain": asset.domain,
            "sensitivity": asset.sensitivity,
            "version": asset.version,
            "space_ids": list(asset.space_ids or []),
            "matched_columns": [{"column_name": column["column_name"], "data_type": column["data_type"], "is_sensitive": bool(column["is_sensitive"])} for column in current_columns],
        }

    @classmethod
    @DB.connection_context()
    def stats(cls, tenant_id: str) -> dict:
        def group_by(field):
            rows = cls.model.select(field.alias("group_key"), fn.COUNT(cls.model.id).alias("count")).where(cls.model.tenant_id == tenant_id).group_by(field).dicts()
            return {str(row["group_key"]): row["count"] for row in rows}

        return {
            "assets": cls.model.select().where(cls.model.tenant_id == tenant_id).count(),
            "active_assets": cls.model.select().where((cls.model.tenant_id == tenant_id) & (cls.model.status == STATUS_ACTIVE)).count(),
            "sensitive_assets": cls.model.select().where((cls.model.tenant_id == tenant_id) & (cls.model.sensitivity >= 2)).count(),
            "by_asset_type": group_by(cls.model.asset_type),
            "by_source_type": group_by(cls.model.source_type),
            "by_status": group_by(cls.model.status),
            "connections": DhConnection.select().where(DhConnection.tenant_id == tenant_id).count(),
        }

    @classmethod
    @DB.connection_context()
    def backfill_knowledgebases(cls, tenant_id: str | None = None, limit: int | None = None) -> dict:
        """Register every existing knowledge base as a DOCSET asset.

        Idempotent: an asset is keyed by physical_ref kb:<id>, so re-running only
        refreshes the display name and description. space_ids stays empty, which
        means "inherit the knowledge base's own permission" rather than "visible to
        everyone"; retrieval still enforces the knowledge base ACL.
        """
        query = cls._knowledgebase_query(tenant_id)
        if limit:
            query = query.limit(int(limit))

        created, updated, skipped = [], [], []
        columns = cls._knowledgebase_columns()
        for knowledgebase in query:
            physical_ref = f"kb:{knowledgebase.id}"
            existing = cls.model.get_or_none((cls.model.tenant_id == knowledgebase.tenant_id) & (cls.model.physical_ref == physical_ref))
            name = (knowledgebase.name or physical_ref)[:128]
            description = knowledgebase.description or None
            if existing is not None:
                refresh = {}
                if existing.name != name:
                    refresh["name"] = name
                if (existing.description or None) != description:
                    refresh["description"] = description
                if refresh:
                    cls.model.update(**refresh).where(cls.model.id == existing.id).execute()
                    updated.append(existing.id)
                else:
                    skipped.append(existing.id)
                continue

            asset_id = get_uuid()
            cls.model.create(
                id=asset_id,
                tenant_id=knowledgebase.tenant_id,
                name=name,
                asset_type="DOCSET",
                source_type=SOURCE_KNOWLEDGEBASE,
                connection_id=None,
                physical_ref=physical_ref,
                description=description,
                domain=None,
                owner_user_id=None,
                space_ids=[],
                tags=[],
                sensitivity=1,
                status=STATUS_ACTIVE,
                version=1,
                column_count=len(columns),
                last_synced_at=now(),
                created_by=None,
            )
            cls._write_version(asset_id, 1, columns, None, "backfill from knowledge base", None)
            created.append(asset_id)

        return {"created": len(created), "updated": len(updated), "skipped": len(skipped), "created_ids": created[:50]}

    @staticmethod
    def _knowledgebase_query(tenant_id: str | None):
        query = Knowledgebase.select()
        if tenant_id:
            query = query.where(Knowledgebase.tenant_id == tenant_id)
        return query.order_by(Knowledgebase.create_time.asc())


class DhConnectionService(CommonService):
    """Registry plus discovery for the external read-only SQL sources."""

    model = DhConnection

    @staticmethod
    def _public_row(row: dict) -> dict:
        row = dict(row)
        row["has_credential"] = bool(row.pop("secret_ref", None))
        return row

    @classmethod
    @DB.connection_context()
    def get_connection_row(cls, tenant_id: str, connection_id: str) -> dict:
        """Internal accessor that includes the encrypted credential."""
        if not connection_id:
            raise ValueError("connection_id is required")
        rows = list(cls.model.select().where((cls.model.id == connection_id) & (cls.model.tenant_id == tenant_id)).dicts())
        if not rows:
            raise ValueError(f"Connection not found: {connection_id}")
        return rows[0]

    @classmethod
    @DB.connection_context()
    def list_connections(cls, tenant_id: str) -> list[dict]:
        rows = cls.model.select().where(cls.model.tenant_id == tenant_id).order_by(cls.model.create_time.desc()).dicts()
        return [cls._public_row(row) for row in rows]

    @classmethod
    @DB.connection_context()
    def create_connection(cls, tenant_id: str, payload: dict, user_id: str | None = None) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("request body must be a JSON object")

        name = str(payload.get("name") or "").strip()
        host = str(payload.get("host") or "").strip()
        db_name = str(payload.get("db_name") or "").strip()
        db_type = str(payload.get("db_type") or "mysql").strip().lower()
        if not name or not host or not db_name:
            raise ValueError("name, host and db_name are required")
        if db_type not in datahub_discover.SUPPORTED_DB_TYPES:
            raise ValueError(f"db_type must be one of {', '.join(datahub_discover.SUPPORTED_DB_TYPES)}")
        port = int(payload.get("port") or 3306)
        if not 0 < port < 65536:
            raise ValueError("port must be between 1 and 65535")

        existing = cls.model.get_or_none((cls.model.tenant_id == tenant_id) & (cls.model.name == name[:128]))
        if existing is not None:
            raise ValueError(f"Connection name already used: {name}")

        password = payload.get("password")
        connection_id = get_uuid()
        cls.model.create(
            id=connection_id,
            tenant_id=tenant_id,
            name=name[:128],
            db_type=db_type,
            host=host[:255],
            port=port,
            db_name=db_name[:128],
            username=(str(payload.get("username")).strip()[:128] or None) if payload.get("username") else None,
            secret_ref=crypt(str(password)) if password else None,
            read_only=1 if payload.get("read_only", True) else 0,
            max_rows=int(payload.get("max_rows") or datahub_discover.DEFAULT_MAX_ROWS),
            query_timeout_secs=int(payload.get("query_timeout_secs") or datahub_discover.DEFAULT_TIMEOUT_SECS),
            status=STATUS_ACTIVE,
            created_by=user_id,
        )
        return cls._public_row(cls.get_connection_row(tenant_id, connection_id))

    @classmethod
    @DB.connection_context()
    def delete_connection(cls, tenant_id: str, connection_id: str) -> dict:
        assets = DhAsset.select().where((DhAsset.tenant_id == tenant_id) & (DhAsset.connection_id == connection_id)).count()
        if assets:
            raise ValueError(f"Connection still owns {assets} asset(s); deprecate them before deleting it")
        deleted = cls.model.delete().where((cls.model.id == connection_id) & (cls.model.tenant_id == tenant_id)).execute()
        if not deleted:
            raise ValueError(f"Connection not found: {connection_id}")
        return {"connection_id": connection_id, "deleted": True}

    @classmethod
    @DB.connection_context()
    def test_connection(cls, tenant_id: str, connection_id: str) -> dict:
        row = cls.get_connection_row(tenant_id, connection_id)
        result = datahub_discover.test_connection(row)
        cls.model.update(
            last_tested_at=now(),
            last_test_ok=1 if result["ok"] else 0,
            last_error=None if result["ok"] else str(result["message"])[:2000],
        ).where(cls.model.id == connection_id).execute()
        result["connection_id"] = connection_id
        return result

    @classmethod
    @DB.connection_context()
    def discover_tables(cls, tenant_id: str, connection_id: str) -> dict:
        row = cls.get_connection_row(tenant_id, connection_id)
        tables = datahub_discover.list_tables(row)
        registered = DhAssetService.registered_refs(tenant_id)
        for table in tables:
            table["physical_ref"] = f"{row['db_name']}.{table['table_name']}"
            table["registered"] = table["physical_ref"] in registered
        return {"connection_id": connection_id, "db_name": row["db_name"], "count": len(tables), "tables": tables}

    @classmethod
    @DB.connection_context()
    def import_tables(cls, tenant_id: str, connection_id: str, payload: dict, user_id: str | None = None) -> dict:
        """Register the chosen tables/views as assets, refreshing the schema when present."""
        row = cls.get_connection_row(tenant_id, connection_id)
        discovered = {table["table_name"]: table for table in datahub_discover.list_tables(row)}

        requested = payload.get("tables") if isinstance(payload, dict) else None
        if not requested:
            requested = list(discovered.keys())
        registered = DhAssetService.registered_refs(tenant_id)

        domain = payload.get("domain") if isinstance(payload, dict) else None
        space_ids = payload.get("space_ids") if isinstance(payload, dict) else None
        sensitivity = payload.get("sensitivity") if isinstance(payload, dict) else None

        imported, updated, unchanged, failed = [], [], [], []
        for table_name in requested:
            table = discovered.get(table_name)
            if table is None:
                failed.append({"table": table_name, "error": "not found in the source schema"})
                continue
            physical_ref = f"{row['db_name']}.{table_name}"
            try:
                if physical_ref in registered:
                    asset_id = registered[physical_ref]["id"]
                    refresh = DhAssetService.refresh_schema(tenant_id, asset_id, table["columns"], note="import refresh", user_id=user_id)
                    (updated if refresh["changed"] else unchanged).append(asset_id)
                else:
                    asset = DhAssetService.create_asset(
                        tenant_id,
                        {
                            "name": table_name,
                            "asset_type": table["asset_type"],
                            "source_type": SOURCE_MYSQL,
                            "connection_id": connection_id,
                            "physical_ref": physical_ref,
                            "description": table.get("table_comment") or None,
                            "domain": domain,
                            "space_ids": space_ids,
                            "sensitivity": sensitivity,
                            "columns": table["columns"],
                        },
                        user_id,
                    )
                    imported.append(asset["id"])
            except Exception as ex:
                logging.exception("Data hub: failed to import %s", physical_ref)
                failed.append({"table": table_name, "error": str(ex)[:300]})

        return {
            "connection_id": connection_id,
            "imported": imported,
            "updated": updated,
            "unchanged": unchanged,
            "failed": failed,
            "imported_count": len(imported),
            "updated_count": len(updated),
            "unchanged_count": len(unchanged),
        }


class DhSpaceMapService:
    """CRUD for the space-to-department mapping used by row-level rules."""

    @staticmethod
    @DB.connection_context()
    def list_spaces(tenant_id: str) -> list[dict]:
        rows = list(DhSpaceMap.select().where(DhSpaceMap.tenant_id == tenant_id).order_by(DhSpaceMap.space_id.asc()).dicts())
        return rows

    @staticmethod
    @DB.connection_context()
    def upsert_space(tenant_id: str, payload: dict, user_id: str | None = None) -> dict:
        space_id = str((payload or {}).get("space_id") or "").strip()[:128]
        dept_id = str((payload or {}).get("dept_id") or "").strip()[:64]
        if not space_id or not dept_id:
            raise ValueError("space_id and dept_id are required")
        existing = DhSpaceMap.get_or_none((DhSpaceMap.tenant_id == tenant_id) & (DhSpaceMap.space_id == space_id))
        values = {
            "dept_id": dept_id,
            "name": (str(payload.get("name")).strip()[:128] or None) if payload.get("name") else None,
            "enabled": 1 if payload.get("enabled", True) else 0,
            "note": (str(payload.get("note")).strip()[:255] or None) if payload.get("note") else None,
        }
        if existing is None:
            row_id = get_uuid()
            DhSpaceMap.create(id=row_id, tenant_id=tenant_id, space_id=space_id, **values)
        else:
            row_id = existing.id
            DhSpaceMap.update(**values).where(DhSpaceMap.id == row_id).execute()
        return DhSpaceMap.get(DhSpaceMap.id == row_id).to_dict()

    @staticmethod
    @DB.connection_context()
    def delete_space(tenant_id: str, space_id: str) -> dict:
        deleted = DhSpaceMap.delete().where((DhSpaceMap.tenant_id == tenant_id) & (DhSpaceMap.space_id == space_id)).execute()
        return {"space_id": space_id, "deleted": int(deleted or 0)}
    @staticmethod
    @DB.connection_context()
    def sync_from_dept(tenant_id: str, connection_id: str | None = None, user_id: str | None = None) -> dict:
        """Rebuild space:dept-<id> mappings from the ERP department table.

        ERP owns the organization tree; the data hub only mirrors it. Departments that
        disappear are disabled instead of deleted so historical queries and audit rows
        keep resolving, and hand-written spaces such as space:fin-103 are left alone.
        """
        connection = None
        if connection_id:
            row = DhConnection.get_or_none((DhConnection.tenant_id == tenant_id) & (DhConnection.id == connection_id))
            connection = row.to_dict() if row else None
            if connection is None:
                raise ValueError(f"Connection not found: {connection_id}")
        else:
            rows = [row.to_dict() for row in DhConnection.select().where((DhConnection.tenant_id == tenant_id) & (DhConnection.status == STATUS_ACTIVE))]
            preferred = [row for row in rows if "ry-vue" in str(row.get("db_name") or "").lower()] or rows
            connection = preferred[0] if preferred else None
        if connection is None:
            raise ValueError("No active MySQL connection is registered for this tenant")
        with datahub_discover.open_connection(connection) as conn:
            with conn.cursor() as cursor:
                cursor.execute("SELECT dept_id, dept_name, status FROM sys_dept ORDER BY dept_id")
                rows = cursor.fetchall() or []

        created, updated_list, disabled = [], [], []
        unchanged = 0
        seen = set()
        for row in rows:
            dept_id = str(row.get("dept_id") or "").strip()
            if not dept_id:
                continue
            space_id = f"space:dept-{dept_id}"[:128]
            seen.add(space_id)
            name = str(row.get("dept_name") or "").strip()[:128] or None
            enabled = 1 if str(row.get("status") or "0") == "0" else 0
            existing = DhSpaceMap.get_or_none((DhSpaceMap.tenant_id == tenant_id) & (DhSpaceMap.space_id == space_id))
            if existing is None:
                DhSpaceMap.create(id=get_uuid(), tenant_id=tenant_id, space_id=space_id, dept_id=dept_id[:64], name=name, enabled=enabled, note="synced from sys_dept")
                created.append(space_id)
                continue
            if (existing.dept_id or "") == dept_id and existing.name == name and int(existing.enabled or 0) == enabled:
                unchanged += 1
                continue
            DhSpaceMap.update(dept_id=dept_id[:64], name=name, enabled=enabled).where(DhSpaceMap.id == existing.id).execute()
            updated_list.append(space_id)

        for mapping in DhSpaceMap.select().where((DhSpaceMap.tenant_id == tenant_id) & (DhSpaceMap.space_id.startswith(DEPT_SPACE_PREFIX))):
            if mapping.space_id in seen or not int(mapping.enabled or 0):
                continue
            DhSpaceMap.update(enabled=0, note="missing in sys_dept").where(DhSpaceMap.id == mapping.id).execute()
            disabled.append(mapping.space_id)

        return {
            "connection_id": connection.get("id"),
            "source_rows": len(rows),
            "created": created,
            "updated": updated_list,
            "disabled": disabled,
            "created_count": len(created),
            "updated_count": len(updated_list),
            "disabled_count": len(disabled),
            "unchanged_count": unchanged,
        }
