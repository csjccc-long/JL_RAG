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
"""Decide, per question, whether the chat path answers from documents or metrics.

The ERP chat path now has two sources: the document corpus (vector retrieval)
and the data hub (a governed metric compiled into SQL). A model that sees only
one of them answers half of the questions; a model that sees both without a
rule answers policy questions with numbers it invented. This module owns the
missing decision.

Design rules (docs/agent-data-hub-plan.md §16):

* No extra intent-classification LLM. The decision is a weighted keyword score
  over the tenant's published metric dictionary. It costs microseconds, is
  explainable ("why did it go to SQL?"), and never fails because a model was
  unreachable.
* The dictionary is discovered, not hard-coded: it is read from dh_metric and
  cached for a few minutes, so a metric published in the console becomes
  routable without a deploy.
* The router never sees row-level rules. It forwards the caller's space_ids and
  the SQL layer decides; routing is not authorization.
* A denial is not an empty result. A question the caller may not answer says
  so, instead of looking like "there is no data".
"""

from __future__ import annotations

import logging
import os
import re
import time
from dataclasses import dataclass, field
from datetime import date, timedelta

from api.db.services.datahub_metric_service import DhMetricService
from api.db.services.datahub_query import QueryContext, asset_visible, log_query

# The dictionary snapshot is fresh enough: publishing a metric is not a
# sub-second event, and every chat turn would otherwise read dh_metric.
CACHE_TTL_SECS = 300
# score >= SQL_THRESHOLD            -> data only
# GREY_THRESHOLD <= score < ...     -> both (documents usually help explain a number)
# score <  GREY_THRESHOLD           -> documents only
SQL_THRESHOLD = 0.60
GREY_THRESHOLD = 0.25
MAX_METRICS = 2
FACT_ROW_LIMIT = 10
DEFAULT_WINDOW_DAYS = 183
# One chat turn must not wait indefinitely for a metric query; the caller keeps
# the retrieved passages and answers from documents when this budget expires.
EXEC_BUDGET_SECS = 3.0
# L1 fallback: L0 is lexical, so a question that never names a metric but asks for
# a number stays on documents. One short model call can pick a metric when the
# wording is unfamiliar; it is bounded, optional and never overrides doc_only.
L1_TIMEOUT_SECS = 6.0
L1_SCORE = 0.60

ROUTE_SQL = "sql"
ROUTE_MIXED = "mixed"
ROUTE_RETRIEVAL = "retrieval"
# The question names a metric the caller may not read. That is an answer, not a
# silent fallback to documents: "no permission" and "no data" are different.
ROUTE_DENIED = "denied"

AGGREGATE_TERMS = (
    "多少",
    "几单",
    "几笔",
    "几个",
    "合计",
    "总计",
    "总额",
    "总金额",
    "汇总",
    "占比",
    "比例",
    "趋势",
    "环比",
    "同比",
    "排名",
    "排行",
    "平均",
    "均值",
    "最高",
    "最低",
    "最大",
    "最小",
    "增长率",
    "增速",
    "统计",
    "求和",
    "金额",
)
TIME_TERMS = (
    "今年",
    "去年",
    "本年",
    "本月",
    "上月",
    "本周",
    "上周",
    "本季",
    "季度",
    "年度",
    "月份",
    "最近",
    "近三",
    "近半",
    "至今",
    "截至",
    "月初",
    "月末",
    "月",
)
DIMENSION_TERMS = (
    "按",
    "各",
    "每",
    "分部门",
    "部门",
    "供应商",
    "物料",
    "仓库",
    "状态",
    "类别",
    "类型",
    "维度",
    "分组",
)
ENTITY_TERMS = (
    "订单",
    "采购",
    "合同",
    "供应商",
    "物料",
    "库存",
    "入库",
    "收货",
    "验收",
    "付款",
    "发票",
    "仓库",
    "部门",
    "审批",
    "请购",
)
# Document-shaped wording: the answer is a rule, a step or a definition, not a
# number. These subtract enough to keep "采购审批要多久" out of the SQL path.
DOC_INTENT_TERMS = (
    "怎么",
    "如何",
    "流程",
    "规定",
    "制度",
    "条件",
    "要求",
    "步骤",
    "政策",
    "标准",
    "办法",
    "指南",
    "说明",
    "是否允许",
    "需要哪些材料",
    "审批要多久",
    "定义",
    "什么意思",
    "谁负责",
    "注意事项",
    "原则",
)
MIXED_TERMS = (
    "为什么",
    "为何",
    "原因",
    "怎么解释",
    "说明什么",
    "怎么办",
    "怎么提升",
    "怎么提高",
    "怎么改善",
    "怎么降低",
    "如何处理",
    "合理吗",
    "异常",
)

