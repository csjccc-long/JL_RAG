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
"""Read-only query execution and permission filtering for the agent data hub.

Every metric query and every agent tool call funnels through this module, so the
guarantees live here once instead of in each caller:

* the business database is opened read-only, capped by a statement timeout and a
  row limit (a query bug degrades to a failed call, never to a locked ERP table);
* permission is applied to the compiled SQL and again to the result rows, so a
  caller that forgets one of the two checks still cannot see another space's data;
* a denied request returns an empty result set instead of an error, because agents
  handle "no data" far better than an exception;
* every call is written to dh_query_log, which is what the cost report and the
  "who used this asset" lineage view read.
"""

import logging
import re
import time
from dataclasses import dataclass, field
from datetime import date, datetime, time as dt_time
from decimal import Decimal

from api.db.db_models import DB, DhAsset, DhAssetColumn, DhAssetVersion, DhConnection, DhQueryLog, DhSpaceMap
from api.db.services import datahub_discover
from common.misc_utils import get_uuid

IDENT_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
# MySQL database names may carry a hyphen ("ry-vue"), so they get their own pattern.
DATABASE_PATTERN = re.compile(r"^[A-Za-z0-9_$][A-Za-z0-9_$@.\-]{0,63}$")
MAX_ROWS = 5000
DEFAULT_TIMEOUT_SECS = 15

TOOLS = ("search_asset", "query_metric", "get_lineage", "list_assets", "profile_asset")


@dataclass
class QueryContext:
    """Who is asking, on behalf of which ERP space, under which trace."""

    tenant_id: str
    user_id: str | None = None
    dept_id: str | None = None
    space_ids: list = field(default_factory=list)
    trace_id: str | None = None
    question: str | None = None

    @classmethod
    def from_payload(cls, tenant_id: str, payload: dict | None) -> "QueryContext":
        payload = payload or {}
        space_ids = payload.get("space_ids")
        if isinstance(space_ids, str):
            space_ids = space_ids.split(",")
        return cls(
            tenant_id=tenant_id,
            user_id=(str(payload.get("user_id")).strip() or None) if payload.get("user_id") else None,
            dept_id=(str(payload.get("dept_id")).strip() or None) if payload.get("dept_id") else None,
            space_ids=[str(space_id).strip() for space_id in (space_ids or []) if str(space_id).strip()][:200],
            trace_id=(str(payload.get("trace_id")).strip()[:64] or None) if payload.get("trace_id") else None,
            question=(str(payload.get("question")).strip()[:2000] or None) if payload.get("question") else None,
        )


def validate_ident(name: str, what: str = "identifier") -> str:
    """Reject anything that is not a plain SQL identifier before it reaches SQL text."""
    text = str(name or "").strip()
    if not IDENT_PATTERN.match(text):
        raise ValueError(f"Invalid {what}: {name!r}")
    return text


def quote_ident(name: str, what: str = "identifier") -> str:
    return f"`{validate_ident(name, what)}`"


def quote_database(name: str, what: str = "database name") -> str:
    """Backtick a database name; the pattern still forbids quotes and whitespace."""
    text = str(name or "").strip()
    if not DATABASE_PATTERN.match(text):
        raise ValueError(f"Invalid {what}: {name!r}")
    return f"`{text}`"


def asset_visible(asset_space_ids, request_space_ids) -> bool:
    """Empty asset spaces mean "inherit", not "public to every tenant user".

    A caller with no space context therefore sees only the unrestricted assets: it
    is the safe default for an API-token agent that did not forward ERP scope.
    """
    asset_spaces = {str(space_id) for space_id in (asset_space_ids or [])}
    if not asset_spaces:
        return True
    if not request_space_ids:
        return False
    return bool(asset_spaces & {str(space_id) for space_id in request_space_ids})


ROW_SOURCE_KEYS = ("dept_id", "user_id", "space_dept")
ROW_CONDITION_MAX = 8
DEPT_SPACE_MARKER = "dept-"


class ScopeUnavailable(ValueError):
    """The caller context lacks a value a row-level rule needs.

    Raised instead of widening the query: a metric restricted to a department is
    not "public" just because the caller forgot to forward dept_id.
    """


