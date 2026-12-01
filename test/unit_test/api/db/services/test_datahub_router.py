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
"""Pure-function tests for the retrieval/SQL router (no database, no LLM)."""

from api.db.services import datahub_router as router

METRICS = [
    {
        "code": "purchase_order_amount",
        "name": "采购订单金额",
        "unit": "元",
        "tags": ["采购金额", "采购总额"],
        "space_ids": [],
        "current_version": 1,
        "definition": {"grain": "month", "time_column": "o.order_date"},
    },
    {
        "code": "order_fulfillment_rate",
        "name": "订单履约率",
        "unit": "ratio",
        "tags": ["履约率"],
        "space_ids": ["space:dept-100"],
        "current_version": 1,
        "definition": {"grain": "month", "time_column": "o.order_date"},
    },
    {
        "code": "receipt_rejection_rate",
        "name": "收货拒收率",
        "unit": "ratio",
        "tags": [],
        "space_ids": ["space:dept-201"],
        "current_version": 1,
        "definition": {"grain": "month", "time_column": "r.receipt_date"},
    },
]


def _plan(question, space_ids=None):
    return router.plan("tenant", question, space_ids=space_ids, metrics=METRICS)


def test_metric_question_routes_to_sql():
    decision = _plan("2026年10月采购订单金额是多少？")
    assert decision.route == router.ROUTE_SQL
    assert decision.score >= router.SQL_THRESHOLD
    assert decision.metrics[0].metric["code"] == "purchase_order_amount"


def test_spoken_alias_routes_to_sql():
    decision = _plan("上月采购总额合计多少")
    assert decision.route == router.ROUTE_SQL
    assert decision.metrics[0].metric["code"] == "purchase_order_amount"


def test_policy_question_routes_to_retrieval():
    decision = _plan("采购订单审批流程是什么，需要哪些材料？")
    assert decision.route == router.ROUTE_RETRIEVAL
    assert decision.metrics == []


def test_reason_question_routes_to_mixed():
    decision = _plan("订单履约率为什么下降")
    assert decision.route == router.ROUTE_MIXED
    assert decision.wants_data is True


def test_restricted_metric_reports_denial_without_space():
    decision = _plan("订单履约率是多少", space_ids=[])
    assert decision.route == router.ROUTE_DENIED
    assert decision.metrics[0].metric["code"] == "order_fulfillment_rate"
    assert decision.wants_data is True


def test_restricted_metric_visible_with_space():
    decision = _plan("订单履约率是多少", space_ids=["space:dept-100"])
    assert decision.metrics[0].metric["code"] == "order_fulfillment_rate"


def test_mixed_wording_does_not_sink_a_named_metric():
    # "怎么解释" contains the policy word "怎么"; the document penalty must not
    # push a named metric below the grey zone and drop it.
    decision = _plan("订单履约率怎么解释")
    assert decision.route == router.ROUTE_MIXED
    assert decision.metrics[0].metric["code"] == "order_fulfillment_rate"


def test_no_metric_hit_is_capped_at_grey_zone():
    score, hits, _ = router.score_metrics("这个月有多少", METRICS)
    assert hits == []
    assert score <= router.GREY_THRESHOLD


def test_two_metrics_are_kept_when_close():
    decision = _plan("采购订单金额和订单履约率对比")
    codes = [hit.metric["code"] for hit in decision.metrics]
    assert "purchase_order_amount" in codes


def test_fact_block_renders_rows_and_basis():
    decision = _plan("2026年10月采购订单金额是多少？")
    facts = [
        {
            "metric": {"code": "purchase_order_amount", "name": "采购订单金额", "unit": "元"},
            "columns": ["purchase_order_amount", "period"],
            "rows": [[87000.0, "2026-10"]],
            "row_count": 1,
            "basis": "ry-vue.erp_purchase_order",
        }
    ]
    block = router.build_fact_block(decision, facts, "2026-08-01", "2026-10-31")
    assert "[数据事实]" in block
    assert "87000" in block
    assert "ry-vue.erp_purchase_order" in block


def test_fact_block_reports_denial_instead_of_empty():
    decision = _plan("订单履约率是多少", space_ids=["space:dept-100"])
    facts = [{"metric": {"code": "order_fulfillment_rate", "name": "订单履约率"}, "denied": True, "reason": "denied by metric space scope", "rows": []}]
    block = router.build_fact_block(decision, facts)
    assert "无权查看" in block
    assert "这不是没有数据" in block


def test_fact_block_empty_when_no_data_route():
    decision = _plan("采购订单审批流程是什么")
    assert router.build_fact_block(decision, []) == ""


def test_context_for_normalizes_string_space_ids():
    ctx = router.context_for("tenant", {"space_ids": "space:dept-100, space:dept-101", "trace_id": "  abc123  "})
    assert ctx.space_ids == ["space:dept-100", "space:dept-101"]
    assert ctx.trace_id == "abc123"

def test_l1_eligible_only_for_unmatched_data_questions():
    # "上个月采购一共花了多少钱" names no metric: L0 leaves it on documents, which
    # is exactly the gap the model fallback exists for.
    decision = _plan("上个月采购一共花了多少钱")
    assert decision.metrics == []
    assert router.l1_eligible(decision, decision.question) is True


def test_l1_not_eligible_for_policy_questions():
    decision = _plan("采购订单审批流程是什么，需要哪些材料？")
    assert router.l1_eligible(decision, decision.question) is False


def test_l1_not_eligible_when_a_metric_already_matched():
    decision = _plan("2026年10月采购订单金额是多少？")
    assert decision.metrics
    assert router.l1_eligible(decision, decision.question) is False


def test_l1_answer_parsing_accepts_only_known_codes():
    assert router.parse_l1_answer('{"metric": "purchase_order_amount"}', METRICS) == "purchase_order_amount"
    assert router.parse_l1_answer('{"metric": "none"}', METRICS) is None
    assert router.parse_l1_answer('{"metric": "not_a_metric"}', METRICS) is None
    assert router.parse_l1_answer("no idea", METRICS) is None


def test_l1_pick_becomes_a_sql_plan():
    decision = _plan("上个月采购一共花了多少钱")
    refined = router.apply_l1(decision, METRICS[0])
    assert refined.route == router.ROUTE_SQL
    assert refined.wants_data is True
    assert refined.metrics[0].metric["code"] == "purchase_order_amount"
    assert "l1_pick" in refined.reasons


def test_l1_pick_keeps_mixed_route_for_why_questions():
    decision = _plan("上个月采购为什么花了这么多钱")
    refined = router.apply_l1(decision, METRICS[0])
    assert refined.route == router.ROUTE_MIXED