_DICTIONARY_CACHE = {}


@dataclass
class MetricHit:
    metric: dict
    score: float
    matched: list = field(default_factory=list)


@dataclass
class RoutePlan:
    question: str
    route: str
    score: float
    metrics: list = field(default_factory=list)
    reasons: list = field(default_factory=list)

    @property
    def wants_data(self) -> bool:
        return self.route in (ROUTE_SQL, ROUTE_MIXED, ROUTE_DENIED) and bool(self.metrics)

    def to_dict(self) -> dict:
        return {
            "route": self.route,
            "score": round(self.score, 4),
            "metrics": [hit.metric.get("code") for hit in self.metrics],
            "reasons": list(self.reasons),
        }


def context_for(tenant_id: str, payload: dict | None) -> QueryContext:
    """Build the query context from request fields (space_ids may be CSV)."""
    payload = dict(payload or {})
    space_ids = payload.get("space_ids")
    if isinstance(space_ids, str):
        space_ids = space_ids.split(",")
    return QueryContext(
        tenant_id=tenant_id,
        user_id=(str(payload.get("user_id")).strip() or None) if payload.get("user_id") else None,
        dept_id=(str(payload.get("dept_id")).strip() or None) if payload.get("dept_id") else None,
        space_ids=[str(item).strip() for item in (space_ids or []) if str(item).strip()][:200],
        trace_id=(str(payload.get("trace_id")).strip()[:64] or None) if payload.get("trace_id") else None,
        question=(str(payload.get("question")).strip()[:2000] or None) if payload.get("question") else None,
    )


def invalidate_cache(tenant_id: str | None = None) -> None:
    """Drop cached dictionaries; the metric API calls this after a publish."""
    if tenant_id is None:
        _DICTIONARY_CACHE.clear()
        return
    _DICTIONARY_CACHE.pop(tenant_id, None)




def l1_enabled() -> bool:
    """Model fallback can be turned off with DATAHUB_L1=0 (slow model, offline box)."""
    return str(os.environ.get("DATAHUB_L1", "1")).strip().lower() not in ("0", "false", "no", "off")


def l1_eligible(plan: RoutePlan, question: str) -> bool:
    """Only questions that already look like data questions are worth a model call."""
    if plan.route not in (ROUTE_RETRIEVAL, ROUTE_MIXED):
        return False
    if plan.metrics:
        return False
    if "doc_only" in plan.reasons:
        return False
    question_norm = _normalize(question)
    if not question_norm:
        return False
    buckets = (AGGREGATE_TERMS, TIME_TERMS, ENTITY_TERMS, DIMENSION_TERMS)
    return any(term in question_norm for bucket in buckets for term in bucket)


def l1_candidates(tenant_id: str, space_ids=None) -> list:
    """Visible published metrics the model may choose from (never hidden ones)."""
    metrics = metric_dictionary(tenant_id)
    if space_ids is not None:
        metrics = [metric for metric in metrics if asset_visible(metric.get("space_ids"), space_ids)]
    return metrics


def l1_prompt(question: str, metrics: list) -> tuple:
    """The catalog is tiny (published metrics only), so it fits in a short prompt."""
    lines = []
    for metric in metrics:
        code = str(metric.get("code") or "").strip()
        name = str(metric.get("name") or "").strip()
        unit = str(metric.get("unit") or "").strip()
        lines.append(f"- {code} | {name} | {unit}".rstrip(" |"))
    system = (
        "你是企业数据中台的指标路由助手。用户问题可能是在问一个指标数字。"
        "从下面的指标清单里选出最能回答该问题的一个，或回答 none。"
        "只输出 JSON，不要解释：{\"metric\": \"指标code\"} 或 {\"metric\": \"none\"}。"
        "如果问题问的是制度、流程、定义、规定，或者清单里没有合适的指标，必须回答 none。"
    )
    user = "指标清单：\n" + "\n".join(lines) + "\n\n用户问题：" + str(question).strip()[:500]
    return system, user


