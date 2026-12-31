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


import asyncio
from collections import defaultdict
from datetime import datetime, timedelta, timezone
import logging

import aiohttp
from quart import request
from api.apps import current_user, login_required
from langfuse import Langfuse
from langfuse.api.core.api_error import ApiError

from api.db.db_models import DB
from api.db.services.langfuse_service import TenantLangfuseService
from api.utils.api_utils import get_error_data_result, get_json_result, get_request_json, server_error_response, validate_request


def _api_error_message(api_err: ApiError) -> str:
    """Return Langfuse's own error text without the SDK headers/status dump."""
    body = getattr(api_err, "body", None)
    if isinstance(body, dict) and body.get("message"):
        return str(body["message"])
    return str(api_err).splitlines()[0]


@manager.route("/langfuse/api-key", methods=["POST", "PUT"])  # noqa: F821
@login_required
@validate_request("secret_key", "public_key", "host")
async def set_api_key():
    req = await get_request_json()
    secret_key = req.get("secret_key", "")
    public_key = req.get("public_key", "")
    host = req.get("host", "")
    if not all([secret_key, public_key, host]):
        return get_error_data_result(message="Missing required fields")

    current_user_id = current_user.id
    langfuse_keys = dict(
        tenant_id=current_user_id,
        secret_key=secret_key,
        public_key=public_key,
        host=host,
    )

    langfuse = Langfuse(public_key=langfuse_keys["public_key"], secret_key=langfuse_keys["secret_key"], host=langfuse_keys["host"])
    # A rejected Langfuse credential is a data error, not an app session error:
    # the SDK raises ApiError with status 401, and server_error_response() maps any
    # "401" to UNAUTHORIZED, which logs the user out instead of reporting the failure.
    try:
        if not langfuse.auth_check():
            return get_error_data_result(message="Invalid Langfuse keys")
    except ApiError as api_err:
        return get_error_data_result(message=f"Invalid Langfuse keys: {_api_error_message(api_err)}")
    except Exception as e:
        return server_error_response(e)

    langfuse_entry = TenantLangfuseService.filter_by_tenant(tenant_id=current_user_id)
    with DB.atomic():
        try:
            if not langfuse_entry:
                TenantLangfuseService.save(**langfuse_keys)
            else:
                TenantLangfuseService.update_by_tenant(tenant_id=current_user_id, langfuse_keys=langfuse_keys)
            return get_json_result(data=langfuse_keys)
        except Exception as e:
            return server_error_response(e)


@manager.route("/langfuse/api-key", methods=["GET"])  # noqa: F821
@login_required
@validate_request()
def get_api_key():
    current_user_id = current_user.id
    langfuse_entry = TenantLangfuseService.filter_by_tenant_with_info(tenant_id=current_user_id)
    if not langfuse_entry:
        return get_json_result(message="Have not record any Langfuse keys.")

    langfuse = Langfuse(public_key=langfuse_entry["public_key"], secret_key=langfuse_entry["secret_key"], host=langfuse_entry["host"])
    try:
        if not langfuse.auth_check():
            return get_error_data_result(message="Invalid Langfuse keys loaded")
    except ApiError as api_err:
        return get_json_result(message=f"Error from Langfuse: {_api_error_message(api_err)}")
    except Exception as e:
        return server_error_response(e)

    langfuse_entry["project_id"] = langfuse.api.projects.get().dict()["data"][0]["id"]
    langfuse_entry["project_name"] = langfuse.api.projects.get().dict()["data"][0]["name"]

    return get_json_result(data=langfuse_entry)


@manager.route("/langfuse/api-key", methods=["DELETE"])  # noqa: F821
@login_required
@validate_request()
def delete_api_key():
    current_user_id = current_user.id
    langfuse_entry = TenantLangfuseService.filter_by_tenant(tenant_id=current_user_id)
    if not langfuse_entry:
        return get_json_result(message="Have not record any Langfuse keys.")

    with DB.atomic():
        try:
            TenantLangfuseService.delete_model(langfuse_entry)
            return get_json_result(data=True)
        except Exception as e:
            return server_error_response(e)


