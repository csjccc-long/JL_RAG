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

import SvgIcon from '@/components/svg-icon';
import { Button } from '@/components/ui/button';
import '@/pages/datahub/components/datahub.css';
import { LangfuseConfigurationDialog } from '@/pages/user-setting/setting-model/langfuse/langfuse-configuration-dialog';
import { useSaveLangfuseConfiguration } from '@/pages/user-setting/setting-model/langfuse/use-save-langfuse-configuration';
import request from '@/utils/next-request';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  Clock,
  Coins,
  Cpu,
  ExternalLink,
  Layers,
  Loader2,
  RefreshCw,
  Settings2,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import './langfuse-dashboard.css';

interface LangfuseTraceSummary {
  id: string;
  name: string;
  timestamp: string;
  user_id?: string | null;
  session_id?: string | null;
  tags: string[];
  latency_ms: number | null;
  total_cost: number;
  observation_count: number;
  input_preview: string;
  output_preview: string;
}

interface LangfuseOverviewData {
  configured: boolean;
  days?: number;
  project?: { id: string; name: string; host: string };
  kpis?: {
    total_traces: number;
    total_observations: number;
    total_tokens: number;
    prompt_tokens: number;
    completion_tokens: number;
    total_cost: number;
    avg_latency_ms: number;
    avg_score: number | null;
    error_count: number;
  };
  daily_trend?: Array<{
    date: string;
    traces: number;
    tokens: number;
    cost: number;
  }>;
  model_breakdown?: Array<{
    model: string;
    calls: number;
    tokens: number;
    cost: number;
  }>;
  recent_traces?: LangfuseTraceSummary[];
  recent_scores?: Array<{
    id: string;
    trace_id: string;
    name: string;
    value: number | null;
    string_value?: string | null;
    comment?: string;
    timestamp: string;
  }>;
}

interface LangfuseObservation {
  id: string;
  parent_observation_id?: string | null;
  type: string;
  name: string;
  model: string;
  level: string;
  status_message: string;
  start_time: string;
  end_time: string;
  latency_ms: number | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost: number;
  input: unknown;
  output: unknown;
  metadata: unknown;
}

interface LangfuseTraceDetail {
  id: string;
  name: string;
  timestamp: string;
  user_id?: string | null;
  session_id?: string | null;
  tags: string[];
  latency_ms: number | null;
  total_cost: number;
  input: unknown;
  output: unknown;
  metadata: unknown;
  scores: Array<{ id: string; name: string; value?: number; stringValue?: string }>;
  observations: LangfuseObservation[];
}

function fmtNum(n?: number | null) {
  if (n === undefined || n === null) return '0';
  return n.toLocaleString('zh-CN');
}

function fmtCost(c?: number | null) {
  if (!c) return '$0.0000';
  return `$${c.toFixed(4)}`;
}

