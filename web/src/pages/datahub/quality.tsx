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

import { ChangeEvent, useCallback, useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useAutogenDataHubQualityRules,
  useCreateDataHubQualityRule,
  useDeleteDataHubQualityRule,
  useGetDataHubQualityCoverage,
  useGetDataHubQualityResults,
  useListDataHubAssets,
  useListDataHubQualityRules,
  useRunDataHubQualityRules,
} from '@/hooks/use-datahub-request';
import {
  IDataHubAsset,
  IDataHubQualityResult,
  IDataHubQualityRule,
} from '@/interfaces/database/datahub';
import { formatDate } from '@/utils/date';

import { DataHubShell } from './components/datahub-shell';

const RULE_TYPES = [
  'NOT_NULL',
  'UNIQUE',
  'RANGE',
  'ENUM',
  'FRESHNESS',
  'ROW_COUNT',
  'RECONCILE',
];

const SEVERITIES = ['WARN', 'ERROR', 'BLOCK'];

const STATUS_VARIANT: Record<string, 'secondary' | 'destructive' | 'outline'> =
  {
    PASS: 'secondary',
    FAIL: 'destructive',
    ERROR: 'destructive',
  };

const EMPTY_FORM = {
  name: '',
  assetId: '',
  ruleType: 'NOT_NULL',
  columnName: '',
  paramsText: '',
  severity: 'WARN',
};

/**
 * 质量页。
 *
 * 规则本身是声明（NOT_NULL/UNIQUE/RANGE/... 或 RECONCILE 对账），执行结果落在
 * dh_quality_result。这里把"最新一次结果"按 rule_id 折叠出来，因为一条规则可以
 * 被定时任务反复执行，看历史请点开单条结果或去运维页。
 */
