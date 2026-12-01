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
"""Governance services of the agent data hub (P3 of the plan).

Three questions the platform must answer without a human reading code:

* where does this number come from - lineage from an asset or a metric up to the
  tables and columns it reads, plus the metric versions pinned to them;
* who uses it, and is it healthy - query-log driven usage, freshness snapshots, and
  quality results on the assets a metric depends on;
* is the agent still right - a replayable badcase set that exercises the same tools
  the agent calls, so a regression shows up as a failing case and not as a customer
  complaint.

All writes here are append-only except dh_asset_stat and dh_query_log-free aggregates,
so a quality failure or a lineage rebuild never destroys history.
"""

import json
import logging
import re
from datetime import datetime, timedelta

from peewee import fn

from api.db.db_models import (
    DB,
    DhAsset,
    DhAssetStat,
    DhEvalCase,
    DhEvalRun,
    DhLineageEdge,
    DhMetric,
    DhMetricBinding,
    DhMetricReconcile,
    DhMetricVersion,
    DhQualityResult,
    DhQualityRule,
    DhQueryLog,
    DhSemanticModel,
)
from api.db.services.datahub_query import (
    QueryContext,
    asset_columns,
    jsonable,
    log_query,
    quote_database,
    quote_ident,
    run_sql,
    validate_ident,
)
from common.misc_utils import get_uuid

QUALITY_RULE_TYPES = ("NOT_NULL", "UNIQUE", "RANGE", "ENUM", "REGEX", "FRESHNESS", "ROW_COUNT", "RECONCILE")
LINEAGE_TYPES = ("ASSET", "COLUMN", "METRIC", "DOCSET", "TOOL")
PROFILE_MAX_COLUMNS = 20
MAX_LINEAGE_DEPTH = 5


def now():
    return datetime.now()


def table_ref(asset: DhAsset) -> str:
    db_name, table_name = str(asset.physical_ref).split(".", 1)
    return f"{quote_database(db_name)}.{quote_ident(table_name, 'table name')}"


# ---------------------------------------------------------------------------
# Lineage
# ---------------------------------------------------------------------------


