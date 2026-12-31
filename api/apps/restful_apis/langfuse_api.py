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


class _LangfuseHttpError(RuntimeError):
    def __init__(self, status: int, message: str):
        super().__init__(f"Langfuse API {status}: {message}")
        self.status = status
        self.raw_message = message


async def _langfuse_public_get(entry: dict, path: str, params: dict | None = None):
    """使用当前租户配置的 Langfuse 凭据异步代理请求 Langfuse Public REST API。"""
    host = str(entry.get("host") or "https://cloud.langfuse.com").rstrip("/")
    url = f"{host}/api/public{path}"
    auth = aiohttp.BasicAuth(str(entry.get("public_key") or ""), str(entry.get("secret_key") or ""))
    timeout = aiohttp.ClientTimeout(total=25)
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
                raise _LangfuseHttpError(resp.status, str(msg))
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


def _parse_iso_ms(ts: str | None) -> float | None:
    if not ts:
        return None
    try:
        s = str(ts).replace("Z", "+00:00")
        return datetime.fromisoformat(s).timestamp() * 1000.0
    except Exception:
        return None


def _extract_usage(obs: dict) -> tuple[int, int, int, float]:
    """兼容 Langfuse v2/v3/v4 Observation 中的 usage / usageDetails / costDetails 字段。"""
    usage = obs.get("usageDetails") or obs.get("usage") or {}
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

    cost_details = obs.get("costDetails")
    cost = _safe_float(
        obs.get("totalCost")
        or obs.get("calculatedTotalCost")
        or (cost_details.get("total") if isinstance(cost_details, dict) else None)
    )
    return prompt, completion, total, cost


def _extract_latency_ms(obs: dict) -> float | None:
    if obs.get("latency") is not None:
        return round(_safe_float(obs.get("latency")) * 1000.0, 1)
    st = _parse_iso_ms(obs.get("startTime"))
    et = _parse_iso_ms(obs.get("endTime"))
    if st is not None and et is not None and et >= st:
        return round(et - st, 1)
    return None


def _normalize_observation(ob: dict) -> dict:
    p_tok, c_tok, t_tok, ob_cost = _extract_usage(ob)
    return {
        "id": ob.get("id"),
        "trace_id": ob.get("traceId") or ob.get("id"),
        "parent_observation_id": ob.get("parentObservationId"),
        "type": ob.get("type") or "SPAN",
        "name": ob.get("name") or "(未命名节点)",
        "model": ob.get("providedModelName") or ob.get("model") or "",
        "level": ob.get("level") or "DEFAULT",
        "status_message": ob.get("statusMessage") or "",
        "start_time": ob.get("startTime"),
        "end_time": ob.get("endTime"),
        "latency_ms": _extract_latency_ms(ob),
        "prompt_tokens": p_tok,
        "completion_tokens": c_tok,
        "total_tokens": t_tok,
        "cost": round(ob_cost, 6),
        "input": ob.get("input"),
        "output": ob.get("output"),
        "metadata": ob.get("metadata"),
    }


def _aggregate_traces_from_observations(observations: list[dict]) -> list[dict]:
    """将 Langfuse v4 /v2/observations 按 traceId 聚合成 Trace 摘要列表。"""
    grouped: dict[str, list[dict]] = defaultdict(list)
    for ob in observations:
        tid = str(ob.get("traceId") or ob.get("id") or "")
        if tid:
            grouped[tid].append(ob)

    summaries: list[dict] = []
    for tid, obs_list in grouped.items():
        obs_list.sort(key=lambda x: str(x.get("startTime") or ""))
        root = next((o for o in obs_list if not o.get("parentObservationId")), obs_list[0])
        starts = [ms for ms in (_parse_iso_ms(o.get("startTime")) for o in obs_list) if ms is not None]
        ends = [ms for ms in (_parse_iso_ms(o.get("endTime")) for o in obs_list) if ms is not None]

        if starts and ends and max(ends) >= min(starts):
            latency_ms: float | None = round(max(ends) - min(starts), 1)
        else:
            root_lat = _extract_latency_ms(root)
            latency_ms = root_lat

        total_cost = 0.0
        models: list[str] = []
        tags: list[str] = []
        for o in obs_list:
            _, _, _, c = _extract_usage(o)
            total_cost += c
            m = str(o.get("providedModelName") or o.get("model") or "").strip()
            if m and m not in models:
                models.append(m)
            for tg in (o.get("tags") or []):
                if tg not in tags:
                    tags.append(str(tg))

        summaries.append(
            {
                "id": tid,
                "name": root.get("name") or "(未命名 Trace)",
                "timestamp": root.get("startTime") or obs_list[0].get("startTime"),
                "user_id": root.get("userId"),
                "session_id": root.get("sessionId"),
                "tags": tags or models[:3],
                "latency_ms": latency_ms,
                "total_cost": round(total_cost, 6),
                "observation_count": len(obs_list),
                "input_preview": str(root.get("input") or "")[:180],
                "output_preview": str(root.get("output") or "")[:180],
            }
        )

    summaries.sort(key=lambda x: str(x.get("timestamp") or ""), reverse=True)
    return summaries


