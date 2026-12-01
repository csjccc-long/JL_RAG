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
"""HTTP surface of lineage, quality, evaluation, and cost (P3).

These endpoints answer "where does this number come from and who uses it" without
touching the business database directly: lineage is read from dh_lineage_edge,
quality and evaluation results are read from their own result tables, and cost is
aggregated from dh_query_log.
"""

import logging
import os

from quart import request

from api.apps import current_user, login_required
from api.db.services.datahub_governance import DhGovernanceService, DhLineageService
from api.db.services.datahub_jobs import DhJobService
from api.db.services.datahub_lineage_parse import SourceLineageParser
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


@manager.route("/datahub/quality/rules", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_quality_rules(tenant_id):
    try:
        return get_result(data={"items": DhGovernanceService.list_rules(tenant_id, asset_id=_query_str("asset_id"))})
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/quality/rules", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_create_quality_rule(tenant_id):
    try:
        payload = await get_request_json()
        return get_result(data=DhGovernanceService.create_rule(tenant_id, payload, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/quality/rules/<rule_id>", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_get_quality_rule(tenant_id, rule_id):
    try:
        return get_result(data=DhGovernanceService.get_rule(tenant_id, rule_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/quality/rules/<rule_id>", methods=["DELETE"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_delete_quality_rule(tenant_id, rule_id):
    try:
        return get_result(data=DhGovernanceService.delete_rule(tenant_id, rule_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/quality/rules/run", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_run_quality_rules(tenant_id):
    try:
        payload = await get_request_json()
        ctx = _context(tenant_id, payload)
        rule_ids = payload.get("rule_ids")
        if isinstance(rule_ids, str):
            rule_ids = [item.strip() for item in rule_ids.split(",") if item.strip()]
        return get_result(
            data=DhGovernanceService.run_rules(
                tenant_id,
                asset_id=payload.get("asset_id") or _query_str("asset_id"),
                rule_ids=rule_ids,
                ctx=ctx,
            )
        )
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/quality/results", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_quality_results(tenant_id):
    try:
        return get_result(data={"items": DhGovernanceService.list_results(tenant_id, asset_id=_query_str("asset_id"), limit=_query_int("limit", 100, maximum=500))})
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/quality/summary", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_quality_summary(tenant_id):
    try:
        asset_id = _query_str("asset_id")
        if not asset_id:
            return get_error_argument_result("asset_id is required")
        return get_result(data={"items": DhGovernanceService.quality_summary(tenant_id, asset_id)})
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/quality/coverage", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_quality_coverage(tenant_id):
    try:
        return get_result(data=DhGovernanceService.coverage(tenant_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/quality/rules/autogen", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_autogen_quality_rules(tenant_id):
    try:
        payload = await get_request_json()
        return get_result(
            data=DhGovernanceService.autogen_rules(
                tenant_id,
                asset_id=payload.get("asset_id") or _query_str("asset_id"),
                apply=bool(payload.get("apply")),
                user_id=current_user.id,
            )
        )
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/assets/<asset_id>/profile", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_profile_asset(tenant_id, asset_id):
    try:
        payload = await get_request_json()
        ctx = _context(tenant_id, payload)
        return get_result(data=DhGovernanceService.profile_asset(tenant_id, asset_id, payload, ctx))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/assets/<asset_id>/stat", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_get_asset_stat(tenant_id, asset_id):
    try:
        return get_result(data=DhGovernanceService.get_stat(tenant_id, asset_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/lineage", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_get_lineage(tenant_id):
    try:
        ref = _query_str("ref")
        if not ref:
            return get_error_argument_result("ref is required")
        return get_result(data=DhLineageService.lineage_of(tenant_id, ref, depth=_query_int("depth", 3, maximum=6)))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/lineage/rebuild", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_rebuild_lineage(tenant_id):
    try:
        return get_result(data=DhLineageService.rebuild_metric_edges(tenant_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/lineage/usage", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_record_usage(tenant_id):
    try:
        payload = await get_request_json()
        return get_result(data=DhLineageService.record_usage_edges(tenant_id, days=int(payload.get("days") or 30)))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/lineage/parse", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_parse_lineage(tenant_id):
    try:
        payload = await get_request_json()
        root = str(payload.get("root") or os.environ.get("DH_SOURCE_ROOT") or "/data/erp-src")
        if not os.path.isdir(root):
            return get_error_argument_result(f"source root not found: {root}")
        return get_result(
            data=SourceLineageParser.run(
                tenant_id,
                root,
                database=str(payload.get("database") or "ry-vue"),
                apply=bool(payload.get("apply", True)),
            )
        )
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/eval/cases", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_eval_cases(tenant_id):
    try:
        return get_result(data={"items": DhGovernanceService.list_cases(tenant_id, status=_query_str("status"))})
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/eval/cases", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_create_eval_case(tenant_id):
    try:
        payload = await get_request_json()
        return get_result(data=DhGovernanceService.create_case(tenant_id, payload, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/eval/cases/seed", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_seed_eval_cases(tenant_id):
    try:
        return get_result(data=DhGovernanceService.seed_cases(tenant_id, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/eval/cases/from_logs", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_eval_cases_from_logs(tenant_id):
    try:
        payload = await get_request_json()
        return get_result(data=DhGovernanceService.cases_from_logs(tenant_id, limit=payload.get("limit") or 20, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/eval/cases/bulk_status", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_bulk_eval_case_status(tenant_id):
    try:
        payload = await get_request_json()
        return get_result(
            data=DhGovernanceService.set_cases_status(
                tenant_id,
                payload.get("status"),
                case_ids=payload.get("case_ids") or [],
                from_status=payload.get("from_status"),
            )
        )
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")

@manager.route("/datahub/eval/cases/<case_id>/status", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_eval_case_status(tenant_id, case_id):
    try:
        payload = await get_request_json()
        return get_result(data=DhGovernanceService.set_case_status(tenant_id, case_id, payload.get("status")))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/eval/run", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_run_eval(tenant_id):
    try:
        payload = await get_request_json()
        ctx = _context(tenant_id, payload)
        case_id = payload.get("case_id") or _query_str("case_id")
        if case_id:
            return get_result(data=DhGovernanceService.run_case(tenant_id, case_id, ctx=ctx))
        return get_result(data=DhGovernanceService.run_suite(tenant_id, ctx=ctx))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/eval/runs", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_eval_runs(tenant_id):
    try:
        return get_result(data={"items": DhGovernanceService.list_eval_runs(tenant_id, limit=_query_int("limit", 50, maximum=500))})
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/jobs", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_jobs(tenant_id):
    try:
        return get_result(data={"items": DhJobService.list_runs(tenant_id, job=_query_str("job"), limit=_query_int("limit", 30, maximum=200))})
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/jobs/run", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_run_job(tenant_id):
    try:
        payload = await get_request_json()
        job = str(payload.get("job") or "all").strip().lower()
        return get_result(data=DhJobService.run(tenant_id, job, user_id=current_user.id, limit=payload.get("limit")))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/costs", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_cost_report(tenant_id):
    try:
        return get_result(data=DhGovernanceService.cost_report(tenant_id, days=_query_int("days", 30, maximum=365)))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")
