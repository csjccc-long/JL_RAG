#
#  Copyright 2025 The InfiniFlow Authors. All Rights Reserved.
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

import json
import logging
import time
from numbers import Real

from quart import Response, request
from api.db.services.dialog_service import async_ask
from api.apps import current_user, login_required

from api.constants import DATASET_NAME_LIMIT
from api.db.db_models import DB
from api.db.services import duplicate_name
from api.db.services.knowledgebase_service import KnowledgebaseService
from api.db.services.search_service import SearchService
from api.db.services.user_service import TenantService, UserTenantService
from common.misc_utils import get_uuid
from common.constants import RetCode, StatusEnum
from api.utils.api_utils import get_data_error_result, get_json_result, get_request_json, server_error_response, validate_request
from api.utils.pagination_utils import DEFAULT_PAGE, DEFAULT_PAGE_SIZE, validate_rest_api_ids, validate_rest_api_page, validate_rest_api_page_size


def _full_text_weight(vector_similarity_weight):
    if isinstance(vector_similarity_weight, Real):
        return 1 - vector_similarity_weight
    return None


@manager.route("/searches", methods=["POST"])  # noqa: F821
@login_required
@validate_request("name")
async def create():
    req = await get_request_json()
    search_name = req["name"]
    description = req.get("description", "")
    if not isinstance(search_name, str):
        return get_data_error_result(message="Search name must be string.")
    if search_name.strip() == "":
        return get_data_error_result(message="Search name can't be empty.")
    if len(search_name.encode("utf-8")) > 255:
        return get_data_error_result(message=f"Search name length is {len(search_name)} which is large than 255.")
    e, _ = TenantService.get_by_id(current_user.id)
    if not e:
        return get_data_error_result(message="Authorized identity.")

    search_name = search_name.strip()
    search_name = duplicate_name(SearchService.query, name=search_name, tenant_id=current_user.id, status=StatusEnum.VALID.value)

    req["id"] = get_uuid()
    req["name"] = search_name
    req["description"] = description
    req["tenant_id"] = current_user.id
    req["created_by"] = current_user.id
    with DB.atomic():
        try:
            if not SearchService.save(**req):
                return get_data_error_result()
            return get_json_result(data={"search_id": req["id"]})
        except Exception as e:
            return server_error_response(e)


@manager.route("/searches", methods=["GET"])  # noqa: F821
@login_required
def list_searches():
    keywords = request.args.get("keywords", "")
    page_number = validate_rest_api_page(request.args.get("page", DEFAULT_PAGE))
    items_per_page = validate_rest_api_page_size(request.args.get("page_size", DEFAULT_PAGE_SIZE))
    orderby = request.args.get("orderby", "create_time")
    desc = request.args.get("desc", "true").lower() != "false"
    owner_ids = request.args.getlist("owner_ids")

    try:
        validate_rest_api_ids(owner_ids, "owner_ids")
    except ValueError as e:
        return get_json_result(code=RetCode.ARGUMENT_ERROR, message=str(e))

    try:
        if not owner_ids:
            tenants = []
            search_apps, total = SearchService.get_by_tenant_ids(tenants, current_user.id, page_number, items_per_page, orderby, desc, keywords)
        else:
            search_apps, total = SearchService.get_by_tenant_ids(owner_ids, current_user.id, 0, 0, orderby, desc, keywords)
            search_apps = [s for s in search_apps if s["tenant_id"] in owner_ids]
            total = len(search_apps)
            if page_number and items_per_page:
                search_apps = search_apps[(page_number - 1) * items_per_page : page_number * items_per_page]
        return get_json_result(data={"search_apps": search_apps, "total": total})
    except Exception as e:
        return server_error_response(e)


@manager.route("/searches/<search_id>", methods=["GET"])  # noqa: F821
@login_required
def detail(search_id):
    try:
        tenants = UserTenantService.query(user_id=current_user.id)
        for tenant in tenants:
            if SearchService.query(tenant_id=tenant.tenant_id, id=search_id):
                break
        else:
            return get_json_result(data=False, message="Has no permission for this operation.", code=RetCode.OPERATING_ERROR)

        search = SearchService.get_detail(search_id)
        if not search:
            return get_data_error_result(message="Can't find this Search App!")
        return get_json_result(data=search)
    except Exception as e:
        return server_error_response(e)


