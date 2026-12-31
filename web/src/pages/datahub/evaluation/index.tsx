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

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LucideAlertCircle,
  LucideBookOpen,
  LucideCheckCircle2,
  LucideChevronDown,
  LucideChevronUp,
  LucideCpu,
  LucideDatabase,
  LucideFlaskConical,
  LucideHistory,
  LucideLoader2,
  LucidePlay,
  LucideRefreshCw,
  LucideSparkles,
  LucideTarget,
  LucideTrash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import datahubService from '@/services/datahub-service';
import '../components/datahub.css';
import './evaluation.css';

interface RagasBenchmarkItem {
  id: string;
  name: string;
  source: string;
  category: string;
  description: string;
  total_samples: number;
  supports_benchmark_mode: boolean;
  preview: Array<{ question: string; ground_truth: string }>;
}

interface RagasDatasetOption {
  id: string;
  name: string;
  doc_num: number;
  chunk_num: number;
}

interface RagasSummary {
  faithfulness: number;
  answer_relevancy: number;
  context_precision: number;
  context_recall: number;
}

interface RagasDetailItem {
  id: string;
  question: string;
  answer: string;
  ground_truth: string;
  contexts: string[];
  metrics: RagasSummary;
}

interface RagasRunRecord {
  id: string;
  mode: 'benchmark' | 'dataset';
  benchmark_id: string;
  benchmark_name: string;
  dataset_id: string;
  dataset_name: string;
  sample_count: number;
  noise_ratio: number;
  top_k: number;
  status: 'running' | 'completed' | 'failed';
  completed: number;
  total: number;
  current_question: string;
  llm_model: string;
  judge_model?: string;
  embedding_model: string;
  summary: RagasSummary;
  details?: RagasDetailItem[];
  detail_count?: number;
  error: string;
  created_at: string;
  finished_at: string;
  duration_ms: number;
}

const KPI_META: Array<{
  key: keyof RagasSummary;
  label: string;
  en: string;
  desc: string;
  color: string;
}> = [
  {
    key: 'faithfulness',
    label: '忠实度',
    en: 'Faithfulness',
    desc: '生成答案是否严格基于召回上下文，检测事实幻觉',
    color: '#00beb4',
  },
  {
    key: 'answer_relevancy',
    label: '答案相关性',
    en: 'Answer Relevancy',
    desc: '回答是否直接切中用户原始问题意图',
    color: '#3b82f6',
  },
  {
    key: 'context_precision',
    label: '上下文精确度',
    en: 'Context Precision',
    desc: '关键证据片段在召回排序中是否靠前',
    color: '#8b5cf6',
  },
  {
    key: 'context_recall',
    label: '上下文召回率',
    en: 'Context Recall',
    desc: '召回文档是否完整覆盖标准答案所需依据',
    color: '#f59e0b',
  },
];

const SAMPLE_OPTIONS = [3, 5, 10, 20, 50];
const NOISE_OPTIONS = [
  { value: 0, label: '0% 无噪声' },
  { value: 0.25, label: '25% 轻噪声' },
  { value: 0.5, label: '50% 标准压测' },
];

function scoreTone(score: number): 'high' | 'mid' | 'low' {
  if (score >= 0.85) return 'high';
  if (score >= 0.6) return 'mid';
  return 'low';
}

function fmtPct(score: number | undefined): string {
  if (typeof score !== 'number' || Number.isNaN(score)) return '--';
  return `${(score * 100).toFixed(1)}%`;
}

