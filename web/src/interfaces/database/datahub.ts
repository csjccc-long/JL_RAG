/*
 *  Copyright 2026 The InfiniFlow Authors. All Rights Reserved.
 *
 *  Licensed under the Apache License, Version 2.0 (the "License");
 *  you may not use this file except in compliance with the License.
 *  You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 *  Unless required by applicable law or agreed to in writing, software
 *  distributed under the License is distributed on an "AS IS" BASIS,
 *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *  See the License for the specific language governing permissions and
 *  limitations under the License.
 */

/** 数据中台资产（dh_asset 的一行，接口已展开统计字段） */
export interface IDataHubAsset {
  id: string;
  name: string;
  asset_type: 'TABLE' | 'VIEW' | 'DOCSET' | string;
  source_type: string;
  physical_ref: string;
  description?: string;
  domain?: string;
  status: string;
  space_ids?: string[];
  columns?: IDataHubColumn[];
  column_count?: number;
  row_count?: number;
  last_synced_at?: string;
  create_time?: string;
  update_time?: string;
}

/** 资产列元数据（dh_asset_column） */
export interface IDataHubColumn {
  column_name: string;
  data_type?: string;
  is_nullable?: boolean;
  is_primary_key?: boolean;
  sensitivity?: string;
  description?: string;
  ordinal?: number;
}

/** 资产列表响应 */
export interface IDataHubAssetList {
  total: number;
  items: IDataHubAsset[];
  page: number;
  page_size: number;
}

/** 指标列表响应 */
export interface IDataHubMetricList {
  total: number;
  items: IDataHubMetric[];
  page: number;
  page_size: number;
}

/** 指标（dh_metric，current_version 指向已激活版本） */

export interface IDataHubMetric {
  id: string;
  code: string;
  name: string;
  description?: string;
  domain?: string;
  metric_type?: string;
  unit?: string;
  sensitivity?: string;
  status: string;
  current_version?: number;
  space_ids?: string[];
  /** 用户口语别名，路由按它命中指标（如"采购总额"） */
  aliases?: string[];
  tags?: string[];
  row_level_condition?: IRowCondition[];
  /** 当前激活版本的定义（measures/time_column/join），预览与编译的输入 */
  current_definition?: Record<string, unknown>;
  /** 指标绑定了哪些资产：FACT 出数、DIM 提供上下文 */
  bindings?: {
    alias: string;
    role: string;
    asset_name: string;
    physical_ref: string;
    join_condition?: string | null;
  }[];
  /** 版本只增不改，激活用 reconcile_gate.ready 卡住 */
  versions?: IDataHubMetricVersion[];
  reconciliations?: IDataHubReconcile[];
  reconcile_gate?: {
    ready: boolean;
    required: number;
    consecutive_passed: number;
    periods: string[];
  };
  create_time?: string;
  update_time?: string;
}

/** 指标版本（只增不改，激活是显式动作） */
export interface IDataHubMetricVersion {
  version: number;
  status: string;
  grain?: string;
  definition_json?: Record<string, unknown>;
  dimension_json?: string[];
  sql_template?: string;
  note?: string;
  validation_json?: Record<string, unknown>;
}

/** 行级权限规则 */
export interface IRowCondition {
  column: string;
  source: string;
  values?: string[];
}

/** 对账结果（指标口径 vs 手写第二口径） */
export interface IDataHubReconcile {
  period: string;
  expected_value?: number | string;
  actual_value?: number | string;
  diff?: number | string;
  status: string;
  tolerance?: number;
  note?: string;
}

/** 指标执行结果 */
export interface IDataHubMetricRun {
  metric: { code: string; name: string; unit?: string; version?: number };
  columns: string[];
  rows: (string | number | null)[][];
  row_count: number;
  denied: boolean;
  reason?: string;
  row_scope?: { column: string; values: string[] }[];
  sql?: string;
}

/** 血缘边 */
export interface IDataHubLineageEdge {
  from_type: string;
  from_ref: string;
  to_type: string;
  to_ref: string;
  edge_type: string;
  confidence?: number;
  evidence?: string;
}

/** 血缘查询结果 */
export interface IDataHubLineage {
  ref: string;
  type?: string;
  answer?: string;
  upstream: IDataHubLineageEdge[];
  downstream: IDataHubLineageEdge[];
  /** 该 ref 命中的资产上的最新质量结果（每个资产最多一条/规则） */
  quality?: IDataHubQualityItem[];
  usage?: { tool: string; calls: number; users?: number; rows?: string; last_used?: string }[];
}