function fmtTime(iso?: string) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 19).replace('T', ' ');
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function fmtJson(val: unknown): string {
  if (val === undefined || val === null || val === '') return '（空）';
  if (typeof val === 'string') return val;
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

export function Component() {
  const queryClient = useQueryClient();
  const [days, setDays] = useState<number>(7);
  const [search, setSearch] = useState<string>('');
  const [selectedTraceId, setSelectedTraceId] = useState<string>('');

  const {
    saveLangfuseConfigurationOk,
    showSaveLangfuseConfigurationModal,
    hideSaveLangfuseConfigurationModal,
    saveLangfuseConfigurationVisible,
    loading: savingConfig,
  } = useSaveLangfuseConfiguration();

  const {
    data: overview,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery<LangfuseOverviewData>({
    queryKey: ['langfuse', 'overview', days],
    queryFn: async () => {
      const res = await request.get('/api/v1/langfuse/overview', {
        params: { days, limit: 50 },
      });
      const body = res?.data;
      if (body && body.code !== 0) {
        throw new Error(body.message || '获取 Langfuse 数据失败');
      }
      return (body?.data ?? { configured: false }) as LangfuseOverviewData;
    },
  });

  const traces = overview?.recent_traces ?? [];
  const filteredTraces = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return traces;
    return traces.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        (t.tags || []).some((tg) => tg.toLowerCase().includes(q)),
    );
  }, [search, traces]);

  useEffect(() => {
    if (!selectedTraceId && filteredTraces.length > 0) {
      setSelectedTraceId(filteredTraces[0].id);
    }
  }, [filteredTraces, selectedTraceId]);

  const { data: traceDetail, isLoading: detailLoading } =
    useQuery<LangfuseTraceDetail | null>({
      queryKey: ['langfuse', 'trace-detail', selectedTraceId],
      enabled: Boolean(overview?.configured && selectedTraceId),
      queryFn: async () => {
        const res = await request.get(
          `/api/v1/langfuse/traces/${encodeURIComponent(selectedTraceId)}`,
        );
        const body = res?.data;
        if (body && body.code !== 0) {
          throw new Error(body.message || '获取 Trace 详情失败');
        }
        return (body?.data ?? null) as LangfuseTraceDetail | null;
      },
    });

  const handleSaveConfig = async (params: any) => {
    const ret = await saveLangfuseConfigurationOk(params);
    if (ret === 0) {
      queryClient.invalidateQueries({ queryKey: ['langfuse'] });
    }
    return ret;
  };

  const handleOpenExternal = () => {
    const base = (overview?.project?.host || 'https://cloud.langfuse.com').replace(
      /\/+$/,
      '',
    );
    const target = overview?.project?.id
      ? `${base}/project/${overview.project.id}`
      : base;
    window.open(target, '_blank', 'noopener,noreferrer');
  };

  const maxModelTokens = useMemo(() => {
    const list = overview?.model_breakdown ?? [];
    return Math.max(1, ...list.map((m) => m.tokens || m.calls || 1));
  }, [overview?.model_breakdown]);

  return (
    <div className="dh-shell">
      <header className="dh-header-card">
        <div className="dh-header-left">
          <div className="dh-header-icon" aria-hidden="true">
            <SvgIcon name="langfuse" width={22} height={22} />
          </div>
          <div className="min-w-0">
            <div className="dh-header-eyebrow">LANGFUSE OBSERVABILITY</div>
            <h1 className="dh-header-title">Langfuse 观测</h1>
            <p className="dh-header-desc">
              站内直连当前账号已配置的 Langfuse 实例，实时回显调用链路 Traces、Observation 瀑布流、Token 消耗与延迟趋势
            </p>
          </div>
        </div>

        <div className="lf-header-actions">
          {overview?.configured && overview.project?.name ? (
            <span className="lf-conn-pill" title={overview.project.host}>
              <span className="lf-conn-dot" />
              <span>{overview.project.name}</span>
            </span>
          ) : null}

          {overview?.configured ? (
            <div className="lf-range-tabs" role="tablist">
              {[7, 30].map((d) => (
                <button
                  key={d}
                  type="button"
                  role="tab"
                  data-active={String(days === d)}
                  className="lf-range-btn"
                  onClick={() => setDays(d)}
                >
                  近 {d} 天
                </button>
              ))}
            </div>
          ) : null}

          <Button
            variant="outline"
            size="sm"
            disabled={isFetching}
            onClick={() => refetch()}
          >
            <RefreshCw
              className={`size-3.5 mr-1.5 ${isFetching ? 'animate-spin' : ''}`}
            />
            刷新
          </Button>

          {overview?.configured ? (
            <Button
              variant="outline"
              size="sm"
              title="在外部浏览器打开原始 Langfuse 控制台"
              onClick={handleOpenExternal}
            >
              <ExternalLink className="size-3.5" />
            </Button>
          ) : null}

          <Button size="sm" onClick={showSaveLangfuseConfigurationModal}>
            <Settings2 className="size-3.5 mr-1.5" />
            配置密钥
          </Button>
        </div>
      </header>

      <div className="dh-body">
        {isLoading ? (
          <div className="lf-empty-box">
            <Loader2 className="size-6 animate-spin text-[#00beb4] mb-3" />
            <p className="text-sm text-slate-500 dark:text-slate-400">
              正在从 Langfuse 实例同步实时链路与统计数据…
            </p>
          </div>
        ) : error ? (
          <div className="lf-empty-box">
            <AlertCircle className="size-8 text-rose-500 mb-3" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              拉取 Langfuse 数据失败
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-lg">
              {(error as Error).message}
            </p>
            <div className="flex gap-2 mt-4">
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                重试拉取
              </Button>
              <Button size="sm" onClick={showSaveLangfuseConfigurationModal}>
                检查密钥配置
              </Button>
            </div>
          </div>
        ) : !overview?.configured ? (
          <div className="lf-empty-box">
            <div className="mb-3 p-3 rounded-2xl bg-[#00beb4]/10">
              <SvgIcon name="langfuse" width={32} height={32} />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              尚未配置 Langfuse 观测密钥
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5 max-w-md">
              配置 Public Key、Secret Key 与 Host（支持 Langfuse Cloud 或自建实例）后，即可在此页面直接查看所有 Trace 调用链路、Token 消耗与耗时瀑布流，无需跳转外部网页。
            </p>
            <Button
              className="mt-5"
              onClick={showSaveLangfuseConfigurationModal}
            >
              <Settings2 className="size-4 mr-1.5" />
              立即配置 Langfuse
            </Button>
          </div>
        ) : (
          <>
            {/* 顶部四张核心指标卡 */}
            <section className="lf-kpi-grid" aria-label="Langfuse 核心观测指标">
              <div className="lf-kpi-card">
                <div className="lf-kpi-label">
                  <span>总调用链路 (Traces)</span>
                  <Activity className="size-4 text-[#00beb4]" />
                </div>
                <div className="lf-kpi-value">
                  {fmtNum(overview.kpis?.total_traces)}
                </div>
                <div className="lf-kpi-sub">
                  观测节点 {fmtNum(overview.kpis?.total_observations)} 条 · 异常{' '}
                  {fmtNum(overview.kpis?.error_count)} 次
                </div>
              </div>

              <div className="lf-kpi-card">
                <div className="lf-kpi-label">
                  <span>累计 Token 消耗</span>
                  <Cpu className="size-4 text-blue-500" />
                </div>
                <div className="lf-kpi-value">
                  {fmtNum(overview.kpis?.total_tokens)}
                </div>
                <div className="lf-kpi-sub">
                  输入 {fmtNum(overview.kpis?.prompt_tokens)} / 输出{' '}
                  {fmtNum(overview.kpis?.completion_tokens)}
                </div>
              </div>

              <div className="lf-kpi-card">
                <div className="lf-kpi-label">
                  <span>平均端到端延迟</span>
                  <Clock className="size-4 text-amber-500" />
                </div>
                <div className="lf-kpi-value">
                  {overview.kpis?.avg_latency_ms
                    ? `${Math.round(overview.kpis.avg_latency_ms)} ms`
                    : '-'}
                </div>
                <div className="lf-kpi-sub">统计周期：近 {days} 天真实请求</div>
              </div>

              <div className="lf-kpi-card">
                <div className="lf-kpi-label">
                  <span>估算费用 / 平均评分</span>
                  <Coins className="size-4 text-emerald-500" />
                </div>
                <div className="lf-kpi-value">
                  {fmtCost(overview.kpis?.total_cost)}
                </div>
                <div className="lf-kpi-sub">
                  平均 Score：
                  {overview.kpis?.avg_score !== null &&
                  overview.kpis?.avg_score !== undefined
                    ? overview.kpis.avg_score
                    : '暂无评分'}
                </div>
              </div>
            </section>

            {/* 中部：每日趋势图 + 模型消耗分布 */}
            <section className="lf-charts-grid">
              <div className="lf-panel">
                <div className="lf-panel-head">
                  <div className="lf-panel-title">
                    <Sparkles className="size-4 text-[#00beb4]" />
                    <span>每日调用量趋势</span>
                  </div>
                </div>
                {overview.daily_trend && overview.daily_trend.length > 0 ? (
                  <div style={{ width: '100%', height: 220 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={overview.daily_trend}>
                        <defs>
                          <linearGradient id="lfTraceGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#00beb4" stopOpacity={0.35} />
                            <stop offset="95%" stopColor="#00beb4" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="rgba(148,163,184,0.2)"
                        />
                        <XAxis
                          dataKey="date"
                          tick={{ fontSize: 11, fill: '#64748b' }}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fontSize: 11, fill: '#64748b' }}
                        />
                        <Tooltip />
                        <Area
                          type="monotone"
                          dataKey="traces"
                          name="Traces"
                          stroke="#00beb4"
                          strokeWidth={2}
                          fill="url(#lfTraceGrad)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="py-12 text-center text-xs text-slate-400">
                    近 {days} 天暂无调用趋势数据
                  </div>
                )}
              </div>

              <div className="lf-panel">
                <div className="lf-panel-head">
                  <div className="lf-panel-title">
                    <Layers className="size-4 text-blue-500" />
                    <span>模型消耗分布</span>
                  </div>
                </div>
                {overview.model_breakdown && overview.model_breakdown.length > 0 ? (
                  <div className="lf-model-list">
                    {overview.model_breakdown.map((m) => {
                      const ratio = Math.max(
                        6,
                        Math.round(((m.tokens || m.calls) / maxModelTokens) * 100),
                      );
                      return (
                        <div key={m.model} className="lf-model-row">
                          <div className="lf-model-top">
                            <span className="lf-model-name" title={m.model}>
                              {m.model}
                            </span>
                            <span className="lf-model-meta">
                              {m.calls} 次 · {fmtNum(m.tokens)} tok ·{' '}
                              {fmtCost(m.cost)}
                            </span>
                          </div>
                          <div className="lf-bar-track">
                            <div
                              className="lf-bar-fill"
                              style={{ width: `${ratio}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-12 text-center text-xs text-slate-400">
                    暂无模型维度统计数据
                  </div>
                )}
              </div>
            </section>

            {/* 下部：Traces 列表 + 单条 Trace 瀑布流详情 */}
            <section className="lf-workspace">
              <div className="lf-panel">
                <div className="lf-panel-head">
                  <div className="lf-panel-title">
                    <span>Traces 调用列表</span>
                    <span className="lf-pill lf-pill--accent">
                      {filteredTraces.length}
                    </span>
                  </div>
                  <input
                    type="text"
                    className="lf-search-input"
                    placeholder="按名称 / ID / 标签筛选…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>

                {filteredTraces.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">
                    当前时间范围内没有匹配的 Trace 记录
                  </div>
                ) : (
                  <div className="lf-trace-list">
                    {filteredTraces.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        className="lf-trace-item"
                        data-selected={String(tr.id === selectedTraceId)}
                        onClick={() => setSelectedTraceId(tr.id)}
                      >
                        <div className="lf-trace-top">
                          <span className="lf-trace-name">{tr.name}</span>
                          <span className="lf-trace-time">
                            {fmtTime(tr.timestamp)}
                          </span>
                        </div>
                        <div className="lf-trace-meta">
                          {tr.latency_ms !== null ? (
                            <span className="lf-pill lf-pill--accent">
                              {Math.round(tr.latency_ms)} ms
                            </span>
                          ) : null}
                          <span className="lf-pill">
                            {tr.observation_count} spans
                          </span>
                          {tr.total_cost > 0 ? (
                            <span className="lf-pill">
                              {fmtCost(tr.total_cost)}
                            </span>
                          ) : null}
                          {tr.tags.slice(0, 3).map((tag) => (
                            <span key={tag} className="lf-pill">
                              #{tag}
                            </span>
                          ))}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="lf-panel">
                <div className="lf-panel-head">
                  <div className="lf-panel-title">
                    <span>Trace 详情与 Observation 瀑布流</span>
                  </div>
                  {traceDetail ? (
                    <span className="lf-trace-time">ID: {traceDetail.id}</span>
                  ) : null}
                </div>

                {!selectedTraceId ? (
                  <div className="py-16 text-center text-xs text-slate-400">
                    点击左侧任意 Trace 查看完整输入输出与 Span 瀑布流
                  </div>
                ) : detailLoading ? (
                  <div className="py-16 flex justify-center">
                    <Loader2 className="size-5 animate-spin text-[#00beb4]" />
                  </div>
                ) : traceDetail ? (
                  <div className="flex flex-col gap-4">
                    <div className="lf-io-grid">
                      <div className="lf-io-box">
                        <div className="lf-io-title">Trace Input</div>
                        <pre className="lf-io-pre">
                          {fmtJson(traceDetail.input)}
                        </pre>
                      </div>
                      <div className="lf-io-box">
                        <div className="lf-io-title">Trace Output</div>
                        <pre className="lf-io-pre">
                          {fmtJson(traceDetail.output)}
                        </pre>
                      </div>
                    </div>

                    <div>
                      <div className="lf-io-title mb-2">
                        Observations 节点（共 {traceDetail.observations.length}{' '}
                        个）
                      </div>
                      <div className="lf-obs-list">
                        {traceDetail.observations.map((ob) => (
                          <div key={ob.id} className="lf-obs-card">
                            <div className="lf-trace-top">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`lf-pill ${
                                    ob.level === 'ERROR'
                                      ? 'lf-pill--error'
                                      : 'lf-pill--accent'
                                  }`}
                                >
                                  {ob.type}
                                </span>
                                <span className="lf-trace-name">{ob.name}</span>
                              </div>
                              <span className="lf-trace-time">
                                {ob.latency_ms !== null
                                  ? `${Math.round(ob.latency_ms)} ms`
                                  : '-'}
                              </span>
                            </div>
                            <div className="lf-trace-meta">
                              {ob.model ? (
                                <span className="lf-pill">{ob.model}</span>
                              ) : null}
                              {ob.total_tokens > 0 ? (
                                <span className="lf-pill">
                                  {ob.prompt_tokens} in / {ob.completion_tokens}{' '}
                                  out ({ob.total_tokens} tok)
                                </span>
                              ) : null}
                              {ob.cost > 0 ? (
                                <span className="lf-pill">
                                  {fmtCost(ob.cost)}
                                </span>
                              ) : null}
                              {ob.status_message ? (
                                <span className="lf-pill lf-pill--error">
                                  {ob.status_message}
                                </span>
                              ) : null}
                            </div>
                            {(ob.input || ob.output) && (
                              <div className="lf-io-grid">
                                <div className="lf-io-box">
                                  <div className="lf-io-title">Input</div>
                                  <pre className="lf-io-pre">
                                    {fmtJson(ob.input)}
                                  </pre>
                                </div>
                                <div className="lf-io-box">
                                  <div className="lf-io-title">Output</div>
                                  <pre className="lf-io-pre">
                                    {fmtJson(ob.output)}
                                  </pre>
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="py-12 text-center text-xs text-slate-400">
                    未找到该 Trace 的详细数据
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </div>

      {saveLangfuseConfigurationVisible && (
        <LangfuseConfigurationDialog
          hideModal={hideSaveLangfuseConfigurationModal}
          onOk={handleSaveConfig}
          loading={savingConfig}
        />
      )}
    </div>
  );
}

export default Component;