async def _langfuse_public_get(entry: dict, path: str, params: dict | None = None):
    """使用当前租户配置的 Langfuse 凭据异步代理请求 Langfuse Public REST API。"""
    host = str(entry.get("host") or "https://cloud.langfuse.com").rstrip("/")
    url = f"{host}/api/public{path}"
    auth = aiohttp.BasicAuth(str(entry.get("public_key") or ""), str(entry.get("secret_key") or ""))
    timeout = aiohttp.ClientTimeout(total=20)
    clean_params = {k: v for k, v in (params or {}).items() if v is not None and v != ""}
    async with aiohttp.ClientSession(trust_env=True, timeout=timeout, auth=auth) as session:
        async with session.get(url, params=clean_params) as resp:
            text = await resp.text()
            if resp.status >= 400:
                try:
                    import json

                    payload = json.loads(text)
                    msg = payload.get("message") or payload.get("error") or text[:240]
                except Exception:
                    msg = text[:240] or f"HTTP {resp.status}"
                raise RuntimeError(f"Langfuse API {resp.status}: {msg}")
            return await resp.json()


def _safe_float(val, default: float = 0.0) -> float:
    try:
        return float(val) if val is not None else default
    except (TypeError, ValueError):
        return default


def _safe_int(val, default: int = 0) -> int:
    try:
        return int(val) if val is not None else default
    except (TypeError, ValueError):
        return default


def _extract_usage(obs: dict) -> tuple[int, int, int, float]:
    """兼容 Langfuse v2/v3 Observation 中的 usage / usageDetails 与 cost 字段。"""
    usage = obs.get("usage") or obs.get("usageDetails") or {}
    if not isinstance(usage, dict):
        usage = {}
    prompt = _safe_int(
        usage.get("input")
        or usage.get("promptTokens")
        or usage.get("inputTokens")
        or obs.get("promptTokens")
        or obs.get("inputTokens")
    )
    completion = _safe_int(
        usage.get("output")
        or usage.get("completionTokens")
        or usage.get("outputTokens")
        or obs.get("completionTokens")
        or obs.get("outputTokens")
    )
    total = _safe_int(
        usage.get("total")
        or usage.get("totalTokens")
        or obs.get("totalTokens")
    ) or (prompt + completion)
    cost = _safe_float(
        obs.get("calculatedTotalCost")
        or obs.get("totalCost")
        or (obs.get("costDetails") or {}).get("total")
        if isinstance(obs.get("costDetails"), dict)
        else obs.get("calculatedTotalCost") or obs.get("totalCost")
    )
    return prompt, completion, total, cost