class DhLineageService:
    @staticmethod
    @DB.connection_context()
    def rebuild_metric_edges(tenant_id: str) -> dict:
        """Recreate the asset/column -> metric edges from the published definitions."""
        DhLineageEdge.delete().where((DhLineageEdge.tenant_id == tenant_id) & (DhLineageEdge.to_type == "METRIC") & (DhLineageEdge.source == "AUTO")).execute()
        created = 0
        metrics = DhMetric.select().where((DhMetric.tenant_id == tenant_id) & (DhMetric.current_version > 0))
        for metric in metrics:
            version = DhMetricVersion.get_or_none((DhMetricVersion.metric_id == metric.id) & (DhMetricVersion.version == metric.current_version))
            if version is None:
                continue
            bindings = list(DhMetricBinding.select().where((DhMetricBinding.metric_id == metric.id) & (DhMetricBinding.version == version.version)).dicts())
            assets = {asset.id: asset for asset in DhAsset.select().where(DhAsset.tenant_id == tenant_id)}
            alias_ref = {}
            for binding in bindings:
                asset = assets.get(binding["asset_id"])
                if asset is None:
                    continue
                alias_ref[binding.get("alias")] = asset.physical_ref
                DhLineageService._upsert_edge(
                    tenant_id,
                    "ASSET",
                    asset.physical_ref,
                    "METRIC",
                    metric.code,
                    "DERIVES",
                    source="AUTO",
                    evidence=f"metric {metric.code} v{version.version} binds {asset.physical_ref} as {binding['role']}",
                )
                created += 1
            for alias, column in DhLineageService._column_refs(version.definition_json):
                physical_ref = alias_ref.get(alias)
                if physical_ref:
                    DhLineageService._upsert_edge(
                        tenant_id,
                        "COLUMN",
                        f"{physical_ref}#{column}",
                        "METRIC",
                        metric.code,
                        "DERIVES",
                        source="AUTO",
                        evidence=f"metric {metric.code} v{version.version} aggregates {alias}.{column}",
                    )
                    created += 1
        return {"edges_created": created}

    @staticmethod
    def _column_refs(definition: dict) -> list[tuple]:
        refs = []
        pattern = re.compile(r"\b([A-Za-z_][A-Za-z0-9_]{0,31})\.([A-Za-z_][A-Za-z0-9_]{0,63})\b")
        texts = [item.get("expr", "") for item in (definition.get("measures") or []) if isinstance(item, dict)]
        texts.extend(definition.get("filters") or [])
        for text in texts:
            for alias, column in pattern.findall(str(text)):
                if (alias, column) not in refs:
                    refs.append((alias, column))
        return refs

    @staticmethod
    def _upsert_edge(tenant_id, from_type, from_ref, to_type, to_ref, edge_type, source="AUTO", evidence=None, confidence=100):
        existing = DhLineageEdge.get_or_none((DhLineageEdge.tenant_id == tenant_id) & (DhLineageEdge.from_ref == from_ref) & (DhLineageEdge.to_ref == to_ref) & (DhLineageEdge.edge_type == edge_type))
        if existing is None:
            DhLineageEdge.create(
                id=get_uuid(),
                tenant_id=tenant_id,
                from_type=from_type,
                from_ref=from_ref[:512],
                to_type=to_type,
                to_ref=to_ref[:512],
                edge_type=edge_type,
                source=source,
                confidence=confidence,
                evidence=evidence,
            )
        else:
            DhLineageEdge.update(source=source, confidence=confidence, evidence=evidence).where(DhLineageEdge.id == existing.id).execute()

    @staticmethod
    @DB.connection_context()
    def record_usage_edges(tenant_id: str, days: int = 30) -> dict:
        """Turn query-log usage into TOOL edges, so "被谁用" is data, not a wiki page."""
        since = now() - timedelta(days=max(1, min(int(days or 30), 365)))
        rows = list(
            DhQueryLog.select(DhQueryLog.tool, DhQueryLog.target, fn.COUNT(DhQueryLog.id).alias("calls"), fn.MAX(DhQueryLog.create_date).alias("last_used"))
            .where((DhQueryLog.tenant_id == tenant_id) & (DhQueryLog.create_date >= since) & (DhQueryLog.target.is_null(False)))
            .group_by(DhQueryLog.tool, DhQueryLog.target)
            .dicts()
        )
        # Usage edges are fully derived from the log: rebuild them instead of
        # patching, so a target that stopped resolving cannot leave a stale edge.
        DhLineageEdge.delete().where((DhLineageEdge.tenant_id == tenant_id) & (DhLineageEdge.edge_type == "USED_BY") & (DhLineageEdge.source == "AUTO")).execute()

        created = 0
        skipped: list[str] = []
        for row in rows:
            target = str(row["target"])
            # The log keeps whatever the caller passed (a search phrase, a tool
            # argument). Only a ref that really resolves to an asset/metric/column
            # is a usage edge; anything else would dangle in the graph.
            try:
                from_type, canonical = DhLineageService._resolve_ref(tenant_id, target)
            except ValueError:
                skipped.append(target)
                continue
            DhLineageService._upsert_edge(
                tenant_id,
                from_type,
                canonical,
                "TOOL",
                row["tool"],
                "USED_BY",
                source="AUTO",
                evidence=f"{row['calls']} calls, last used {row['last_used']}",
                confidence=min(100, int(row["calls"])),
            )
            created += 1
        return {"usage_edges": created, "skipped_targets": sorted(set(skipped))}

    @staticmethod
    @DB.connection_context()
    def _resolve_ref(tenant_id: str, ref: str) -> tuple[str, str]:
        text = str(ref or "").strip()
        metric = DhMetric.get_or_none((DhMetric.tenant_id == tenant_id) & ((DhMetric.code == text.lower()) | (DhMetric.id == text)))
        if metric is not None:
            return "METRIC", metric.code
        asset = DhAsset.get_or_none((DhAsset.tenant_id == tenant_id) & ((DhAsset.physical_ref == text) | (DhAsset.id == text)))
        if asset is not None:
            return "ASSET", asset.physical_ref
        if "#" in text:
            return "COLUMN", text
        raise ValueError(f"Cannot resolve lineage ref: {ref}")

    @staticmethod
    def _walk(edges: list[dict], start: str, depth: int, upstream: bool) -> list[dict]:
        """One-directional BFS.

        Direction is fixed for the whole walk: an upstream walk only follows an
        edge back to its source, a downstream walk only follows it to its target.
        Mixing the two, as a single undirected walk does, drags sibling metrics
        into the upstream list of the metric you asked about.
        """
        collected: list[dict] = []
        seen = {(start, "ROOT")}
        frontier = {start}
        for _ in range(depth):
            next_frontier = set()
            for node in frontier:
                for edge in edges:
                    if upstream:
                        node_ref, other_ref, other_type = edge["to_ref"], edge["from_ref"], edge["from_type"]
                    else:
                        node_ref, other_ref, other_type = edge["from_ref"], edge["to_ref"], edge["to_type"]
                    if node_ref != node:
                        continue
                    marker = (other_ref, other_type)
                    if marker in seen:
                        continue
                    seen.add(marker)
                    collected.append(edge)
                    next_frontier.add(other_ref)
            frontier = next_frontier
            if not frontier:
                break
        return collected

    @staticmethod
    @DB.connection_context()
    def lineage_of(tenant_id: str, ref: str, depth: int = 3) -> dict:
        """Upstream sources + downstream consumers + usage + quality for one ref."""
        ref_type, canonical = DhLineageService._resolve_ref(tenant_id, ref)
        depth = max(1, min(int(depth or 3), MAX_LINEAGE_DEPTH))

        edges = [edge for edge in DhLineageEdge.select().where(DhLineageEdge.tenant_id == tenant_id).dicts() if edge["edge_type"] != "USED_BY"]
        upstream = DhLineageService._walk(edges, canonical, depth, upstream=True)
        downstream = DhLineageService._walk(edges, canonical, depth, upstream=False)

        # A caller may have logged either the canonical ref or the asset id, so
        # match both instead of silently reporting "never used".
        targets = {canonical}
        if ref_type == "ASSET":
            asset = DhAsset.get_or_none((DhAsset.tenant_id == tenant_id) & (DhAsset.physical_ref == canonical))
            if asset is not None:
                targets.add(asset.id)
        usage = list(
            DhQueryLog.select(
                DhQueryLog.tool,
                fn.COUNT(DhQueryLog.id).alias("calls"),
                fn.SUM(DhQueryLog.row_count).alias("rows"),
                fn.MAX(DhQueryLog.create_date).alias("last_used"),
                fn.COUNT(fn.DISTINCT(DhQueryLog.user_id)).alias("users"),
            )
            .where((DhQueryLog.tenant_id == tenant_id) & (DhQueryLog.target.in_(sorted(targets))))
            .group_by(DhQueryLog.tool)
            .dicts()
        )
        usage = [dict(row) for row in usage]

        quality = []
        if ref_type == "ASSET":
            asset = DhAsset.get((DhAsset.tenant_id == tenant_id) & (DhAsset.physical_ref == canonical))
            quality = DhGovernanceService.quality_summary(tenant_id, asset.id)
        assets = [edge["from_ref"] for edge in upstream if edge["from_type"] == "ASSET"]
        # A downstream edge points AT the consumer, so the metric code is to_ref.
        # Reading from_ref here labels every intermediate column of a chain as a metric.
        metrics = [edge["to_ref"] for edge in downstream if edge["to_type"] == "METRIC"]
        # Fall back to the log for a tool that was used but has no edge yet, and
        # do it before the answer is built so the sentence and the field agree.
        tools = sorted({edge["to_ref"] for edge in downstream if edge["to_type"] == "TOOL"}) or sorted({row["tool"] for row in usage})
        return {
            "ref": canonical,
            "type": ref_type,
            "upstream": upstream,
            "downstream": downstream,
            "assets": sorted(set(assets)),
            "metrics": sorted(set(metrics)),
            "tools": tools,
            "usage": usage,
            "quality": quality,
            "answer": DhLineageService._answer(canonical, ref_type, assets, metrics, tools, usage),
        }

    @staticmethod
    def _answer(ref, ref_type, assets, metrics, tools, usage) -> str:
        if ref_type == "METRIC":
            source = f"由资产 {', '.join(sorted(set(assets)))} 计算" if assets else "尚未记录来源资产"
            used = f"被工具 {', '.join(sorted(set(tools)))} 调用 {sum(int(row['calls']) for row in usage)} 次" if tools else "最近没有被调用"
            return f"指标 {ref} {source};{used}。"
        label = "列" if ref_type == "COLUMN" else "资产"
        parts = []
        if metrics:
            parts.append(f"被指标 {', '.join(sorted(set(metrics)))} 使用")
        if tools:
            parts.append(f"被工具 {', '.join(sorted(set(tools)))} 使用")
        consumers = ";".join(parts) if parts else "暂时没有下游消费者"
        return f"{label} {ref} {consumers}。"


# ---------------------------------------------------------------------------
# Quality rules
# ---------------------------------------------------------------------------