export default function DataHubQualityPage() {
  const [assetFilter, setAssetFilter] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [message, setMessage] = useState('');

  const rulesParams = useMemo(
    () => ({ asset_id: assetFilter || undefined }),
    [assetFilter],
  );
  const { data: rules, loading: rulesLoading } =
    useListDataHubQualityRules(rulesParams);
  const { data: results } = useGetDataHubQualityResults({ limit: 300 });
  const { data: assets } = useListDataHubAssets({ page_size: 200 });
  const { data: coverage } = useGetDataHubQualityCoverage();
  const { runRules, loading: running } = useRunDataHubQualityRules();
  const { createRule, loading: creating } = useCreateDataHubQualityRule();
  const { deleteRule } = useDeleteDataHubQualityRule();
  const { autogenRules, loading: autogenLoading } =
    useAutogenDataHubQualityRules();

  const latestByRule = useMemo(() => {
    const map: Record<string, IDataHubQualityResult> = {};
    for (const row of results ?? []) {
      if (!map[row.rule_id]) {
        map[row.rule_id] = row;
      }
    }
    return map;
  }, [results]);

  const assetOptions = assets?.items ?? [];

  const handleAssetFilterChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setAssetFilter(event.target.value);
    },
    [],
  );

  const handleNameChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setForm((current) => ({ ...current, name: event.target.value }));
    },
    [],
  );

  const handleFormAssetChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setForm((current) => ({ ...current, assetId: event.target.value }));
    },
    [],
  );

  const handleRuleTypeChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setForm((current) => ({ ...current, ruleType: event.target.value }));
    },
    [],
  );

  const handleColumnChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setForm((current) => ({ ...current, columnName: event.target.value }));
    },
    [],
  );

  const handleParamsChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setForm((current) => ({ ...current, paramsText: event.target.value }));
    },
    [],
  );

  const handleSeverityChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setForm((current) => ({ ...current, severity: event.target.value }));
    },
    [],
  );

  const handleCreate = useCallback(async () => {
    setMessage('');
    if (!form.assetId) {
      setMessage('请先选择资产');
      return;
    }
    let paramsJson: Record<string, unknown> = {};
    if (form.paramsText.trim()) {
      try {
        paramsJson = JSON.parse(form.paramsText);
      } catch {
        setMessage('params 不是合法 JSON');
        return;
      }
    }
    try {
      await createRule({
        name: form.name.trim() || undefined,
        asset_id: form.assetId,
        rule_type: form.ruleType,
        column_name: form.columnName.trim() || undefined,
        params_json: paramsJson,
        severity: form.severity,
      });
      setForm({ ...EMPTY_FORM, assetId: form.assetId });
      setMessage('规则已创建');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '创建失败');
    }
  }, [createRule, form]);

  const handleRunAll = useCallback(async () => {
    setMessage('');
    try {
      const run = await runRules({});
      setMessage(
        `执行完成：${run.passed ?? 0} 通过 / ${run.failed ?? 0} 失败 / ${run.errored ?? 0} 异常`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '执行失败');
    }
  }, [runRules]);

  const handleAutogen = useCallback(async () => {
    setMessage('');
    try {
      const result = await autogenRules({ apply: true });
      setMessage(
        `自动生成完成：扫描 ${result.assets ?? 0} 个资产，候选 ${result.candidates ?? 0} 条，新增 ${result.created_count ?? 0} 条`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '自动生成失败');
    }
  }, [autogenRules]);

  const handleDelete = useCallback(
    async (ruleId: string) => {
      setMessage('');
      try {
        await deleteRule(ruleId);
        setMessage('规则已停用');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '停用失败');
      }
    },
    [deleteRule],
  );

  return (
    <DataHubShell
      title="质量规则"
      description="对资产做体检：非空、唯一、取值区间、枚举、新鲜度、行数，以及对账闸门。定时任务每小时跑一次。"
    >
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-9 rounded-md border border-border-button bg-bg-base px-2 text-sm"
          value={assetFilter}
          onChange={handleAssetFilterChange}
        >
          <option value="">全部资产</option>
          {assetOptions.map((asset: IDataHubAsset) => (
            <option key={asset.id} value={asset.id}>
              {asset.physical_ref}
            </option>
          ))}
        </select>
        <Button size="sm" onClick={handleRunAll} disabled={running}>
          {running ? '执行中…' : '立即执行全部规则'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={handleAutogen}
          disabled={autogenLoading}
        >
          {autogenLoading ? '生成中…' : '自动生成规则'}
        </Button>
        <span className="text-sm text-text-secondary">
          {(rules ?? []).length} 条规则{rulesLoading ? ' · 加载中' : ''}
        </span>
        {message ? (
          <span className="text-sm text-accent-primary">{message}</span>
        ) : null}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <CoverageCell
          label="资产覆盖率"
          value={`${coverage?.coverage_pct ?? 0}%`}
          hint={`${coverage?.covered_assets ?? 0} / ${coverage?.total_assets ?? 0} 个资产有规则`}
        />
        <CoverageCell
          label="指标绑定资产"
          value={`${coverage?.metric_bound_covered ?? 0}/${coverage?.metric_bound_assets ?? 0}`}
          hint="有指标引用的表必须有人盯着"
        />
        <CoverageCell
          label="规则总数"
          value={String(coverage?.rules ?? 0)}
          hint={Object.entries(coverage?.by_type ?? {})
            .map(([type, count]) => `${type} ${count}`)
            .join(' · ')}
        />
        <CoverageCell
          label="无规则资产"
          value={String(coverage?.uncovered_assets ?? 0)}
          hint="点“自动生成规则”按 schema 补齐"
        />
      </div>

      <div className="mt-3 rounded-md border border-border-button">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>规则</TableHead>
              <TableHead>资产</TableHead>
              <TableHead>列</TableHead>
              <TableHead>类型</TableHead>
              <TableHead>级别</TableHead>
              <TableHead>最新结果</TableHead>
              <TableHead>检查时间</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(rules ?? []).map((rule: IDataHubQualityRule) => {
              const latest = latestByRule[rule.id];
              return (
                <QualityRuleRow
                  key={rule.id}
                  rule={rule}
                  latest={latest}
                  onDelete={handleDelete}
                />
              );
            })}
            {(rules ?? []).length === 0 && !rulesLoading ? (
              <TableRow>
                <TableCell colSpan={8} className="text-text-secondary">
                  还没有规则。选择资产后新建一条，或先跑种子脚本。
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>

      <div className="mt-4 rounded-md border border-border-button p-4">
        <h2 className="text-sm font-semibold">新建规则</h2>
        <div className="mt-3 grid gap-2 md:grid-cols-3">
          <Input
            placeholder="规则名（可空）"
            value={form.name}
            onChange={handleNameChange}
          />
          <select
            className="h-9 rounded-md border border-border-button bg-bg-base px-2 text-sm"
            value={form.assetId}
            onChange={handleFormAssetChange}
          >
            <option value="">选择资产</option>
            {assetOptions.map((asset: IDataHubAsset) => (
              <option key={asset.id} value={asset.id}>
                {asset.physical_ref}
              </option>
            ))}
          </select>
          <select
            className="h-9 rounded-md border border-border-button bg-bg-base px-2 text-sm"
            value={form.ruleType}
            onChange={handleRuleTypeChange}
          >
            {RULE_TYPES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <Input
            placeholder="列名（RECONCILE / ROW_COUNT 可空）"
            value={form.columnName}
            onChange={handleColumnChange}
          />
          <select
            className="h-9 rounded-md border border-border-button bg-bg-base px-2 text-sm"
            value={form.severity}
            onChange={handleSeverityChange}
          >
            {SEVERITIES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <textarea
            className="min-h-9 rounded-md border border-border-button bg-bg-base px-2 py-1 text-sm"
            placeholder='params JSON，例如 {"max_age_hours": 720}；RECONCILE 需要 {"metric": "purchase_order_amount", "months": 1}'
            value={form.paramsText}
            onChange={handleParamsChange}
          />
        </div>
        <div className="mt-3">
          <Button size="sm" onClick={handleCreate} disabled={creating}>
            {creating ? '创建中…' : '创建规则'}
          </Button>
        </div>
      </div>
    </DataHubShell>
  );
}

function CoverageCell({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="rounded-md border border-border-button bg-bg-card p-3">
      <div className="text-xs text-text-secondary">{label}</div>
      <div className="mt-1 text-lg font-semibold text-text-primary">
        {value}
      </div>
      <div className="mt-1 text-xs text-text-secondary">
        {hint || '-'}
      </div>
    </div>
  );
}

function QualityRuleRow({
  rule,
  latest,
  onDelete,
}: {
  rule: IDataHubQualityRule;
  latest?: IDataHubQualityResult;
  onDelete: (ruleId: string) => void;
}) {
  const handleDeleteClick = useCallback(() => {
    onDelete(rule.id);
  }, [onDelete, rule.id]);

  return (
    <TableRow>
      <TableCell className="font-medium">{rule.name}</TableCell>
      <TableCell className="text-text-secondary">
        {rule.physical_ref || rule.asset_id}
      </TableCell>
      <TableCell className="text-text-secondary">
        {rule.column_name || '-'}
      </TableCell>
      <TableCell>
        <Badge variant="outline">{rule.rule_type}</Badge>
      </TableCell>
      <TableCell className="text-text-secondary">
        {rule.severity || '-'}
      </TableCell>
      <TableCell>
        {latest ? (
          <Badge variant={STATUS_VARIANT[latest.status] ?? 'secondary'}>
            {latest.status}
          </Badge>
        ) : (
          <span className="text-text-secondary">未执行</span>
        )}
        {latest?.message ? (
          <span className="ml-2 text-xs text-text-secondary">
            {latest.message}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="text-text-secondary">
        {latest?.checked_at ? formatDate(latest.checked_at) : '-'}
      </TableCell>
      <TableCell>
        <Button variant="ghost" size="sm" onClick={handleDeleteClick}>
          停用
        </Button>
      </TableCell>
    </TableRow>
  );
}