@manager.route("/langfuse/overview", methods=["GET"])  # noqa: F821
@login_required
async def get_langfuse_overview():
    """汇总当前租户 Langfuse 项目的真实 Traces / Observations / Scores 与模型消耗。"""
    entry = TenantLangfuseService.filter_by_tenant_with_info(tenant_id=current_user.id)
    if not entry:
        return get_json_result(data={"configured": False})

    days = max(1, min(90, _safe_int(request.args.get("days"), 7)))
    limit = max(10, min(100, _safe_int(request.args.get("limit"), 50)))
    since_iso = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")

    try:
        projects_res, traces_res, obs_res, scores_res = await asyncio.gather(
            _langfuse_public_get(entry, "/projects"),
            _langfuse_public_get(entry, "/traces", {"limit": limit, "page": 1, "fromTimestamp": since_iso}),
            _langfuse_public_get(entry, "/observations", {"limit": limit, "page": 1, "fromStartTime": since_iso}),
            _langfuse_public_get(entry, "/scores", {"limit": 50, "page": 1, "fromTimestamp": since_iso}),
            return_exceptions=True,
        )
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message=f"连接 Langfuse 失败: {e}")

    # 若全部核心请求失败则直接把第一个错误返回给前端，便于排查网络或密钥问题
    if isinstance(traces_res, Exception):
        return get_error_data_result(message=str(traces_res))

    project_info = {"id": "", "name": "", "host": str(entry.get("host") or "").rstrip("/")}
    if not isinstance(projects_res, Exception) and isinstance(projects_res, dict):
        plist = projects_res.get("data") or []
        if plist:
            project_info["id"] = str(plist[0].get("id") or "")
            project_info["name"] = str(plist[0].get("name") or "")

    traces = traces_res.get("data") or []
    traces_meta = traces_res.get("meta") or {}
    observations = [] if isinstance(obs_res, Exception) else (obs_res.get("data") or [])
    scores = [] if isinstance(scores_res, Exception) else (scores_res.get("data") or [])

    total_traces = _safe_int(traces_meta.get("totalItems"), len(traces))
    total_tokens = 0
    prompt_tokens = 0
    completion_tokens = 0
    total_cost = 0.0
    latencies: list[float] = []
    error_count = 0

    daily_map: dict[str, dict] = defaultdict(lambda: {"date": "", "traces": 0, "tokens": 0, "cost": 0.0})
    model_map: dict[str, dict] = defaultdict(lambda: {"model": "", "calls": 0, "tokens": 0, "cost": 0.0})

    for tr in traces:
        lat = tr.get("latency")
        if lat is not None:
            latencies.append(_safe_float(lat) * 1000.0)
        ts = str(tr.get("timestamp") or "")
        day = ts[:10] if len(ts) >= 10 else "未知"
        daily_map[day]["date"] = day
        daily_map[day]["traces"] += 1
        tr_cost = _safe_float(tr.get("totalCost"))
        if tr_cost > 0:
            daily_map[day]["cost"] += tr_cost

    for ob in observations:
        p_tok, c_tok, t_tok, ob_cost = _extract_usage(ob)
        prompt_tokens += p_tok
        completion_tokens += c_tok
        total_tokens += t_tok
        total_cost += ob_cost
        if str(ob.get("level") or "").upper() == "ERROR":
            error_count += 1
        st = str(ob.get("startTime") or "")
        day = st[:10] if len(st) >= 10 else "未知"
        if day != "未知":
            daily_map[day]["date"] = day
            daily_map[day]["tokens"] += t_tok
            if ob_cost > 0 and daily_map[day]["cost"] == 0:
                daily_map[day]["cost"] += ob_cost
        model_name = str(ob.get("model") or "").strip()
        if model_name:
            model_map[model_name]["model"] = model_name
            model_map[model_name]["calls"] += 1
            model_map[model_name]["tokens"] += t_tok
            model_map[model_name]["cost"] += ob_cost

    if total_cost == 0.0:
        total_cost = sum(_safe_float(tr.get("totalCost")) for tr in traces)

    numeric_scores = [_safe_float(sc.get("value")) for sc in scores if isinstance(sc.get("value"), (int, float))]
    avg_score = round(sum(numeric_scores) / len(numeric_scores), 4) if numeric_scores else None
    avg_latency_ms = round(sum(latencies) / len(latencies), 1) if latencies else 0.0

    daily_trend = sorted(
        (
            {
                "date": v["date"],
                "traces": v["traces"],
                "tokens": v["tokens"],
                "cost": round(v["cost"], 6),
            }
            for v in daily_map.values()
            if v["date"]
        ),
        key=lambda x: x["date"],
    )

    model_breakdown = sorted(
        (
            {
                "model": v["model"],
                "calls": v["calls"],
                "tokens": v["tokens"],
                "cost": round(v["cost"], 6),
            }
            for v in model_map.values()
        ),
        key=lambda x: (x["tokens"], x["calls"]),
        reverse=True,
    )[:10]

    recent_traces = []
    for tr in traces[:30]:
        recent_traces.append(
            {
                "id": tr.get("id"),
                "name": tr.get("name") or "(未命名 Trace)",
                "timestamp": tr.get("timestamp"),
                "user_id": tr.get("userId"),
                "session_id": tr.get("sessionId"),
                "tags": tr.get("tags") or [],
                "latency_ms": round(_safe_float(tr.get("latency")) * 1000.0, 1) if tr.get("latency") is not None else None,
                "total_cost": round(_safe_float(tr.get("totalCost")), 6),
                "observation_count": len(tr.get("observations") or []),
                "input_preview": str(tr.get("input") or "")[:180],
                "output_preview": str(tr.get("output") or "")[:180],
            }
        )

    recent_scores = [
        {
            "id": sc.get("id"),
            "trace_id": sc.get("traceId"),
            "name": sc.get("name"),
            "value": sc.get("value"),
            "string_value": sc.get("stringValue"),
            "comment": sc.get("comment") or "",
            "timestamp": sc.get("timestamp"),
        }
        for sc in scores[:20]
    ]

    return get_json_result(
        data={
            "configured": True,
            "days": days,
            "project": project_info,
            "kpis": {
                "total_traces": total_traces,
                "total_observations": len(observations),
                "total_tokens": total_tokens,
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "total_cost": round(total_cost, 6),
                "avg_latency_ms": avg_latency_ms,
                "avg_score": avg_score,
                "error_count": error_count,
            },
            "daily_trend": daily_trend,
            "model_breakdown": model_breakdown,
            "recent_traces": recent_traces,
            "recent_scores": recent_scores,
        }
    )