def normalize_row_conditions(conditions) -> list[dict]:
    """Validate the stored row-level rule shape; called on write, not on every read."""
    if conditions in (None, "", {}):
        return []
    if not isinstance(conditions, list):
        raise ValueError("row_level_condition must be a list of rules")
    if len(conditions) > ROW_CONDITION_MAX:
        raise ValueError(f"row_level_condition accepts at most {ROW_CONDITION_MAX} rules")
    result = []
    for item in conditions:
        if not isinstance(item, dict):
            raise ValueError("each row-level rule must be an object")
        column = str(item.get("column") or "").strip()
        if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$", column):
            raise ValueError(f"row-level column must look like alias.column: {column!r}")
        source = str(item.get("source") or "").strip()
        if source not in ROW_SOURCE_KEYS:
            raise ValueError(f"row-level source must be one of {', '.join(ROW_SOURCE_KEYS)}")
        result.append({"column": column, "source": source})
    return result


def space_dept_ids(space_ids) -> list[str]:
    """ERP spaces look like space:dept-100; the tail is the ERP department id."""
    values = []
    for space_id in space_ids or []:
        text = str(space_id)
        if DEPT_SPACE_MARKER not in text:
            continue
        tail = text.split(DEPT_SPACE_MARKER, 1)[1].strip()
        if tail and tail not in values:
            values.append(tail)
    return values


@DB.connection_context()
def mapped_space_dept_ids(tenant_id: str, space_ids) -> list[str]:
    """Resolve ERP spaces through dh_space_map before falling back to the prefix.

    dh_space_map is the source of truth: a space may map to a department whose id
    has no relation to the space name, and one space may cover several departments.
    The space:dept-<id> parse stays as a fallback for tenants that never configure
    the table, so an upgrade does not break an existing installation.
    """
    wanted = [str(space_id) for space_id in space_ids or [] if str(space_id).strip()]
    if not wanted:
        return []
    values = []
    try:
        rows = DhSpaceMap.select(DhSpaceMap.dept_id).where(
            (DhSpaceMap.tenant_id == tenant_id)
            & (DhSpaceMap.enabled == 1)
            & (DhSpaceMap.space_id.in_(wanted))
        )
        for row in rows:
            dept_id = str(row.dept_id)
            if dept_id and dept_id not in values:
                values.append(dept_id)
    except Exception as ex:  # noqa: BLE001 - a broken map must not widen access
        logging.warning("Data hub: could not read dh_space_map: %s", ex)
        return []
    return values


def resolve_space_dept_ids(tenant_id: str, space_ids) -> list[str]:
    """Mapped departments when configured, otherwise the legacy space:dept- prefix."""
    mapped = mapped_space_dept_ids(tenant_id, space_ids)
    if mapped:
        return mapped
    return space_dept_ids(space_ids)


def resolve_row_scope(conditions, ctx) -> list[dict]:
    """Bind each stored rule to this caller, or refuse to run the query."""
    resolved = []
    for item in conditions or []:
        source = item.get("source")
        if source == "dept_id":
            values = [ctx.dept_id] if ctx.dept_id else []
        elif source == "user_id":
            values = [ctx.user_id] if ctx.user_id else []
        else:
            values = resolve_space_dept_ids(ctx.tenant_id, ctx.space_ids)
        if not values:
            raise ScopeUnavailable(f"row-level rule on {item.get('column')} needs {source} in the caller context")
        resolved.append({"column": item["column"], "values": [str(value) for value in values][:200]})
    return resolved


def jsonable(value):
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    if isinstance(value, (date, dt_time)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, bytes):
        return value.decode("utf-8", "replace")[:200]
    return value