def parse_l1_answer(answer: str, metrics: list) -> str | None:
    """Accept {"metric": code} or a bare code; anything unknown becomes None."""
    text = str(answer or "").strip()
    if not text:
        return None
    match = re.search(r"\"metric\"\s*:\s*\"([^\"]+)\"", text)
    code = match.group(1).strip() if match else ""
    if not code:
        for metric in metrics:
            candidate = str(metric.get("code") or "").strip()
            if candidate and candidate.lower() in text.lower():
                code = candidate
                break
    code = code.strip().lower()
    allowed = {str(metric.get("code") or "").strip().lower() for metric in metrics}
    if not code or code in ("none", "null") or code not in allowed:
        return None
    return code


def apply_l1(plan: RoutePlan, metric: dict) -> RoutePlan:
    """Rebuild the plan around the metric the model picked."""
    reasons = [reason for reason in plan.reasons if not str(reason).startswith("score=")]
    route = ROUTE_MIXED if any(term in _normalize(plan.question) for term in MIXED_TERMS) else ROUTE_SQL
    reasons.extend(["l1_pick", f"score={L1_SCORE:.2f}"])
    return RoutePlan(question=plan.question, route=route, score=L1_SCORE, metrics=[MetricHit(metric=metric, score=L1_SCORE, matched=["l1"])], reasons=reasons)


def _now() -> float:
    return time.time()


def _normalize(text: str) -> str:
    return str(text or "").strip().lower().replace(" ", "")


def metric_dictionary(tenant_id: str) -> list:
    """Published metrics of one tenant, cached; never raises."""
    if not tenant_id:
        return []
    cached = _DICTIONARY_CACHE.get(tenant_id)
    if cached and cached[0] > _now():
        return cached[1]
    try:
        payload = DhMetricService.list_metrics(tenant_id, {"status": "ACTIVE"}, page=1, page_size=200)
        metrics = [item for item in (payload.get("items") or []) if item.get("current_version")]
    except Exception as ex:  # noqa: BLE001 - routing must never break a chat turn
        logging.warning("Data hub: metric dictionary unavailable: %s", ex)
        return []
    _DICTIONARY_CACHE[tenant_id] = (_now() + CACHE_TTL_SECS, metrics)
    return metrics


def _aliases(metric: dict) -> list:
    """(alias, weight) pairs: code/name are exact names, aliases are spoken names.

    dh_metric.aliases is the dedicated column; tags are still read because existing
    installations stored spoken names there before the column existed, and
    definition.aliases covers metrics written by hand through the API.
    """
    pairs = []
    code = str(metric.get("code") or "").strip().lower()
    name = str(metric.get("name") or "").strip().lower()
    if code:
        pairs.append((code, 0.60))
    if name:
        pairs.append((name, 0.60))
    definition = metric.get("definition") or {}
    spoken = list(metric.get("aliases") or [])
    spoken.extend(metric.get("tags") or [])
    spoken.extend(definition.get("aliases") or [])
    for alias in spoken:
        alias = str(alias or "").strip().lower()
        if len(alias) >= 2 and alias not in (code, name):
            pairs.append((alias, 0.50))
    return pairs


def _fragment_score(name: str, question: str) -> float:
    """Longest contiguous slice of the metric name that the question contains.

    "采购订单金额" vs "10月采购订单金额" is an exact hit and never reaches here;
    this covers "采购单金额" style shorthand without matching a single character.
    """
    best = 0
    for start in range(len(name)):
        for end in range(start + 3, len(name) + 1):
            if name[start:end] in question:
                best = max(best, end - start)
            else:
                break
    if best >= 4:
        return 0.35
    if best == 3:
        # A three-character overlap ("单金额") is too weak to route on its own:
        # it only reaches the grey zone once the question also looks numeric.
        return 0.15
    return 0.0