async def _fetch_observations_v4_or_v3(
    entry: dict,
    *,
    from_iso: str | None = None,
    to_iso: str | None = None,
    limit: int = 100,
    trace_id: str | None = None,
    fields: str = "core,basic,usage",
) -> list[dict]:
    """优先请求 Langfuse v4 /v2/observations；仅当旧版自建实例报 404 时回退 /observations。"""
    v4_params = {
        "fields": fields,
        "limit": limit,
        "fromStartTime": from_iso,
        "toStartTime": to_iso,
        "traceId": trace_id,
    }
    try:
        res = await _langfuse_public_get(entry, "/v2/observations", v4_params)
        return res.get("data") or []
    except _LangfuseHttpError as err:
        if err.status != 404:
            raise
        v3_params = {
            "limit": min(limit, 100),
            "page": 1,
            "fromStartTime": from_iso,
            "toStartTime": to_iso,
            "traceId": trace_id,
        }
        res = await _langfuse_public_get(entry, "/observations", v3_params)
        return res.get("data") or []


@manager.route("/langfuse/overview", methods=["GET"])  # noqa: F821
@login_required
async def get_langfuse_overview():
    """汇总当前租户 Langfuse 项目的真实 Traces / Observations / Scores 与模型消耗（适配 v4 API）。"""
    entry = TenantLangfuseService.filter_by_tenant_with_info(tenant_id=current_user.id)
    if not entry:
        return get_json_result(data={"configured": False})

    days = max(1, min(90, _safe_int(request.args.get("days"), 7)))
    limit = max(20, min(100, _safe_int(request.args.get("limit"), 100)))
    now_utc = datetime.now(timezone.utc)
    since_iso = (now_utc - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    to_iso = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")

    try:
        projects_res, obs_res, scores_res = await asyncio.gather(
            _langfuse_public_get(entry, "/projects"),
            _fetch_observations_v4_or_v3(
                entry,
                from_iso=since_iso,
                to_iso=to_iso,
                limit=limit,
                fields="core,basic,usage",
            ),
            _langfuse_public_get(
                entry,
                "/v2/scores",
                {"limit": 50, "fromTimestamp": since_iso, "toTimestamp": to_iso},
            ),
            return_exceptions=True,
        )
    except Exception as e:
        logging.exception(e)
        return get_error_data_result(message=f"连接 Langfuse 失败: {e}")

    if isinstance(obs_res, Exception):
        return get_error_data_result(message=str(obs_res))

    project_info = {"id": "", "name": "", "host": str(entry.get("host") or "").rstrip("/")}
    if not isinstance(projects_res, Exception) and isinstance(projects_res, dict):
        plist = projects_res.get("data") or []
        if plist:
            project_info["id"] = str(plist[0].get("id") or "")
            project_info["name"] = str(plist[0].get("name") or "")

    observations: list[dict] = obs_res if isinstance(obs_res, list) else []
    scores = [] if isinstance(scores_res, Exception) else (scores_res.get("data") or [])
    recent_traces = _aggregate_traces_from_observations(observations)

    total_tokens = 0
    prompt_tokens = 0
    completion_tokens = 0
    total_cost = 0.0
    error_count = 0

    daily_map: dict[str, dict] = defaultdict(lambda: {"date": "", "traces": 0, "tokens": 0, "cost": 0.0})
    model_map: dict[str, dict] = defaultdict(lambda: {"model": "", "calls": 0, "tokens": 0, "cost": 0.0})

    for tr in recent_traces:
        ts = str(tr.get("timestamp") or "")
        day = ts[:10] if len(ts) >= 10 else ""
        if day:
            daily_map[day]["date"] = day
            daily_map[day]["traces"] += 1

    for ob in observations:
        p_tok, c_tok, t_tok, ob_cost = _extract_usage(ob)
        prompt_tokens += p_tok
        completion_tokens += c_tok
        total_tokens += t_tok
        total_cost += ob_cost
        if str(ob.get("level") or "").upper() == "ERROR":
            error_count += 1
        st = str(ob.get("startTime") or "")
        day = st[:10] if len(st) >= 10 else ""
        if day:
            daily_map[day]["date"] = day
            daily_map[day]["tokens"] += t_tok
            daily_map[day]["cost"] += ob_cost
        model_name = str(ob.get("providedModelName") or ob.get("model") or "").strip()
        if model_name:
            model_map[model_name]["model"] = model_name
            model_map[model_name]["calls"] += 1
            model_map[model_name]["tokens"] += t_tok
            model_map[model_name]["cost"] += ob_cost

    latencies = [tr["latency_ms"] for tr in recent_traces if tr.get("latency_ms") is not None]
    avg_latency_ms = round(sum(latencies) / len(latencies), 1) if latencies else 0.0
    numeric_scores = [_safe_float(sc.get("value")) for sc in scores if isinstance(sc.get("value"), (int, float))]
    avg_score = round(sum(numeric_scores) / len(numeric_scores), 4) if numeric_scores else None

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
                "total_traces": len(recent_traces),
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
            "recent_traces": recent_traces[:40],
            "recent_scores": recent_scores,
        }
    )


