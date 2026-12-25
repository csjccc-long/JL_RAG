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

import { useDebounce } from 'ahooks';
import dayjs from 'dayjs';
import { motion } from 'framer-motion';
import { BarChart3, CheckCircle2, Layers } from 'lucide-react';
import {
  ChangeEvent,
  ReactNode,
  useCallback,
  useMemo,
  useState,
} from 'react';
import { Link } from 'react-router';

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
  useActivateDataHubMetricVersion,
  useAddDataHubMetricVersion,
  useGetDataHubMetric,
  useListDataHubMetrics,
  useReconcileDataHubMetric,
  useRunDataHubMetric,
  useUpdateDataHubMetric,
} from '@/hooks/use-datahub-request';
import {
  IDataHubMetric,
  IDataHubMetricRun,
} from '@/interfaces/database/datahub';
import { cn } from '@/lib/utils';
import { RollingNumber } from '@/pages/user-setting/dashboard/components/rolling-number';

import { DataHubShell, useDataHubBasePath } from './components/datahub-shell';

const DEFAULT_START = dayjs().subtract(5, 'month').startOf('month');

/**
 * 指标卡页。
 *
 * 左边是指标清单（dh_metric），右边是同一个指标的三件事：口径与版本
 * （定义从哪来）、对账记录（口径算得对不对）、试跑（按当前账号的空间与
 * 行级规则真的查一次数）。建版、激活、对账属于治理动作，页面不提供。
 */
