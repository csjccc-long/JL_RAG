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
"""HTTP surface of the semantic and metric layers (P1).

Space scope is accepted from the JSON body first and from the query string second,
because the ERP passes it per request and the MCP tool passes it per call; a request
without any scope sees only unrestricted metrics (never another department's).
"""

import logging

from quart import request

from api.apps import current_user, login_required
from api.db.services.datahub_metric_service import DhMetricService, DhSemanticModelService
from api.db.services.datahub_query import QueryContext
from api.utils.api_utils import add_tenant_id_to_kwargs, get_error_argument_result, get_error_data_result, get_request_json, get_result


def _query_int(name: str, default: int, minimum: int = 1, maximum: int | None = None) -> int:
    raw = request.args.get(name)
    if raw in (None, ""):
        return default
    try:
        value = int(raw)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be an integer")
    if value < minimum:
        raise ValueError(f"{name} must be >= {minimum}")
    if maximum is not None and value > maximum:
        raise ValueError(f"{name} must be <= {maximum}")
    return value


def _query_str(name: str) -> str | None:
    value = request.args.get(name)
    return value.strip() if isinstance(value, str) and value.strip() else None


def _query_space_ids() -> list | None:
    raw = request.args.get("space_ids")
    if raw is None:
        return None
    return [item.strip() for item in raw.split(",") if item.strip()]


def _context(tenant_id: str, payload: dict | None = None) -> QueryContext:
    payload = payload or {}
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
        trace_id=str(payload.get("trace_id") or _query_str("trace_id") or "").strip() or None,
    )


@manager.route("/datahub/semantic_models", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_semantic_models(tenant_id):
    try:
        return get_result(data={"items": DhSemanticModelService.list_models(tenant_id, asset_id=_query_str("asset_id"))})
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/semantic_models", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_upsert_semantic_model(tenant_id):
    try:
        payload = await get_request_json()
        return get_result(data=DhSemanticModelService.upsert_model(tenant_id, payload, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/metrics", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_metrics(tenant_id):
    try:
        filters = {"q": _query_str("q"), "status": _query_str("status"), "domain": _query_str("domain"), "metric_type": _query_str("metric_type")}
        data = DhMetricService.list_metrics(
            tenant_id,
            filters,
            page=_query_int("page", 1),
            page_size=_query_int("page_size", 30, maximum=200),
            space_ids=_query_space_ids(),
        )
        return get_result(data=data)
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/metrics", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_create_metric(tenant_id):
    try:
        payload = await get_request_json()
        return get_result(data=DhMetricService.create_metric(tenant_id, payload, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/metrics/<metric_ref>", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_get_metric(tenant_id, metric_ref):
    try:
        return get_result(data=DhMetricService.get_metric(tenant_id, metric_ref))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/metrics/<metric_ref>", methods=["PATCH"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_update_metric(tenant_id, metric_ref):
    try:
        payload = await get_request_json()
        return get_result(data=DhMetricService.update_metric(tenant_id, metric_ref, payload, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/metrics/<metric_ref>/versions", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_add_metric_version(tenant_id, metric_ref):
    try:
        payload = await get_request_json()
        return get_result(data=DhMetricService.add_version(tenant_id, metric_ref, payload, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/metrics/<metric_ref>/versions/<int:version>/activate", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_activate_metric_version(tenant_id, metric_ref, version):
    try:
        return get_result(data=DhMetricService.activate_version(tenant_id, metric_ref, version, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/metrics/<metric_ref>/preview", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_preview_metric(tenant_id, metric_ref):
    try:
        payload = await get_request_json()
        return get_result(data=DhMetricService.preview(tenant_id, metric_ref, payload, _context(tenant_id, payload)))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/metrics/<metric_ref>/run", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_run_metric(tenant_id, metric_ref):
    try:
        payload = await get_request_json()
        ctx = _context(tenant_id, payload)
        return get_result(data=DhMetricService.run(tenant_id, metric_ref, payload, ctx))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/metrics/<metric_ref>/reconcile", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_reconcile_metric(tenant_id, metric_ref):
    try:
        payload = await get_request_json()
        ctx = _context(tenant_id, payload)
        return get_result(data=DhMetricService.reconcile(tenant_id, metric_ref, payload, user_id=current_user.id, ctx=ctx))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/metrics/<metric_ref>/reconciliations", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_reconciliations(tenant_id, metric_ref):
    try:
        return get_result(data=DhMetricService.list_reconciliations(tenant_id, metric_ref))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")