@manager.route("/searches/<search_id>", methods=["PUT"])  # noqa: F821
@login_required
@validate_request("name", "search_config")
async def update(search_id):
    req = await get_request_json()
    if not isinstance(req["name"], str):
        return get_data_error_result(message="Search name must be string.")
    if req["name"].strip() == "":
        return get_data_error_result(message="Search name can't be empty.")
    if len(req["name"].encode("utf-8")) > DATASET_NAME_LIMIT:
        return get_data_error_result(message=f"Search name length is {len(req['name'])} which is large than {DATASET_NAME_LIMIT}")
    req["name"] = req["name"].strip()

    e, _ = TenantService.get_by_id(current_user.id)
    if not e:
        return get_data_error_result(message="Authorized identity.")

    if not SearchService.accessible4deletion(search_id, current_user.id):
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)

    try:
        search_app = SearchService.query(tenant_id=current_user.id, id=search_id)[0]
        if not search_app:
            return get_json_result(data=False, message=f"Cannot find search {search_id}", code=RetCode.DATA_ERROR)

        if req["name"].lower() != search_app.name.lower() and len(SearchService.query(name=req["name"], tenant_id=current_user.id, status=StatusEnum.VALID.value)) >= 1:
            return get_data_error_result(message="Duplicated search name.")

        current_config = search_app.search_config or {}
        new_config = req["search_config"]
        if not isinstance(new_config, dict):
            return get_data_error_result(message="search_config must be a JSON object")
        req["search_config"] = {**current_config, **new_config}
        logging.debug(
            "Search update weight: search_id=%s user_id=%s incoming_vector_similarity_weight=%s stored_vector_similarity_weight=%s stored_full_text_weight=%s",
            search_id,
            current_user.id,
            new_config.get("vector_similarity_weight"),
            req["search_config"].get("vector_similarity_weight"),
            _full_text_weight(req["search_config"].get("vector_similarity_weight", 0.3)),
        )

        for field in ("search_id", "tenant_id", "created_by", "update_time", "id"):
            req.pop(field, None)

        updated = SearchService.update_by_id(search_id, req)
        if not updated:
            return get_data_error_result(message="Failed to update search")

        e, updated_search = SearchService.get_by_id(search_id)
        if not e:
            return get_data_error_result(message="Failed to fetch updated search")

        return get_json_result(data=updated_search.to_dict())

    except Exception as e:
        return server_error_response(e)


@manager.route("/searches/<search_id>", methods=["DELETE"])  # noqa: F821
@login_required
def delete_search(search_id):
    if not SearchService.accessible4deletion(search_id, current_user.id):
        return get_json_result(data=False, message="no authorization", code=RetCode.AUTHENTICATION_ERROR)

    try:
        if not SearchService.delete_by_id(search_id):
            return get_data_error_result(message=f"Failed to delete search App {search_id}")
        return get_json_result(data=True)
    except Exception as e:
        return server_error_response(e)


@manager.route("/searches/<search_id>/completion", methods=["POST"])  # noqa: F821
@manager.route("/searches/<search_id>/completions", methods=["POST"])  # noqa: F821
@login_required
@validate_request("question")
async def completion(search_id):
    if not SearchService.accessible4deletion(search_id, current_user.id):
        return get_json_result(
            data=False,
            message="no authorization",
            code=RetCode.AUTHENTICATION_ERROR,
        )

    req = await get_request_json()
    uid = current_user.id
    search_app = SearchService.get_detail(search_id)
    if not search_app:
        return get_data_error_result(message=f"Cannot find search {search_id}")

    search_config = search_app.get("search_config", {})
    logging.debug(
        "Search completion loaded weight: search_id=%s user_id=%s stored_vector_similarity_weight=%s stored_full_text_weight=%s",
        search_id,
        uid,
        search_config.get("vector_similarity_weight", 0.3),
        _full_text_weight(search_config.get("vector_similarity_weight", 0.3)),
    )
    kb_ids = search_config.get("kb_ids") or req.get("kb_ids") or []
    if not kb_ids:
        return get_data_error_result(message="`kb_ids` is required.")

    # check if the kb_ids is accessible for this user
    for kb_id in kb_ids:
        if not KnowledgebaseService.accessible(kb_id=kb_id, user_id=uid):
            return get_data_error_result(message=f"You don't own the dataset {kb_id}")

    async def stream():
        nonlocal req, uid, kb_ids, search_config
        try:
            async for ans in async_ask(req["question"], kb_ids, uid, search_config=search_config, search_id=search_id):
                yield "data:" + json.dumps({"code": 0, "message": "", "data": ans}, ensure_ascii=False) + "\n\n"
        except Exception as ex:
            yield (
                "data:"
                + json.dumps(
                    {"code": 500, "message": str(ex), "data": {"answer": "**ERROR**: " + str(ex), "reference": []}},
                    ensure_ascii=False,
                )
                + "\n\n"
            )
        yield "data:" + json.dumps({"code": 0, "message": "", "data": True}, ensure_ascii=False) + "\n\n"

    resp = Response(stream(), mimetype="text/event-stream")
    resp.headers.add_header("Cache-control", "no-cache")
    resp.headers.add_header("Connection", "keep-alive")
    resp.headers.add_header("X-Accel-Buffering", "no")
    resp.headers.add_header("Content-Type", "text/event-stream; charset=utf-8")
    return resp