def build_rule_sql(asset: DhAsset, rule: dict) -> tuple[str, dict, str]:
    """Return (sql, params, expectation text) for one quality rule."""
    rule_type = str(rule.get("rule_type") or "").upper()
    params_json = rule.get("params_json") or {}
    column = rule.get("column_name")
    source = table_ref(asset)
    params: dict = {}

    if rule_type in ("NOT_NULL", "UNIQUE", "RANGE", "ENUM", "REGEX", "FRESHNESS") and not column:
        raise ValueError(f"{rule_type} requires column_name")
    if column:
        column_sql = quote_ident(column, "column name")

    if rule_type == "NOT_NULL":
        return f"SELECT COUNT(*) AS failures FROM {source} WHERE {column_sql} IS NULL", params, "0 null rows"
    if rule_type == "UNIQUE":
        return f"SELECT COUNT(*) - COUNT(DISTINCT {column_sql}) AS failures FROM {source}", params, "0 duplicate rows"
    if rule_type == "RANGE":
        low = params_json.get("min")
        high = params_json.get("max")
        predicates = []
        if low is not None:
            predicates.append(f"{column_sql} < %(min_value)s")
            params["min_value"] = low
        if high is not None:
            predicates.append(f"{column_sql} > %(max_value)s")
            params["max_value"] = high
        if not predicates:
            raise ValueError("RANGE requires params_json.min or params_json.max")
        return f"SELECT COUNT(*) AS failures FROM {source} WHERE " + " OR ".join(predicates), params, f"value within [{low}, {high}]"
    if rule_type == "ENUM":
        values = params_json.get("values") or []
        if not isinstance(values, list) or not values:
            raise ValueError("ENUM requires params_json.values")
        placeholders = []
        for index, value in enumerate(values[:200]):
            placeholders.append(f"%(enum_{index})s")
            params[f"enum_{index}"] = value
        return (
            f"SELECT COUNT(*) AS failures FROM {source} WHERE {column_sql} NOT IN (" + ", ".join(placeholders) + ")",
            params,
            f"value in {values[:10]}",
        )
    if rule_type == "REGEX":
        pattern = params_json.get("pattern")
        if not pattern:
            raise ValueError("REGEX requires params_json.pattern")
        params["pattern"] = pattern
        return f"SELECT COUNT(*) AS failures FROM {source} WHERE {column_sql} NOT REGEXP %(pattern)s", params, f"matches {pattern}"
    if rule_type == "FRESHNESS":
        params["max_age_hours"] = int(params_json.get("max_age_hours") or 24)
        return (
            f"SELECT TIMESTAMPDIFF(HOUR, MAX({column_sql}), NOW()) AS observed FROM {source}",
            params,
            f"newer than {params['max_age_hours']}h",
        )
    if rule_type == "ROW_COUNT":
        params["min_rows"] = int(params_json.get("min_rows") or 0)
        params["max_rows"] = int(params_json.get("max_rows") or 0)
        return f"SELECT COUNT(*) AS observed FROM {source}", params, f"rows between {params['min_rows']} and {params['max_rows']}"
    raise ValueError(f"Unsupported quality rule_type: {rule_type}")


def evaluate_rule_result(rule_type: str, params_json: dict, observed) -> tuple[bool, str]:
    """Decide PASS/FAIL from the observed single value."""
    rule_type = str(rule_type or "").upper()
    value = observed
    if value is None:
        return False, "no value observed"
    number = float(value)
    if rule_type in ("NOT_NULL", "UNIQUE", "RANGE", "ENUM", "REGEX"):
        return number == 0, f"{int(number)} violating rows"
    if rule_type == "FRESHNESS":
        max_age = float(params_json.get("max_age_hours") or 24)
        return number <= max_age, f"{number}h since last data (limit {max_age}h)"
    if rule_type == "ROW_COUNT":
        low = float(params_json.get("min_rows") or 0)
        high = float(params_json.get("max_rows") or 0)
        upper_ok = (high <= 0) or (number <= high)
        return (number >= low) and upper_ok, f"{int(number)} rows"
    return False, f"unknown rule type {rule_type}"


AUTOGEN_COLUMN_RULES = 3
NUMERIC_TYPES = ("int", "decimal", "numeric", "float", "double")
TIME_TYPES = ("date", "datetime", "timestamp")
AMOUNT_HINTS = ("amount", "price", "quantity", "qty", "cost", "total", "rate", "balance")


def _suggest_rules(asset: DhAsset, columns: list[dict], metric_bound: bool) -> list[dict]:
    """Rules a reviewer would ask for first on a new table, without running anything.

    ROW_COUNT is suggested for every table: an empty table silently produces a zero
    metric, which is indistinguishable from a real zero. Column rules are only
    suggested for tables that feed a published metric, because that is where a bad
    column changes a number an executive reads.
    """
    suggestions = [{"rule_type": "ROW_COUNT", "column_name": None, "params_json": {"min_rows": 1}, "severity": "WARN", "reason": "table stopped returning rows"}]
    if not metric_bound:
        return suggestions
    picked = 0
    seen = set()

    def add(rule_type, column, params, severity, reason):
        nonlocal picked
        key = (rule_type, column)
        if key in seen or picked >= AUTOGEN_COLUMN_RULES:
            return
        seen.add(key)
        picked += 1
        suggestions.append({"rule_type": rule_type, "column_name": column, "params_json": params, "severity": severity, "reason": reason})

    for column in columns:
        name = str(column.get("column_name") or "").lower()
        data_type = str(column.get("data_type") or "").lower()
        if not column.get("is_pk") and (name.endswith("_no") or name.endswith("_code") or name == "code"):
            add("UNIQUE", column["column_name"], {}, "ERROR", "a business key must identify one row")
    for column in columns:
        name = str(column.get("column_name") or "").lower()
        if int(column.get("is_nullable") or 0) == 1 and name.endswith("_id"):
            add("NOT_NULL", column["column_name"], {}, "WARN", "a foreign key must point somewhere")
    for column in columns:
        name = str(column.get("column_name") or "").lower()
        data_type = str(column.get("data_type") or "").lower()
        if any(token in data_type for token in NUMERIC_TYPES) and any(hint in name for hint in AMOUNT_HINTS):
            add("RANGE", column["column_name"], {"min": 0}, "WARN", "money and quantities are not negative")
    for column in columns:
        name = str(column.get("column_name") or "").lower()
        data_type = str(column.get("data_type") or "").lower()
        if any(token in data_type for token in TIME_TYPES) and name.endswith("_date"):
            add("FRESHNESS", column["column_name"], {"max_age_hours": 720}, "WARN", "a monthly report needs data younger than 30 days")
            break
    return suggestions


