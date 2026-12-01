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
"""HTTP surface of the agent data hub asset catalog.

Mounted automatically at /api/v1/datahub by the restful_apis auto-registration in
api/apps/__init__.py. Every handler is tenant scoped through the authenticated user
and returns the catalog payload an agent tool or the ERP console can consume.
"""

import logging

from quart import request

from api.apps import current_user, login_required
from api.db.services.datahub_service import DhAssetService, DhConnectionService, DhSpaceMapService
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


@manager.route("/datahub/assets/search", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_search_assets(tenant_id):
    try:
        keyword = _query_str("q") or _query_str("keyword")
        if not keyword:
            return get_error_argument_result("q is required")
        hits = DhAssetService.search_assets(
            tenant_id,
            keyword,
            asset_type=_query_str("asset_type"),
            limit=_query_int("limit", 20, maximum=100),
            space_ids=_query_space_ids(),
        )
        return get_result(data={"total": len(hits), "items": hits})
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/assets", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_assets(tenant_id):
    try:
        filters = {
            "q": _query_str("q") or _query_str("keyword"),
            "asset_type": _query_str("asset_type"),
            "source_type": _query_str("source_type"),
            "status": _query_str("status"),
            "domain": _query_str("domain"),
            "connection_id": _query_str("connection_id"),
            "space_ids": _query_space_ids(),
        }
        data = DhAssetService.list_assets(
            tenant_id,
            filters,
            page=_query_int("page", 1),
            page_size=_query_int("page_size", 30, maximum=200),
        )
        return get_result(data=data)
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/assets", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_create_asset(tenant_id):
    try:
        payload = await get_request_json()
        data = DhAssetService.create_asset(tenant_id, payload, user_id=current_user.id)
        return get_result(data=data)
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/assets/<asset_id>", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_get_asset(tenant_id, asset_id):
    try:
        return get_result(data=DhAssetService.get_asset(tenant_id, asset_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/assets/<asset_id>", methods=["PUT"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_update_asset(tenant_id, asset_id):
    try:
        payload = await get_request_json()
        data = DhAssetService.update_asset(tenant_id, asset_id, payload, user_id=current_user.id)
        return get_result(data=data)
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/assets/<asset_id>", methods=["DELETE"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_deprecate_asset(tenant_id, asset_id):
    try:
        return get_result(data=DhAssetService.deprecate_asset(tenant_id, asset_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/assets/<asset_id>/sync", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_sync_asset(tenant_id, asset_id):
    try:
        return get_result(data=DhAssetService.sync_asset(tenant_id, asset_id, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/connections", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_connections(tenant_id):
    try:
        connections = DhConnectionService.list_connections(tenant_id)
        return get_result(data={"total": len(connections), "items": connections})
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/connections", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_create_connection(tenant_id):
    try:
        payload = await get_request_json()
        data = DhConnectionService.create_connection(tenant_id, payload, user_id=current_user.id)
        return get_result(data=data)
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/connections/<connection_id>", methods=["DELETE"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_delete_connection(tenant_id, connection_id):
    try:
        return get_result(data=DhConnectionService.delete_connection(tenant_id, connection_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/connections/<connection_id>/test", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_test_connection(tenant_id, connection_id):
    try:
        return get_result(data=DhConnectionService.test_connection(tenant_id, connection_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/connections/<connection_id>/tables", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_discover_tables(tenant_id, connection_id):
    try:
        return get_result(data=DhConnectionService.discover_tables(tenant_id, connection_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/connections/<connection_id>/import", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_import_tables(tenant_id, connection_id):
    try:
        payload = await get_request_json()
        data = DhConnectionService.import_tables(tenant_id, connection_id, payload or {}, user_id=current_user.id)
        return get_result(data=data)
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/backfill/knowledgebases", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_backfill_knowledgebases(tenant_id):
    try:
        data = DhAssetService.backfill_knowledgebases(tenant_id=tenant_id, limit=_query_int("limit", 0, minimum=0) or None)
        return get_result(data=data)
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/spaces", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_list_spaces(tenant_id):
    try:
        return get_result(data={"items": DhSpaceMapService.list_spaces(tenant_id)})
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/spaces", methods=["POST"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_upsert_space(tenant_id):
    try:
        payload = await get_request_json()
        return get_result(data=DhSpaceMapService.upsert_space(tenant_id, payload or {}, user_id=current_user.id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/spaces/<space_id>", methods=["DELETE"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_delete_space(tenant_id, space_id):
    try:
        return get_result(data=DhSpaceMapService.delete_space(tenant_id, space_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")


@manager.route("/datahub/stats", methods=["GET"])  # noqa: F821
@login_required
@add_tenant_id_to_kwargs
async def datahub_stats(tenant_id):
    try:
        return get_result(data=DhAssetService.stats(tenant_id))
    except ValueError as e:
        return get_error_argument_result(str(e))
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message="Internal server error")