_SEARCH_HISTORY_TABLE_READY = False


def _ensure_search_history_table():
    global _SEARCH_HISTORY_TABLE_READY
    if _SEARCH_HISTORY_TABLE_READY:
        return
    DB.execute_sql(
        """
        CREATE TABLE IF NOT EXISTS search_history (
            id VARCHAR(32) PRIMARY KEY,
            search_id VARCHAR(32) NOT NULL,
            user_id VARCHAR(32) NOT NULL,
            query TEXT NOT NULL,
            summary_answer LONGTEXT NULL,
            total_chunks INT DEFAULT 0,
            summary_enabled TINYINT(1) DEFAULT 0,
            create_time BIGINT NOT NULL,
            update_time BIGINT NOT NULL,
            INDEX idx_sh_search_user_time (search_id, user_id, update_time)
        )
        """
    )
    _SEARCH_HISTORY_TABLE_READY = True


def _has_search_permission(search_id: str, user_id: str) -> bool:
    tenants = UserTenantService.query(user_id=user_id)
    for tenant in tenants:
        if SearchService.query(tenant_id=tenant.tenant_id, id=search_id):
            return True
    return False


@manager.route("/searches/<search_id>/history", methods=["GET"])  # noqa: F821
@login_required
def list_search_history(search_id):
    try:
        if not _has_search_permission(search_id, current_user.id):
            return get_json_result(data=[], message="Has no permission for this operation.", code=RetCode.OPERATING_ERROR)
        _ensure_search_history_table()
        limit = min(max(int(request.args.get("limit", 60)), 1), 200)
        cursor = DB.execute_sql(
            """
            SELECT id, search_id, query, summary_answer, total_chunks, summary_enabled, create_time, update_time
            FROM search_history
            WHERE search_id = %s AND user_id = %s
            ORDER BY update_time DESC
            LIMIT %s
            """,
            (search_id, current_user.id, limit),
        )
        rows = cursor.fetchall() or []
        records = [
            {
                "id": row[0],
                "search_id": row[1],
                "query": row[2] or "",
                "summary_answer": row[3] or "",
                "total_chunks": int(row[4] or 0),
                "summary_enabled": bool(row[5]),
                "create_time": int(row[6] or 0),
                "update_time": int(row[7] or 0),
            }
            for row in rows
        ]
        return get_json_result(data={"records": records, "total": len(records)})
    except Exception as e:
        return server_error_response(e)


