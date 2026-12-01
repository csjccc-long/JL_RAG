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
"""Pure-function tests for the P1-P3 data hub services (no database needed)."""

from datetime import date, datetime
from decimal import Decimal

import pytest

from api.db.db_models import DhAsset
from api.db.services.datahub_governance import (
    AUTOGEN_COLUMN_RULES,
    _suggest_rules,
    build_rule_sql,
    evaluate_rule_result,
)
from api.db.services.datahub_metric_service import (
    DhMetricService,
    decimal_or_none,
    month_bounds,
    normalize_dimension_expression,
    normalize_time_bound,
    render_sql,
    validate_expression,
    validate_metric_code,
)

reconcile_gate = DhMetricService.reconcile_gate
from api.db.services.datahub_query import (
    QueryContext,
    ScopeUnavailable,
    asset_visible,
    jsonable,
    normalize_row_conditions,
    quote_database,
    quote_ident,
    resolve_row_scope,
    space_dept_ids,
    validate_ident,
)
from api.db.services.datahub_service import normalize_aliases


class TestIdentifiers:
    def test_quote_ident_accepts_plain_name(self):
        assert quote_ident("order_status") == "`order_status`"

    def test_quote_ident_rejects_injection(self):
        with pytest.raises(ValueError):
            quote_ident("order; DROP TABLE x")

    def test_quote_database_allows_hyphen(self):
        assert quote_database("ry-vue") == "`ry-vue`"

    def test_validate_ident_rejects_leading_digit(self):
        with pytest.raises(ValueError):
            validate_ident("1order")


class TestAssetVisibility:
    def test_unscoped_asset_is_visible_to_everyone(self):
        assert asset_visible([], ["space:dept-100"]) is True

    def test_scoped_asset_hidden_from_other_space(self):
        assert asset_visible(["space:dept-100"], ["space:dept-101"]) is False

    def test_scoped_asset_visible_inside_its_space(self):
        assert asset_visible(["space:dept-100"], ["space:dept-100"]) is True

    def test_scoped_asset_hidden_from_caller_without_spaces(self):
        assert asset_visible(["space:dept-100"], []) is False


class TestJsonable:
    def test_datetime_keeps_seconds(self):
        assert jsonable(datetime(2026, 11, 30, 10, 20, 30)) == "2026-11-30 10:20:30"

    def test_date_has_no_time_part(self):
        assert jsonable(date(2026, 11, 30)) == "2026-11-30"

    def test_decimal_becomes_float(self):
        assert jsonable(Decimal("12.50")) == 12.5


class TestMetricCompiler:
    def test_metric_code_must_be_snake_case(self):
        assert validate_metric_code("purchase_order_amount") == "purchase_order_amount"
        with pytest.raises(ValueError):
            validate_metric_code("Purchase-Amount")

    def test_expression_rejects_statement_separator(self):
        with pytest.raises(ValueError):
            validate_expression("SUM(x); DROP TABLE y")

    def test_dimension_without_alias_gets_single_binding_alias(self):
        assert normalize_dimension_expression("order_status", ["o"]) == "o.order_status"

    def test_month_bounds_is_half_open(self):
        assert month_bounds("2026-08") == ("2026-08-01", "2026-09-01")

    def test_render_sql_quotes_tables_and_groups(self):
        bindings = [
            {
                "asset_id": "a1",
                "role": "FACT",
                "alias": "o",
                "physical_ref": "ry-vue.erp_purchase_order",
                "db_name": "ry-vue",
                "table_name": "erp_purchase_order",
                "columns": [{"column_name": "order_date"}, {"column_name": "total_amount"}],
            }
        ]
        definition = {
            "grain": "month",
            "time_column": "o.order_date",
            "measures": [{"name": "amount", "expr": "SUM(o.total_amount)"}],
            "dimensions": [],
        }
        sql, params, columns = render_sql(bindings, definition, start="2026-08-01", end="2026-09-01", limit=10)
        assert "`ry-vue`.`erp_purchase_order`" in sql
        assert columns == ["amount"]
        assert params["start"] == "2026-08-01"
        assert params["end"] == "2026-09-01"
        assert "DATE_FORMAT" in sql

    def test_decimal_or_none_tolerates_text(self):
        assert decimal_or_none("42800.0") == Decimal("42800.0")
        assert decimal_or_none(None) is None
        assert decimal_or_none("not-a-number") is None