def score_metrics(question: str, metrics: list) -> tuple:
    """L0 rule score for one question against the tenant dictionary."""
    question_norm = _normalize(question)
    if not question_norm:
        return 0.0, [], []

    signals = []
    aggregate = any(term in question_norm for term in AGGREGATE_TERMS)
    time_hint = any(term in question_norm for term in TIME_TERMS)
    dimension = any(term in question_norm for term in DIMENSION_TERMS)
    entity = any(term in question_norm for term in ENTITY_TERMS)
    doc_intent = any(term in question_norm for term in DOC_INTENT_TERMS)
    mixed_intent = any(term in question_norm for term in MIXED_TERMS)
    if aggregate:
        signals.append("aggregate")
    if time_hint:
        signals.append("time")
    if dimension:
        signals.append("dimension")
    if entity:
        signals.append("entity")
    if doc_intent:
        signals.append("doc_intent")
    if mixed_intent:
        signals.append("mixed")

    hits = []
    for metric in metrics:
        best = 0.0
        matched = []
        for alias, weight in _aliases(metric):
            if alias and alias in question_norm:
                if weight > best:
                    best = weight
                matched.append(alias)
        if best == 0.0:
            fragment = _fragment_score(str(metric.get("name") or "").lower(), question_norm)
            if fragment:
                best = fragment
                matched.append(str(metric.get("name") or ""))
        if best > 0:
            hits.append(MetricHit(metric=metric, score=best, matched=matched[:4]))

    if not hits:
        # No metric is named. A number-shaped question still deserves the grey
        # zone (data may answer it) but must never reach SQL-only by accident.
        grey = min(GREY_THRESHOLD, 0.20 * float(aggregate) + 0.05 * float(time_hint))
        return grey, [], signals

    # The question-level bonus applies to every candidate, then only metrics that
    # are within 0.10 of the best survive: a weak substring hit on a different
    # metric must not drag a second table into an otherwise clear question.
    # "为什么/怎么解释" is a mixed question, not a policy lookup: the document
    # penalty must not fire there, or a named metric sinks below the grey zone
    # and the question silently loses its numbers.
    doc_penalty = 0.35 * float(doc_intent and not mixed_intent)
    bonus = 0.20 * float(aggregate) + 0.10 * float(time_hint or dimension) + 0.10 * float(entity) - doc_penalty
    for hit in hits:
        hit.score = max(0.0, hit.score + bonus)
    hits.sort(key=lambda hit: hit.score, reverse=True)
    top = hits[0]
    kept = [hit for hit in hits if hit.score >= max(GREY_THRESHOLD, top.score - 0.10)]
    return top.score, kept[:MAX_METRICS], signals


def plan(tenant_id: str, question: str, space_ids=None, metrics=None) -> RoutePlan:
    """Route one question.

    The metrics argument lets a caller (tests, the offline routing evaluation)
    supply the dictionary instead of reading dh_metric; runtime leaves it None.
    """
    if metrics is None:
        metrics = metric_dictionary(tenant_id)
    hidden = []
    if space_ids is not None:
        visible = [metric for metric in metrics if asset_visible(metric.get("space_ids"), space_ids)]
        hidden = [metric for metric in metrics if not asset_visible(metric.get("space_ids"), space_ids)]
        metrics = visible
    score, hits, signals = score_metrics(question, metrics)
    question_norm = _normalize(question)
    reasons = list(signals)
    # A rule/step/definition question stays on documents even when it happens to
    # name a metric: "采购订单审批流程" is not a request for a subtraction table.
    # If it also asks for a number or a reason, the data path is still useful.
    doc_only = any(term in question_norm for term in DOC_INTENT_TERMS) and not (any(term in question_norm for term in AGGREGATE_TERMS) or any(term in question_norm for term in MIXED_TERMS))
    if doc_only:
        reasons.append("doc_only")
        reasons.append(f"score={score:.2f}")
        return RoutePlan(question=question, route=ROUTE_RETRIEVAL, score=min(score, GREY_THRESHOLD), metrics=[], reasons=reasons)

    # Nothing visible matched, but a restricted metric did: answer "no access"
    # instead of pretending the corpus has the number.
    if not hits and hidden:
        hidden_score, hidden_hits, _ = score_metrics(question, hidden)
        if hidden_hits and hidden_score >= GREY_THRESHOLD:
            reasons.append("metric_hidden")
            reasons.append(f"score={hidden_score:.2f}")
            return RoutePlan(question=question, route=ROUTE_DENIED, score=hidden_score, metrics=hidden_hits[:1], reasons=reasons)

    route = ROUTE_RETRIEVAL
    if hits:
        # A bare metric mention ("来料不合格率", "逾期订单率") carries no verb and
        # no document intent: nobody asks for the definition by typing only the
        # name, so it is a data question even though an alias only scores 0.50.
        bare_mention = not signals
        if any(term in question_norm for term in MIXED_TERMS):
            route = ROUTE_MIXED
        elif score >= SQL_THRESHOLD or (bare_mention and score >= 0.45):
            route = ROUTE_SQL
        elif score >= GREY_THRESHOLD:
            route = ROUTE_MIXED
        reasons.append("metric_match")
        if bare_mention:
            reasons.append("bare_metric")
    reasons.append(f"score={score:.2f}")
    return RoutePlan(question=question, route=route, score=score, metrics=hits[:MAX_METRICS], reasons=reasons)


