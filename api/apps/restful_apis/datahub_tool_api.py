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
"""Agent tool surface of the data hub (P2).

One registry, one dispatcher, one schema document. The MCP server reads the
registry from GET /datahub/tools, so a new tool becomes visible to an agent by
being added here - no MCP code change, no agent prompt change.

Every call binds a trace_id (from the caller, or generated when absent) and writes
dh_query_log, which is what makes "who used this asset" and the cost report real
rather than aspirational.
"""

import logging
import uuid

from quart import request

from api.apps import current_user, login_required
from api.db.services.datahub_governance import DhGovernanceService, DhLineageService
from api.db.services.datahub_metric_service import DhMetricService
from api.db.services.datahub_query import TOOLS, QueryContext, log_query
from api.db.services.datahub_service import DhAssetService
from api.utils.api_utils import add_tenant_id_to_kwargs, get_error_argument_result, get_error_data_result, get_request_json, get_result

TOOL_REGISTRY = [
    {
        "name": "search_asset",
        "description": "Find ERP tables and knowledge bases by keyword. Returns the physical reference, columns, and sensitivity so a follow-up query or retrieval can be planned.",
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Keyword matched against asset name, physical reference, description, and column names."},
                "asset_type": {"type": "string", "enum": ["TABLE", "VIEW", "DOCSET", "API"], "description": "Optional asset type filter."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 20},
            },
            "required": ["query"],
        },
    },
    {
        "name": "query_metric",
        "description": "Run one governed metric (for example receivable_turnover_days) over a date range and optional dimensions. The SQL is compiled from the metric definition, so the number always matches the published definition.",
        "input_schema": {
            "type": "object",
            "properties": {
                "metric": {"type": "string", "description": "Metric code, for example order_fulfillment_rate."},
                "start": {"type": "string", "description": "Inclusive start date, YYYY-MM-DD."},
                "end": {"type": "string", "description": "Exclusive end date, YYYY-MM-DD."},
                "dimensions": {
                    "type": "array",
                    "description": "Group-by dimensions, each {field: alias.column}.",
                    "items": {"type": "object"},
                },
                "filters": {
                    "type": "array",
                    "description": "Row filters applied before aggregation, each {field: alias.column, op: one of = != > >= < <= in not in between like, value: any}.",
                    "items": {"type": "object"},
                },
                "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 100},
            },
            "required": ["metric"],
        },
    },
    {
        "name": "get_lineage",
        "description": "Answer where a metric, table, or document comes from and who uses it: upstream assets, derived metrics, tools that queried it, and quality status.",
        "input_schema": {
            "type": "object",
            "properties": {
                "ref": {"type": "string", "description": "Metric code, asset physical reference (erp.orders), asset id, or column reference (erp.orders#amount)."},
                "depth": {"type": "integer", "minimum": 1, "maximum": 6, "default": 3},
            },
            "required": ["ref"],
        },
    },
    {
        "name": "list_assets",
        "description": "Browse the asset catalog with filters and pagination. Use it when the user asks what data is available rather than searching for one table.",
        "input_schema": {
            "type": "object",
            "properties": {
                "q": {"type": "string"},
                "asset_type": {"type": "string", "enum": ["TABLE", "VIEW", "DOCSET", "API"]},
                "source_type": {"type": "string", "enum": ["MYSQL", "KNOWLEDGEBASE"]},
                "status": {"type": "string", "enum": ["ACTIVE", "DEPRECATED"]},
                "domain": {"type": "string"},
                "page": {"type": "integer", "minimum": 1, "default": 1},
                "page_size": {"type": "integer", "minimum": 1, "maximum": 200, "default": 30},
            },
        },
    },
    {
        "name": "profile_asset",
        "description": "Sample one asset: row count, column null ratios, and data freshness. Use it before trusting a number or after a schema change.",
        "input_schema": {
            "type": "object",
            "properties": {"asset_id": {"type": "string", "description": "Asset id returned by search_asset or list_assets."}},
            "required": ["asset_id"],
        },
    },
]

_TOOL_NAMES = tuple(tool["name"] for tool in TOOL_REGISTRY)


def _query_str(name: str) -> str | None:
    value = request.args.get(name)
    return value.strip() if isinstance(value, str) and value.strip() else None


def _query_space_ids() -> list | None:
    raw = request.args.get("space_ids")
    if raw is None:
        return None
    return [item.strip() for item in raw.split(",") if item.strip()]