@manager.route("/langfuse/traces", methods=["GET"])  # noqa: F821
@login_required
async def list_langfuse_traces():
    """分页查询当前租户 Langfuse 项目的 Traces。"""
    entry = TenantLangfuseService.filter_by_tenant_with_info(tenant_id=current_user.id)
    if not entry:
        return get_json_result(data={"configured": False, "items": [], "meta": {}})

    page = max(1, _safe_int(request.args.get("page"), 1))
    limit = max(1, min(50, _safe_int(request.args.get("limit"), 20)))
    params = {
        "page": page,
        "limit": limit,
        "name": request.args.get("name") or None,
        "userId": request.args.get("userId") or None,
        "tags": request.args.get("tags") or None,
    }
    try:
        res = await _langfuse_public_get(entry, "/traces", params)
    except Exception as e:
        return get_error_data_result(message=str(e))

    items = [
        {
            "id": tr.get("id"),
            "name": tr.get("name") or "(未命名 Trace)",
            "timestamp": tr.get("timestamp"),
            "user_id": tr.get("userId"),
            "session_id": tr.get("sessionId"),
            "tags": tr.get("tags") or [],
            "latency_ms": round(_safe_float(tr.get("latency")) * 1000.0, 1) if tr.get("latency") is not None else None,
            "total_cost": round(_safe_float(tr.get("totalCost")), 6),
            "observation_count": len(tr.get("observations") or []),
            "input_preview": str(tr.get("input") or "")[:180],
            "output_preview": str(tr.get("output") or "")[:180],
        }
        for tr in (res.get("data") or [])
    ]
    return get_json_result(data={"configured": True, "items": items, "meta": res.get("meta") or {}})


@manager.route("/langfuse/traces/<trace_id>", methods=["GET"])  # noqa: F821
@login_required
async def get_langfuse_trace_detail(trace_id):
    """获取单条 Langfuse Trace 完整详情与 Observations 瀑布流。"""
    entry = TenantLangfuseService.filter_by_tenant_with_info(tenant_id=current_user.id)
    if not entry:
        return get_error_data_result(message="尚未配置 Langfuse")

    try:
        tr = await _langfuse_public_get(entry, f"/traces/{trace_id}")
    except Exception as e:
        return get_error_data_result(message=str(e))

    raw_obs = tr.get("observations") or []
    observations = []
    for ob in raw_obs:
        if not isinstance(ob, dict):
            continue
        p_tok, c_tok, t_tok, ob_cost = _extract_usage(ob)
        observations.append(
            {
                "id": ob.get("id"),
                "parent_observation_id": ob.get("parentObservationId"),
                "type": ob.get("type") or "SPAN",
                "name": ob.get("name") or "(未命名节点)",
                "model": ob.get("model") or "",
                "level": ob.get("level") or "DEFAULT",
                "status_message": ob.get("statusMessage") or "",
                "start_time": ob.get("startTime"),
                "end_time": ob.get("endTime"),
                "latency_ms": round(_safe_float(ob.get("latency")) * 1000.0, 1) if ob.get("latency") is not None else None,
                "prompt_tokens": p_tok,
                "completion_tokens": c_tok,
                "total_tokens": t_tok,
                "cost": round(ob_cost, 6),
                "input": ob.get("input"),
                "output": ob.get("output"),
                "metadata": ob.get("metadata"),
            }
        )
    observations.sort(key=lambda x: str(x.get("start_time") or ""))

    return get_json_result(
        data={
            "id": tr.get("id"),
            "name": tr.get("name") or "(未命名 Trace)",
            "timestamp": tr.get("timestamp"),
            "user_id": tr.get("userId"),
            "session_id": tr.get("sessionId"),
            "tags": tr.get("tags") or [],
            "latency_ms": round(_safe_float(tr.get("latency")) * 1000.0, 1) if tr.get("latency") is not None else None,
            "total_cost": round(_safe_float(tr.get("totalCost")), 6),
            "input": tr.get("input"),
            "output": tr.get("output"),
            "metadata": tr.get("metadata"),
            "scores": tr.get("scores") or [],
            "observations": observations,
        }
    )
