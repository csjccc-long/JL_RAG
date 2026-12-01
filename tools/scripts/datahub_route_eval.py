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
"""Routing evaluation set: 50 questions, three classes, one confusion matrix.

The router (api/db/services/datahub_router.py) has two thresholds, so "it works"
is not a feeling: this script labels every question with the route it *should*
take, runs the real L0 planner against the live dictionary, and prints the
confusion matrix plus the cost of each mistake class.

Run inside the container (it needs the api package and the platform DB):

    docker exec ragflowv26-ragflow-cpu-1 python /ragflow/tools/scripts/datahub_route_eval.py

Exit code is 1 when accuracy drops below --min-accuracy (default 0.90), so it
can gate a release.
"""

import argparse
import json
from collections import Counter

from api.db.services import datahub_router

# expected: sql = must come from metrics, retrieval = must come from documents,
# mixed = both (the answer needs the number and the rule behind it).
CASES = [
    # --- 18 data questions: every metric is asked at least once ---------------
    ("2026年10月采购订单金额是多少", "sql", "purchase_order_amount"),
    ("今年采购金额合计", "sql", "purchase_order_amount"),
    ("采购总额按月份列出来", "sql", "purchase_order_amount"),
    ("上个月采购下单金额", "sql", "purchase_order_amount"),
    ("本月订单总金额是多少", "sql", "purchase_order_amount"),
    ("客单价是多少", "sql", "avg_order_amount"),
    ("平均订单金额按月份", "sql", "avg_order_amount"),
    ("今年客单价趋势", "sql", "avg_order_amount"),
    ("订单履约率", "sql", "order_fulfillment_rate"),
    ("本月履约率是多少", "sql", "order_fulfillment_rate"),
    ("履约率按月份统计", "sql", "order_fulfillment_rate"),
    ("逾期订单率", "sql", "overdue_order_rate"),
    ("逾期率是多少", "sql", "overdue_order_rate"),
    ("来料不合格率", "sql", "receipt_rejection_rate"),
    ("收货拒收率按月份", "sql", "receipt_rejection_rate"),
    ("库存金额合计", "sql", "inventory_amount"),
    ("合同金额是多少", "sql", "contract_amount"),
    ("审批通过率", "sql", "approval_pass_rate"),
    # --- 16 policy questions: no number is requested --------------------------
    ("采购订单审批流程是什么", "retrieval", None),
    ("供应商准入需要哪些材料", "retrieval", None),
    ("收货流程怎么走", "retrieval", None),
    ("合同签订有什么规定", "retrieval", None),
    ("采购申请怎么提交", "retrieval", None),
    ("差旅报销制度", "retrieval", None),
    ("请假流程", "retrieval", None),
    ("库存盘点制度", "retrieval", None),
    ("付款条件有哪些规定", "retrieval", None),
    ("采购权限怎么划分", "retrieval", None),
    ("供应商评级标准", "retrieval", None),
    ("质量异常处理流程", "retrieval", None),
    ("订单变更需要谁审批", "retrieval", None),
    ("入库单据要求", "retrieval", None),
    ("采购计划编制方法", "retrieval", None),
    ("合同归档要求", "retrieval", None),
    # --- 16 mixed questions: a number plus the reason behind it ---------------
    ("订单履约率为什么下降", "mixed", "order_fulfillment_rate"),
    ("采购金额为什么超预算", "mixed", "purchase_order_amount"),
    ("库存金额这么高是什么原因", "mixed", "inventory_amount"),
    ("逾期率上升怎么解释", "mixed", "overdue_order_rate"),
    ("客单价下降的原因", "mixed", "avg_order_amount"),
    ("审批通过率低说明什么", "mixed", "approval_pass_rate"),
    ("合同金额和预算差异原因", "mixed", "contract_amount"),
    ("收货拒收率高怎么办", "mixed", "receipt_rejection_rate"),
    ("履约率怎么提升", "mixed", "order_fulfillment_rate"),
    ("采购金额趋势说明了什么", "mixed", "purchase_order_amount"),
    ("库存金额变化原因", "mixed", "inventory_amount"),
    ("逾期订单如何处理", "mixed", "overdue_order_rate"),
    ("审批通过率为什么波动", "mixed", "approval_pass_rate"),
    ("合同金额超支怎么办", "mixed", "contract_amount"),
    ("客单价同比变化原因", "mixed", "avg_order_amount"),
    ("采购申请金额异常的原因", "mixed", "purchase_request_amount"),
]

ROUTES = ("sql", "retrieval", "mixed")


def evaluate(tenant_id: str, space_ids: list) -> dict:
    metrics = datahub_router.metric_dictionary(tenant_id)
    matrix = Counter()
    missed_metric = []
    failures = []
    for question, expected, metric_code in CASES:
        plan = datahub_router.plan(tenant_id, question, space_ids=space_ids, metrics=metrics)
        actual = plan.route
        matrix[(expected, actual)] += 1
        got = [hit.metric.get("code") for hit in plan.metrics]
        if actual != expected or (metric_code and metric_code not in got):
            failures.append(
                {
                    "question": question,
                    "expected": expected,
                    "actual": actual,
                    "expected_metric": metric_code,
                    "metrics": got,
                    "score": round(plan.score, 2),
                    "reasons": plan.reasons,
                }
            )
        if metric_code and metric_code not in got:
            missed_metric.append(question)
    per_class = {}
    for route in ROUTES:
        total = sum(count for (expected, actual), count in matrix.items() if expected == route)
        correct = matrix[(route, route)]
        per_class[route] = {"total": total, "correct": correct, "recall": round(correct / total, 4) if total else None}
    correct = sum(matrix[(route, route)] for route in ROUTES)
    total = len(CASES)
    return {
        "total": total,
        "correct": correct,
        "accuracy": round(correct / total, 4),
        "per_class": per_class,
        "confusion": {f"{expected}->{actual}": count for (expected, actual), count in sorted(matrix.items())},
        "metric_hits": total - len(missed_metric),
        "failures": failures,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tenant-id", default="b310429cd69d11f18bd92b7a88de7b82")
    parser.add_argument("--space-ids", default="space:dept-100")
    parser.add_argument("--min-accuracy", type=float, default=0.90)
    parser.add_argument("--json", default="")
    args = parser.parse_args()
    space_ids = [item.strip() for item in args.space_ids.split(",") if item.strip()]
    report = evaluate(args.tenant_id, space_ids)
    text = json.dumps(report, ensure_ascii=False, indent=2)
    print(text)
    if args.json:
        with open(args.json, "w", encoding="utf-8") as handle:
            handle.write(text)
    raise SystemExit(0 if report["accuracy"] >= args.min_accuracy else 1)


if __name__ == "__main__":
    main()
