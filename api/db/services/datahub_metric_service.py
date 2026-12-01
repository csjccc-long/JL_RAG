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
"""Semantic layer and metric layer of the agent data hub (P1 of the plan).

The rule this module enforces is that an agent never writes SQL and never guesses a
number: it asks for a metric by code, and the metric's published definition decides
which tables, which filter, and which aggregation produce the answer. Two
consequences shaped the implementation:

* a metric version is append-only and pins the schema version of every asset it
  reads, so a schema change can never silently change a reported number;
* permission is compiled into the SQL (space predicate) and re-checked on the rows
  (asset space ids), and a denied request returns an empty result set instead of an
  error - agents recover from "no data", not from a 403.

Metric definition schema (stored in dh_metric_version.definition_json)::

    {
      "measures": [{"name": "amount", "expr": "SUM(o.total_amount)"}],
      "filters": ["o.status <> 'CANCELLED'"],
      "time_column": "o.created_at",
      "dimensions": ["o.status", "c.region"],
      "limit": 1000
    }
"""

import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from peewee import fn

from api.db.db_models import (
    DB,
    DhAsset,
    DhMetric,
    DhMetricBinding,
    DhMetricReconcile,
    DhMetricVersion,
    DhSemanticModel,
)
from api.db.services.datahub_query import (
    QueryContext,
    ScopeUnavailable,
    asset_columns,
    asset_visible,
    get_asset_row,
    get_connection_for_asset,
    log_query,
    normalize_row_conditions,
    quote_database,
    quote_ident,
    resolve_row_scope,
    run_sql,
    validate_ident,
)
from common.misc_utils import get_uuid

METRIC_TYPES = ("SIMPLE", "DERIVED", "RATIO")
METRIC_STATUSES = ("DRAFT", "ACTIVE", "RETIRED")
GRAINS = ("none", "day", "month")
BINDING_ROLES = ("FACT", "DIM")
DIMENSION_OPS = ("=", "!=", ">", ">=", "<", "<=", "in", "not in", "between", "like")

METRIC_CODE_PATTERN = re.compile(r"^[a-z][a-z0-9_]{1,63}$")
COLUMN_REF_PATTERN = re.compile(r"^([A-Za-z_][A-Za-z0-9_]{0,31})\.([A-Za-z_][A-Za-z0-9_]{0,63})$")
FORBIDDEN_SQL = re.compile(
    r"\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|replace|call|load_file)\b"
    r"|into\s+(outfile|dumpfile)\b|;|--|/\*|\*/",
    re.IGNORECASE,
)

MAX_MEASURES = 6
MAX_DIMENSIONS = 12
MAX_FILTERS = 20
MAX_ROWS = 5000
DEFAULT_LIMIT = 1000


def now():
    return datetime.now()


# ---------------------------------------------------------------------------
# Pure helpers (unit tested without a database)
# ---------------------------------------------------------------------------


def validate_metric_code(code: str) -> str:
    text = str(code or "").strip().lower()
    if not METRIC_CODE_PATTERN.match(text):
        raise ValueError("metric code must match ^[a-z][a-z0-9_]{1,63}$ (lowercase, 2-64 chars)")
    return text


def validate_expression(expression: str, what: str = "expression") -> str:
    """Reject an expression that could escape the read-only SELECT context."""
    text = str(expression or "").strip()
    if not text:
        raise ValueError(f"{what} must not be empty")
    if len(text) > 1000:
        raise ValueError(f"{what} is too long")
    if FORBIDDEN_SQL.search(text):
        raise ValueError(f"{what} contains a forbidden SQL token: {text[:120]}")
    if text.count("(") != text.count(")"):
        raise ValueError(f"{what} has unbalanced parentheses")
    return text


def normalize_dimension_expression(raw: str, aliases: list[str]) -> str:
    """Accept both o.status and status (the latter only with a single bound asset)."""
    text = str(raw or "").strip()
    if not text:
        raise ValueError("dimension must not be empty")
    if COLUMN_REF_PATTERN.match(text):
        return text
    if validate_ident_safe(text):
        if len(aliases) != 1:
            raise ValueError(f"Dimension {text!r} must be qualified as alias.column when several assets are bound")
        return f"{aliases[0]}.{text}"
    raise ValueError(f"Invalid dimension: {raw!r}")


def validate_ident_safe(text: str) -> bool:
    try:
        validate_ident(text)
        return True
    except ValueError:
        return False


def alias_columns(plan_bindings: list[dict]) -> dict:
    return {binding["alias"]: {str(column.get("column_name", "")).lower() for column in binding["columns"]} for binding in plan_bindings}


def check_column_refs(expression: str, alias_map: dict, what: str):
    """Every alias.column mentioned in an expression must exist on the bound asset."""
    for alias, column in COLUMN_REF_PATTERN.findall(expression):
        if alias not in alias_map:
            raise ValueError(f"{what} references unknown alias {alias!r}")
        if column.lower() not in alias_map[alias]:
            raise ValueError(f"{what} references unknown column {alias}.{column}")