class TestReconcileGate:
    def _rows(self, statuses):
        return [{"period": f"2026-{index + 1:02d}", "status": status} for index, status in enumerate(statuses)]

    def test_three_consecutive_passes_open_the_gate(self):
        gate = reconcile_gate(self._rows(["PASS", "PASS", "PASS"]))
        assert gate["ready"] is True
        assert gate["consecutive_passed"] == 3

    def test_a_failure_closes_the_gate(self):
        gate = reconcile_gate(self._rows(["PASS", "FAIL", "PASS"]))
        assert gate["ready"] is False
        assert gate["consecutive_passed"] == 1

    def test_pending_counts_as_not_passed(self):
        gate = reconcile_gate(self._rows(["PASS", "PENDING", "PASS"]))
        assert gate["ready"] is False


class TestQualityRules:
    def _asset(self):
        return DhAsset(id="a1", tenant_id="t1", name="erp_purchase_order", physical_ref="ry-vue.erp_purchase_order", asset_type="TABLE")

    def test_not_null_sql_counts_nulls(self):
        sql, params, _ = build_rule_sql(self._asset(), {"rule_type": "NOT_NULL", "column_name": "order_no"})
        assert sql == "SELECT COUNT(*) AS failures FROM `ry-vue`.`erp_purchase_order` WHERE `order_no` IS NULL"
        assert params == {}

    def test_range_requires_a_bound(self):
        with pytest.raises(ValueError):
            build_rule_sql(self._asset(), {"rule_type": "RANGE", "column_name": "total_amount", "params_json": {}})

    def test_freshness_pass_and_fail(self):
        passed, message = evaluate_rule_result("FRESHNESS", {"max_age_hours": 720}, 10)
        assert passed is True
        assert "10.0h" in message
        passed, _ = evaluate_rule_result("FRESHNESS", {"max_age_hours": 720}, 1047)
        assert passed is False

    def test_row_count_bounds(self):
        assert evaluate_rule_result("ROW_COUNT", {"min_rows": 1}, 4)[0] is True
        assert evaluate_rule_result("ROW_COUNT", {"min_rows": 5}, 4)[0] is False

    def test_no_observed_value_fails_closed(self):
        assert evaluate_rule_result("NOT_NULL", {}, None)[0] is False


class TestTimeBounds:
    def test_month_grain_widens_lower_bound(self):
        assert normalize_time_bound("2026-08", "month") == "2026-08-01"

    def test_month_grain_widens_upper_bound_to_next_month(self):
        # The compiled predicate is a strict less-than, so October ends at 2026-11-01.
        assert normalize_time_bound("2026-10", "month", end=True) == "2026-11-01"
        assert normalize_time_bound("2026-12", "month", end=True) == "2027-01-01"

    def test_full_date_is_left_alone(self):
        assert normalize_time_bound("2026-08-15", "month") == "2026-08-15"
        assert normalize_time_bound("2026-08", "day") == "2026-08"

    def test_empty_bound_stays_empty(self):
        assert normalize_time_bound(None, "month") == ""

    def test_invalid_period_is_passed_through_for_mysql_to_reject(self):
        assert normalize_time_bound("2026-13", "month") == "2026-13"