@manager.route("/searches/<search_id>/history", methods=["POST"])  # noqa: F821
@login_required
async def save_search_history(search_id):
    try:
        if not _has_search_permission(search_id, current_user.id):
            return get_json_result(data=False, message="Has no permission for this operation.", code=RetCode.OPERATING_ERROR)
        _ensure_search_history_table()
        req = await get_request_json()
        query = (req.get("query") or "").strip()
        if not query:
            return get_data_error_result(message="Query cannot be empty.")

        record_id = (req.get("id") or "").strip()
        summary_answer = req.get("summary_answer")
        if isinstance(summary_answer, str) and len(summary_answer) > 8000:
            summary_answer = summary_answer[:8000]
        total_chunks = int(req.get("total_chunks") or 0)
        summary_enabled = 1 if req.get("summary_enabled") else 0
        now_ms = int(time.time() * 1000)

        with DB.atomic():
            if record_id:
                cur = DB.execute_sql(
                    """
                    SELECT id, create_time FROM search_history
                    WHERE id = %s AND search_id = %s AND user_id = %s
                    """,
                    (record_id, search_id, current_user.id),
                )
                existing = cur.fetchone()
                if existing:
                    DB.execute_sql(
                        """
                        UPDATE search_history
                        SET query = %s,
                            summary_answer = COALESCE(%s, summary_answer),
                            total_chunks = %s,
                            summary_enabled = %s,
                            update_time = %s
                        WHERE id = %s AND search_id = %s AND user_id = %s
                        """,
                        (query, summary_answer, total_chunks, summary_enabled, now_ms, record_id, search_id, current_user.id),
                    )
                    return get_json_result(
                        data={
                            "id": record_id,
                            "search_id": search_id,
                            "query": query,
                            "summary_answer": summary_answer or "",
                            "total_chunks": total_chunks,
                            "summary_enabled": bool(summary_enabled),
                            "create_time": int(existing[1] or now_ms),
                            "update_time": now_ms,
                        }
                    )

            # 若同搜索实例下已存在完全相同的查询词，直接更新并置顶，避免左侧列表被重复词刷屏
            cur = DB.execute_sql(
                """
                SELECT id, create_time, summary_answer, total_chunks, summary_enabled
                FROM search_history
                WHERE search_id = %s AND user_id = %s AND query = %s
                ORDER BY update_time DESC
                LIMIT 1
                """,
                (search_id, current_user.id, query),
            )
            dup = cur.fetchone()
            if dup:
                dup_id = dup[0]
                merged_summary = summary_answer if summary_answer is not None else (dup[2] or "")
                merged_chunks = total_chunks if "total_chunks" in req else int(dup[3] or 0)
                merged_enabled = summary_enabled if "summary_enabled" in req else int(dup[4] or 0)
                DB.execute_sql(
                    """
                    UPDATE search_history
                    SET summary_answer = %s,
                        total_chunks = %s,
                        summary_enabled = %s,
                        update_time = %s
                    WHERE id = %s
                    """,
                    (merged_summary, merged_chunks, merged_enabled, now_ms, dup_id),
                )
                return get_json_result(
                    data={
                        "id": dup_id,
                        "search_id": search_id,
                        "query": query,
                        "summary_answer": merged_summary,
                        "total_chunks": merged_chunks,
                        "summary_enabled": bool(merged_enabled),
                        "create_time": int(dup[1] or now_ms),
                        "update_time": now_ms,
                    }
                )

            new_id = get_uuid()
            DB.execute_sql(
                """
                INSERT INTO search_history
                    (id, search_id, user_id, query, summary_answer, total_chunks, summary_enabled, create_time, update_time)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (new_id, search_id, current_user.id, query, summary_answer or "", total_chunks, summary_enabled, now_ms, now_ms),
            )
            return get_json_result(
                data={
                    "id": new_id,
                    "search_id": search_id,
                    "query": query,
                    "summary_answer": summary_answer or "",
                    "total_chunks": total_chunks,
                    "summary_enabled": bool(summary_enabled),
                    "create_time": now_ms,
                    "update_time": now_ms,
                }
            )
    except Exception as e:
        return server_error_response(e)


@manager.route("/searches/<search_id>/history", methods=["DELETE"])  # noqa: F821
@login_required
def delete_search_history(search_id):
    try:
        if not _has_search_permission(search_id, current_user.id):
            return get_json_result(data=False, message="Has no permission for this operation.", code=RetCode.OPERATING_ERROR)
        _ensure_search_history_table()
        record_id = (request.args.get("record_id") or "").strip()
        clear_all = (request.args.get("clear_all") or "").lower() == "true"

        with DB.atomic():
            if clear_all:
                DB.execute_sql(
                    "DELETE FROM search_history WHERE search_id = %s AND user_id = %s",
                    (search_id, current_user.id),
                )
            elif record_id:
                DB.execute_sql(
                    "DELETE FROM search_history WHERE id = %s AND search_id = %s AND user_id = %s",
                    (record_id, search_id, current_user.id),
                )
            else:
                return get_data_error_result(message="record_id or clear_all=true is required.")
        return get_json_result(data=True)
    except Exception as e:
        return server_error_response(e)