def parse_measures(definition: dict) -> list[dict]:
    raw_measures = definition.get("measures")
    if not raw_measures and definition.get("measure"):
        raw_measures = [{"name": "value", "expr": definition.get("measure")}]
    if not isinstance(raw_measures, list) or not raw_measures:
        raise ValueError("definition.measures must be a non-empty list")
    if len(raw_measures) > MAX_MEASURES:
        raise ValueError(f"at most {MAX_MEASURES} measures are supported")
    measures = []
    seen = set()
    for item in raw_measures:
        if not isinstance(item, dict):
            raise ValueError("each measure must be an object with name and expr")
        name = validate_ident(str(item.get("name") or "").strip().lower(), "measure name")
        if name in seen:
            raise ValueError(f"duplicate measure name: {name}")
        seen.add(name)
        measures.append({"name": name, "expr": validate_expression(item.get("expr"), f"measure {name}"), "unit": item.get("unit")})
    return measures


def parse_filters(definition: dict) -> list[str]:
    raw = definition.get("filters") or []
    if not isinstance(raw, list):
        raise ValueError("definition.filters must be a list of SQL predicates")
    if len(raw) > MAX_FILTERS:
        raise ValueError(f"at most {MAX_FILTERS} filters are supported")
    return [validate_expression(item, "filter") for item in raw]


def parse_dimensions(definition: dict, aliases: list[str]) -> list[str]:
    raw = definition.get("dimensions") or []
    if not isinstance(raw, list):
        raise ValueError("definition.dimensions must be a list")
    dimensions = [normalize_dimension_expression(item, aliases) for item in raw]
    if len(dimensions) > MAX_DIMENSIONS:
        raise ValueError(f"at most {MAX_DIMENSIONS} dimensions are supported")
    return dimensions


def _quote_table(binding: dict) -> str:
    return f"{quote_database(binding['db_name'])}.{quote_ident(binding['table_name'], 'table name')}"


def render_sql(
    bindings: list[dict],
    definition: dict,
    filters: list[dict] | None = None,
    dimensions: list[str] | None = None,
    start: str | None = None,
    end: str | None = None,
    limit: int | None = None,
    row_scope: list[dict] | None = None,
) -> tuple[str, dict, list[str]]:
    """Compile one metric definition into a parameterized SELECT.

    bindings: [{"alias", "physical_ref", "db_name", "table_name", "columns", "role", "join_condition"}]
    filters:  [{"dimension": "o.status", "op": "=", "value": "PAID"}]
    Returns (sql, params, output_columns).
    """
    if not bindings:
        raise ValueError("at least one asset binding is required")

    aliases = [binding["alias"] for binding in bindings]
    if len(set(aliases)) != len(aliases):
        raise ValueError("binding aliases must be unique")
    alias_map = alias_columns(bindings)

    measures = parse_measures(definition)
    base_filters = parse_filters(definition)
    allowed_dimensions = parse_dimensions(definition, aliases)

    for measure in measures:
        check_column_refs(measure["expr"], alias_map, f"measure {measure['name']}")
    for predicate in base_filters:
        check_column_refs(predicate, alias_map, "filter")

    fact = next((binding for binding in bindings if binding["role"] == "FACT"), bindings[0])
    select_parts = [f"{measure['expr']} AS {quote_ident(measure['name'], 'measure alias')}" for measure in measures]

    selected_dimensions = [normalize_dimension_expression(item, aliases) for item in (dimensions or [])]
    for dimension in selected_dimensions:
        if dimension not in allowed_dimensions:
            raise ValueError(f"dimension {dimension} is not declared in the metric definition")
        check_column_refs(dimension, alias_map, "dimension")

    grain = str(definition.get("grain") or "none").lower()
    time_column = definition.get("time_column")
    params: dict = {}
    group_parts = []
    order_parts = []

    if selected_dimensions:
        select_parts.extend(f"{dimension} AS {quote_ident(dimension.split('.', 1)[1], 'dimension alias')}" for dimension in selected_dimensions)
        group_parts.extend(selected_dimensions)
        order_parts.extend(quote_ident(dimension.split(".", 1)[1]) for dimension in selected_dimensions)
    elif grain in ("day", "month") and time_column:
        time_column = normalize_dimension_expression(str(time_column), aliases)
        check_column_refs(time_column, alias_map, "time_column")
        fmt = "%Y-%m-%d" if grain == "day" else "%Y-%m"
        select_parts.append(f"DATE_FORMAT({time_column}, %(period_format)s) AS period")
        params["period_format"] = fmt
        group_parts.append("period")
        order_parts.append("period")

    where_parts = list(base_filters)
    if start:
        if not time_column:
            raise ValueError("start/end require definition.time_column")
        time_column = normalize_dimension_expression(str(time_column), aliases)
        where_parts.append(f"{time_column} >= %(start)s")
        params["start"] = normalize_time_bound(start, grain)
    if end:
        if not time_column:
            raise ValueError("start/end require definition.time_column")
        where_parts.append(f"{time_column} < %(end)s")
        params["end"] = normalize_time_bound(end, grain, end=True)

    for index, item in enumerate(filters or []):
        if not isinstance(item, dict):
            raise ValueError("each filter must be an object with dimension/op/value")
        dimension = normalize_dimension_expression(str(item.get("dimension") or ""), aliases)
        if dimension not in allowed_dimensions:
            raise ValueError(f"filter dimension {dimension} is not declared in the metric definition")
        op = str(item.get("op") or "=").strip().lower()
        if op not in DIMENSION_OPS:
            raise ValueError(f"unsupported filter operator: {op}")
        key = f"dim_{index}"
        value = item.get("value")
        if op in ("in", "not in"):
            if not isinstance(value, (list, tuple)) or not value:
                raise ValueError("in/not in require a non-empty list value")
            if len(value) > 200:
                raise ValueError("in/not in accept at most 200 values")
            placeholders = ", ".join(f"%({key}_{position})s" for position in range(len(value)))
            where_parts.append(f"{dimension} {op.upper()} ({placeholders})")
            for position, single in enumerate(value):
                params[f"{key}_{position}"] = single
        elif op == "between":
            if not isinstance(value, (list, tuple)) or len(value) != 2:
                raise ValueError("between requires a two-element list value")
            where_parts.append(f"{dimension} BETWEEN %({key}_lo)s AND %({key}_hi)s")
            params[f"{key}_lo"] = value[0]
            params[f"{key}_hi"] = value[1]
        else:
            where_parts.append(f"{dimension} {op.upper() if op == 'like' else op} %({key})s")
            params[key] = value

    # Row-level rules arrive already bound to the caller (datahub_query.resolve_row_scope):
    # a column outside the bound tables is a definition error, not a permission issue.
    for index, scope in enumerate(row_scope or []):
        column = str(scope.get("column") or "").strip()
        values = [str(value) for value in (scope.get("values") or []) if str(value) != ""]
        if not column or not values:
            raise ValueError("row-level scope requires a column and at least one value")
        if "." not in column:
            raise ValueError(f"row-level column must look like alias.column: {column!r}")
        alias, column_name = column.split(".", 1)
        if alias not in alias_map:
            raise ValueError(f"row-level rule references unknown alias {alias!r}")
        if column_name.lower() not in alias_map[alias]:
            raise ValueError(f"row-level rule references unknown column {column}")
        key = f"scope_{index}"
        if len(values) == 1:
            where_parts.append(f"{column} = %({key})s")
            params[key] = values[0]
        else:
            placeholders = ", ".join(f"%({key}_{position})s" for position in range(len(values)))
            where_parts.append(f"{column} IN ({placeholders})")
            for position, single in enumerate(values):
                params[f"{key}_{position}"] = single

    row_limit = int(limit or definition.get("limit") or DEFAULT_LIMIT)
    row_limit = max(1, min(row_limit, MAX_ROWS))
    params["row_limit"] = row_limit

    sql_parts = ["SELECT", ",\n       ".join(select_parts), "FROM", f"{_quote_table(fact)} AS {quote_ident(fact['alias'], 'alias')}"]
    for binding in bindings:
        if binding is fact:
            continue
        join_type = "LEFT JOIN" if str(binding.get("join_type") or "LEFT").upper() != "INNER" else "INNER JOIN"
        join_condition = validate_expression(binding.get("join_condition") or "", f"join condition for {binding['alias']}")
        check_column_refs(join_condition, alias_map, "join condition")
        sql_parts.append(f"{join_type} {_quote_table(binding)} AS {quote_ident(binding['alias'], 'alias')} ON {join_condition}")

    if where_parts:
        sql_parts.append("WHERE " + "\n  AND ".join(f"({predicate})" for predicate in where_parts))
    if group_parts:
        sql_parts.append("GROUP BY " + ", ".join(group_parts))
    if order_parts:
        sql_parts.append("ORDER BY " + ", ".join(order_parts))
    sql_parts.append("LIMIT %(row_limit)s")
    return "\n".join(sql_parts), params, [measure["name"] for measure in measures]