class TestRowLevelScope:
    def test_conditions_must_use_alias_column(self):
        with pytest.raises(ValueError):
            normalize_row_conditions([{"column": "dept_id", "source": "space_dept"}])
        assert normalize_row_conditions([{"column": "r.dept_id", "source": "space_dept"}]) == [{"column": "r.dept_id", "source": "space_dept"}]

    def test_unknown_source_is_rejected_on_write(self):
        with pytest.raises(ValueError):
            normalize_row_conditions([{"column": "r.dept_id", "source": "tenant"}])

    def test_space_dept_extracts_department_ids(self):
        assert space_dept_ids(["space:dept-103", "space:dept-201", "other"]) == ["103", "201"]

    def test_missing_context_is_refused_instead_of_widened(self):
        ctx = QueryContext(tenant_id="t1")
        with pytest.raises(ScopeUnavailable):
            resolve_row_scope([{"column": "r.dept_id", "source": "space_dept"}], ctx)

    def test_context_binds_rule_to_values(self):
        ctx = QueryContext(tenant_id="t1", space_ids=["space:dept-103"])
        assert resolve_row_scope([{"column": "r.dept_id", "source": "space_dept"}], ctx) == [{"column": "r.dept_id", "values": ["103"]}]

    def test_render_sql_injects_row_predicate_with_bound_params(self):
        bindings = [
            {
                "asset_id": "a1",
                "role": "FACT",
                "alias": "r",
                "physical_ref": "ry-vue.erp_receipt",
                "db_name": "ry-vue",
                "table_name": "erp_receipt",
                "columns": [{"column_name": "receipt_date"}, {"column_name": "dept_id"}],
            }
        ]
        definition = {
            "grain": "month",
            "time_column": "r.receipt_date",
            "measures": [{"name": "cnt", "expr": "COUNT(*)"}],
            "dimensions": [],
        }
        sql, params, _ = render_sql(
            bindings,
            definition,
            start="2026-08-01",
            end="2026-09-01",
            limit=10,
            row_scope=[{"column": "r.dept_id", "values": ["103"]}],
        )
        assert "r.dept_id = %(scope_0)s" in sql
        assert params["scope_0"] == "103"
        assert "103" not in sql

    def test_render_sql_rejects_unknown_row_column(self):
        bindings = [
            {
                "asset_id": "a1",
                "role": "FACT",
                "alias": "r",
                "physical_ref": "ry-vue.erp_receipt",
                "db_name": "ry-vue",
                "table_name": "erp_receipt",
                "columns": [{"column_name": "receipt_date"}],
            }
        ]
        definition = {
            "grain": "month",
            "time_column": "r.receipt_date",
            "measures": [{"name": "cnt", "expr": "COUNT(*)"}],
            "dimensions": [],
        }
        with pytest.raises(ValueError):
            render_sql(
                bindings,
                definition,
                start="2026-08-01",
                end="2026-09-01",
                limit=10,
                row_scope=[{"column": "r.dept_id", "values": ["103"]}],
            )


class TestAliases:
    def test_normalize_aliases_splits_and_lowercases(self):
        assert normalize_aliases("采购总额, 采购金额；采购总额") == ["采购总额", "采购金额"]

    def test_normalize_aliases_handles_list_and_empty(self):
        assert normalize_aliases(["Purchase Amount", " purchase amount "]) == ["purchase amount"]
        assert normalize_aliases(None) == []


class TestAutogenSuggestions:
    def _asset(self):
        return DhAsset(id="a1", tenant_id="t1", name="erp_purchase_order", physical_ref="ry-vue.erp_purchase_order")

    def test_unbound_table_only_gets_row_count(self):
        columns = [{"column_name": "order_no", "data_type": "varchar(32)", "is_pk": 0, "is_nullable": 0}]
        suggestions = _suggest_rules(self._asset(), columns, metric_bound=False)
        assert [item["rule_type"] for item in suggestions] == ["ROW_COUNT"]

    def test_bound_table_gets_column_rules_capped(self):
        columns = [
            {"column_name": "id", "data_type": "bigint", "is_pk": 1, "is_nullable": 0},
            {"column_name": "order_no", "data_type": "varchar(32)", "is_pk": 0, "is_nullable": 0},
            {"column_name": "supplier_id", "data_type": "bigint", "is_pk": 0, "is_nullable": 1},
            {"column_name": "total_amount", "data_type": "decimal(18,4)", "is_pk": 0, "is_nullable": 0},
            {"column_name": "order_date", "data_type": "date", "is_pk": 0, "is_nullable": 0},
        ]
        suggestions = _suggest_rules(self._asset(), columns, metric_bound=True)
        kinds = [item["rule_type"] for item in suggestions]
        assert kinds[0] == "ROW_COUNT"
        assert "UNIQUE" in kinds and "NOT_NULL" in kinds and "RANGE" in kinds
        assert len(suggestions) == 1 + AUTOGEN_COLUMN_RULES
        assert [item for item in suggestions if item["rule_type"] == "RANGE"][0]["column_name"] == "total_amount"