def run_sql(connection: dict, sql: str, params=None, max_rows: int | None = None, timeout: int | None = None) -> dict:
    """Execute one read-only SELECT and return columns + JSON-safe rows.

    The row limit is applied by the server (SQL_SELECT_LIMIT), and one extra row is
    requested so truncation can be reported instead of silently losing data.
    """
    limit = int(max_rows or connection.get("max_rows") or MAX_ROWS)
    limit = max(1, min(limit, MAX_ROWS))
    started = time.time()
    with datahub_discover.open_connection(connection, timeout=timeout, row_limit=limit + 1) as conn:
        with conn.cursor() as cursor:
            # params=None keeps pymysql from %-formatting the SQL, so a literal
            # DATE_FORMAT(col, '%Y-%m') in a hand-written query survives untouched.
            cursor.execute(sql, params if params else None)
            description = cursor.description or []
            columns = [column[0] for column in description]
            raw_rows = cursor.fetchall()

    truncated = len(raw_rows) > limit
    rows = []
    for row in raw_rows[:limit]:
        if isinstance(row, dict):
            rows.append([jsonable(row.get(column)) for column in columns])
        else:
            rows.append([jsonable(value) for value in row])
    return {
        "columns": columns,
        "rows": rows,
        "row_count": len(rows),
        "truncated": truncated,
        "latency_ms": int((time.time() - started) * 1000),
    }


def get_asset_row(tenant_id: str, asset_id: str) -> DhAsset:
    asset = DhAsset.get_or_none((DhAsset.tenant_id == tenant_id) & (DhAsset.id == asset_id))
    if asset is None:
        raise ValueError(f"Asset not found: {asset_id}")
    return asset


def asset_columns(asset: DhAsset) -> list[dict]:
    rows = DhAssetColumn.select().where((DhAssetColumn.asset_id == asset.id) & (DhAssetColumn.version == asset.version)).order_by(DhAssetColumn.ordinal.asc()).dicts()
    return list(rows)


def get_connection_for_asset(tenant_id: str, asset: DhAsset) -> dict:
    if not asset.connection_id:
        raise ValueError(f"Asset {asset.physical_ref} has no SQL connection and cannot be queried")
    return _connection_row(tenant_id, asset.connection_id)


def _connection_row(tenant_id: str, connection_id: str) -> dict:
    connection = DhConnection.get_or_none((DhConnection.tenant_id == tenant_id) & (DhConnection.id == connection_id))
    if connection is None:
        raise ValueError(f"Connection not found: {connection_id}")
    if str(connection.status).upper() != "ACTIVE":
        raise ValueError(f"Connection {connection.name} is {connection.status}")
    return {
        "id": connection.id,
        "db_type": connection.db_type,
        "host": connection.host,
        "port": connection.port,
        "db_name": connection.db_name,
        "username": connection.username,
        "secret_ref": connection.secret_ref,
        "read_only": connection.read_only,
        "max_rows": connection.max_rows,
        "query_timeout_secs": connection.query_timeout_secs,
    }


def log_query(
    ctx: QueryContext,
    tool: str,
    target: str | None = None,
    sql_text: str | None = None,
    row_count: int = 0,
    denied: bool = False,
    latency_ms: int = 0,
    status: str = "OK",
    error_message: str | None = None,
    question: str | None = None,
):
    """Best-effort audit write: a logging failure must never fail the query itself."""
    try:
        with DB.connection_context():
            DhQueryLog.create(
                id=get_uuid(),
                tenant_id=ctx.tenant_id,
                trace_id=ctx.trace_id,
                user_id=ctx.user_id,
                dept_id=ctx.dept_id,
                space_ids=list(ctx.space_ids),
                tool=tool,
                target=(str(target)[:512] if target else None),
                sql_text=(sql_text[:20000] if sql_text else None),
                row_count=int(row_count or 0),
                denied=1 if denied else 0,
                latency_ms=int(latency_ms or 0),
                status=status[:16],
                error_message=(str(error_message)[:4000] if error_message else None),
                question=(str(question or ctx.question)[:2000] if (question or ctx.question) else None),
            )
    except Exception as ex:
        logging.warning("Data hub: could not write dh_query_log entry: %s", ex)


def latest_schema_version(asset_id: str) -> int | None:
    row = DhAssetVersion.select(DhAssetVersion.version).where(DhAssetVersion.asset_id == asset_id).order_by(DhAssetVersion.version.desc()).first()
    return row.version if row else None