function fmtDuration(ms: number | undefined): string {
  if (!ms || ms <= 0) return '--';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function Component() {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<'benchmark' | 'dataset'>('benchmark');
  const [benchmarkId, setBenchmarkId] = useState('rgb_zh_refine');
  const [datasetId, setDatasetId] = useState('');
  const [sampleCount, setSampleCount] = useState(5);
  const [noiseRatio, setNoiseRatio] = useState(0.5);
  const [judgeLlmId, setJudgeLlmId] = useState('');
  const [selectedRunId, setSelectedRunId] = useState<string>('');
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [formError, setFormError] = useState('');

  const benchmarksQuery = useQuery({
    queryKey: ['datahub', 'ragas', 'benchmarks'],
    queryFn: async () => {
      const res = await datahubService.listRagasBenchmarks();
      return (res?.data?.data ?? {}) as {
        benchmarks: RagasBenchmarkItem[];
        datasets: RagasDatasetOption[];
        tenant_models: { llm_id: string; embd_id: string; rerank_id: string };
        available_chat_models?: Array<{ id: string; label: string }>;
      };
    },
  });

  const runsQuery = useQuery({
    queryKey: ['datahub', 'ragas', 'runs'],
    queryFn: async () => {
      const res = await datahubService.listRagasRuns();
      return ((res?.data?.data?.items ?? []) as RagasRunRecord[]) || [];
    },
    refetchInterval: (query) => {
      const items = query.state.data as RagasRunRecord[] | undefined;
      return items?.some((r) => r.status === 'running') ? 2500 : false;
    },
  });

  const benchmarks = benchmarksQuery.data?.benchmarks ?? [];
  const datasets = benchmarksQuery.data?.datasets ?? [];
  const tenantModels = benchmarksQuery.data?.tenant_models;
  const availableChatModels = benchmarksQuery.data?.available_chat_models ?? [];
  const runs = runsQuery.data ?? [];

  // Default dataset selection when entering dataset mode
  useEffect(() => {
    if (!datasetId && datasets.length > 0) {
      const withDocs = datasets.find((d) => d.doc_num > 0) ?? datasets[0];
      setDatasetId(withDocs.id);
    }
  }, [datasets, datasetId]);

  // Auto-select the latest run when runs load
  useEffect(() => {
    if (!selectedRunId && runs.length > 0) {
      setSelectedRunId(runs[0].id);
    } else if (
      selectedRunId &&
      runs.length > 0 &&
      !runs.some((r) => r.id === selectedRunId)
    ) {
      setSelectedRunId(runs[0].id);
    }
  }, [runs, selectedRunId]);

  const activeRunQuery = useQuery({
    queryKey: ['datahub', 'ragas', 'run', selectedRunId],
    enabled: Boolean(selectedRunId),
    queryFn: async () => {
      const res = await datahubService.getRagasRun(selectedRunId);
      return (res?.data?.data ?? null) as RagasRunRecord | null;
    },
    refetchInterval: (query) => {
      const data = query.state.data as RagasRunRecord | null | undefined;
      return data?.status === 'running' ? 2000 : false;
    },
  });

  const activeRun = activeRunQuery.data;

  const availableBenchmarks = useMemo(() => {
    if (mode === 'benchmark') {
      return benchmarks.filter((b) => b.supports_benchmark_mode);
    }
    return benchmarks;
  }, [benchmarks, mode]);

  useEffect(() => {
    if (
      availableBenchmarks.length > 0 &&
      !availableBenchmarks.some((b) => b.id === benchmarkId)
    ) {
      setBenchmarkId(availableBenchmarks[0].id);
    }
  }, [availableBenchmarks, benchmarkId]);

  const currentBenchmark = useMemo(
    () => benchmarks.find((b) => b.id === benchmarkId),
    [benchmarks, benchmarkId],
  );

  const startMutation = useMutation({
    mutationFn: async () => {
      setFormError('');
      const res = await datahubService.startRagasRun({
        mode,
        benchmark_id: benchmarkId,
        sample_count: sampleCount,
        noise_ratio: noiseRatio,
        top_k: 4,
        dataset_id: mode === 'dataset' ? datasetId : '',
        judge_llm_id: judgeLlmId,
      });
      if (res?.data?.code !== 0) {
        throw new Error(res?.data?.message || '启动自动化评测失败');
      }
      return res.data.data as RagasRunRecord;
    },
    onSuccess: (created) => {
      setSelectedRunId(created.id);
      setExpandedRow(null);
      queryClient.invalidateQueries({ queryKey: ['datahub', 'ragas', 'runs'] });
      queryClient.invalidateQueries({
        queryKey: ['datahub', 'ragas', 'run', created.id],
      });
    },
    onError: (err: any) => {
      setFormError(err?.message || '启动自动化评测失败，请检查默认模型配置');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (runId: string) => {
      await datahubService.deleteRagasRun(runId);
      return runId;
    },
    onSuccess: (deletedId) => {
      // 先从本地列表缓存与详情缓存中立即移除，避免 useEffect 竞态重新选中已删除 ID
      queryClient.removeQueries({ queryKey: ['datahub', 'ragas', 'run', deletedId] });
      queryClient.setQueryData<RagasRunRecord[]>(
        ['datahub', 'ragas', 'runs'],
        (prev) => (prev ? prev.filter((r) => r.id !== deletedId) : prev),
      );
      if (selectedRunId === deletedId) {
        const remaining = (
          queryClient.getQueryData<RagasRunRecord[]>(['datahub', 'ragas', 'runs']) ?? []
        ).filter((r) => r.id !== deletedId);
        setSelectedRunId(remaining[0]?.id ?? '');
      }
      queryClient.invalidateQueries({ queryKey: ['datahub', 'ragas', 'runs'] });
    },
  });

  const summary = activeRun?.summary;
  const overallScore = useMemo(() => {
    if (!summary || !activeRun || activeRun.completed === 0) return null;
    return (
      (summary.faithfulness +
        summary.answer_relevancy +
        summary.context_precision +
        summary.context_recall) /
      4
    );
  }, [summary, activeRun]);

  const progressPct =
    activeRun && activeRun.total > 0
      ? Math.round((activeRun.completed / activeRun.total) * 100)
      : 0;

  return (
    <div className="dh-shell">
      <header className="dh-header-card">
        <div className="dh-header-left">
          <div className="dh-header-icon" aria-hidden="true">
            <LucideFlaskConical className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="dh-header-eyebrow">RAGAS AUTOMATED EVALUATION</div>
            <h1 className="dh-header-title">自动化评测</h1>
            <p className="dh-header-desc">
              内置 AAAI 2024 权威中文 RGB 基准与 AI 学术论文评测集，基于 RAGAS 四维指标自动化评估当前账号模型与知识库质量
            </p>
          </div>
        </div>
      </header>

      <div className="dh-body">
      {/* 顶部四维 RAGAS 核心指标 KPI 卡片 */}
      <section className="re-kpi-grid" aria-label="RAGAS 四维核心指标">
        {KPI_META.map((item) => {
          const val =
            activeRun && activeRun.completed > 0
              ? summary?.[item.key]
              : undefined;
          const pct = typeof val === 'number' ? Math.round(val * 100) : 0;
          return (
            <div key={item.key} className="re-kpi-card">
              <div className="re-kpi-head">
                <div>
                  <div className="re-kpi-label">{item.label}</div>
                  <div className="re-kpi-en">{item.en}</div>
                </div>
                <span
                  className="re-kpi-dot"
                  style={{ backgroundColor: item.color }}
                />
              </div>
              <div className="re-kpi-value">{fmtPct(val)}</div>
              <div className="re-kpi-bar">
                <div
                  className="re-kpi-bar-fill"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: item.color,
                  }}
                />
              </div>
              <p className="re-kpi-desc">{item.desc}</p>
            </div>
          );
        })}
      </section>

      {/* 主工作区：左侧评测启动台 + 右侧历史评测记录 */}
      <section className="re-main-grid">
        {/* 左侧：配置并启动 RAGAS 自动化评测 */}
        <div className="re-card">
          <div className="re-card-header">
            <div className="re-card-title-wrap">
              <LucideFlaskConical className="size-4 text-[rgb(var(--accent-primary))]" />
              <h2 className="re-card-title">RAGAS 自动化评测控制台</h2>
            </div>
            {overallScore !== null ? (
              <span className="re-overall-badge">
                <LucideSparkles className="size-3" />
                <span>综合得分 {fmtPct(overallScore)}</span>
              </span>
            ) : null}
          </div>

          {/* 评测模式切换 */}
          <div className="re-mode-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'benchmark'}
              data-active={String(mode === 'benchmark')}
              className="re-mode-tab"
              onClick={() => setMode('benchmark')}
            >
              <LucideTarget className="size-3.5" />
              <span>权威中文基准压测</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'dataset'}
              data-active={String(mode === 'dataset')}
              className="re-mode-tab"
              onClick={() => setMode('dataset')}
            >
              <LucideDatabase className="size-3.5" />
              <span>知识库端到端评测</span>
            </button>
          </div>

          {/* 数据集选择 */}
          <div className="re-field">
            <label className="re-label">选择内置权威评测集</label>
            <select
              className="re-select"
              value={benchmarkId}
              onChange={(e) => setBenchmarkId(e.target.value)}
            >
              {availableBenchmarks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}（{b.total_samples} 题 · {b.source}）
                </option>
              ))}
            </select>
            {currentBenchmark ? (
              <p className="re-hint">{currentBenchmark.description}</p>
            ) : null}
          </div>

          {/* 知识库选择（端到端模式） */}
          {mode === 'dataset' ? (
            <div className="re-field">
              <label className="re-label">选择待测知识库</label>
              <select
                className="re-select"
                value={datasetId}
                onChange={(e) => setDatasetId(e.target.value)}
              >
                {datasets.length === 0 ? (
                  <option value="">暂无知识库，请先创建并解析文档</option>
                ) : (
                  datasets.map((kb) => (
                    <option key={kb.id} value={kb.id}>
                      {kb.name}（{kb.doc_num} 文档 / {kb.chunk_num} 切片）
                    </option>
                  ))
                )}
              </select>
            </div>
          ) : (
            <div className="re-field">
              <label className="re-label">检索噪声干扰比例（RGB 抗噪压测）</label>
              <div className="re-chip-row">
                {NOISE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    data-active={String(noiseRatio === opt.value)}
                    className="re-chip"
                    onClick={() => setNoiseRatio(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 样本量选择 */}
          <div className="re-field">
            <label className="re-label">评测样本数量</label>
            <div className="re-chip-row">
              {SAMPLE_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  data-active={String(sampleCount === n)}
                  className="re-chip"
                  onClick={() => setSampleCount(n)}
                >
                  {n} 题
                </button>
              ))}
            </div>
          </div>

          {/* 裁判模型选择（被测模型与裁判解耦） */}
          <div className="re-field">
            <label className="re-label" htmlFor="re-judge-select">
              裁判模型（Judge LLM，可选）
            </label>
            <select
              id="re-judge-select"
              className="re-select"
              value={judgeLlmId}
              onChange={(e) => setJudgeLlmId(e.target.value)}
            >
              <option value="">跟随当前默认对话模型</option>
              {availableChatModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <p className="re-benchmark-desc">
              评测本地 3B 等小模型时，建议选择云端强模型或 7B+ 模型担任裁判，避免小模型 JSON 格式错误导致误判 0 分
            </p>
          </div>

          {/* 当前账号模型状态条 */}
          <div className="re-model-strip">
            <LucideCpu className="size-3.5 shrink-0 text-[rgb(var(--accent-primary))]" />
            <div className="re-model-strip-text">
              <span>
                被测 Chat：<b>{tenantModels?.llm_id || '未配置'}</b>
              </span>
              <span>
                Embedding：<b>{tenantModels?.embd_id || '未配置'}</b>
              </span>
            </div>
          </div>

          {formError ? (
            <div className="re-alert re-alert--error">
              <LucideAlertCircle className="size-4 shrink-0" />
              <span>{formError}</span>
            </div>
          ) : null}

          <div className="re-actions">
            <Button
              onClick={() => startMutation.mutate()}
              disabled={
                startMutation.isPending ||
                (mode === 'dataset' && !datasetId) ||
                availableBenchmarks.length === 0
              }
              className="w-full"
            >
              {startMutation.isPending ? (
                <LucideLoader2 className="mr-1.5 size-4 animate-spin" />
              ) : (
                <LucidePlay className="mr-1.5 size-4" />
              )}
              {startMutation.isPending
                ? '正在提交评测任务...'
                : '启动 RAGAS 自动化评测'}
            </Button>
          </div>
        </div>

        {/* 右侧：历史评测记录 */}
        <div className="re-card">
          <div className="re-card-header">
            <div className="re-card-title-wrap">
              <LucideHistory className="size-4 text-[rgb(var(--accent-primary))]" />
              <h2 className="re-card-title">历史评测记录</h2>
              <span className="re-count-pill">{runs.length}</span>
            </div>
            <button
              type="button"
              className="re-icon-btn"
              title="刷新列表"
              onClick={() => {
                runsQuery.refetch();
                if (selectedRunId) activeRunQuery.refetch();
              }}
            >
              <LucideRefreshCw className="size-3.5" />
            </button>
          </div>

          {runs.length === 0 ? (
            <div className="re-empty">
              <LucideBookOpen className="size-7 opacity-40" />
              <p>暂无自动化评测记录</p>
              <span>在左侧选择权威中文基准或知识库，点击按钮即可发起首次 RAGAS 评测</span>
            </div>
          ) : (
            <div className="re-run-list">
              {runs.map((run) => {
                const isSelected = run.id === selectedRunId;
                const avg =
                  run.completed > 0
                    ? (run.summary.faithfulness +
                        run.summary.answer_relevancy +
                        run.summary.context_precision +
                        run.summary.context_recall) /
                      4
                    : null;
                return (
                  <div
                    key={run.id}
                    role="button"
                    tabIndex={0}
                    data-selected={String(isSelected)}
                    className="re-run-item"
                    onClick={() => {
                      setSelectedRunId(run.id);
                      setExpandedRow(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedRunId(run.id);
                      }
                    }}
                  >
                    <div className="re-run-item-top">
                      <span className="re-run-name" title={run.benchmark_name}>
                        {run.mode === 'dataset'
                          ? `知识库 · ${run.dataset_name || run.benchmark_name}`
                          : run.benchmark_name}
                      </span>
                      <span className={`re-status re-status--${run.status}`}>
                        {run.status === 'running' ? (
                          <>
                            <LucideLoader2 className="size-3 animate-spin" />
                            <span>
                              {run.completed}/{run.total}
                            </span>
                          </>
                        ) : run.status === 'completed' ? (
                          <>
                            <LucideCheckCircle2 className="size-3" />
                            <span>{fmtPct(avg ?? undefined)}</span>
                          </>
                        ) : (
                          <>
                            <LucideAlertCircle className="size-3" />
                            <span>失败</span>
                          </>
                        )}
                      </span>
                    </div>
                    <div className="re-run-item-meta">
                      <span>
                        {run.created_at} · {run.sample_count} 题 ·{' '}
                        {fmtDuration(run.duration_ms)}
                      </span>
                      <button
                        type="button"
                        className="re-del-btn"
                        title="删除记录"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteMutation.mutate(run.id);
                        }}
                      >
                        <LucideTrash2 className="size-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 底部：当前选中评测任务的实时进度与逐题明细审计 */}
      {activeRun ? (
        <section className="re-card">
          <div className="re-card-header">
            <div className="re-card-title-wrap">
              <LucideCheckCircle2 className="size-4 text-[rgb(var(--accent-primary))]" />
              <h2 className="re-card-title">
                逐题评测明细审计 ·{' '}
                {activeRun.mode === 'dataset'
                  ? `${activeRun.dataset_name} / ${activeRun.benchmark_name}`
                  : activeRun.benchmark_name}
              </h2>
            </div>
            <span className="re-meta-tag">
              {activeRun.llm_model || '--'} · {activeRun.completed}/
              {activeRun.total} 题
            </span>
          </div>

          {activeRun.status === 'running' ? (
            <div className="re-progress-box">
              <div className="re-progress-head">
                <span className="flex items-center gap-1.5">
                  <LucideLoader2 className="size-3.5 animate-spin text-[rgb(var(--accent-primary))]" />
                  <span>
                    正在评测第 {Math.min(activeRun.completed + 1, activeRun.total)}{' '}
                    / {activeRun.total} 题：
                    {activeRun.current_question || '处理中...'}
                  </span>
                </span>
                <b>{progressPct}%</b>
              </div>
              <div className="re-progress-track">
                <div
                  className="re-progress-fill"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          ) : null}

          {activeRun.status === 'failed' && activeRun.error ? (
            <div className="re-alert re-alert--error mb-3">
              <LucideAlertCircle className="size-4 shrink-0" />
              <span>评测中断：{activeRun.error}</span>
            </div>
          ) : null}

          {(activeRun.details ?? []).length === 0 ? (
            <div className="re-empty re-empty--compact">
              <p>
                {activeRun.status === 'running'
                  ? '首批题目评测完成后将实时展示逐题得分与召回上下文...'
                  : '暂无逐题明细'}
              </p>
            </div>
          ) : (
            <div className="re-detail-list">
              {(activeRun.details ?? []).map((row, idx) => {
                const isOpen = expandedRow === `${activeRun.id}-${idx}`;
                return (
                  <div key={`${row.id}-${idx}`} className="re-detail-row">
                    <button
                      type="button"
                      className="re-detail-summary"
                      onClick={() =>
                        setExpandedRow(isOpen ? null : `${activeRun.id}-${idx}`)
                      }
                    >
                      <span className="re-detail-index">#{idx + 1}</span>
                      <span className="re-detail-q" title={row.question}>
                        {row.question}
                      </span>
                      <span className="re-detail-scores">
                        {(
                          [
                            ['忠实', row.metrics.faithfulness],
                            ['相关', row.metrics.answer_relevancy],
                            ['精确', row.metrics.context_precision],
                            ['召回', row.metrics.context_recall],
                          ] as Array<[string, number]>
                        ).map(([lbl, sc]) => (
                          <span
                            key={lbl}
                            className={`re-score-pill re-score-pill--${scoreTone(sc)}`}
                          >
                            {lbl} {fmtPct(sc)}
                          </span>
                        ))}
                      </span>
                      {isOpen ? (
                        <LucideChevronUp className="size-4 shrink-0 opacity-60" />
                      ) : (
                        <LucideChevronDown className="size-4 shrink-0 opacity-60" />
                      )}
                    </button>

                    {isOpen ? (
                      <div className="re-detail-body">
                        <div className="re-qa-grid">
                          <div className="re-qa-box">
                            <div className="re-qa-label">模型生成回答</div>
                            <p className="re-qa-text">{row.answer}</p>
                          </div>
                          <div className="re-qa-box">
                            <div className="re-qa-label">标准答案（Ground Truth）</div>
                            <p className="re-qa-text">{row.ground_truth}</p>
                          </div>
                        </div>
                        <div className="re-ctx-section">
                          <div className="re-qa-label">
                            召回上下文片段（共 {row.contexts.length} 条）
                          </div>
                          <div className="re-ctx-list">
                            {row.contexts.map((c, ci) => (
                              <div key={ci} className="re-ctx-item">
                                <span className="re-ctx-badge">片段 {ci + 1}</span>
                                <span>{c}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}
      </div>
    </div>
  );
}

export default Component;