export default function DataHubMetricsPage() {
  const [keyword, setKeyword] = useState('');
  const [selectedRef, setSelectedRef] = useState('');
  const debouncedKeyword = useDebounce(keyword, { wait: 400 });

  const params = useMemo(
    () => ({
      q: debouncedKeyword.trim() || undefined,
      page: 1,
      page_size: 50,
    }),
    [debouncedKeyword],
  );

  const { data: list, loading } = useListDataHubMetrics(params);
  const { data: metric } = useGetDataHubMetric(selectedRef);

  const handleKeywordChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setKeyword(event.target.value);
    },
    [],
  );

  const handleSelect = useCallback((code: string) => {
    setSelectedRef(code);
  }, []);

  const items = list?.items ?? [];
  const activeCount = items.filter((item) => item.status === 'ACTIVE').length;
  const domainCount = new Set(items.map((item) => item.domain).filter(Boolean))
    .size;

  const metricStats = [
    {
      key: 'total',
      label: '指标总数',
      value: items.length,
      hint: '当前已登记的可复用口径指标',
      icon: BarChart3,
      accent: true,
    },
    {
      key: 'active',
      label: '已激活指标',
      value: activeCount,
      hint: '对账闸门通过并对外生效的口径',
      icon: CheckCircle2,
      accent: false,
    },
    {
      key: 'domains',
      label: '覆盖业务域',
      value: domainCount,
      hint: '跨业务域统一语义指标治理',
      icon: Layers,
      accent: false,
    },
  ];

  return (
    <DataHubShell
      title="指标卡"
      description="每个指标是一份版本化的口径定义；运行结果受调用方的空间与行级规则约束。"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {metricStats.map((card, idx) => {
          const Icon = card.icon;
          return (
            <motion.div
              key={card.key}
              initial={{ opacity: 0, y: 20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{
                type: 'spring',
                stiffness: 260,
                damping: 24,
                delay: 0.06 + idx * 0.08,
              }}
              className={
                card.accent
                  ? 'dh-stat-card dh-stat-card--accent'
                  : 'dh-stat-card'
              }
            >
              <div className="dh-stat-card__top">
                <span className="dh-stat-card__label">{card.label}</span>
                <span className="dh-stat-card__icon">
                  <Icon className="size-4" />
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="dh-stat-card__value">
                  <RollingNumber value={card.value} delay={0.12 + idx * 0.08} />
                </span>
                <span className="dh-stat-card__hint">{card.hint}</span>
              </div>
            </motion.div>
          );
        })}
      </div>

      <div className="grid gap-4 xl:grid-cols-[340px_1fr]">
        <div className="dh-card">
          <div className="dh-card__head">
            <div>
              <h2 className="dh-card__title">指标清单</h2>
              <p className="dh-card__sub">共 {items.length} 个指标</p>
            </div>
          </div>
          <div className="dh-card__pad space-y-3">
            <Input
              placeholder="搜索指标 code 或名称"
              value={keyword}
              onChange={handleKeywordChange}
            />
            <div className="space-y-2">
              {items.map((row: IDataHubMetric) => (
                <MetricListItem
                  key={row.code}
                  metric={row}
                  selected={row.code === selectedRef}
                  onSelect={handleSelect}
                />
              ))}
              {items.length === 0 && !loading ? (
                <p className="py-4 text-center text-sm text-text-secondary">
                  没有匹配的指标
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="min-w-0">
          {selectedRef ? (
            <MetricDetail metric={metric} />
          ) : (
            <div className="dh-card">
              <div className="dh-empty-box">
                <p>选择左侧任一指标，查看口径定义、对账历史并试跑。</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </DataHubShell>
  );
}

function AliasEditor({ metric }: { metric: IDataHubMetric }) {
  const [text, setText] = useState((metric.aliases ?? []).join('，'));
  const [message, setMessage] = useState('');
  const { updateMetric, loading } = useUpdateDataHubMetric();

  const handleTextChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setText(event.target.value);
    },
    [],
  );

  const handleSave = useCallback(async () => {
    setMessage('');
    const aliases = text
      .split(/[,，、\s]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    try {
      await updateMetric({
        metricRef: metric.code,
        body: { aliases },
      });
      setMessage('已保存');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败');
    }
  }, [metric.code, text, updateMetric]);

  return (
    <div className="rounded-md border border-border-button p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-text-secondary">
          口语别名（路由命中用，逗号分隔）
        </span>
        <Input
          className="max-w-md"
          placeholder="采购总额，采购金额"
          value={text}
          onChange={handleTextChange}
        />
        <Button size="sm" variant="outline" onClick={handleSave} disabled={loading}>
          {loading ? '保存中…' : '保存别名'}
        </Button>
        {message ? (
          <span className="text-sm text-accent-primary">{message}</span>
        ) : null}
      </div>
    </div>
  );
}

function MetricListItem({
  metric,
  selected,
  onSelect,
}: {
  metric: IDataHubMetric;
  selected: boolean;
  onSelect: (code: string) => void;
}) {
  const handleClick = useCallback(() => {
    onSelect(metric.code);
  }, [metric.code, onSelect]);

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cn(
        'w-full rounded-md border p-3 text-left',
        selected
          ? 'border-border-button bg-bg-card'
          : 'border-transparent hover:bg-bg-card',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{metric.name}</span>
        <Badge variant="secondary">v{metric.current_version ?? 0}</Badge>
      </div>
      <div className="mt-1 text-xs text-text-secondary">
        {metric.code} · {metric.domain || '未分域'} · {metric.unit || '-'}
      </div>
    </button>
  );
}

function MetricDetail({ metric }: { metric?: IDataHubMetric }) {
  const basePath = useDataHubBasePath();
  if (!metric || !metric.code) {
    return (
      <div className="dh-card dh-card__pad">
        <p className="text-sm text-text-secondary">加载中…</p>
      </div>
    );
  }

  const latestVersion = (metric.versions ?? [])[0];
  const definition = metric.current_definition ?? latestVersion?.definition_json;
  const gate = metric.reconcile_gate;
  const rowRules = (metric.row_level_condition ?? [])
    .map((rule) => `${rule.column}=${rule.source}`)
    .join('，');

  return (
    <div className="space-y-4">
      <div className="dh-card dh-card__pad">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">{metric.name}</h2>
            <p className="text-sm text-text-secondary">
              {metric.code} · {metric.metric_type || '-'} · {metric.unit || '-'}
            </p>
          </div>
          <Badge
            variant={metric.status === 'ACTIVE' ? 'secondary' : 'outline'}
          >
            {metric.status} · v{metric.current_version ?? 0}
          </Badge>
        </div>
        <p className="mt-2 text-sm text-text-secondary">
          {metric.description || '暂无描述'}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-text-secondary">
          <span>
            空间：{(metric.space_ids ?? []).join(', ') || '租户内公开'}
          </span>
          <span>
            别名：{(metric.aliases ?? []).join('、') || '未配置'}
          </span>
          {rowRules ? <span>行级规则：{rowRules}</span> : null}
          {gate ? (
            <span>
              对账闸门：
              {gate.ready ? '已就绪' : '未就绪'}（连续 {gate.consecutive_passed}/
              {gate.required} 期）
            </span>
          ) : null}
          <Link
            className="text-accent-primary underline"
            to={`${basePath}/lineage?ref=${encodeURIComponent(metric.code)}`}
          >
            血缘
          </Link>
        </div>
      </div>

      <AliasEditor key={metric.code} metric={metric} />

      <RunPanel metric={metric} />

      <GovernancePanel metric={metric} />

      <Section title="对账记录（口径 vs 手写第二口径）">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>期间</TableHead>
              <TableHead>期望值</TableHead>
              <TableHead>实际值</TableHead>
              <TableHead>结论</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(metric.reconciliations ?? []).map((row) => (
              <TableRow key={`${row.period}-${row.status}`}>
                <TableCell>{row.period}</TableCell>
                <TableCell>{formatNumber(row.expected_value)}</TableCell>
                <TableCell>{formatNumber(row.actual_value)}</TableCell>
                <TableCell>
                  <Badge
                    variant={row.status === 'PASS' ? 'secondary' : 'destructive'}
                  >
                    {row.status}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
            {(metric.reconciliations ?? []).length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={4}
                  className="text-center text-text-secondary"
                >
                  还没有对账记录
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </Section>

      <Section title="版本（只增不改）">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>版本</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>粒度</TableHead>
              <TableHead>备注</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(metric.versions ?? []).map((row) => (
              <TableRow key={row.version}>
                <TableCell>v{row.version}</TableCell>
                <TableCell>{row.status}</TableCell>
                <TableCell>{row.grain || '-'}</TableCell>
                <TableCell>{row.note || '-'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      {definition ? (
        <Section title="口径定义（编译成 SQL 的输入）">
          <pre className="max-h-72 overflow-auto rounded bg-bg-card p-3 text-xs">
            {JSON.stringify(definition, null, 2)}
          </pre>
        </Section>
      ) : null}
    </div>
  );
}

function RunPanel({ metric }: { metric: IDataHubMetric }) {
  const [start, setStart] = useState(DEFAULT_START.format('YYYY-MM-DD'));
  const [end, setEnd] = useState(dayjs().format('YYYY-MM-DD'));
  const [spaceText, setSpaceText] = useState('');
  const [result, setResult] = useState<IDataHubMetricRun>();
  const [error, setError] = useState('');
  const { loading, runMetric } = useRunDataHubMetric();

  const handleStartChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setStart(event.target.value);
    },
    [],
  );

  const handleEndChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setEnd(event.target.value);
    },
    [],
  );

  const handleSpaceChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setSpaceText(event.target.value);
    },
    [],
  );

  const handleRun = useCallback(async () => {
    setError('');
    const spaceIds = spaceText
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    try {
      const data = await runMetric({
        metricRef: metric.code,
        body: {
          start,
          end,
          space_ids: spaceIds.length ? spaceIds : undefined,
        },
      });
      setResult(data);
    } catch (e) {
      setResult(undefined);
      setError(e instanceof Error ? e.message : '运行失败');
    }
  }, [end, metric.code, runMetric, spaceText, start]);

  return (
    <Section title="试跑">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-40" value={start} onChange={handleStartChange} />
        <span className="text-sm text-text-secondary">至</span>
        <Input className="w-40" value={end} onChange={handleEndChange} />
        <Input
          className="w-64"
          placeholder="空间（可空）：space:dept-100"
          value={spaceText}
          onChange={handleSpaceChange}
        />
        <Button size="sm" disabled={loading} onClick={handleRun}>
          {loading ? '运行中…' : '运行'}
        </Button>
      </div>
      <p className="mt-2 text-xs text-text-secondary">
        不填空间时按当前账号可见范围查询；行级规则缺上下文会直接拒绝，不会放大查询。
      </p>

      {error ? <p className="mt-2 text-sm text-state-error">{error}</p> : null}

      {result?.denied ? (
        <p className="mt-2 rounded border border-border-button bg-bg-card p-2 text-sm">
          拒绝访问：{result.reason || '不在可见范围'}
        </p>
      ) : null}

      {result && !result.denied ? (
        <div className="mt-3">
          <Table>
            <TableHeader>
              <TableRow>
                {(result.columns ?? []).map((column) => (
                  <TableHead key={column}>{column}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(result.rows ?? []).map((row, rowIndex) => (
                <TableRow key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <TableCell key={cellIndex}>{formatCell(cell)}</TableCell>
                  ))}
                </TableRow>
              ))}
              {(result.rows ?? []).length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={Math.max(1, (result.columns ?? []).length)}
                    className="text-center text-text-secondary"
                  >
                    区间内没有数据（row_count=0）
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <details className="mt-2 text-xs text-text-secondary">
            <summary className="cursor-pointer">查看编译后的 SQL</summary>
            <pre className="mt-1 overflow-auto rounded bg-bg-card p-2">
              {result.sql}
            </pre>
          </details>
        </div>
      ) : null}
    </Section>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="dh-card">
      <div className="dh-card__head">
        <h3 className="dh-card__title">{title}</h3>
      </div>
      <div className="dh-card__pad">{children}</div>
    </section>
  );
}

function formatNumber(value?: number | string) {
  if (value === undefined || value === null || value === '') {
    return '-';
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? String(Number(parsed.toFixed(6))) : String(value);
}


/**
 * 治理动作：激活版本与登记对账。
 *
 * 为什么不在试跑里顺手激活：激活意味着这个版本的口径将对所有调用方生效，
 * 而后端只在对账闸门通过（连续 N 期与人工口径一致）时才允许激活。页面把这两个
 * 动作放在一起，是为了让"我改的口径凭什么算数"有据可查——一期一条记录，值由
 * 人给出，系统只负责比对。
 */
function GovernancePanel({ metric }: { metric: IDataHubMetric }) {
  const versions = metric.versions ?? [];
  const [version, setVersion] = useState(String(versions[0]?.version ?? 1));
  const [period, setPeriod] = useState(dayjs().subtract(1, 'month').format('YYYY-MM'));
  const [expected, setExpected] = useState('');
  const [tolerance, setTolerance] = useState('0');
  const [message, setMessage] = useState('');
  const [versionBody, setVersionBody] = useState('');
  const { activateVersion, loading: activating } =
    useActivateDataHubMetricVersion();
  const { addVersion, loading: addingVersion } = useAddDataHubMetricVersion();
  const { reconcile, loading: reconciling } = useReconcileDataHubMetric();

  const handleVersionChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setVersion(event.target.value);
    },
    [],
  );

  const handlePeriodChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setPeriod(event.target.value);
    },
    [],
  );

  const handleExpectedChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setExpected(event.target.value);
    },
    [],
  );

  const handleToleranceChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setTolerance(event.target.value);
    },
    [],
  );

  const handleVersionBodyChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setVersionBody(event.target.value);
    },
    [],
  );

  const handleAddVersion = useCallback(async () => {
    setMessage('');
    if (!versionBody.trim()) {
      setMessage('请先填入版本 JSON');
      return;
    }
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(versionBody);
    } catch {
      setMessage('版本 JSON 解析失败');
      return;
    }
    if (!payload.definition || !payload.bindings) {
      setMessage('definition 与 bindings 必填');
      return;
    }
    try {
      const created = (await addVersion({
        metricRef: metric.code,
        body: payload,
      })) as { version?: number };
      setMessage(`已创建 v${created.version ?? '?'}（DRAFT，对账通过后再激活）`);
      setVersionBody('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '建版失败');
    }
  }, [addVersion, metric.code, versionBody]);

  const handleActivate = useCallback(async () => {
    setMessage('');
    try {
      await activateVersion({
        metricRef: metric.code,
        version: Number(version),
      });
      setMessage(`v${version} 已激活`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '激活被拒绝');
    }
  }, [activateVersion, metric.code, version]);

  const handleReconcile = useCallback(async () => {
    setMessage('');
    if (!period.trim() || expected.trim() === '') {
      setMessage('期间与期望值必填');
      return;
    }
    try {
      const result = (await reconcile({
        metricRef: metric.code,
        body: {
          period: period.trim(),
          expected_value: Number(expected),
          tolerance: Number(tolerance || 0),
          note: '登记于指标卡页面',
        },
      })) as { period?: string; status?: string };
      setMessage(
        `${result.period ?? period} 对账结果：${result.status ?? 'UNKNOWN'}`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '对账登记失败');
    }
  }, [expected, metric.code, period, reconcile, tolerance]);

  return (
    <Section title="治理动作（激活版本 / 登记对账）">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-8 rounded-md border border-border-button bg-bg-base px-2 text-sm"
          value={version}
          onChange={handleVersionChange}
        >
          {versions.map((row) => (
            <option key={row.version} value={row.version}>
              v{row.version} · {row.status}
            </option>
          ))}
          {versions.length === 0 ? <option value="1">v1</option> : null}
        </select>
        <Button size="sm" onClick={handleActivate} disabled={activating}>
          {activating ? '激活中…' : '激活该版本'}
        </Button>
        <span className="text-xs text-text-secondary">
          闸门未通过时后端会拒绝，先把对账补齐
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Input
          className="w-32"
          placeholder="2026-10"
          value={period}
          onChange={handlePeriodChange}
        />
        <Input
          className="w-40"
          placeholder="口径值，如 87000"
          value={expected}
          onChange={handleExpectedChange}
        />
        <Input
          className="w-28"
          placeholder="容差"
          value={tolerance}
          onChange={handleToleranceChange}
        />
        <Button
          size="sm"
          variant="outline"
          onClick={handleReconcile}
          disabled={reconciling}
        >
          {reconciling ? '登记中…' : '登记一期对账'}
        </Button>
        {message ? (
          <span className="text-sm text-accent-primary">{message}</span>
        ) : null}
      </div>
      <div className="mt-3">
        <p className="text-xs text-text-secondary">
          新建版本（JSON：definition + bindings + grain + note，版本号由后端分配）
        </p>
        <textarea
          className="mt-1 min-h-24 w-full rounded-md border border-border-button bg-bg-base p-2 font-mono text-xs"
          placeholder='{"definition":{"measures":[{"expr":"SUM(i.received_quantity)/NULLIF(SUM(i.quantity),0)","alias":"rate"}],"time_column":"o.order_date","grain":"month"},"bindings":[{"physical_ref":"ry-vue.erp_purchase_order_item","role":"FACT","alias":"i"},{"physical_ref":"ry-vue.erp_purchase_order","role":"DIM","alias":"o","join_condition":"o.id = i.order_id"}],"grain":"month","note":"说明"}'
          value={versionBody}
          onChange={handleVersionBodyChange}
        />
        <div className="mt-2">
          <Button
            size="sm"
            variant="outline"
            onClick={handleAddVersion}
            disabled={addingVersion}
          >
            {addingVersion ? '建版中…' : '创建新版本'}
          </Button>
        </div>
      </div>
    </Section>
  );
}

function formatCell(value: string | number | null) {
  if (value === null || value === undefined) {
    return '-';
  }
  return typeof value === 'number' ? formatNumber(value) : String(value);
}