def _default_window() -> tuple:
    today = date.today()
    return (today - timedelta(days=DEFAULT_WINDOW_DAYS)).isoformat(), today.isoformat()


def execute(plan: RoutePlan, ctx: QueryContext, payload: dict | None = None) -> list:
    """Run the planned metrics under the caller's context (never raises)."""
    payload = dict(payload or {})
    start, end = payload.get("start"), payload.get("end")
    if not start and not end:
        start, end = _default_window()
    results = []
    for hit in plan.metrics if plan.wants_data else []:
        code = hit.metric.get("code")
        try:
            result = DhMetricService.run(
                ctx.tenant_id,
                code,
                {"start": start, "end": end, "limit": FACT_ROW_LIMIT},
                ctx=ctx,
            )
        except Exception as ex:  # noqa: BLE001 - a broken metric must not break the answer
            log_query(ctx, "route", code, None, 0, status="ERROR", error_message=str(ex))
            results.append({"metric": {"code": code, "name": hit.metric.get("name")}, "error": str(ex)[:300]})
            continue
        result["space_hint"] = hit.metric.get("space_ids") or []
        results.append(result)
    return results


def _fmt_value(value) -> str:
    if value is None:
        return "-"
    if isinstance(value, float):
        return f"{value:.6g}"
    return str(value)


def build_fact_block(plan: RoutePlan, facts: list, start: str | None = None, end: str | None = None) -> str:
    """Render executed metrics as the [数据事实] block the LLM must quote."""
    if not plan.wants_data:
        return ""
    lines = ["[数据事实]"]
    usable = 0
    for fact in facts:
        metric = fact.get("metric") or {}
        code = metric.get("code") or ""
        name = metric.get("name") or code
        unit = metric.get("unit") or ""
        if fact.get("denied"):
            lines.append(f"- 指标 {name}({code})：当前账号无权查看（{fact.get('reason') or 'scope denied'}），这不是没有数据。")
            continue
        if fact.get("error"):
            lines.append(f"- 指标 {name}({code})：查询失败（{fact['error']}）。不要编造数字。")
            continue
        rows = fact.get("rows") or []
        columns = fact.get("columns") or []
        if not columns:
            continue
        lines.append(f"- 指标 {name}({code})" + (f"，单位 {unit}" if unit else ""))
        basis = fact.get("basis") or ""
        if basis:
            lines.append(f"  基础表：{basis}")
        if start and end:
            lines.append(f"  区间：{start} ~ {end}")
        if not rows:
            lines.append("  结果：区间内没有数据。")
            usable += 1
            continue
        lines.append("  " + " | ".join(str(column) for column in columns))
        for row in rows[:FACT_ROW_LIMIT]:
            lines.append("  " + " | ".join(_fmt_value(value) for value in row))
        if fact.get("truncated") or len(rows) > FACT_ROW_LIMIT:
            lines.append(f"  （仅显示前 {FACT_ROW_LIMIT} 行）")
        lines.append("  来源：数据中台指标，可直接引用，不得改写数值。")
        usable += 1
    if not usable and len(lines) == 1:
        return ""
    lines.append("以上数字来自 ERP 数据库的治理指标；涉及制度、流程、原因的问题仍需引用文档。")
    return "\n".join(lines)


def log_plan(plan: RoutePlan, ctx: QueryContext, latency_ms: int = 0) -> None:
    """One audit row per routed question, so thresholds can be tuned from data."""
    if plan.route == ROUTE_RETRIEVAL:
        return
    targets = ",".join(hit.metric.get("code") or "" for hit in plan.metrics)
    log_query(
        ctx,
        "route",
        targets or None,
        None,
        0,
        denied=False,
        latency_ms=latency_ms,
        status="OK",
        error_message=f"{plan.route} score={plan.score:.2f} reasons={'; '.join(plan.reasons)}",
        question=plan.question,
    )