/** 质量规则最新结果 */
export interface IDataHubQualityItem {
  rule_id: string;
  asset_id?: string;
  name?: string;
  rule_type: string;
  column_name?: string;
  severity?: string;
  status: string;
  message?: string;
  observed?: string;
  checked_at?: string;
}

/** 定时任务运行记录（dh_job_run） */
export interface IDataHubJobRun {
  id: string;
  job: string;
  status: string;
  started_at?: string;
  finished_at?: string;
  error_message?: string;
  detail?: Record<string, unknown>;
}

/** 质量规则（dh_quality_rule，接口已展开资产名） */
export interface IDataHubQualityRule {
  id: string;
  name: string;
  asset_id: string;
  asset_name?: string;
  physical_ref?: string;
  column_name?: string;
  rule_type: string;
  params_json?: Record<string, unknown>;
  severity?: string;
  status: string;
  update_time?: string;
}

/** 质量结果（dh_quality_result 一行） */
export interface IDataHubQualityResult {
  id: string;
  run_id: string;
  rule_id: string;
  asset_id?: string;
  status: string;
  observed?: string;
  expected?: string;
  message?: string;
  duration_ms?: number;
  checked_at?: string;
}

/** 一次质量规则执行汇总 */
export interface IDataHubQualityRun {
  run_id: string;
  total: number;
  passed: number;
  failed: number;
  errored: number;
  results: {
    rule_id: string;
    name: string;
    asset: string;
    rule_type: string;
    status: string;
    observed?: string | number | null;
    message?: string;
    duration_ms?: number;
  }[];
}

/** 评测运行记录（dh_eval_run 一行） */
export interface IDataHubEvalRun {
  id: string;
  run_id: string;
  case_id: string;
  passed: number;
  latency_ms: number;
  trace_id?: string;
  create_date?: string;
}

/** 一次评测套件执行汇总 */
export interface IDataHubEvalSuite {
  run_id: string;
  total: number;
  passed: number;
  failed: number;
  results: {
    run_id: string;
    case: string;
    passed: boolean;
    checks: Record<string, unknown>;
    latency_ms: number;
  }[];
}

/** 用量与成本报表 */
export interface IDataHubCosts {
  window_days: number;
  totals: {
    calls: number;
    rows: number;
    denied: number;
    avg_latency_ms: number;
    max_latency_ms: number;
    distinct_users: number;
  };
  by_tool: {
    tool: string;
    calls: number;
    rows?: number;
    denied?: number;
    avg_latency_ms?: number;
  }[];
  by_day: { day: string; calls: number; denied: number }[];
  top_targets: { tool: string; target: string; calls: number }[];
  note?: string;
}

/** 空间 → ERP 部门映射（dh_space_map），行级权限据此取值 */
export interface IDataHubSpace {
  id: string;
  space_id: string;
  dept_id: string;
  name?: string;
  enabled?: number;
  note?: string;
  update_time?: string;
}

/** 质量规则覆盖率：有多少资产真的被规则盯着 */
export interface IDataHubQualityCoverage {
  total_assets: number;
  covered_assets: number;
  uncovered_assets: number;
  coverage_pct: number;
  metric_bound_assets: number;
  metric_bound_covered: number;
  rules: number;
  by_type: Record<string, number>;
  uncovered: { asset_id: string; name: string; physical_ref: string }[];
}

/** 自动生成质量规则的候选与结果（apply=false 时只看建议） */
export interface IDataHubAutogenResult {
  applied: boolean;
  assets: number;
  candidates: number;
  missing: number;
  created_count: number;
  errors: { asset_id: string; rule_type: string; column_name?: string; error: string }[];
  items: {
    asset_id: string;
    asset_name: string;
    physical_ref: string;
    rule_type: string;
    column_name?: string | null;
    params_json: Record<string, unknown>;
    severity: string;
    reason: string;
    exists: boolean;
  }[];
}

/** 评测用例（ACTIVE 参与整套执行，CANDIDATE 待人工确认） */
export interface IDataHubEvalCase {
  id: string;
  name: string;
  question: string;
  status: string;
  expected_metric_code?: string;
  expected_asset_ref?: string;
  expected_min_rows?: number;
  tags?: string[];
  create_date?: string;
}

/** 从真实查询台账生成候选用例的结果 */
export interface IDataHubEvalFromLogs {
  created_count: number;
  skipped_count: number;
  candidate_total: number;
  created: {
    case_id: string;
    question: string;
    denied: boolean;
    tool: string;
    expected_metric_code?: string;
    expected_asset_ref?: string;
  }[];
  skipped: { reason: string; question?: string; target?: string }[];
}