def _context(tenant_id: str, payload: dict) -> QueryContext:
    space_ids = payload.get("space_ids")
    if space_ids is None:
        space_ids = _query_space_ids()
    elif isinstance(space_ids, str):
        space_ids = space_ids.split(",")
    return QueryContext(
        tenant_id=tenant_id,
        user_id=str(payload.get("user_id") or current_user.id),
        dept_id=(str(payload.get("dept_id")).strip() or None) if payload.get("dept_id") else _query_str("dept_id"),
        space_ids=[str(item).strip() for item in (space_ids or []) if str(item).strip()],
        trace_id=str(payload.get("trace_id") or _query_str("trace_id") or "").strip()[:64] or uuid.uuid4().hex,
        question=str(payload.get("question") or _query_str("question") or "").strip()[:2000] or None,
    )


def _dispatch(tool: str, tenant_id: str, payload: dict, ctx: QueryContext) -> dict:
    if tool == "search_asset":
        keyword = str(payload.get("query") or payload.get("q") or payload.get("keyword") or "").strip()
        if not keyword:
            raise ValueError("query is required")
        hits = DhAssetService.search_assets(
            tenant_id,
            keyword,
            asset_type=payload.get("asset_type"),
            limit=int(payload.get("limit") or 20),
            space_ids=ctx.space_ids,
        )
        return {"items": hits, "total": len(hits)}

    if tool == "list_assets":
        filters = {field: payload.get(field) for field in ("q", "asset_type", "source_type", "status", "domain", "connection_id")}
        filters["space_ids"] = ctx.space_ids
        return DhAssetService.list_assets(
            tenant_id,
            filters,
            page=int(payload.get("page") or 1),
            page_size=int(payload.get("page_size") or 30),
        )

    if tool == "query_metric":
        metric = str(payload.get("metric") or payload.get("metric_code") or "").strip()
        if not metric:
            raise ValueError("metric is required")
        return DhMetricService.run(tenant_id, metric, payload, ctx)

    if tool == "get_lineage":
        ref = str(payload.get("ref") or "").strip()
        if not ref:
            raise ValueError("ref is required")
        return DhLineageService.lineage_of(tenant_id, ref, depth=int(payload.get("depth") or 3))

    if tool == "profile_asset":
        asset_id = str(payload.get("asset_id") or "").strip()
        if not asset_id:
            raise ValueError("asset_id is required")
        return DhGovernanceService.profile_asset(tenant_id, asset_id, payload, ctx)

    raise ValueError(f"Unknown tool: {tool}; available tools are {', '.join(_TOOL_NAMES)}")


def _audit(ctx: QueryContext | None, tool: str, payload: dict, result: dict | None, status: str = "OK", error_message: str | None = None):
    """query_metric and profile_asset audit themselves (they know row_count and the denial reason)."""
    if ctx is None or tool in ("query_metric", "profile_asset"):
        return
    row_count = int(result.get("row_count") or 0) if isinstance(result, dict) else 0
    log_query(
        ctx,
        tool,
        target=payload.get("ref") or payload.get("query") or payload.get("q") or payload.get("asset_id"),
        row_count=row_count,
        status=status,
        error_message=error_message,
    )


@manager.route("/datahub/tools", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_tools(tenant_id):
    return get_result(data={"items": TOOL_REGISTRY, "names": list(_TOOL_NAMES), "audited_tools": list(TOOLS)})


@manager.route("/datahub/tools/<tool_name>", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_call_tool(tenant_id, tool_name):
    if tool_name not in _TOOL_NAMES:
        return get_error_argument_result(f"Unknown tool: {tool_name}; available tools are {', '.join(_TOOL_NAMES)}")
    payload = {}
    ctx = None
    try:
        payload = await get_request_json()
        if not isinstance(payload, dict):
            raise ValueError("request body must be a JSON object")
        ctx = _context(tenant_id, payload)
        result = _dispatch(tool_name, tenant_id, payload, ctx)
        _audit(ctx, tool_name, payload, result)
        return get_result(data={"tool": tool_name, "trace_id": ctx.trace_id, "result": result})
    except ValueError as e:
        _audit(ctx, tool_name, payload, None, status="ERROR", error_message=str(e))
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        _audit(ctx, tool_name, payload, None, status="ERROR", error_message=str(e))
        return get_error_data_result(message="Internal server error")
