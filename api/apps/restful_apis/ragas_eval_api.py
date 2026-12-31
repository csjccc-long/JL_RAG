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
"""DataHub automated RAGAS evaluation REST endpoints."""

import logging

from api.apps import login_required
from api.apps.services import ragas_eval_service
from api.utils.api_utils import (
    add_tenant_id_to_kwargs,
    get_error_argument_result,
    get_error_data_result,
    get_request_json,
    get_result,
)


@manager.route("/datahub/ragas/benchmarks", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_ragas_benchmarks(tenant_id):
    try:
        return get_result(data=ragas_eval_service.list_benchmarks(tenant_id))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message=str(e))


@manager.route("/datahub/ragas/runs", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_ragas_list_runs(tenant_id):
    try:
        return get_result(data={"items": ragas_eval_service.list_eval_runs(tenant_id)})
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message=str(e))


@manager.route("/datahub/ragas/runs", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_ragas_start_run(tenant_id):
    try:
        body = await get_request_json() or {}
        run = ragas_eval_service.start_eval_run(
            tenant_id,
            mode=str(body.get("mode") or "benchmark"),
            benchmark_id=str(body.get("benchmark_id") or "rgb_zh_refine"),
            sample_count=int(body.get("sample_count") or 5),
            noise_ratio=float(body.get("noise_ratio") if body.get("noise_ratio") is not None else 0.5),
            top_k=int(body.get("top_k") or 4),
            dataset_id=str(body.get("dataset_id") or ""),
        )
        return get_result(data=run)
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message=str(e))


@manager.route("/datahub/ragas/runs/<run_id>", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_ragas_get_run(tenant_id, run_id):
    try:
        run = ragas_eval_service.get_eval_run(tenant_id, run_id)
        if not run:
            return get_error_data_result(message=f"Evaluation run '{run_id}' not found")
        return get_result(data=run)
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message=str(e))


@manager.route("/datahub/ragas/runs/<run_id>", methods=["DELETE"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_ragas_delete_run(tenant_id, run_id):
    try:
        ok = ragas_eval_service.delete_eval_run(tenant_id, run_id)
        if not ok:
            return get_error_data_result(message=f"Evaluation run '{run_id}' not found")
        return get_result(data={"deleted": run_id})
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message=str(e))