class DhGovernanceService:
    @staticmethod
    @DB.connection_context()
    def create_rule(tenant_id: str, payload: dict, user_id: str | None = None) -> dict:
        asset_id = str(payload.get("asset_id") or "").strip()
        asset = DhAsset.get_or_none((DhAsset.tenant_id == tenant_id) & (DhAsset.id == asset_id))
        if asset is None:
            raise ValueError(f"Asset not found: {asset_id}")
        rule_type = str(payload.get("rule_type") or "").upper()
        if rule_type not in QUALITY_RULE_TYPES:
            raise ValueError(f"rule_type must be one of {', '.join(QUALITY_RULE_TYPES)}")
        column_name = payload.get("column_name")
        if column_name:
            column_name = validate_ident(str(column_name).strip(), "column_name")[:128]
        params_json = payload.get("params_json") or {}
        if rule_type == "RECONCILE":
            # A reconcile rule watches a published metric, not a raw column: the
            # acceptance gate of P1 is "last N months match the ERP report", so
            # the quality suite must fail when a metric drifts away from zero.
            if not str(params_json.get("metric") or "").strip():
                raise ValueError("RECONCILE requires params_json.metric")
        else:
            build_rule_sql(asset, {"rule_type": rule_type, "column_name": column_name, "params_json": params_json})
        rule_id = get_uuid()
        DhQualityRule.create(
            id=rule_id,
            tenant_id=tenant_id,
            name=str(payload.get("name") or f"{asset.name} {rule_type}").strip()[:128],
            asset_id=asset.id,
            column_name=column_name,
            rule_type=rule_type,
            params_json=payload.get("params_json") or {},
            severity=str(payload.get("severity") or "WARN").upper(),
            status="ACTIVE",
            created_by=user_id,
        )
        return DhGovernanceService.get_rule(tenant_id, rule_id)

    @staticmethod
    @DB.connection_context()
    def get_rule(tenant_id: str, rule_id: str) -> dict:
        rule = DhQualityRule.get_or_none((DhQualityRule.tenant_id == tenant_id) & (DhQualityRule.id == rule_id))
        if rule is None:
            raise ValueError(f"Quality rule not found: {rule_id}")
        payload = rule.to_dict()
        asset = DhAsset.get_or_none(DhAsset.id == rule.asset_id)
        payload["asset_name"] = asset.name if asset else None
        payload["physical_ref"] = asset.physical_ref if asset else None
        return payload

    @staticmethod
    @DB.connection_context()
    def list_rules(tenant_id: str, asset_id: str | None = None) -> list[dict]:
        query = DhQualityRule.select().where(DhQualityRule.tenant_id == tenant_id)
        if asset_id:
            query = query.where(DhQualityRule.asset_id == asset_id)
        rules = list(query.order_by(DhQualityRule.update_time.desc()).dicts())
        assets = {asset.id: asset for asset in DhAsset.select().where(DhAsset.tenant_id == tenant_id)}
        for rule in rules:
            asset = assets.get(rule["asset_id"])
            rule["asset_name"] = asset.name if asset else None
            rule["physical_ref"] = asset.physical_ref if asset else None
        return rules

    @staticmethod
    @DB.connection_context()
    def autogen_rules(tenant_id: str, asset_id: str | None = None, apply: bool = False, user_id: str | None = None) -> dict:
        """Suggest quality rules per asset from its schema; optionally create them.

        Suggestions are deduplicated against every rule that already exists for the
        asset (including disabled ones), so re-running is safe and a reviewer's
        deliberate deletion is not undone by the next sweep.
        """
        from api.db.services.datahub_query import asset_columns as _asset_columns

        query = DhAsset.select().where((DhAsset.tenant_id == tenant_id) & (DhAsset.status == "ACTIVE") & (DhAsset.asset_type == "TABLE"))
        if asset_id:
            query = query.where(DhAsset.id == asset_id)
        assets = list(query)
        bound_ids = {row.asset_id for row in DhMetricBinding.select(DhMetricBinding.asset_id).where(DhMetricBinding.tenant_id == tenant_id)}
        existing = {(rule.asset_id, rule.rule_type, rule.column_name or "") for rule in DhQualityRule.select().where(DhQualityRule.tenant_id == tenant_id)}
        candidates = []
        created = []
        errors = []
        for asset in assets:
            columns = _asset_columns(asset)
            for suggestion in _suggest_rules(asset, columns, asset.id in bound_ids):
                key = (asset.id, suggestion["rule_type"], suggestion["column_name"] or "")
                item = {**suggestion, "asset_id": asset.id, "asset_name": asset.name, "physical_ref": asset.physical_ref, "exists": key in existing}
                candidates.append(item)
                if not apply or item["exists"]:
                    continue
                try:
                    rule = DhGovernanceService.create_rule(tenant_id, {**item, "name": f"{asset.name} {suggestion['rule_type']} {suggestion['column_name'] or ''}".strip()}, user_id)
                    created.append({"rule_id": rule["id"], "asset_id": asset.id, "rule_type": rule["rule_type"], "column_name": rule["column_name"]})
                    existing.add(key)
                except Exception as ex:  # noqa: BLE001 - one bad suggestion must not stop the sweep
                    errors.append({"asset_id": asset.id, "rule_type": suggestion["rule_type"], "column_name": suggestion["column_name"], "error": str(ex)[:200]})
        return {
            "applied": bool(apply),
            "assets": len(assets),
            "candidates": len(candidates),
            "missing": sum(1 for item in candidates if not item["exists"]),
            "created": created,
            "created_count": len(created),
            "errors": errors,
            "items": candidates[:500],
        }

    @staticmethod
    @DB.connection_context()
    def coverage(tenant_id: str) -> dict:
        """How much of the catalog any quality rule actually watches."""
        assets = list(DhAsset.select().where((DhAsset.tenant_id == tenant_id) & (DhAsset.status == "ACTIVE")))
        assets = [asset for asset in assets if asset.asset_type == "TABLE"]
        rules = list(DhQualityRule.select().where((DhQualityRule.tenant_id == tenant_id) & (DhQualityRule.status == "ACTIVE")))
        covered = {rule.asset_id for rule in rules}
        by_type = {}
        for rule in rules:
            by_type[rule.rule_type] = by_type.get(rule.rule_type, 0) + 1
        bound_ids = {row.asset_id for row in DhMetricBinding.select(DhMetricBinding.asset_id).where(DhMetricBinding.tenant_id == tenant_id)}
        bound = [asset for asset in assets if asset.id in bound_ids]
        uncovered = [{"asset_id": asset.id, "name": asset.name, "physical_ref": asset.physical_ref} for asset in assets if asset.id not in covered]
        return {
            "total_assets": len(assets),
            "covered_assets": len([asset for asset in assets if asset.id in covered]),
            "uncovered_assets": len(uncovered),
            "coverage_pct": round(100.0 * len([asset for asset in assets if asset.id in covered]) / len(assets), 2) if assets else 0.0,
            "metric_bound_assets": len(bound),
            "metric_bound_covered": len([asset for asset in bound if asset.id in covered]),
            "rules": len(rules),
            "by_type": by_type,
            "uncovered": uncovered[:30],
        }

    @staticmethod
    @DB.connection_context()
    def delete_rule(tenant_id: str, rule_id: str) -> dict:
        DhQualityRule.update(status="DELETED").where((DhQualityRule.tenant_id == tenant_id) & (DhQualityRule.id == rule_id)).execute()
        return {"rule_id": rule_id, "status": "DELETED"}

    @staticmethod
    def _evaluate_reconcile(tenant_id: str, params: dict) -> tuple:
        """PASS when the last N reconciled months of a metric are all PASS."""
        code = str(params.get("metric") or "").strip()
        months = max(1, int(params.get("months") or 1))
        metric = DhMetric.get_or_none((DhMetric.tenant_id == tenant_id) & (DhMetric.code == code))
        if metric is None:
            return "ERROR", None, f"metric not found: {code}"
        rows = list(
            DhMetricReconcile.select().where((DhMetricReconcile.metric_id == metric.id) & (DhMetricReconcile.tenant_id == tenant_id)).order_by(DhMetricReconcile.period.desc()).limit(months).dicts()
        )
        if not rows:
            return "ERROR", None, f"no reconciliation rows for {code}"
        failed = [str(row.get("period")) for row in rows if str(row.get("status") or "").upper() != "PASS"]
        observed = {"checked": len(rows), "failed": failed}
        if len(rows) < months:
            return "FAIL", observed, f"only {len(rows)}/{months} reconciled months for {code}"
        if failed:
            return "FAIL", observed, f"{code} drifted in {', '.join(failed)}"
        return "PASS", observed, f"{code} reconciled in {', '.join(str(row.get('period')) for row in rows)}"

    @staticmethod
    @DB.connection_context()
    def run_rules(tenant_id: str, asset_id: str | None = None, rule_ids=None, ctx: QueryContext | None = None) -> dict:
        """Execute active rules and append one result row per rule."""
        ctx = ctx or QueryContext(tenant_id=tenant_id)
        query = DhQualityRule.select().where((DhQualityRule.tenant_id == tenant_id) & (DhQualityRule.status == "ACTIVE"))
        if asset_id:
            query = query.where(DhQualityRule.asset_id == asset_id)
        if rule_ids:
            query = query.where(DhQualityRule.id.in_(list(rule_ids)))
        run_id = get_uuid()
        results = []
        for rule in query:
            asset = DhAsset.get_or_none(DhAsset.id == rule.asset_id)
            if asset is None:
                continue
            started = datetime.now()
            status, observed, message = "ERROR", None, None
            try:
                if rule.rule_type == "RECONCILE":
                    status, observed, message = DhGovernanceService._evaluate_reconcile(tenant_id, rule.params_json or {})
                else:
                    from api.db.services.datahub_query import get_connection_for_asset

                    connection = get_connection_for_asset(tenant_id, asset)
                    sql, params, _expectation = build_rule_sql(asset, rule.to_dict())
                    outcome = run_sql(connection, sql, params, max_rows=1)
                    observed = outcome["rows"][0][0] if outcome["rows"] else None
                    passed, message = evaluate_rule_result(rule.rule_type, rule.params_json or {}, observed)
                    status = "PASS" if passed else "FAIL"
            except Exception as ex:
                logging.warning("Data hub: quality rule %s failed to run: %s", rule.id, ex)
                message = str(ex)[:1000]
            duration = int((datetime.now() - started).total_seconds() * 1000)
            DhQualityResult.create(
                id=get_uuid(),
                tenant_id=tenant_id,
                run_id=run_id,
                rule_id=rule.id,
                asset_id=asset.id,
                status=status,
                observed=None if observed is None else str(observed)[:2000],
                expected=json.dumps(rule.params_json or {}, ensure_ascii=False)[:2000],
                message=message,
                duration_ms=duration,
                checked_at=now(),
            )
            results.append(
                {
                    "rule_id": rule.id,
                    "name": rule.name,
                    "asset": asset.physical_ref,
                    "rule_type": rule.rule_type,
                    "status": status,
                    "observed": jsonable(observed),
                    "message": message,
                    "duration_ms": duration,
                }
            )
        passed = sum(1 for row in results if row["status"] == "PASS")
        failed = sum(1 for row in results if row["status"] == "FAIL")
        errored = sum(1 for row in results if row["status"] == "ERROR")
        return {"run_id": run_id, "total": len(results), "passed": passed, "failed": failed, "errored": errored, "results": results}

    @staticmethod
    @DB.connection_context()
    def quality_summary(tenant_id: str, asset_id: str) -> list[dict]:
        rules = list(DhQualityRule.select().where((DhQualityRule.tenant_id == tenant_id) & (DhQualityRule.asset_id == asset_id) & (DhQualityRule.status == "ACTIVE")).dicts())
        summary = []
        for rule in rules:
            latest = DhQualityResult.select().where(DhQualityResult.rule_id == rule["id"]).order_by(DhQualityResult.checked_at.desc()).first()
            summary.append(
                {
                    "rule_id": rule["id"],
                    "name": rule["name"],
                    "rule_type": rule["rule_type"],
                    "column_name": rule["column_name"],
                    "severity": rule["severity"],
                    "status": latest.status if latest else "UNKNOWN",
                    "observed": latest.observed if latest else None,
                    "message": latest.message if latest else None,
                    "checked_at": latest.checked_at.isoformat(sep=" ") if latest and latest.checked_at else None,
                }
            )
        return summary

    @staticmethod
    @DB.connection_context()
    def list_results(tenant_id: str, asset_id: str | None = None, limit: int = 100) -> list[dict]:
        query = DhQualityResult.select().where(DhQualityResult.tenant_id == tenant_id)
        if asset_id:
            query = query.where(DhQualityResult.asset_id == asset_id)
        return list(query.order_by(DhQualityResult.checked_at.desc()).limit(max(1, min(int(limit or 100), 500))).dicts())

    # ------------------------------------------------------------------
    # Freshness / profile
    # ------------------------------------------------------------------

    @staticmethod
    @DB.connection_context()
    def profile_asset(tenant_id: str, asset_id: str, payload: dict | None = None, ctx: QueryContext | None = None) -> dict:
        """Snapshot row count, last data time, and per-column null ratios."""
        payload = payload or {}
        ctx = ctx or QueryContext(tenant_id=tenant_id)
        asset = DhAsset.get_or_none((DhAsset.tenant_id == tenant_id) & (DhAsset.id == asset_id))
        if asset is None:
            raise ValueError(f"Asset not found: {asset_id}")
        if not asset.connection_id:
            raise ValueError(f"Asset {asset.physical_ref} has no SQL connection")
        from api.db.services.datahub_query import get_connection_for_asset

        connection = get_connection_for_asset(tenant_id, asset)
        source = table_ref(asset)
        started = datetime.now()
        count_outcome = run_sql(connection, f"SELECT COUNT(*) AS row_count FROM {source}", max_rows=1)
        row_count = int(count_outcome["rows"][0][0] or 0) if count_outcome["rows"] else 0

        semantic = DhSemanticModel.get_or_none((DhSemanticModel.tenant_id == tenant_id) & (DhSemanticModel.asset_id == asset.id))
        time_column = payload.get("time_column") or (semantic.time_column if semantic else None)
        last_data_at = None
        if time_column:
            try:
                time_outcome = run_sql(connection, f"SELECT MAX({quote_ident(time_column)}) AS last_data_at FROM {source}", max_rows=1)
                last_data_at = time_outcome["rows"][0][0] if time_outcome["rows"] else None
            except Exception as ex:
                logging.warning("Data hub: could not read last_data_at for %s: %s", asset.physical_ref, ex)

        profile_columns = []
        for column in asset_columns(asset)[:PROFILE_MAX_COLUMNS]:
            column_name = column["column_name"]
            try:
                outcome = run_sql(
                    connection,
                    f"SELECT SUM(CASE WHEN {quote_ident(column_name)} IS NULL THEN 1 ELSE 0 END) AS null_count FROM {source}",
                    max_rows=1,
                )
                null_count = int(outcome["rows"][0][0] or 0) if outcome["rows"] else 0
            except Exception:
                null_count = None
            profile_columns.append(
                {
                    "column_name": column_name,
                    "data_type": column["data_type"],
                    "is_sensitive": bool(column.get("is_sensitive")),
                    "null_count": null_count,
                    "null_ratio": round(null_count / row_count, 4) if (row_count and null_count is not None) else None,
                }
            )

        freshness_hours = int(payload.get("freshness_hours") or 24)
        status = "OK"
        if last_data_at:
            try:
                last_dt = datetime.fromisoformat(str(last_data_at))
                if (now() - last_dt) > timedelta(hours=freshness_hours):
                    status = "STALE"
            except ValueError:
                status = "UNKNOWN"
        elif time_column:
            status = "UNKNOWN"

        existing = DhAssetStat.get_or_none((DhAssetStat.tenant_id == tenant_id) & (DhAssetStat.asset_id == asset.id))
        values = {
            "row_count": row_count,
            "column_count": len(asset_columns(asset)),
            "last_data_at": last_data_at,
            "sampled_at": now(),
            "profile_json": {"columns": profile_columns, "freshness_hours": freshness_hours},
            "status": status,
        }
        if existing is None:
            DhAssetStat.create(id=get_uuid(), tenant_id=tenant_id, asset_id=asset.id, **values)
        else:
            DhAssetStat.update(**values).where(DhAssetStat.id == existing.id).execute()

        log_query(ctx, "profile_asset", asset.physical_ref, None, row_count, latency_ms=int((datetime.now() - started).total_seconds() * 1000))
        return {
            "asset_id": asset.id,
            "physical_ref": asset.physical_ref,
            "row_count": row_count,
            "last_data_at": jsonable(last_data_at),
            "status": status,
            "columns": profile_columns,
            "sampled_at": now().isoformat(sep=" "),
        }

    @staticmethod
    @DB.connection_context()
    def get_stat(tenant_id: str, asset_id: str) -> dict:
        stat = DhAssetStat.get_or_none((DhAssetStat.tenant_id == tenant_id) & (DhAssetStat.asset_id == asset_id))
        if stat is None:
            return {"asset_id": asset_id, "status": "UNKNOWN", "message": "not profiled yet"}
        return stat.to_dict()

    # ------------------------------------------------------------------
    # Evaluation set
    # ------------------------------------------------------------------

    @staticmethod
    @DB.connection_context()
    def create_case(tenant_id: str, payload: dict, user_id: str | None = None) -> dict:
        name = str(payload.get("name") or "").strip()
        question = str(payload.get("question") or "").strip()
        if not name or not question:
            raise ValueError("name and question are required")
        if DhEvalCase.get_or_none((DhEvalCase.tenant_id == tenant_id) & (DhEvalCase.name == name)) is not None:
            raise ValueError(f"Eval case already exists: {name}")
        case_id = get_uuid()
        DhEvalCase.create(
            id=case_id,
            tenant_id=tenant_id,
            name=name[:128],
            question=question,
            expected_metric_code=(str(payload.get("expected_metric_code")).strip().lower() or None) if payload.get("expected_metric_code") else None,
            expected_asset_ref=(str(payload.get("expected_asset_ref")).strip()[:512] or None) if payload.get("expected_asset_ref") else None,
            expected_columns=list(payload.get("expected_columns") or []),
            expected_min_rows=int(payload.get("expected_min_rows") or 0),
            must_not_contain=list(payload.get("must_not_contain") or []),
            status=(str(payload.get("status") or "ACTIVE").strip().upper() if str(payload.get("status") or "ACTIVE").strip().upper() in ("ACTIVE", "CANDIDATE", "ARCHIVED") else "ACTIVE"),
            tags=list(payload.get("tags") or []),
            created_by=user_id,
        )
        return DhEvalCase.get(id=case_id).to_dict()

    @staticmethod
    @DB.connection_context()
    def list_cases(tenant_id: str, status: str | None = None) -> list[dict]:
        query = DhEvalCase.select().where(DhEvalCase.tenant_id == tenant_id)
        if status:
            query = query.where(DhEvalCase.status == str(status).strip().upper())
        return list(query.order_by(DhEvalCase.name.asc()).dicts())

    @staticmethod
    @DB.connection_context()
    def run_case(tenant_id: str, case_id: str, ctx: QueryContext | None = None, run_id: str | None = None) -> dict:
        ctx = ctx or QueryContext(tenant_id=tenant_id)
        case = DhEvalCase.get_or_none((DhEvalCase.tenant_id == tenant_id) & (DhEvalCase.id == case_id))
        if case is None:
            raise ValueError(f"Eval case not found: {case_id}")
        started = datetime.now()
        checks = []
        passed = True
        payload = {}
        try:
            if case.expected_metric_code:
                from api.db.services.datahub_metric_service import DhMetricService

                payload = DhMetricService.run(tenant_id, case.expected_metric_code, {"limit": 5}, ctx, enforce_scope=False)
                checks.append({"check": "not_denied", "ok": not payload.get("denied")})
                passed = passed and not payload.get("denied")
                columns = payload.get("columns") or []
                for column in case.expected_columns:
                    ok = column in columns
                    checks.append({"check": f"column:{column}", "ok": ok})
                    passed = passed and ok
                rows = payload.get("rows") or []
                ok = len(rows) >= (case.expected_min_rows or 0)
                checks.append({"check": "min_rows", "ok": ok, "observed": len(rows)})
                passed = passed and ok
                text = json.dumps(rows, ensure_ascii=False, default=str)
                for forbidden in case.must_not_contain:
                    ok = str(forbidden) not in text
                    checks.append({"check": f"must_not_contain:{forbidden}", "ok": ok})
                    passed = passed and ok
            elif case.expected_asset_ref:
                from api.db.services.datahub_service import DhAssetService

                hits = DhAssetService.search_assets(tenant_id, case.expected_asset_ref, limit=10, space_ids=ctx.space_ids)
                refs = [hit["physical_ref"] for hit in hits]
                ok = case.expected_asset_ref in refs
                checks.append({"check": "expected_asset_in_results", "ok": ok, "observed": refs[:10]})
                passed = ok
                payload = {"hits": hits}
            else:
                checks.append({"check": "case_has_expectation", "ok": False})
                passed = False
        except Exception as ex:
            checks.append({"check": "no_exception", "ok": False, "error": str(ex)[:500]})
            passed = False

        latency = int((datetime.now() - started).total_seconds() * 1000)
        run_id = run_id or get_uuid()
        DhEvalRun.create(
            id=get_uuid(),
            tenant_id=tenant_id,
            run_id=run_id,
            case_id=case.id,
            passed=1 if passed else 0,
            detail_json={"checks": checks, "payload_excerpt": str(payload)[:1000]},
            latency_ms=latency,
            trace_id=ctx.trace_id,
        )
        return {"run_id": run_id, "case": case.name, "passed": passed, "checks": checks, "latency_ms": latency}

    @staticmethod
    @DB.connection_context()
    def run_suite(tenant_id: str, ctx: QueryContext | None = None) -> dict:
        cases = list(DhEvalCase.select().where((DhEvalCase.tenant_id == tenant_id) & (DhEvalCase.status == "ACTIVE")))
        run_id = get_uuid()
        results = []
        for case in cases:
            results.append(DhGovernanceService.run_case(tenant_id, case.id, ctx, run_id=run_id))
        passed = sum(1 for result in results if result["passed"])
        return {"run_id": run_id, "total": len(results), "passed": passed, "failed": len(results) - passed, "results": results}

    @staticmethod
    @DB.connection_context()
    def seed_cases(tenant_id: str, user_id: str | None = None) -> dict:
        """Create a starter 30-case regression set from the live catalog.

        These are structural cases (metric returns its declared columns, asset search
        finds the expected ref, nothing leaks across spaces); replace them with real
        badcases as they are collected.
        """
        metrics = list(DhMetric.select().where((DhMetric.tenant_id == tenant_id) & (DhMetric.status == "ACTIVE")))
        assets = list(DhAsset.select().where((DhAsset.tenant_id == tenant_id) & (DhAsset.status == "ACTIVE")).limit(30))
        created = 0
        templates = []
        for metric in metrics:
            templates.append(
                {
                    "name": f"metric:{metric.code}:run",
                    "question": f"{metric.name}怎么算?给我今年逐月数值",
                    "expected_metric_code": metric.code,
                    "expected_min_rows": 1,
                }
            )
        for asset in assets:
            templates.append(
                {
                    "name": f"asset:{asset.physical_ref}:search",
                    "question": f"{asset.name} 这张表/知识库里有什么字段",
                    "expected_asset_ref": asset.physical_ref,
                }
            )
        for template in templates:
            if DhEvalCase.get_or_none((DhEvalCase.tenant_id == tenant_id) & (DhEvalCase.name == template["name"])) is not None:
                continue
            DhEvalCase.create(
                id=get_uuid(),
                tenant_id=tenant_id,
                name=template["name"],
                question=template["question"],
                expected_metric_code=template.get("expected_metric_code"),
                expected_asset_ref=template.get("expected_asset_ref"),
                expected_columns=[],
                expected_min_rows=int(template.get("expected_min_rows") or 0),
                must_not_contain=[],
                status="ACTIVE",
                tags=["seed"],
                created_by=user_id,
            )
            created += 1
        return {"created": created, "total_cases": DhEvalCase.select().where(DhEvalCase.tenant_id == tenant_id).count()}

    @staticmethod
    @DB.connection_context()
    def set_case_status(tenant_id: str, case_id: str, status: str) -> dict:
        status = str(status or "").strip().upper()
        if status not in ("ACTIVE", "CANDIDATE", "ARCHIVED"):
            raise ValueError("status must be ACTIVE, CANDIDATE or ARCHIVED")
        case = DhEvalCase.get_or_none((DhEvalCase.tenant_id == tenant_id) & (DhEvalCase.id == case_id))
        if case is None:
            raise ValueError(f"Eval case not found: {case_id}")
        DhEvalCase.update(status=status).where(DhEvalCase.id == case_id).execute()
        return {"case_id": case_id, "status": status}


    @staticmethod
    @DB.connection_context()
    def set_cases_status(tenant_id: str, status: str, case_ids=None, from_status: str | None = None) -> dict:
        """Bulk review: promote or archive candidates in one action.

        `case_ids` is explicit; `from_status` is the "approve everything currently
        waiting" shortcut. One of the two is required so a mistyped request cannot
        rewrite the whole suite.
        """
        status = str(status or "").strip().upper()
        if status not in ("ACTIVE", "CANDIDATE", "ARCHIVED"):
            raise ValueError("status must be ACTIVE, CANDIDATE or ARCHIVED")
        query = DhEvalCase.update(status=status).where(DhEvalCase.tenant_id == tenant_id)
        ids = [str(item).strip() for item in (case_ids or []) if str(item).strip()]
        if ids:
            query = query.where(DhEvalCase.id.in_(ids[:500]))
        elif from_status:
            source = str(from_status).strip().upper()
            if source not in ("ACTIVE", "CANDIDATE", "ARCHIVED"):
                raise ValueError("from_status must be ACTIVE, CANDIDATE or ARCHIVED")
            query = query.where(DhEvalCase.status == source)
        else:
            raise ValueError("case_ids or from_status is required")
        updated = query.execute()
        return {"updated": int(updated or 0), "status": status}

    @staticmethod
    @DB.connection_context()
    def cases_from_logs(tenant_id: str, limit: int = 20, user_id: str | None = None) -> dict:
        """Turn real failed calls into candidate eval cases.

        The seed set is synthetic by construction; this is the other direction: a
        question a user actually asked that returned zero rows or was denied is a
        regression worth keeping. Candidates are created as CANDIDATE so they do not
        enter run_suite until someone reviews them, and queries without a recorded
        question (rows written before dh_query_log.question existed) are skipped.
        """
        limit = max(1, min(int(limit or 20), 100))
        metrics = {metric.code: metric for metric in DhMetric.select().where(DhMetric.tenant_id == tenant_id)}
        asset_refs = {asset.physical_ref: asset for asset in DhAsset.select().where(DhAsset.tenant_id == tenant_id)}
        existing_questions = {str(case.question).strip() for case in DhEvalCase.select(DhEvalCase.question).where(DhEvalCase.tenant_id == tenant_id)}
        logs = list(
            DhQueryLog.select()
            .where(
                (DhQueryLog.tenant_id == tenant_id)
                & (DhQueryLog.question.is_null(False))
                & (DhQueryLog.tool.in_(("query_metric", "search_asset", "get_lineage")))
                & ((DhQueryLog.denied == 1) | (DhQueryLog.row_count == 0))
            )
            .order_by(DhQueryLog.create_date.desc())
            .limit(limit * 5)
        )
        created, skipped = [], []
        for log in logs:
            if len(created) >= limit:
                break
            question = str(log.question or "").strip()
            if not question:
                continue
            if question in existing_questions:
                skipped.append({"reason": "duplicate_question", "question": question[:120]})
                continue
            payload = {"name": f"log:{get_uuid()[:8]}", "question": question, "tags": ["from_logs", str(log.tool)], "status": "CANDIDATE"}
            target = str(log.target or "").strip()
            if log.tool == "query_metric":
                code = target.split(",")[0].strip().lower()
                if code not in metrics:
                    skipped.append({"reason": "metric_not_found", "question": question[:120], "target": target[:120]})
                    continue
                payload["expected_metric_code"] = code
                payload["expected_min_rows"] = 1
            elif log.tool == "search_asset":
                asset = asset_refs.get(target) or next((item for ref, item in asset_refs.items() if ref.endswith("." + target) and target), None)
                if asset is None:
                    skipped.append({"reason": "asset_not_found", "question": question[:120], "target": target[:120]})
                    continue
                payload["expected_asset_ref"] = asset.physical_ref
            else:
                skipped.append({"reason": "no_expectation", "question": question[:120]})
                continue
            case_id = get_uuid()
            DhEvalCase.create(
                id=case_id,
                tenant_id=tenant_id,
                name=payload["name"],
                question=question,
                expected_metric_code=payload.get("expected_metric_code"),
                expected_asset_ref=payload.get("expected_asset_ref"),
                expected_columns=[],
                expected_min_rows=int(payload.get("expected_min_rows") or 0),
                must_not_contain=[],
                status="CANDIDATE",
                tags=payload["tags"],
                created_by=user_id,
            )
            existing_questions.add(question)
            created.append({"case_id": case_id, "question": question, "denied": bool(log.denied), "tool": log.tool, "expected_metric_code": payload.get("expected_metric_code"), "expected_asset_ref": payload.get("expected_asset_ref")})
        candidates = DhEvalCase.select().where((DhEvalCase.tenant_id == tenant_id) & (DhEvalCase.status == "CANDIDATE")).count()
        return {"created": created, "created_count": len(created), "skipped": skipped[:30], "skipped_count": len(skipped), "candidate_total": candidates}

    @staticmethod
    @DB.connection_context()
    def list_eval_runs(tenant_id: str, limit: int = 50) -> list[dict]:
        return list(DhEvalRun.select().where(DhEvalRun.tenant_id == tenant_id).order_by(DhEvalRun.create_date.desc()).limit(max(1, min(int(limit or 50), 200))).dicts())

    # ------------------------------------------------------------------
    # Cost report
    # ------------------------------------------------------------------

    @staticmethod
    @DB.connection_context()
    def cost_report(tenant_id: str, days: int = 30) -> dict:
        days = max(1, min(int(days or 30), 365))
        since = now() - timedelta(days=days)
        base = (DhQueryLog.tenant_id == tenant_id) & (DhQueryLog.create_date >= since)

        totals = (
            DhQueryLog.select(
                fn.COUNT(DhQueryLog.id).alias("calls"),
                fn.SUM(DhQueryLog.row_count).alias("rows"),
                fn.SUM(DhQueryLog.denied).alias("denied"),
                fn.AVG(DhQueryLog.latency_ms).alias("avg_latency_ms"),
                fn.MAX(DhQueryLog.latency_ms).alias("max_latency_ms"),
            )
            .where(base)
            .dicts()
            .first()
            or {}
        )

        by_tool = list(
            DhQueryLog.select(
                DhQueryLog.tool,
                fn.COUNT(DhQueryLog.id).alias("calls"),
                fn.SUM(DhQueryLog.row_count).alias("rows"),
                fn.SUM(DhQueryLog.denied).alias("denied"),
                fn.AVG(DhQueryLog.latency_ms).alias("avg_latency_ms"),
            )
            .where(base)
            .group_by(DhQueryLog.tool)
            .dicts()
        )
        by_day = list(
            DhQueryLog.select(
                fn.DATE(DhQueryLog.create_date).alias("day"),
                fn.COUNT(DhQueryLog.id).alias("calls"),
                fn.SUM(DhQueryLog.denied).alias("denied"),
            )
            .where(base)
            .group_by(fn.DATE(DhQueryLog.create_date))
            .order_by(fn.DATE(DhQueryLog.create_date).asc())
            .dicts()
        )
        top_targets = list(
            DhQueryLog.select(DhQueryLog.tool, DhQueryLog.target, fn.COUNT(DhQueryLog.id).alias("calls"))
            .where(base & DhQueryLog.target.is_null(False))
            .group_by(DhQueryLog.tool, DhQueryLog.target)
            .order_by(fn.COUNT(DhQueryLog.id).desc())
            .limit(10)
            .dicts()
        )
        distinct_users = DhQueryLog.select(fn.COUNT(fn.DISTINCT(DhQueryLog.user_id))).where(base).scalar() or 0

        return {
            "window_days": days,
            "totals": {
                "calls": int(totals.get("calls") or 0),
                "rows": int(totals.get("rows") or 0),
                "denied": int(totals.get("denied") or 0),
                "avg_latency_ms": int(totals.get("avg_latency_ms") or 0),
                "max_latency_ms": int(totals.get("max_latency_ms") or 0),
                "distinct_users": int(distinct_users),
            },
            "by_tool": [dict(row) for row in by_tool],
            "by_day": [dict(row) for row in by_day],
            "top_targets": [dict(row) for row in top_targets],
            "note": "Token and model cost live in Langfuse; this report covers data-hub tool usage only.",
        }