def decimal_or_none(value):
    if value is None or value == "":
        return None
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None


def normalize_time_bound(value, grain, end: bool = False) -> str:
    """Widen a "YYYY-MM" bound to a real date for a month-grain metric.

    The period this metric prints is YYYY-MM, so that is what a caller passes back
    in start/end; MySQL rejects it against a DATE column with error 1525. The
    upper bound is exclusive because the compiled predicate is a strict less-than.
    """
    text = str(value or "").strip()
    if not text or str(grain or "").lower() != "month":
        return text
    if not re.match(r"^\d{4}-(0[1-9]|1[0-2])$", text):
        return text
    month_start, next_month = month_bounds(text)
    return next_month if end else month_start


def month_bounds(period: str) -> tuple[str, str]:
    """Turn 2026-03 into (2026-03-01, 2026-04-01) without dateutil."""
    text = str(period or "").strip()
    if not re.match(r"^\d{4}-(0[1-9]|1[0-2])$", text):
        raise ValueError("period must be YYYY-MM")
    year, month = (int(part) for part in text.split("-"))
    start = date(year, month, 1)
    end = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    return start.isoformat(), end.isoformat()


# ---------------------------------------------------------------------------
# Semantic models
# ---------------------------------------------------------------------------


class DhSemanticModelService:
    @staticmethod
    @DB.connection_context()
    def list_models(tenant_id: str, asset_id: str | None = None) -> list[dict]:
        query = DhSemanticModel.select().where(DhSemanticModel.tenant_id == tenant_id)
        if asset_id:
            query = query.where(DhSemanticModel.asset_id == asset_id)
        rows = list(query.order_by(DhSemanticModel.update_time.desc()).dicts())
        assets = {asset.id: asset for asset in DhAsset.select().where(DhAsset.tenant_id == tenant_id)}
        for row in rows:
            asset = assets.get(row["asset_id"])
            row["asset_name"] = asset.name if asset else None
            row["physical_ref"] = asset.physical_ref if asset else None
        return rows

    @staticmethod
    @DB.connection_context()
    def upsert_model(tenant_id: str, payload: dict, user_id: str | None = None) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("request body must be a JSON object")
        asset_id = str(payload.get("asset_id") or "").strip()
        if not asset_id:
            raise ValueError("asset_id is required")
        asset = get_asset_row(tenant_id, asset_id)
        columns = {str(column["column_name"]).lower() for column in asset_columns(asset)}

        def optional_column(field: str):
            value = payload.get(field)
            if not value:
                return None
            text = validate_ident(str(value).strip(), field)
            if text.lower() not in columns:
                raise ValueError(f"{field} {text} does not exist on asset {asset.physical_ref}")
            return text

        default_filter = payload.get("default_filter")
        if default_filter:
            default_filter = validate_expression(default_filter, "default_filter")

        existing = DhSemanticModel.get_or_none((DhSemanticModel.tenant_id == tenant_id) & (DhSemanticModel.asset_id == asset_id))
        values = {
            "name": str(payload.get("name") or asset.name).strip()[:128],
            "grain": (str(payload.get("grain")).strip()[:64] or None) if payload.get("grain") else None,
            "primary_key": optional_column("primary_key"),
            "time_column": optional_column("time_column"),
            "default_filter": default_filter or None,
            "status": "ACTIVE",
        }
        if existing is None:
            model_id = get_uuid()
            DhSemanticModel.create(id=model_id, tenant_id=tenant_id, asset_id=asset_id, version=1, created_by=user_id, **values)
        else:
            model_id = existing.id
            current = existing.to_dict()
            changed = any(current.get(field) != value for field, value in values.items())
            if changed:
                DhSemanticModel.update(version=existing.version + 1, **values).where(DhSemanticModel.id == model_id).execute()
        return DhSemanticModel.get(id=model_id).to_dict()


