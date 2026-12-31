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
"""RAGAS-aligned automated RAG evaluation service for DataHub.

Uses the current tenant's configured Chat / Embedding / Rerank models directly,
supports both built-in authoritative Chinese benchmarks (AAAI 2024 RGB-ZH &
AI Papers ZH) and end-to-end evaluation against any tenant Knowledgebase.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx
from openai import AsyncOpenAI, RateLimitError

from api.db.db_models import Knowledgebase, Tenant, TenantLLM
from api.db.joint_services.tenant_model_service import resolve_model_config
from api.db.services.knowledgebase_service import KnowledgebaseService
from api.db.services.llm_service import LLMBundle
from common import settings
from common.constants import LLMType

_logger = logging.getLogger(__name__)

_PROJECT_ROOT = Path(__file__).resolve().parents[3]
_BENCHMARKS_ROOT = _PROJECT_ROOT / "conf" / "eval_benchmarks"
_STORE_PATH = _PROJECT_ROOT / "logs" / "ragas_eval_runs.json"
_STORE_LOCK = threading.Lock()
_RUNNING_TASKS: dict[str, asyncio.Task] = {}
_DELETED_RUN_IDS: set[str] = set()

BENCHMARK_CATALOG: list[dict[str, Any]] = [
    {
        "id": "rgb_zh_refine",
        "name": "RGB 中文基准 · 噪声鲁棒性 (zh_refine)",
        "source": "中科院计算所 · AAAI 2024",
        "category": "noise_robustness",
        "file": "rgb_zh/zh_refine.json",
        "format": "jsonl_rgb",
        "description": "权威中文 RAG 噪声鲁棒性评测集（300 题），每题自带正例证据与干扰噪声片段，支持自定义噪声比例压测抗干扰能力。",
    },
    {
        "id": "rgb_zh_int",
        "name": "RGB 中文基准 · 多文档信息整合 (zh_int)",
        "source": "中科院计算所 · AAAI 2024",
        "category": "information_integration",
        "file": "rgb_zh/zh_int.json",
        "format": "jsonl_rgb",
        "description": "权威中文多跳信息整合评测集（100 题），考察模型跨多个检索片段综合推理得出完整答案的能力。",
    },
    {
        "id": "rgb_zh_fact",
        "name": "RGB 中文基准 · 反事实与幻觉检测 (zh_fact)",
        "source": "中科院计算所 · AAAI 2024",
        "category": "counterfactual",
        "file": "rgb_zh/zh_fact.json",
        "format": "jsonl_rgb",
        "description": "权威中文反事实鲁棒性评测集（100 题），检验 RAG 系统在面对错误信息与知识冲突时的忠实度与幻觉抑制表现。",
    },
    {
        "id": "ai_papers_zh",
        "name": "AI 学术论文中文问答评测集",
        "source": "人大 LLM 综述 / arXiv RAG & RAGAS 论文",
        "category": "domain_qa",
        "file": "ai_papers_zh.json",
        "format": "json_qa",
        "description": "配套 5 篇权威 AI 学术论文（人大中文 LLM 综述、RAG、DeepSeek 架构、RAGAS 原论文）的端到端知识库评测集。",
    },
]

_BENCHMARK_BY_ID = {b["id"]: b for b in BENCHMARK_CATALOG}


def _now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().strftime("%Y-%m-%d %H:%M:%S")


def _load_runs_store() -> list[dict[str, Any]]:
    with _STORE_LOCK:
        if not _STORE_PATH.exists():
            return []
        try:
            data = json.loads(_STORE_PATH.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
        except Exception as exc:
            _logger.warning("[RAGAS] Failed to read runs store: %s", exc)
            return []


def _save_runs_store(runs: list[dict[str, Any]]) -> None:
    with _STORE_LOCK:
        _STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
        # Keep most recent 60 runs to prevent unbounded growth
        trimmed = runs[:60]
        tmp_path = _STORE_PATH.with_suffix(".json.tmp")
        tmp_path.write_text(json.dumps(trimmed, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp_path, _STORE_PATH)


def _upsert_run(run_record: dict[str, Any]) -> None:
    if run_record.get("id") in _DELETED_RUN_IDS:
        return
    runs = _load_runs_store()
    found = False
    for idx, item in enumerate(runs):
        if item.get("id") == run_record.get("id"):
            runs[idx] = run_record
            found = True
            break
    if not found:
        runs.insert(0, run_record)
    _save_runs_store(runs)


def _normalize_rgb_answer(ans: Any) -> str:
    if isinstance(ans, list):
        parts = []
        for item in ans:
            if isinstance(item, list):
                parts.append("/".join(str(x) for x in item))
            else:
                parts.append(str(item))
        return "；".join(parts)
    return str(ans or "")


def _load_benchmark_samples(benchmark_id: str, limit: int | None = None) -> list[dict[str, Any]]:
    meta = _BENCHMARK_BY_ID.get(benchmark_id)
    if not meta:
        raise ValueError(f"Unknown benchmark: {benchmark_id}")
    path = _BENCHMARKS_ROOT / meta["file"]
    if not path.exists():
        raise FileNotFoundError(f"Benchmark file not found: {path}")

    samples: list[dict[str, Any]] = []
    if meta["format"] == "jsonl_rgb":
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line:
                continue
            item = json.loads(line)
            pos = item.get("positive") or []
            # zh_int 原始结构为按子问题分组的二维列表 [[subq1_docs...], [subq2_docs...]]
            # 保留分组结构，供轮询采样（Round-Robin）确保每个子问题都至少获得正例证据
            positive_groups: list[list[str]] = []
            flat_pos: list[str] = []
            if pos and any(isinstance(p, list) for p in pos):
                for group in pos:
                    if isinstance(group, list):
                        docs = [str(x) for x in group if x]
                        if docs:
                            positive_groups.append(docs)
                            flat_pos.extend(docs)
                    elif group:
                        positive_groups.append([str(group)])
                        flat_pos.append(str(group))
            else:
                flat_pos = [str(p) for p in pos if p]
                if flat_pos:
                    positive_groups = [flat_pos]
            neg = [str(n) for n in (item.get("negative") or []) if n]
            samples.append(
                {
                    "id": str(item.get("id", len(samples) + 1)),
                    "question": str(item.get("query") or "").strip(),
                    "ground_truth": _normalize_rgb_answer(item.get("answer")),
                    "positive": flat_pos,
                    "positive_groups": positive_groups,
                    "negative": neg,
                }
            )
            if limit is not None and len(samples) >= limit:
                break
    else:
        raw_list = json.loads(path.read_text(encoding="utf-8"))
        for idx, item in enumerate(raw_list):
            samples.append(
                {
                    "id": str(item.get("id") or f"q{idx + 1}"),
                    "question": str(item.get("question") or "").strip(),
                    "ground_truth": str(item.get("ground_truth") or "").strip(),
                    "positive": [],
                    "negative": [],
                }
            )
            if limit is not None and len(samples) >= limit:
                break
    return samples


def list_benchmarks(tenant_id: str) -> dict[str, Any]:
    items = []
    for meta in BENCHMARK_CATALOG:
        path = _BENCHMARKS_ROOT / meta["file"]
        total = 0
        preview: list[dict[str, str]] = []
        if path.exists():
            try:
                all_samples = _load_benchmark_samples(meta["id"], limit=None)
                total = len(all_samples)
                preview = [
                    {"question": s["question"], "ground_truth": s["ground_truth"]}
                    for s in all_samples[:3]
                ]
            except Exception as exc:
                _logger.warning("[RAGAS] Failed to inspect benchmark %s: %s", meta["id"], exc)
        items.append(
            {
                "id": meta["id"],
                "name": meta["name"],
                "source": meta["source"],
                "category": meta["category"],
                "description": meta["description"],
                "total_samples": total,
                "supports_benchmark_mode": meta["format"] == "jsonl_rgb",
                "preview": preview,
            }
        )

    tenant = Tenant.get_or_none(Tenant.id == tenant_id)
    kbs = [
        {
            "id": kb.id,
            "name": kb.name,
            "doc_num": int(kb.doc_num or 0),
            "chunk_num": int(kb.chunk_num or 0),
        }
        for kb in Knowledgebase.select().where(Knowledgebase.tenant_id == tenant_id).order_by(Knowledgebase.update_time.desc())
    ]

    # 汇总当前账号可用的全部对话模型，供前端选择独立裁判模型（Judge LLM）
    available_chat_models: list[dict[str, str]] = []
    seen_ids: set[str] = set()
    if tenant and tenant.llm_id:
        seen_ids.add(tenant.llm_id)
        available_chat_models.append(
            {
                "id": tenant.llm_id,
                "label": f"{tenant.llm_id}（当前默认）",
            }
        )
    try:
        from api.db.db_models import TenantModel, TenantModelInstance, TenantModelProvider

        ps = {
            p.id: p
            for p in TenantModelProvider.select().where(TenantModelProvider.tenant_id == tenant_id)
        }
        if ps:
            ins = {
                i.id: i
                for i in TenantModelInstance.select().where(TenantModelInstance.provider_id.in_(list(ps.keys())))
            }
            if ins:
                for m in TenantModel.select().where(TenantModel.instance_id.in_(list(ins.keys()))):
                    mtypes = str(getattr(m, "model_type", "") or "").lower()
                    if "chat" not in mtypes:
                        continue
                    if getattr(m, "status", "1") == "0":
                        continue
                    inst = ins.get(m.instance_id)
                    prov = ps.get(inst.provider_id) if inst else None
                    mname = str(getattr(m, "llm_name", None) or getattr(m, "name", "") or "").strip()
                    if not (inst and prov and mname):
                        continue
                    mid = f"{mname}@{inst.instance_name}@{prov.provider_name}"
                    if mid not in seen_ids:
                        seen_ids.add(mid)
                        available_chat_models.append(
                            {
                                "id": mid,
                                "label": f"{mname}（{prov.provider_name} / {inst.instance_name}）",
                            }
                        )
    except Exception:
        pass
    try:
        for row in TenantLLM.select().where(
            (TenantLLM.tenant_id == tenant_id) & (TenantLLM.model_type == LLMType.CHAT.value)
        ):
            mid = f"{row.llm_name}@{row.llm_factory}"
            if mid not in seen_ids:
                seen_ids.add(mid)
                available_chat_models.append(
                    {
                        "id": mid,
                        "label": f"{row.llm_name}（{row.llm_factory}）",
                    }
                )
    except Exception:
        pass

    return {
        "benchmarks": items,
        "datasets": kbs,
        "tenant_models": {
            "llm_id": (tenant.llm_id or "") if tenant else "",
            "embd_id": (tenant.embd_id or "") if tenant else "",
            "rerank_id": (tenant.rerank_id or "") if tenant else "",
        },
        "available_chat_models": available_chat_models,
    }


def list_eval_runs(tenant_id: str) -> list[dict[str, Any]]:
    runs = [r for r in _load_runs_store() if r.get("tenant_id") == tenant_id]
    # Strip heavy per-item contexts from list view to keep payload snappy
    summaries = []
    for r in runs:
        copy = {k: v for k, v in r.items() if k != "details"}
        copy["detail_count"] = len(r.get("details") or [])
        summaries.append(copy)
    return summaries


def get_eval_run(tenant_id: str, run_id: str) -> dict[str, Any] | None:
    for r in _load_runs_store():
        if r.get("tenant_id") == tenant_id and r.get("id") == run_id:
            return r
    return None


def delete_eval_run(tenant_id: str, run_id: str) -> bool:
    _DELETED_RUN_IDS.add(run_id)
    runs = _load_runs_store()
    next_runs = [r for r in runs if not (r.get("tenant_id") == tenant_id and r.get("id") == run_id)]
    if len(next_runs) == len(runs):
        return False
    _save_runs_store(next_runs)
    return True


def _is_local_endpoint(factory: str, base_url: str) -> bool:
    if factory in {"Ollama", "LM-Studio", "LocalAI"}:
        return True
    hostname = (urlparse(base_url).hostname or "").lower()
    return hostname in ("localhost", "127.0.0.1", "0.0.0.0", "host.docker.internal") or hostname.startswith(
        ("10.", "172.", "192.168.")
    )


def _resolve_openai_client(cfg: dict[str, Any], default_base: str) -> tuple[AsyncOpenAI, str, bool]:
    model_name = str(cfg.get("llm_name") or cfg.get("model_name") or "").strip()
    api_key = str(cfg.get("api_key") or "").strip()
    if api_key.startswith("{"):
        try:
            parsed = json.loads(api_key)
            if isinstance(parsed, dict):
                api_key = str(parsed.get("ark_api_key") or parsed.get("api_key") or api_key)
        except Exception:
            pass
    base_url = str(cfg.get("api_base") or default_base).strip().rstrip("/")
    factory = str(cfg.get("llm_factory") or "")
    local_openai_factories = {"Ollama", "LM-Studio", "VLLM", "LocalAI", "Xinference", "GPUStack", "DeepSeek"}
    if factory in ("Tongyi-Qianwen", "Dashscope") and "compatible-mode" not in base_url:
        base_url = "https://dashscope.aliyuncs.com/compatible-mode/v1"
    elif factory in local_openai_factories and not re.search(r"/v\d+(?:/|$)", base_url):
        base_url = f"{base_url}/v1"

    if not api_key:
        api_key = "ollama"

    is_local = _is_local_endpoint(factory, base_url)
    # 本地模型长文档 Prefill 与串行推理需要充裕的读超时，并强制直连绕过容器 HTTP_PROXY
    timeout = (
        httpx.Timeout(connect=15.0, read=600.0, write=30.0, pool=60.0)
        if is_local
        else httpx.Timeout(connect=15.0, read=120.0, write=30.0, pool=30.0)
    )
    http_client = httpx.AsyncClient(timeout=timeout, trust_env=not is_local)
    client = AsyncOpenAI(
        api_key=api_key,
        base_url=base_url,
        timeout=timeout,
        max_retries=2,
        http_client=http_client,
    )
    return client, model_name, is_local


def _parse_bool(val: Any) -> bool:
    """容错解析裁判模型返回的布尔值（兼容 bool、数字、中英文字符串、对象包装）。"""
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return val > 0
    if isinstance(val, str):
        s = val.strip().lower()
        return s in {"true", "yes", "y", "1", "是", "相关", "支持", "准确", "成立", "supported", "relevant"}
    if isinstance(val, dict):
        for k in ("relevant", "supported", "attributed", "verdict", "useful", "is_relevant", "value", "result"):
            if k in val:
                return _parse_bool(val[k])
    return False


def _extract_list_field(data: dict[str, Any], candidate_keys: tuple[str, ...]) -> list[Any]:
    for key in candidate_keys:
        val = data.get(key)
        if isinstance(val, list) and val:
            return val
    # 兜底：若模型换了其他键名，取字典里第一个非空列表
    for val in data.values():
        if isinstance(val, list) and val:
            return val
    return []


def _extract_json_obj(text: str) -> dict[str, Any]:
    raw = str(text or "").strip()
    # Strip markdown code fences if present
    raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.IGNORECASE | re.DOTALL).strip()
    decoder = json.JSONDecoder()
    for i, ch in enumerate(raw):
        if ch in ("{", "["):
            try:
                obj, _ = decoder.raw_decode(raw[i:])
                if isinstance(obj, dict):
                    return obj
                if isinstance(obj, list):
                    return {"verdicts": obj}
            except Exception:
                continue
    return {}


def _cosine_similarity(v1: list[float], v2: list[float]) -> float:
    if not v1 or not v2 or len(v1) != len(v2):
        return 0.0
    dot = sum(a * b for a, b in zip(v1, v2))
    n1 = math.sqrt(sum(a * a for a in v1))
    n2 = math.sqrt(sum(b * b for b in v2))
    if n1 == 0.0 or n2 == 0.0:
        return 0.0
    return max(0.0, min(1.0, dot / (n1 * n2)))


_RATE_LIMIT_DELAYS = (3.0, 6.0, 12.0, 24.0, 45.0)


def _is_rate_limit_error(exc: Exception) -> bool:
    if isinstance(exc, RateLimitError):
        return True
    msg = str(exc).lower()
    return "429" in msg or "rate limit" in msg or "limit_requests" in msg or "too many requests" in msg


async def _call_with_rate_limit_retry(
    fn,
    *,
    sem: asyncio.Semaphore | None = None,
    on_retry=None,
):
    """对 Chat / Embedding / 检索请求统一提供 429 指数退避自动续跑，彻底避免云端限流中断评测。"""
    for attempt in range(len(_RATE_LIMIT_DELAYS) + 1):
        try:
            if sem is not None:
                async with sem:
                    return await fn()
            return await fn()
        except Exception as exc:
            if not _is_rate_limit_error(exc) or attempt >= len(_RATE_LIMIT_DELAYS):
                raise
            delay = _RATE_LIMIT_DELAYS[attempt]
            resp = getattr(exc, "response", None)
            if resp is not None:
                ra = resp.headers.get("retry-after") or resp.headers.get("Retry-After")
                if ra:
                    try:
                        delay = max(delay, min(60.0, float(ra)))
                    except ValueError:
                        pass
            _logger.warning(
                "[RAGAS] Hit rate limit (429), retrying in %.1fs (attempt %d/%d): %s",
                delay,
                attempt + 1,
                len(_RATE_LIMIT_DELAYS),
                exc,
            )
            if on_retry is not None:
                on_retry(delay, attempt + 1, len(_RATE_LIMIT_DELAYS))
            await asyncio.sleep(delay)


async def _chat_complete(
    client: AsyncOpenAI,
    model: str,
    system: str,
    user: str,
    *,
    is_local: bool = False,
    json_mode: bool = False,
    sem: asyncio.Semaphore | None = None,
    on_retry=None,
) -> str:
    """统一 Chat 调用：本地模型启用流式收集避免长生成 ReadTimeout，云端模型自带 429 退避与并发平滑。"""
    kwargs: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "temperature": 0,
    }
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}

    async def _invoke(call_kwargs: dict[str, Any]) -> str:
        async def _once() -> str:
            if is_local:
                chunks: list[str] = []
                stream = await client.chat.completions.create(stream=True, **call_kwargs)
                async for event in stream:
                    if event.choices and event.choices[0].delta and event.choices[0].delta.content:
                        chunks.append(event.choices[0].delta.content)
                return "".join(chunks)
            resp = await client.chat.completions.create(**call_kwargs)
            return (resp.choices[0].message.content or "") if resp.choices else ""

        return await _call_with_rate_limit_retry(_once, sem=sem, on_retry=on_retry)

    try:
        return await _invoke(kwargs)
    except Exception as exc:
        # 若个别兼容端点不支持 response_format=json_object，则自动无感降级重试
        if json_mode and "response_format" in kwargs and "400" in str(exc):
            fallback_kwargs = {k: v for k, v in kwargs.items() if k != "response_format"}
            return await _invoke(fallback_kwargs)
        raise


async def _chat_json(
    client: AsyncOpenAI,
    model: str,
    system: str,
    user: str,
    *,
    is_local: bool = False,
    sem: asyncio.Semaphore | None = None,
    on_retry=None,
) -> dict[str, Any]:
    content = await _chat_complete(
        client, model, system, user, is_local=is_local, json_mode=True, sem=sem, on_retry=on_retry
    )
    return _extract_json_obj(content)


async def _eval_faithfulness(
    client: AsyncOpenAI,
    model: str,
    answer: str,
    contexts: list[str],
    *,
    is_local: bool = False,
    sem: asyncio.Semaphore | None = None,
    on_retry=None,
) -> float:
    if not answer.strip() or not contexts:
        return 0.0
    ctx_text = "\n\n".join(f"[{i+1}] {c[:1200]}" for i, c in enumerate(contexts))
    data = await _chat_json(
        client,
        model,
        "你是严格的 RAGAS Faithfulness（忠实度）评测器。请将回答拆解为原子事实声明，并逐条判断是否可以完全由参考上下文推导得出。只输出 JSON：{\"verdicts\": [{\"statement\": \"...\", \"supported\": true}]}。",
        f"参考上下文：\n{ctx_text}\n\n待评测回答：\n{answer}",
        is_local=is_local,
        sem=sem,
        on_retry=on_retry,
    )
    verdicts = _extract_list_field(data, ("verdicts", "statements", "claims", "results", "judgments"))
    if not verdicts:
        return 0.0
    supported = sum(1 for v in verdicts if _parse_bool(v))
    return round(supported / len(verdicts), 4)


async def _generate_reverse_question(
    chat_client: AsyncOpenAI,
    chat_model: str,
    answer: str,
    *,
    is_local: bool = False,
    sem: asyncio.Semaphore | None = None,
    on_retry=None,
) -> str:
    if not answer.strip():
        return ""
    data = await _chat_json(
        chat_client,
        chat_model,
        "你是 RAGAS Answer Relevancy（答案相关性）评测器。根据给定回答反向推导最可能对应的用户原始问题，并判断该回答是否拒绝作答（noncommittal）。只输出 JSON：{\"generated_question\": \"...\", \"noncommittal\": false}。",
        f"回答：\n{answer}",
        is_local=is_local,
        sem=sem,
        on_retry=on_retry,
    )
    if data.get("noncommittal"):
        return ""
    return str(data.get("generated_question") or "").strip()


async def _eval_answer_relevancy(
    chat_client: AsyncOpenAI,
    chat_model: str,
    embd_client: AsyncOpenAI,
    embd_model: str,
    question: str,
    answer: str,
    *,
    is_local: bool = False,
    sem: asyncio.Semaphore | None = None,
    on_retry=None,
) -> float:
    gen_q = await _generate_reverse_question(
        chat_client, chat_model, answer, is_local=is_local, sem=sem, on_retry=on_retry
    )
    if not gen_q:
        return 0.0
    emb = await _call_with_rate_limit_retry(
        lambda: embd_client.embeddings.create(model=embd_model, input=[question, gen_q]),
        sem=sem,
        on_retry=on_retry,
    )
    if len(emb.data) < 2:
        return 0.0
    return round(_cosine_similarity(emb.data[0].embedding, emb.data[1].embedding), 4)


async def _batch_compute_relevancy_scores(
    embd_client: AsyncOpenAI,
    embd_model: str,
    pairs: list[tuple[int, str, str]],
    *,
    sem: asyncio.Semaphore | None = None,
    on_retry=None,
) -> dict[int, float]:
    """批量调用 Embedding 模型一次性计算全部题目的 Answer Relevancy，全精度无损且避免频繁显存切换。"""
    scores: dict[int, float] = {}
    if not pairs:
        return scores
    # 按每批 8 对（16 条文本）调用，兼顾批处理效率与单次 Embedding 上下文上限
    batch_size = 8
    for start in range(0, len(pairs), batch_size):
        chunk = pairs[start : start + batch_size]
        texts: list[str] = []
        for _, q, gq in chunk:
            texts.append(q)
            texts.append(gq)
        emb = await _call_with_rate_limit_retry(
            lambda t=texts: embd_client.embeddings.create(model=embd_model, input=t),
            sem=sem,
            on_retry=on_retry,
        )
        vecs = [d.embedding for d in emb.data]
        for offset, (detail_idx, _, _) in enumerate(chunk):
            i_q = offset * 2
            i_g = offset * 2 + 1
            if i_g < len(vecs):
                scores[detail_idx] = round(_cosine_similarity(vecs[i_q], vecs[i_g]), 4)
            else:
                scores[detail_idx] = 0.0
    return scores


async def _eval_context_precision(
    client: AsyncOpenAI,
    model: str,
    question: str,
    ground_truth: str,
    contexts: list[str],
    *,
    is_local: bool = False,
    sem: asyncio.Semaphore | None = None,
    on_retry=None,
) -> float:
    if not contexts:
        return 0.0
    ctx_text = "\n\n".join(f"[{i+1}] {c[:1000]}" for i, c in enumerate(contexts))
    data = await _chat_json(
        client,
        model,
        f"你是 RAGAS Context Precision（上下文精确度）评测器。请逐条判断以下 {len(contexts)} 个参考上下文是否包含得出标准答案所需的有用信息。只输出 JSON：{{\"verdicts\": [true, false, ...]}}，数组长度必须为 {len(contexts)}。",
        f"问题：{question}\n标准答案：{ground_truth}\n\n召回上下文列表：\n{ctx_text}",
        is_local=is_local,
        sem=sem,
        on_retry=on_retry,
    )
    verdicts = _extract_list_field(data, ("verdicts", "relevance", "results", "scores", "judgments"))
    if not verdicts:
        return 0.0
    flags = [1 if _parse_bool(v) else 0 for v in verdicts[: len(contexts)]]
    total_rel = sum(flags)
    if total_rel == 0:
        return 0.0
    hits = 0
    ap_sum = 0.0
    for rank, rel in enumerate(flags, start=1):
        if rel:
            hits += 1
            ap_sum += hits / rank
    return round(ap_sum / total_rel, 4)


async def _eval_context_recall(
    client: AsyncOpenAI,
    model: str,
    ground_truth: str,
    contexts: list[str],
    *,
    is_local: bool = False,
    sem: asyncio.Semaphore | None = None,
    on_retry=None,
) -> float:
    if not ground_truth.strip() or not contexts:
        return 0.0
    ctx_text = "\n\n".join(f"[{i+1}] {c[:1200]}" for i, c in enumerate(contexts))
    data = await _chat_json(
        client,
        model,
        "你是 RAGAS Context Recall（上下文召回率）评测器。请将标准答案拆解为关键事实要点，并逐条判断是否可以归因于给定参考上下文。只输出 JSON：{\"verdicts\": [{\"fact\": \"...\", \"attributed\": true}]}。",
        f"标准答案：{ground_truth}\n\n参考上下文：\n{ctx_text}",
        is_local=is_local,
        sem=sem,
        on_retry=on_retry,
    )
    verdicts = _extract_list_field(data, ("verdicts", "facts", "claims", "results", "judgments"))
    if not verdicts:
        return 0.0
    attributed = sum(1 for v in verdicts if _parse_bool(v))
    return round(attributed / len(verdicts), 4)


async def _retrieve_dataset_contexts(
    tenant_id: str, dataset_id: str, question: str, top_k: int
) -> list[str]:
    ok, kb = KnowledgebaseService.get_by_id(dataset_id)
    if not ok or not kb:
        raise ValueError(f"Dataset {dataset_id} not found")
    embd_cfg = resolve_model_config(kb.tenant_id, LLMType.EMBEDDING, kb.embd_id)
    embd_mdl = LLMBundle(kb.tenant_id, embd_cfg, lang=kb.language)
    rerank_mdl = None
    tenant = Tenant.get_or_none(Tenant.id == tenant_id)
    if tenant and tenant.rerank_id:
        try:
            rr_cfg = resolve_model_config(tenant_id, LLMType.RERANK, tenant.rerank_id)
            rerank_mdl = LLMBundle(tenant_id, rr_cfg)
        except Exception:
            rerank_mdl = None
    ranks = await settings.retriever.retrieval(
        question,
        embd_mdl,
        kb.tenant_id,
        [kb.id],
        page=1,
        page_size=top_k,
        similarity_threshold=0.15,
        vector_similarity_weight=0.35,
        top=max(top_k * 4, 24),
        rerank_mdl=rerank_mdl,
    )
    chunks = ranks.get("chunks") or []
    return [
        str(c.get("content_with_weight") or c.get("content") or "").strip()
        for c in chunks[:top_k]
        if str(c.get("content_with_weight") or c.get("content") or "").strip()
    ]


def _build_benchmark_contexts(sample: dict[str, Any], top_k: int, noise_ratio: float) -> list[str]:
    """构造基准测试上下文：对多文档整合（zh_int）采用跨分组轮询采样（Round-Robin），确保每个子问题均分到正例证据。"""
    groups: list[list[str]] = sample.get("positive_groups") or []
    if not groups:
        flat = sample.get("positive") or []
        groups = [flat] if flat else []

    group_count = len(groups)
    effective_top_k = max(top_k, group_count)
    # 保证 pos_k 至少覆盖全部子问题分组，不因噪声比例把某一子问题的正例完全挤掉
    pos_k = max(group_count, effective_top_k - round(effective_top_k * noise_ratio))
    neg_k = max(0, effective_top_k - pos_k)

    # Round-Robin 轮询抽样：第 1 组取 1 篇 -> 第 2 组取 1 篇 -> ... 循环补齐至 pos_k 篇
    pos: list[str] = []
    if groups:
        max_len = max(len(g) for g in groups)
        for round_idx in range(max_len):
            for g in groups:
                if round_idx < len(g):
                    pos.append(g[round_idx])
                    if len(pos) >= pos_k:
                        break
            if len(pos) >= pos_k:
                break

    neg = (sample.get("negative") or [])[:neg_k]
    contexts: list[str] = []
    for i in range(max(len(pos), len(neg))):
        if i < len(pos):
            contexts.append(pos[i])
        if i < len(neg):
            contexts.append(neg[i])
    return contexts


def _recompute_summary(details: list[dict[str, Any]]) -> dict[str, float]:
    n = len(details)
    if n == 0:
        return {"faithfulness": 0.0, "answer_relevancy": 0.0, "context_precision": 0.0, "context_recall": 0.0}
    return {
        "faithfulness": round(sum(d["metrics"]["faithfulness"] for d in details) / n, 4),
        "answer_relevancy": round(sum(d["metrics"]["answer_relevancy"] for d in details) / n, 4),
        "context_precision": round(sum(d["metrics"]["context_precision"] for d in details) / n, 4),
        "context_recall": round(sum(d["metrics"]["context_recall"] for d in details) / n, 4),
    }


async def _execute_eval_run(run_record: dict[str, Any]) -> None:
    tenant_id = run_record["tenant_id"]
    run_id = run_record["id"]
    t0 = time.monotonic()
    chat_client: AsyncOpenAI | None = None
    judge_client: AsyncOpenAI | None = None
    embd_client: AsyncOpenAI | None = None

    try:
        tenant = Tenant.get_or_none(Tenant.id == tenant_id)
        if not tenant or not tenant.llm_id or not tenant.embd_id:
            raise ValueError("当前账号尚未配置默认对话模型（Chat）或向量模型（Embedding），请先在「模型提供商」中配置。")

        chat_cfg = resolve_model_config(tenant_id, LLMType.CHAT, tenant.llm_id)
        embd_cfg = resolve_model_config(tenant_id, LLMType.EMBEDDING, tenant.embd_id)
        chat_client, chat_model, chat_is_local = _resolve_openai_client(chat_cfg, "https://api.deepseek.com/v1")
        embd_client, embd_model, embd_is_local = _resolve_openai_client(
            embd_cfg, "https://dashscope.aliyuncs.com/compatible-mode/v1"
        )

        # 支持独立裁判模型（Judge LLM）：为空或与被测模型相同时复用 chat_client
        judge_llm_id = str(run_record.get("judge_llm_id") or "").strip()
        if judge_llm_id and judge_llm_id != tenant.llm_id:
            judge_cfg = resolve_model_config(tenant_id, LLMType.CHAT, judge_llm_id)
            judge_client, judge_model, judge_is_local = _resolve_openai_client(judge_cfg, "https://api.deepseek.com/v1")
        else:
            judge_client = chat_client
            judge_model = chat_model
            judge_is_local = chat_is_local

        use_local_pipeline = chat_is_local or judge_is_local or embd_is_local

        run_record["llm_model"] = chat_model
        run_record["judge_model"] = judge_model
        run_record["embedding_model"] = embd_model
        _upsert_run(run_record)

        samples = _load_benchmark_samples(run_record["benchmark_id"], limit=run_record["sample_count"])
        if not samples:
            raise ValueError("所选评测集中没有可用样本。")

        mode = run_record["mode"]
        dataset_id = run_record.get("dataset_id") or ""
        noise_ratio = float(run_record.get("noise_ratio", 0.5))
        top_k = int(run_record.get("top_k", 4))

        details: list[dict[str, Any]] = []
        run_record["total"] = len(samples)
        _upsert_run(run_record)

        cloud_sem = asyncio.Semaphore(2) if not use_local_pipeline else None

        def _on_rate_limit_retry(delay: float, attempt: int, total_attempts: int) -> None:
            run_record["current_question"] = (
                f"触发模型 API 限流（429），等待 {int(delay)}s 后自动续跑（第 {attempt}/{total_attempts} 次重试）…"
            )
            _upsert_run(run_record)

        # Phase 0（本地模型 + 知识库模式）：一次性完成所有题目检索，避免 Embedding 与 Chat 显存反复切换
        pre_contexts: list[list[str]] = []
        if use_local_pipeline:
            for idx, sample in enumerate(samples, start=1):
                if mode == "dataset":
                    run_record["current_question"] = f"[检索 {idx}/{len(samples)}] {sample['question']}"
                    _upsert_run(run_record)
                    pre_contexts.append(
                        await _call_with_rate_limit_retry(
                            lambda q=sample["question"]: _retrieve_dataset_contexts(tenant_id, dataset_id, q, top_k=top_k),
                            on_retry=_on_rate_limit_retry,
                        )
                    )
                else:
                    pre_contexts.append(_build_benchmark_contexts(sample, top_k, noise_ratio))

        pending_relevancy_pairs: list[tuple[int, str, str]] = []

        for idx, sample in enumerate(samples, start=1):
            question = sample["question"]
            ground_truth = sample["ground_truth"]
            run_record["current_question"] = question
            run_record["completed"] = idx - 1
            _upsert_run(run_record)

            # 1. Obtain contexts (benchmark or live dataset retrieval)
            if use_local_pipeline:
                contexts = pre_contexts[idx - 1]
            elif mode == "dataset":
                contexts = await _call_with_rate_limit_retry(
                    lambda q=question: _retrieve_dataset_contexts(tenant_id, dataset_id, q, top_k=top_k),
                    sem=cloud_sem,
                    on_retry=_on_rate_limit_retry,
                )
            else:
                contexts = _build_benchmark_contexts(sample, top_k, noise_ratio)

            # 2. Generate RAG answer (P1：强制完整主语陈述句 + 严禁外部常识脑补或覆盖文档事实)
            if contexts:
                ctx_block = "\n\n".join(f"[文档{i+1}] {c[:1400]}" for i, c in enumerate(contexts))
                answer = (
                    await _chat_complete(
                        chat_client,
                        chat_model,
                        (
                            "你是一个严谨的知识库问答助手。请严格遵循以下规则作答：\n"
                            "1. 严格忠于提供的参考文档，只使用文档中明确记载的事实，禁止引入文档外的常识推测，也禁止用自身已有记忆推翻或覆盖文档中的内容。\n"
                            "2. 自动忽略与问题无关的干扰噪声片段，综合多篇相关文档中的全部关键信息作答。\n"
                            "3. 必须使用包含问题主语的完整、简洁中文陈述句作答，不要只输出孤立的数字、日期或实体名称。"
                        ),
                        f"参考文档：\n{ctx_block}\n\n问题：{question}",
                        is_local=chat_is_local,
                        json_mode=False,
                        sem=cloud_sem,
                        on_retry=_on_rate_limit_retry,
                    )
                ).strip()
            else:
                answer = "知识库中未检索到与该问题相关的参考文档。"

            # 3. Compute 4 RAGAS metrics（统一由 judge_client 担任裁判，实现被测模型与裁判解耦）
            if use_local_pipeline:
                # 含本地模型时串行执行评审，保持单请求零队列等待与显存稳定
                f_score = await _eval_faithfulness(
                    judge_client, judge_model, answer, contexts, is_local=judge_is_local, on_retry=_on_rate_limit_retry
                )
                cp_score = await _eval_context_precision(
                    judge_client,
                    judge_model,
                    question,
                    ground_truth,
                    contexts,
                    is_local=judge_is_local,
                    on_retry=_on_rate_limit_retry,
                )
                cr_score = await _eval_context_recall(
                    judge_client, judge_model, ground_truth, contexts, is_local=judge_is_local, on_retry=_on_rate_limit_retry
                )
                rev_q = await _generate_reverse_question(
                    judge_client, judge_model, answer, is_local=judge_is_local, on_retry=_on_rate_limit_retry
                )
                ar_score = 0.0
                if rev_q:
                    pending_relevancy_pairs.append((len(details), question, rev_q))
            else:
                f_score, ar_score, cp_score, cr_score = await asyncio.gather(
                    _eval_faithfulness(
                        judge_client, judge_model, answer, contexts, is_local=False, sem=cloud_sem, on_retry=_on_rate_limit_retry
                    ),
                    _eval_answer_relevancy(
                        judge_client,
                        judge_model,
                        embd_client,
                        embd_model,
                        question,
                        answer,
                        is_local=False,
                        sem=cloud_sem,
                        on_retry=_on_rate_limit_retry,
                    ),
                    _eval_context_precision(
                        judge_client,
                        judge_model,
                        question,
                        ground_truth,
                        contexts,
                        is_local=False,
                        sem=cloud_sem,
                        on_retry=_on_rate_limit_retry,
                    ),
                    _eval_context_recall(
                        judge_client,
                        judge_model,
                        ground_truth,
                        contexts,
                        is_local=False,
                        sem=cloud_sem,
                        on_retry=_on_rate_limit_retry,
                    ),
                )

            details.append(
                {
                    "id": sample["id"],
                    "question": question,
                    "answer": answer,
                    "ground_truth": ground_truth,
                    "contexts": [c[:600] for c in contexts],
                    "metrics": {
                        "faithfulness": f_score,
                        "answer_relevancy": ar_score,
                        "context_precision": cp_score,
                        "context_recall": cr_score,
                    },
                }
            )

            # Incremental summary update so UI sees live scores as evaluation progresses
            run_record["completed"] = idx
            run_record["details"] = details
            run_record["summary"] = _recompute_summary(details)
            _upsert_run(run_record)

        # Phase 2（本地模型）：一次性批量用 Embedding 模型精确计算所有题目的 Answer Relevancy
        if use_local_pipeline and pending_relevancy_pairs:
            run_record["current_question"] = "正在使用向量模型批量计算答案相关性（Answer Relevancy）…"
            _upsert_run(run_record)
            rel_scores = await _batch_compute_relevancy_scores(
                embd_client, embd_model, pending_relevancy_pairs, on_retry=_on_rate_limit_retry
            )
            for detail_idx, score in rel_scores.items():
                details[detail_idx]["metrics"]["answer_relevancy"] = score
            run_record["details"] = details
            run_record["summary"] = _recompute_summary(details)

        run_record["status"] = "completed"
        run_record["current_question"] = ""
        run_record["duration_ms"] = int((time.monotonic() - t0) * 1000)
        run_record["finished_at"] = _now_iso()
        _upsert_run(run_record)
    except Exception as exc:
        _logger.exception("[RAGAS] Evaluation run %s failed: %s", run_id, exc)
        run_record["status"] = "failed"
        run_record["error"] = str(exc)
        run_record["current_question"] = ""
        run_record["duration_ms"] = int((time.monotonic() - t0) * 1000)
        run_record["finished_at"] = _now_iso()
        _upsert_run(run_record)
    finally:
        if judge_client is not None and judge_client is not chat_client:
            try:
                await judge_client.close()
            except Exception:
                pass
        if chat_client is not None:
            try:
                await chat_client.close()
            except Exception:
                pass
        if embd_client is not None:
            try:
                await embd_client.close()
            except Exception:
                pass
        _RUNNING_TASKS.pop(run_id, None)


def start_eval_run(
    tenant_id: str,
    *,
    mode: str,
    benchmark_id: str,
    sample_count: int = 5,
    noise_ratio: float = 0.5,
    top_k: int = 4,
    dataset_id: str = "",
    judge_llm_id: str = "",
) -> dict[str, Any]:
    if mode not in ("benchmark", "dataset"):
        raise ValueError("mode must be 'benchmark' or 'dataset'")
    meta = _BENCHMARK_BY_ID.get(benchmark_id)
    if not meta:
        raise ValueError(f"Unknown benchmark_id: {benchmark_id}")
    if mode == "benchmark" and meta["format"] != "jsonl_rgb":
        raise ValueError("该评测集不含预设文档片段，请切换到「知识库端到端评测」模式并选择已上传论文的知识库。")

    dataset_name = ""
    if mode == "dataset":
        if not dataset_id:
            raise ValueError("知识库端到端评测模式必须选择一个知识库。")
        ok, kb = KnowledgebaseService.get_by_id(dataset_id)
        if not ok or not kb or not KnowledgebaseService.accessible(dataset_id, tenant_id):
            raise ValueError("所选知识库不存在或无权访问。")
        dataset_name = kb.name

    sample_count = max(1, min(int(sample_count), 50))
    noise_ratio = max(0.0, min(float(noise_ratio), 0.75))
    top_k = max(2, min(int(top_k), 8))

    run_id = f"ragas_{uuid.uuid4().hex[:12]}"
    run_record: dict[str, Any] = {
        "id": run_id,
        "tenant_id": tenant_id,
        "mode": mode,
        "benchmark_id": benchmark_id,
        "benchmark_name": meta["name"],
        "dataset_id": dataset_id,
        "dataset_name": dataset_name,
        "sample_count": sample_count,
        "noise_ratio": noise_ratio,
        "top_k": top_k,
        "status": "running",
        "completed": 0,
        "total": sample_count,
        "current_question": "正在初始化评测模型...",
        "llm_model": "",
        "judge_llm_id": judge_llm_id,
        "judge_model": "",
        "embedding_model": "",
        "summary": {
            "faithfulness": 0.0,
            "answer_relevancy": 0.0,
            "context_precision": 0.0,
            "context_recall": 0.0,
        },
        "details": [],
        "error": "",
        "created_at": _now_iso(),
        "finished_at": "",
        "duration_ms": 0,
    }
    _upsert_run(run_record)
    task = asyncio.create_task(_execute_eval_run(run_record))
    _RUNNING_TASKS[run_id] = task
    return run_record