@manager.route("/langfuse/traces", methods=["GET"])  # noqa: F821
@login_required
async def list_langfuse_traces():
    """查询当前租户 Langfuse 项目的 Traces（基于 v4 /v2/observations 聚合）。"""
    entry = TenantLangfuseService.filter_by_tenant_with_info(tenant_id=current_user.id)
    if not entry:
        return get_json_result(data={"configured": False, "items": [], "meta": {}})

    days = max(1, min(90, _safe_int(request.args.get("days"), 7)))
    limit = max(1, min(100, _safe_int(request.args.get("limit"), 50)))
    name_filter = str(request.args.get("name") or "").strip().lower()
    now_utc = datetime.now(timezone.utc)
    since_iso = (now_utc - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    to_iso = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")

    try:
        observations = await _fetch_observations_v4_or_v3(
            entry,
            from_iso=since_iso,
            to_iso=to_iso,
            limit=limit,
            fields="core,basic,usage",
        )
    except Exception as e:
        return get_error_data_result(message=str(e))

    items = _aggregate_traces_from_observations(observations)
    if name_filter:
        items = [it for it in items if name_filter in str(it.get("name") or "").lower()]

    return get_json_result(data={"configured": True, "items": items, "meta": {"totalItems": len(items)}})


@manager.route("/langfuse/traces/<trace_id>", methods=["GET"])  # noqa: F821
@login_required
async def get_langfuse_trace_detail(trace_id):
    """获取单条 Langfuse Trace 完整详情与 Observations 瀑布流（适配 v4 /v2/observations）。"""
    entry = TenantLangfuseService.filter_by_tenant_with_info(tenant_id=current_user.id)
    if not entry:
        return get_error_data_result(message="尚未配置 Langfuse")

    try:
        raw_obs = await _fetch_observations_v4_or_v3(
            entry,
            trace_id=trace_id,
            limit=100,
            fields="core,basic,usage,io,metadata",
        )
    except Exception as e:
        return get_error_data_result(message=str(e))

    observations = [_normalize_observation(ob) for ob in raw_obs if isinstance(ob, dict)]
    observations.sort(key=lambda x: str(x.get("start_time") or ""))

    root = next((o for o in observations if not o.get("parent_observation_id")), observations[0] if observations else None)
    starts = [ms for ms in (_parse_iso_ms(o.get("start_time")) for o in observations) if ms is not None]
    ends = [ms for ms in (_parse_iso_ms(o.get("end_time")) for o in observations) if ms is not None]
    total_latency_ms = round(max(ends) - min(starts), 1) if (starts and ends and max(ends) >= min(starts)) else (root.get("latency_ms") if root else None)
    total_cost = round(sum(_safe_float(o.get("cost")) for o in observations), 6)

    return get_json_result(
        data={
            "id": trace_id,
            "name": (root.get("name") if root else None) or "(未命名 Trace)",
            "timestamp": root.get("start_time") if root else "",
            "user_id": None,
            "session_id": None,
            "tags": [],
            "latency_ms": total_latency_ms,
            "total_cost": total_cost,
            "input": root.get("input") if root else None,
            "output": root.get("output") if root else None,
            "metadata": root.get("metadata") if root else None,
            "scores": [],
            "observations": observations,
        }
    )