# ---------------------------------------------------------------------------
# Metric layer
# ---------------------------------------------------------------------------


class DhMetricService:
    @staticmethod
    @DB.connection_context()
    def _get_metric(tenant_id: str, metric_id_or_code: str) -> DhMetric:
        metric = DhMetric.get_or_none((DhMetric.tenant_id == tenant_id) & ((DhMetric.id == metric_id_or_code) | (DhMetric.code == str(metric_id_or_code).lower())))
        if metric is None:
            raise ValueError(f"Metric not found: {metric_id_or_code}")
        return metric

    @staticmethod
    @DB.connection_context()
    def create_metric(tenant_id: str, payload: dict, user_id: str | None = None) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("request body must be a JSON object")
        code = validate_metric_code(payload.get("code"))
        name = str(payload.get("name") or "").strip()
        if not name:
            raise ValueError("name is required")
        if DhMetric.get_or_none((DhMetric.tenant_id == tenant_id) & (DhMetric.code == code)) is not None:
            raise ValueError(f"Metric code already exists: {code}")
        metric_type = str(payload.get("metric_type") or "SIMPLE").upper()
        if metric_type not in METRIC_TYPES:
            raise ValueError(f"metric_type must be one of {', '.join(METRIC_TYPES)}")
        from api.db.services.datahub_service import normalize_aliases, normalize_space_ids, normalize_tags

        metric_id = get_uuid()
        DhMetric.create(
            id=metric_id,
            tenant_id=tenant_id,
            code=code,
            name=name[:128],
            description=payload.get("description") or None,
            domain=(str(payload.get("domain")).strip()[:64] or None) if payload.get("domain") else None,
            metric_type=metric_type,
            unit=(str(payload.get("unit")).strip()[:32] or None) if payload.get("unit") else None,
            status="DRAFT",
            current_version=0,
            sensitivity=int(payload.get("sensitivity") or 0),
            owner_user_id=payload.get("owner_user_id") or user_id,
            space_ids=normalize_space_ids(payload.get("space_ids")),
            row_level_condition=normalize_row_conditions(payload.get("row_level_condition")),
            tags=normalize_tags(payload.get("tags")),
            aliases=normalize_aliases(payload.get("aliases")),
            created_by=user_id,
        )
        return DhMetricService.get_metric(tenant_id, metric_id)

    @staticmethod
    @DB.connection_context()
    def update_metric(tenant_id: str, metric_id_or_code: str, payload: dict, user_id: str | None = None) -> dict:
        """Edit metadata and access rules; the compiled definition itself stays append-only."""
        if not isinstance(payload, dict):
            raise ValueError("request body must be a JSON object")
        metric = DhMetricService._get_metric(tenant_id, metric_id_or_code)
        values = {}
        for field in ("name", "description", "domain", "unit"):
            if field in payload:
                text = str(payload.get(field) or "").strip()
                values[field] = (text[:255] or None) if field != "name" else text[:128]
        if "sensitivity" in payload:
            values["sensitivity"] = int(payload.get("sensitivity") or 0)
        if "space_ids" in payload:
            from api.db.services.datahub_service import normalize_space_ids

            values["space_ids"] = normalize_space_ids(payload.get("space_ids"))
        if "row_level_condition" in payload:
            values["row_level_condition"] = normalize_row_conditions(payload.get("row_level_condition"))
        if "aliases" in payload:
            from api.db.services.datahub_service import normalize_aliases

            values["aliases"] = normalize_aliases(payload.get("aliases"))
        if "tags" in payload:
            from api.db.services.datahub_service import normalize_tags

            values["tags"] = normalize_tags(payload.get("tags"))
        if not values:
            raise ValueError("nothing to update: send name, description, domain, unit, sensitivity, space_ids, row_level_condition, tags or aliases")
        values["update_time"] = int(now().timestamp() * 1000)
        DhMetric.update(**values).where(DhMetric.id == metric.id).execute()
        return DhMetricService.get_metric(tenant_id, metric.id)

    @staticmethod
    @DB.connection_context()
    def list_metrics(tenant_id: str, filters: dict | None = None, page: int = 1, page_size: int = 30, space_ids=None) -> dict:
        filters = filters or {}
        page = max(1, int(page or 1))
        page_size = max(1, min(int(page_size or 30), 200))
        query = DhMetric.select().where(DhMetric.tenant_id == tenant_id)
        keyword = (filters.get("q") or "").strip().lower()
        if keyword:
            query = query.where((fn.LOWER(DhMetric.name).contains(keyword)) | (fn.LOWER(DhMetric.code).contains(keyword)) | (fn.LOWER(fn.COALESCE(DhMetric.description, "")).contains(keyword)))
        for field in ("status", "domain", "metric_type"):
            value = filters.get(field)
            if value:
                query = query.where(getattr(DhMetric, field) == str(value).strip().upper())

        rows = list(query.order_by(DhMetric.update_time.desc()).dicts())
        if space_ids is not None:
            rows = [row for row in rows if asset_visible(row.get("space_ids"), space_ids)]
        total = len(rows)
        rows = rows[(page - 1) * page_size : page * page_size]
        for row in rows:
            version = DhMetricVersion.get_or_none((DhMetricVersion.metric_id == row["id"]) & (DhMetricVersion.version == row["current_version"])) if row["current_version"] else None
            row["definition"] = version.definition_json if version else None
            row["unit"] = row.get("unit") or (version.definition_json or {}).get("unit")
        return {"total": total, "page": page, "page_size": page_size, "items": rows}

    @staticmethod
    @DB.connection_context()
    def get_metric(tenant_id: str, metric_id_or_code: str) -> dict:
        metric = DhMetricService._get_metric(tenant_id, metric_id_or_code)
        versions = list(DhMetricVersion.select().where(DhMetricVersion.metric_id == metric.id).order_by(DhMetricVersion.version.desc()).dicts())
        bindings = list(DhMetricBinding.select().where((DhMetricBinding.metric_id == metric.id) & (DhMetricBinding.version == metric.current_version)).dicts())
        assets = {asset.id: asset for asset in DhAsset.select().where(DhAsset.tenant_id == tenant_id)}
        for binding in bindings:
            asset = assets.get(binding["asset_id"])
            binding["asset_name"] = asset.name if asset else None
            binding["physical_ref"] = asset.physical_ref if asset else None
        # Before the first activation current_version is 0, but the reconciliations
        # already belong to the pending version; the gate must read that version.
        reconcile_version = metric.current_version or (versions[0]["version"] if versions else 0)
        reconciles = list(
            DhMetricReconcile.select().where((DhMetricReconcile.metric_id == metric.id) & (DhMetricReconcile.version == reconcile_version)).order_by(DhMetricReconcile.period.desc()).dicts()
        )
        payload = metric.to_dict()
        payload["versions"] = versions
        payload["bindings"] = bindings
        payload["reconciliations"] = reconciles
        payload["current_definition"] = versions[0]["definition_json"] if versions else None
        payload["reconcile_gate"] = DhMetricService.reconcile_gate(reconciles)
        return payload

    @staticmethod
    def reconcile_gate(reconciles: list[dict], months: int = 3) -> dict:
        """Three consecutive PASS months is the plan's precondition for going live."""
        ordered = sorted(reconciles, key=lambda row: str(row.get("period") or ""), reverse=True)
        latest = ordered[:months]
        consecutive = 0
        for row in latest:
            if row.get("status") != "PASS":
                break
            consecutive += 1
        ready = len(latest) == months and consecutive == months
        return {"ready": ready, "consecutive_passed": consecutive, "required": months, "periods": [row.get("period") for row in latest]}

    @staticmethod
    @DB.connection_context()
    def _bindings_for_version(tenant_id: str, metric_id: str, version: int) -> list[dict]:
        bindings = list(DhMetricBinding.select().where((DhMetricBinding.metric_id == metric_id) & (DhMetricBinding.version == version)).dicts())
        result = []
        for binding in bindings:
            asset = DhAsset.get_or_none((DhAsset.tenant_id == tenant_id) & (DhAsset.id == binding["asset_id"]))
            if asset is None:
                raise ValueError(f"Binding references a missing asset: {binding['asset_id']}")
            if not asset.connection_id or str(asset.source_type).upper() != "MYSQL":
                raise ValueError(f"Metric binding {asset.physical_ref} is not a queryable SQL asset")
            if "." not in str(asset.physical_ref):
                raise ValueError(f"Asset physical_ref must look like db.table: {asset.physical_ref}")
            db_name, table_name = str(asset.physical_ref).split(".", 1)
            connection = get_connection_for_asset(tenant_id, asset)
            result.append(
                {
                    "asset_id": asset.id,
                    "physical_ref": asset.physical_ref,
                    "space_ids": list(asset.space_ids or []),
                    "sensitivity": asset.sensitivity,
                    "db_name": str(connection["db_name"] or db_name),
                    "table_name": table_name,
                    "alias": binding.get("alias") or ("t0" if binding["role"] == "FACT" else None),
                    "role": binding["role"],
                    "join_condition": binding.get("join_condition"),
                    "join_type": "LEFT",
                    "columns": asset_columns(asset),
                }
            )
        for binding in result:
            if not binding["alias"]:
                raise ValueError(f"Binding {binding['physical_ref']} must declare an alias")
            validate_ident(binding["alias"], "binding alias")
        fact_bindings = [binding for binding in result if binding["role"] == "FACT"]
        if len(fact_bindings) != 1:
            raise ValueError("exactly one FACT binding is required")
        return result

    @staticmethod
    @DB.connection_context()
    def add_version(tenant_id: str, metric_id_or_code: str, payload: dict, user_id: str | None = None) -> dict:
        """Compile, validate, and append a metric version; optionally publish it."""
        if not isinstance(payload, dict):
            raise ValueError("request body must be a JSON object")
        metric = DhMetricService._get_metric(tenant_id, metric_id_or_code)
        definition = payload.get("definition") or payload.get("definition_json")
        if not isinstance(definition, dict):
            raise ValueError("definition (object) is required")
        grain = str(payload.get("grain") or definition.get("grain") or "none").lower()
        if grain not in GRAINS:
            raise ValueError(f"grain must be one of {', '.join(GRAINS)}")
        definition = dict(definition)
        definition["grain"] = grain

        raw_bindings = payload.get("bindings")
        if not isinstance(raw_bindings, list) or not raw_bindings:
            raise ValueError("bindings (non-empty list) is required")

        version = metric.current_version or 0
        latest = DhMetricVersion.select(fn.MAX(DhMetricVersion.version)).where(DhMetricVersion.metric_id == metric.id).scalar()
        version = int(latest or 0) + 1

        compiled_rows = []
        for item in raw_bindings:
            if not isinstance(item, dict):
                raise ValueError("each binding must be an object")
            asset_id = str(item.get("asset_id") or "").strip()
            asset = DhAsset.get_or_none((DhAsset.tenant_id == tenant_id) & ((DhAsset.id == asset_id) | (DhAsset.physical_ref == asset_id)))
            if asset is None:
                raise ValueError(f"Binding asset not found: {asset_id}")
            role = str(item.get("role") or "FACT").upper()
            if role not in BINDING_ROLES:
                raise ValueError(f"binding role must be one of {', '.join(BINDING_ROLES)}")
            alias = str(item.get("alias") or "").strip()
            if alias:
                validate_ident(alias, "binding alias")
            compiled_rows.append(
                {
                    "asset_id": asset.id,
                    "role": role,
                    "alias": alias or None,
                    "join_condition": item.get("join_condition"),
                }
            )

        # Validate against the real column sets before writing anything.
        temp_bindings = []
        for row in compiled_rows:
            asset = get_asset_row(tenant_id, row["asset_id"])
            if not asset.connection_id or str(asset.source_type).upper() != "MYSQL":
                raise ValueError(f"Metric binding {asset.physical_ref} is not a queryable SQL asset")
            if "." not in str(asset.physical_ref):
                raise ValueError(f"Asset physical_ref must look like db.table: {asset.physical_ref}")
            db_name, table_name = str(asset.physical_ref).split(".", 1)
            connection = get_connection_for_asset(tenant_id, asset)
            temp_bindings.append(
                {
                    "asset_id": asset.id,
                    "physical_ref": asset.physical_ref,
                    "db_name": str(connection["db_name"] or db_name),
                    "table_name": table_name,
                    "alias": row["alias"] or ("t0" if row["role"] == "FACT" else None),
                    "role": row["role"],
                    "join_condition": row["join_condition"],
                    "columns": asset_columns(asset),
                }
            )
        for binding in temp_bindings:
            if not binding["alias"]:
                raise ValueError(f"Binding {binding['physical_ref']} must declare an alias")

        sql, params, output_columns = render_sql(temp_bindings, definition)

        version_id = get_uuid()
        DhMetricVersion.create(
            id=version_id,
            tenant_id=tenant_id,
            metric_id=metric.id,
            version=version,
            definition_json=definition,
            sql_template=sql,
            grain=grain,
            dimension_json=definition.get("dimensions") or [],
            status="DRAFT",
            validation_json={"ok": True, "columns": output_columns, "bound_at": now().isoformat()},
            note=(str(payload.get("note")).strip()[:255] or None) if payload.get("note") else None,
            created_by=user_id,
        )
        DhMetricBinding.delete().where((DhMetricBinding.metric_id == metric.id) & (DhMetricBinding.version == version)).execute()
        for row in compiled_rows:
            DhMetricBinding.create(
                id=get_uuid(),
                tenant_id=tenant_id,
                metric_id=metric.id,
                version=version,
                asset_id=row["asset_id"],
                role=row["role"],
                alias=row["alias"],
                join_condition=row["join_condition"],
                created_by=user_id,
            )
        DhMetric.update(update_time=int(now().timestamp() * 1000)).where(DhMetric.id == metric.id).execute()
        return {
            "metric_id": metric.id,
            "code": metric.code,
            "version": version,
            "sql": sql,
            "params": sorted(params.keys()),
            "output_columns": output_columns,
            "status": "DRAFT",
        }

    @staticmethod
    @DB.connection_context()
    def activate_version(tenant_id: str, metric_id_or_code: str, version: int | None = None, user_id: str | None = None) -> dict:
        metric = DhMetricService._get_metric(tenant_id, metric_id_or_code)
        if not version:
            # First publication: current_version is still 0, so publish the newest draft.
            version = metric.current_version or DhMetricVersion.select(fn.MAX(DhMetricVersion.version)).where(DhMetricVersion.metric_id == metric.id).scalar()
        version = int(version or 0)
        row = DhMetricVersion.get_or_none((DhMetricVersion.metric_id == metric.id) & (DhMetricVersion.version == version))
        if row is None:
            raise ValueError(f"Metric version not found: {metric.code} v{version}")
        if not (row.validation_json or {}).get("ok"):
            raise ValueError("metric version has not passed compilation validation")
        DhMetricVersion.update(status="ACTIVE").where((DhMetricVersion.metric_id == metric.id) & (DhMetricVersion.version == version)).execute()
        DhMetricVersion.update(status="RETIRED").where((DhMetricVersion.metric_id == metric.id) & (DhMetricVersion.version != version) & (DhMetricVersion.status == "ACTIVE")).execute()
        DhMetric.update(current_version=version, status="ACTIVE", update_time=int(now().timestamp() * 1000)).where(DhMetric.id == metric.id).execute()
        return {"metric_id": metric.id, "code": metric.code, "version": version, "status": "ACTIVE"}

    @staticmethod
    @DB.connection_context()
    def _plan(tenant_id: str, metric: DhMetric, version: int | None = None) -> tuple[dict, list[dict]]:
        version_row = None
        if version:
            version_row = DhMetricVersion.get_or_none((DhMetricVersion.metric_id == metric.id) & (DhMetricVersion.version == version))
        if version_row is None and metric.current_version:
            version_row = DhMetricVersion.get_or_none((DhMetricVersion.metric_id == metric.id) & (DhMetricVersion.version == metric.current_version))
        if version_row is None:
            version_row = DhMetricVersion.select().where(DhMetricVersion.metric_id == metric.id).order_by(DhMetricVersion.version.desc()).first()
        if version_row is None:
            raise ValueError(f"Metric {metric.code} has no definition yet")
        bindings = DhMetricService._bindings_for_version(tenant_id, metric.id, version_row.version)
        return version_row.to_dict(), bindings

    @staticmethod
    @DB.connection_context()
    def preview(tenant_id: str, metric_id_or_code: str, payload: dict | None = None, ctx: QueryContext | None = None) -> dict:
        """Render the SQL without executing it; the planner check is a LIMIT 0 run."""
        metric = DhMetricService._get_metric(tenant_id, metric_id_or_code)
        version_row, bindings = DhMetricService._plan(tenant_id, metric, (payload or {}).get("version"))
        definition = version_row["definition_json"]
        row_scope = []
        if ctx is not None and metric.row_level_condition:
            try:
                row_scope = resolve_row_scope(metric.row_level_condition, ctx)
            except ScopeUnavailable:
                row_scope = []
        sql, params, columns = render_sql(
            bindings,
            definition,
            filters=(payload or {}).get("filters"),
            dimensions=(payload or {}).get("dimensions"),
            start=(payload or {}).get("start"),
            end=(payload or {}).get("end"),
            limit=(payload or {}).get("limit"),
            row_scope=row_scope,
        )
        return {
            "metric": metric.code,
            "version": version_row["version"],
            "sql": sql,
            "params": sorted(params.keys()),
            "columns": columns,
            "row_level_condition": metric.row_level_condition or [],
            "row_scope": row_scope,
        }

    @staticmethod
    @DB.connection_context()
    def run(
        tenant_id: str,
        metric_id_or_code: str,
        payload: dict | None = None,
        ctx: QueryContext | None = None,
        enforce_scope: bool = True,
    ) -> dict:
        """Execute a published metric under the caller's spaces.

        Returns an empty result set (denied=True) rather than raising when the metric
        or one of its bound assets is outside the caller's spaces. Governance paths
        (reconciliation, the evaluation suite) pass enforce_scope=False: they run as
        the metric owner validating the definition, not as a user asking a question.
        """
        payload = payload or {}
        ctx = ctx or QueryContext(tenant_id=tenant_id)
        metric = DhMetricService._get_metric(tenant_id, metric_id_or_code)
        started = datetime.now()
        base = {"metric": {"code": metric.code, "name": metric.name, "unit": metric.unit}, "columns": [], "rows": [], "row_count": 0, "denied": False}

        if enforce_scope and not asset_visible(metric.space_ids, ctx.space_ids):
            log_query(ctx, "query_metric", metric.code, None, 0, denied=True, status="DENIED", error_message="metric not in caller spaces")
            base["denied"] = True
            base["reason"] = "denied by metric space scope"
            return base

        version_row, bindings = DhMetricService._plan(tenant_id, metric, payload.get("version"))
        base["metric"]["version"] = version_row["version"]
        hidden = [binding["physical_ref"] for binding in bindings if enforce_scope and not asset_visible(binding["space_ids"], ctx.space_ids)]
        if hidden:
            log_query(ctx, "query_metric", metric.code, None, 0, denied=True, status="DENIED", error_message=f"assets outside scope: {','.join(hidden)}")
            base["denied"] = True
            base["reason"] = "denied by asset space scope"
            return base

        # Row-level rules narrow the rows inside an allowed space. Governance paths
        # (reconcile, eval) run with enforce_scope=False and therefore skip them too.
        row_scope = []
        if enforce_scope and metric.row_level_condition:
            try:
                row_scope = resolve_row_scope(metric.row_level_condition, ctx)
            except ScopeUnavailable as ex:
                log_query(ctx, "query_metric", metric.code, None, 0, denied=True, status="DENIED", error_message=str(ex))
                base["denied"] = True
                base["reason"] = str(ex)
                return base

        connection_ids = {DhAsset.get(id=binding["asset_id"]).connection_id for binding in bindings}
        if len(connection_ids) != 1:
            raise ValueError("all bindings of a metric must share one SQL connection")
        connection = get_connection_for_asset(tenant_id, DhAsset.get(id=bindings[0]["asset_id"]))

        sql, params, columns = render_sql(
            bindings,
            version_row["definition_json"],
            filters=payload.get("filters"),
            dimensions=payload.get("dimensions"),
            start=payload.get("start"),
            end=payload.get("end"),
            limit=payload.get("limit"),
            row_scope=row_scope,
        )
        try:
            result = run_sql(connection, sql, params, max_rows=int(payload.get("limit") or DEFAULT_LIMIT))
        except Exception as ex:
            log_query(ctx, "query_metric", metric.code, sql, 0, status="ERROR", error_message=str(ex), latency_ms=int((datetime.now() - started).total_seconds() * 1000))
            raise
        base["basis"] = ", ".join(str(binding["physical_ref"]) for binding in bindings)
        base.update(
            {
                "columns": result["columns"],
                "rows": result["rows"],
                "row_count": result["row_count"],
                "truncated": result["truncated"],
                "sql": sql,
                "row_scope": row_scope,
                "latency_ms": result["latency_ms"],
                "trace_id": ctx.trace_id,
            }
        )
        log_query(ctx, "query_metric", metric.code, sql, result["row_count"], latency_ms=result["latency_ms"])
        return base

    @staticmethod
    @DB.connection_context()
    def reconcile(
        tenant_id: str,
        metric_id_or_code: str,
        payload: dict,
        user_id: str | None = None,
        ctx: QueryContext | None = None,
    ) -> dict:
        """Compare one month's computed value with the ERP report value."""
        payload = payload or {}
        metric = DhMetricService._get_metric(tenant_id, metric_id_or_code)
        period = str(payload.get("period") or "").strip()
        start, end = month_bounds(period)
        expected = decimal_or_none(payload.get("expected_value"))
        if expected is None:
            raise ValueError("expected_value is required")
        tolerance = int(payload.get("tolerance") or 0)

        result = DhMetricService.run(
            tenant_id,
            metric.code,
            {"start": start, "end": end, "limit": 1, "version": payload.get("version")},
            ctx or QueryContext(tenant_id=tenant_id, user_id=user_id),
            enforce_scope=False,
        )
        if result.get("denied"):
            raise ValueError("cannot reconcile: metric is outside the caller's space scope")
        actual = decimal_or_none(result["rows"][0][0]) if result.get("rows") else Decimal("0")
        diff = (actual - expected) if actual is not None else None
        passed = diff is not None and abs(diff) <= Decimal(tolerance)
        version = result["metric"].get("version") or metric.current_version

        existing = DhMetricReconcile.get_or_none(
            (DhMetricReconcile.tenant_id == tenant_id) & (DhMetricReconcile.metric_id == metric.id) & (DhMetricReconcile.version == version) & (DhMetricReconcile.period == period)
        )
        values = {
            "expected_value": str(expected),
            "actual_value": str(actual) if actual is not None else None,
            "diff": str(diff) if diff is not None else None,
            "tolerance": tolerance,
            "status": "PASS" if passed else "FAIL",
            "note": (str(payload.get("note")).strip()[:255] or None) if payload.get("note") else None,
        }
        if existing is None:
            from common.misc_utils import get_uuid

            DhMetricReconcile.create(id=get_uuid(), tenant_id=tenant_id, metric_id=metric.id, version=version, period=period, created_by=user_id, **values)
        else:
            DhMetricReconcile.update(**values).where(DhMetricReconcile.id == existing.id).execute()

        rows = list(DhMetricReconcile.select().where((DhMetricReconcile.metric_id == metric.id) & (DhMetricReconcile.version == version)).order_by(DhMetricReconcile.period.desc()).dicts())
        return {
            "metric": metric.code,
            "version": version,
            "period": period,
            "expected": str(expected),
            "actual": str(actual) if actual is not None else None,
            "diff": str(diff) if diff is not None else None,
            "passed": passed,
            "gate": DhMetricService.reconcile_gate(rows),
        }

    @staticmethod
    @DB.connection_context()
    def list_reconciliations(tenant_id: str, metric_id_or_code: str) -> dict:
        metric = DhMetricService._get_metric(tenant_id, metric_id_or_code)
        rows = list(DhMetricReconcile.select().where(DhMetricReconcile.metric_id == metric.id).order_by(DhMetricReconcile.period.desc()).dicts())
        return {"metric": metric.code, "items": rows, "gate": DhMetricService.reconcile_gate(rows)}
