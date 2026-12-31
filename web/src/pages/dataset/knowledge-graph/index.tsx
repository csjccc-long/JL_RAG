import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Spin } from '@/components/ui/spin';
import { TraceType } from '@/constants/knowledge';
import type { ITraceInfo } from '@/hooks/use-dataset-generate';
import {
  KnowledgeApiAction,
  useFetchChunkGraph,
  useFetchKnowledgeGraph,
  useKnowledgeBaseId,
} from '@/hooks/use-knowledge-request';
import {
  deleteKnowledgeGraph,
  runIndex,
  traceIndex,
} from '@/services/knowledge-service';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  Maximize2,
  Network,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import GraphCanvas, { type GraphLayout, type GraphProjection } from './graph-canvas';
import type { ChunkGraphEdge, ChunkGraphNode } from './types';

type GraphView = 'relation' | 'structure' | 'entity';

const TYPE_DOT: Record<string, string> = {
  document: '#a9bfd2',
  part: '#d2c3a8',
  chapter: '#8398a9',
  section: '#c3aed2',
  article: '#a6bda3',
  chunk: '#6c7f90',
  sentence: '#dfc7a5',
  keyword: '#5c6c7a',
  entity: '#e2d7c6',
};

const TYPE_ORDER = [
  'document',
  'part',
  'chapter',
  'section',
  'article',
  'chunk',
  'sentence',
  'keyword',
  'entity',
];

export default function KnowledgeGraphPage({
  initialView = 'relation',
}: {
  initialView?: GraphView;
}) {
  const { t } = useTranslation();
  const knowledgeBaseId = useKnowledgeBaseId();
  const queryClient = useQueryClient();

  const [view, setView] = useState<GraphView>(initialView);
  const [projection, setProjection] = useState<GraphProjection>('3d');
  const [granularity, setGranularity] = useState<'sentence' | 'chunk'>('sentence');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>(
    'info',
  );
  const [showTraceLogs, setShowTraceLogs] = useState(false);
  const [layoutSeed, setLayoutSeed] = useState(0);
  const prevGraphRunningRef = useRef(false);

  const {
    data: chunkData,
    loading,
    refetch,
  } = useFetchChunkGraph(granularity);
  const { data: entityData, refetch: refetchEntityGraph } =
    useFetchKnowledgeGraph();

  // 实时追踪实体图谱（GraphRAG）后台构建任务状态与进度
  const graphTraceQuery = useQuery<ITraceInfo | null>({
    queryKey: ['knowledge-graph', 'trace', knowledgeBaseId],
    enabled: Boolean(knowledgeBaseId && view === 'entity'),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await traceIndex(knowledgeBaseId, TraceType.Graph);
      const payload = data?.data;
      if (!payload || (typeof payload === 'object' && Object.keys(payload).length === 0)) {
        return null;
      }
      return payload as ITraceInfo;
    },
    refetchInterval: (query) => {
      const prog = query.state.data?.progress;
      return typeof prog === 'number' && prog >= 0 && prog < 1 ? 2500 : false;
    },
  });

  const graphTrace = graphTraceQuery.data;
  const graphProgress =
    typeof graphTrace?.progress === 'number' ? graphTrace.progress : null;
  const isGraphRunning =
    graphProgress !== null && graphProgress >= 0 && graphProgress < 1;
  const isGraphFailed = graphProgress !== null && graphProgress < 0;
  const isGraphCompleted = graphProgress !== null && graphProgress >= 1;
  const graphPct =
    graphProgress !== null && graphProgress >= 0
      ? Math.min(100, Math.max(0, Math.round(graphProgress * 100)))
      : 0;

  const traceLogLines = useMemo(() => {
    const raw = String(graphTrace?.progress_msg || '').trim();
    if (!raw) return [] as string[];
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }, [graphTrace?.progress_msg]);

  const latestTraceLine =
    traceLogLines.length > 0
      ? traceLogLines[traceLogLines.length - 1]
      : '';

  const refreshEntityGraph = useCallback(() => {
    if (typeof refetchEntityGraph === 'function') {
      refetchEntityGraph();
    } else {
      queryClient.invalidateQueries({
        queryKey: [KnowledgeApiAction.FetchKnowledgeGraph, knowledgeBaseId],
      });
    }
  }, [knowledgeBaseId, queryClient, refetchEntityGraph]);

  // 从“生成中”切换为“完成”或“失败”时，自动刷新实体图谱并给出明确反馈
  useEffect(() => {
    if (prevGraphRunningRef.current && !isGraphRunning) {
      if (isGraphCompleted) {
        setNoticeTone('success');
        setNotice('实体图谱生成完成，已自动刷新最新图谱数据');
        refreshEntityGraph();
      } else if (isGraphFailed) {
        setNoticeTone('error');
        setNotice(
          `实体图谱生成失败：${latestTraceLine || '请检查模型配置或文档解析状态'}`,
        );
      }
    }
    prevGraphRunningRef.current = isGraphRunning;
  }, [
    isGraphCompleted,
    isGraphFailed,
    isGraphRunning,
    latestTraceLine,
    refreshEntityGraph,
  ]);

  const entityNodes = useMemo<ChunkGraphNode[]>(() => {
    const nodes = (entityData?.graph?.nodes ?? []) as {
      id?: string;
      entity_type?: string;
      description?: string;
      rank?: number;
    }[];
    return nodes
      .filter((node) => node.id)
      .map((node) => ({
        id: node.id as string,
        label: node.id as string,
        type: 'entity',
        description: node.description,
        weight: node.rank ?? 1,
      }));
  }, [entityData]);

  const entityEdges = useMemo<ChunkGraphEdge[]>(() => {
    const edges = (entityData?.graph?.edges ?? []) as {
      source?: string;
      target?: string;
      weight?: number;
    }[];
    return edges
      .filter((edge) => edge.source && edge.target)
      .map((edge) => ({
        source: edge.source as string,
        target: edge.target as string,
        type: 'entity',
        weight: edge.weight ?? 1,
      }));
  }, [entityData]);

  const baseNodes = view === 'entity' ? entityNodes : chunkData?.nodes ?? [];
  const baseEdges = view === 'entity' ? entityEdges : chunkData?.edges ?? [];

  const nodes = useMemo(
    () => baseNodes.filter((node) => !hiddenTypes.has(node.type)),
    [baseNodes, hiddenTypes],
  );

  const edges = useMemo(() => {
    const ids = new Set(nodes.map((node) => node.id));
    return baseEdges.filter(
      (edge) => ids.has(edge.source) && ids.has(edge.target),
    );
  }, [baseEdges, nodes]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, ChunkGraphNode>();
    nodes.forEach((node) => map.set(node.id, node));
    return map;
  }, [nodes]);

  const selectedNode = selectedId ? nodeMap.get(selectedId) : undefined;

  const neighbors = useMemo(() => {
    if (!selectedId) return [] as { node: ChunkGraphNode; edge: string }[];
    const result: { node: ChunkGraphNode; edge: string }[] = [];
    baseEdges.forEach((edge) => {
      if (edge.source !== selectedId && edge.target !== selectedId) return;
      const otherId = edge.source === selectedId ? edge.target : edge.source;
      const node = nodeMap.get(otherId);
      if (node) result.push({ node, edge: edge.type ?? 'contains' });
    });
    return result.slice(0, 40);
  }, [baseEdges, nodeMap, selectedId]);

  const presentTypes = useMemo(() => {
    const types = new Set(baseNodes.map((node) => node.type));
    return TYPE_ORDER.filter((type) => types.has(type));
  }, [baseNodes]);

  const stats = chunkData?.stats;
  const docCount = chunkData?.documents?.length ?? stats?.documents ?? 0;

  const statsText = useMemo(() => {
    if (view === 'entity') {
      return t('knowledgeDetails.graphEntityStats', {
        nodes: entityNodes.length,
        edges: entityEdges.length,
      });
    }
    return t('knowledgeDetails.graphChunkStats', {
      documents: docCount,
      chunks: stats?.chunks ?? 0,
      chapters: (stats?.chapters ?? 0) + (stats?.articles ?? 0),
      keywords: stats?.keywords ?? 0,
      nodes: baseNodes.length,
      edges: baseEdges.length,
    });
  }, [baseEdges.length, baseNodes.length, docCount, entityEdges.length, entityNodes.length, stats, t, view]);

  const toggleType = useCallback((type: string) => {
    setHiddenTypes((current) => {
      const next = new Set(current);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }, []);

  const { mutate: removeEntityGraph, isPending: deleting } = useMutation({
    mutationFn: () => deleteKnowledgeGraph(knowledgeBaseId),
    onSuccess: () => {
      setNoticeTone('info');
      setNotice(t('knowledgeDetails.graphEntityDeleted'));
      queryClient.invalidateQueries({
        queryKey: [KnowledgeApiAction.FetchKnowledgeGraph, knowledgeBaseId],
      });
      graphTraceQuery.refetch();
    },
  });

  const { mutate: generateEntityGraph, isPending: generating } = useMutation({
    mutationFn: async () => {
      const res = await runIndex(knowledgeBaseId, 'graph');
      if (res?.data && res.data.code !== 0) {
        throw new Error(
          res.data.message || t('knowledgeDetails.graphEntityFailed'),
        );
      }
      return res?.data;
    },
    onSuccess: () => {
      setNoticeTone('info');
      setNotice('已提交实体图谱生成任务，正在实时追踪后台进度…');
      prevGraphRunningRef.current = true;
      graphTraceQuery.refetch();
      window.setTimeout(() => {
        graphTraceQuery.refetch();
      }, 1200);
    },
    onError: (err: any) => {
      setNoticeTone('error');
      setNotice(
        err?.message || t('knowledgeDetails.graphEntityFailed'),
      );
    },
  });

  const handleRefresh = useCallback(() => {
    if (view === 'entity') {
      refreshEntityGraph();
      graphTraceQuery.refetch();
    } else {
      refetch();
    }
  }, [graphTraceQuery, refetch, refreshEntityGraph, view]);

  const isEmpty = nodes.length === 0;
  const layout: GraphLayout = view === 'structure' ? 'radial' : 'force';

  const renderBody = () => {
    if (loading && view !== 'entity') {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 text-text-secondary">
          <Spin size="large" />
          <span className="text-sm">{t('knowledgeDetails.graphLoading')}</span>
        </div>
      );
    }

    if (isEmpty) {
      if (view === 'entity' && isGraphRunning) {
        return (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
            <div className="grid size-14 place-items-center rounded-2xl border border-[#00beb4]/30 bg-[#00beb4]/10 text-[#00beb4]">
              <Loader2 className="size-6 animate-spin" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-medium text-text-primary">
                正在生成实体图谱（{graphPct}%）
              </h3>
              <p className="max-w-lg text-xs text-text-secondary">
                {latestTraceLine ||
                  '正在调用大模型抽取文档实体、关系与社区摘要，完成后将自动渲染图谱…'}
              </p>
            </div>
            <div className="w-full max-w-md space-y-1.5">
              <div className="h-2 w-full overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.1]">
                <div
                  className="h-full rounded-full bg-[#00beb4] transition-all duration-500"
                  style={{ width: `${Math.max(4, graphPct)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-text-secondary">
                <span>实时进度：{graphPct}%</span>
                <span>
                  {graphTrace?.process_duration
                    ? `已耗时 ${Math.round(graphTrace.process_duration)}s`
                    : '后台队列执行中'}
                </span>
              </div>
            </div>
          </div>
        );
      }

      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="grid size-14 place-items-center rounded-2xl border border-border-button bg-bg-card">
            {view === 'entity' && isGraphFailed ? (
              <AlertCircle className="size-6 text-rose-500" />
            ) : (
              <Network className="size-6 text-text-secondary" />
            )}
          </div>
          <h3 className="text-base font-medium text-text-primary">
            {view === 'entity'
              ? isGraphFailed
                ? '实体图谱生成失败'
                : t('knowledgeDetails.graphEntityEmptyTitle')
              : t('knowledgeDetails.graphEmptyTitle')}
          </h3>
          <p className="max-w-md text-sm text-text-secondary">
            {view === 'entity'
              ? isGraphFailed
                ? latestTraceLine || '构建过程中发生异常，请检查知识库已解析文档与默认对话模型配置后重试。'
                : t('knowledgeDetails.graphEntityEmptyDesc')
              : t('knowledgeDetails.graphEmptyDesc')}
          </p>
          <div className="flex items-center gap-2 pt-1">
            {view === 'entity' ? (
              <Button
                size="sm"
                onClick={() => generateEntityGraph()}
                disabled={generating || isGraphRunning}
              >
                <Sparkles className="size-3.5" />
                {generating
                  ? t('knowledgeDetails.graphGenerating')
                  : isGraphFailed
                    ? '重新生成实体图谱'
                    : t('knowledgeDetails.graphGenerateEntity')}
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => refetch()}>
                <RefreshCw className="size-3.5" />
                {t('knowledgeDetails.graphReload')}
              </Button>
            )}
          </div>
        </div>
      );
    }

    return (
      <GraphCanvas
        key={layoutSeed}
        nodes={nodes}
        edges={edges}
        layout={layout}
        projection={projection}
        selectedId={selectedId}
        search={search}
        onSelect={setSelectedId}
      />
    );
  };

  return (
    <section className="flex h-full min-h-0 flex-col gap-3 p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl border border-border-button bg-bg-card">
            <Network className="size-5 text-text-primary" />
          </div>
          <div className="space-y-1">
            <h2 className="text-xl font-medium text-text-primary">
              {t(
                view === 'structure'
                  ? 'knowledgeDetails.graphStructure'
                  : view === 'entity'
                    ? 'knowledgeDetails.graphEntity'
                    : 'knowledgeDetails.graphPageTitle',
              )}
            </h2>
            <p className="text-xs text-text-secondary">{statsText}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Segmented
            value={view}
            onChange={(value) => {
              setView(value as GraphView);
              setSelectedId(null);
            }}
            options={[
              { value: 'relation', label: t('knowledgeDetails.graphRelation') },
              { value: 'structure', label: t('knowledgeDetails.graphStructure') },
              { value: 'entity', label: t('knowledgeDetails.graphEntity') },
            ]}
          />
          {view !== 'entity' && (
            <Segmented
              value={projection}
              onChange={(value) => setProjection(value as GraphProjection)}
              options={[
                { value: '3d', label: '3D' },
                { value: '2d', label: '2D' },
              ]}
            />
          )}
          {view !== 'entity' && (
            <Segmented
              value={granularity}
              onChange={(value) => {
                setGranularity(value as 'sentence' | 'chunk');
                setSelectedId(null);
              }}
              options={[
                { value: 'sentence', label: t('knowledgeDetails.graphGranularitySentence') },
                { value: 'chunk', label: t('knowledgeDetails.graphGranularityChunk') },
              ]}
            />
          )}
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('knowledgeDetails.graphSearchPlaceholder')}
            prefix={<Search className="size-3.5" />}
            className="w-44"
          />
          <Button variant="outline" size="sm" onClick={handleRefresh}>
            <RefreshCw className="size-3.5" />
            {t('knowledgeDetails.graphReload')}
          </Button>
          {view !== 'entity' && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLayoutSeed((seed) => seed + 1)}
            >
              <RotateCcw className="size-3.5" />
              {t('knowledgeDetails.graphRelayout')}
            </Button>
          )}
          {view === 'entity' && (
            <Button
              size="sm"
              variant={entityNodes.length > 0 ? 'outline' : 'default'}
              disabled={generating || isGraphRunning}
              onClick={() => generateEntityGraph()}
            >
              {generating || isGraphRunning ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Sparkles className="size-3.5" />
              )}
              {isGraphRunning
                ? `生成中 ${graphPct}%`
                : entityNodes.length > 0
                  ? '重新生成'
                  : t('knowledgeDetails.graphGenerateEntity')}
            </Button>
          )}
          {view === 'entity' && entityNodes.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={deleting || isGraphRunning}
              onClick={() => removeEntityGraph()}
            >
              <Trash2 className="size-3.5" />
              {t('knowledgeDetails.graphDeleteEntity')}
            </Button>
          )}
        </div>
      </header>

      {/* 实体图谱构建状态与实时进度条横幅 */}
      {view === 'entity' && graphTrace && (
        <div
          className={
            'rounded-xl border px-3.5 py-2.5 text-xs ' +
            (isGraphFailed
              ? 'border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300'
              : isGraphCompleted
                ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300'
                : 'border-[#00beb4]/35 bg-[#00beb4]/5 text-text-primary')
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {isGraphRunning ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin text-[#00beb4]" />
              ) : isGraphCompleted ? (
                <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
              ) : (
                <AlertCircle className="size-3.5 shrink-0 text-rose-500" />
              )}
              <span className="font-medium">
                {isGraphRunning
                  ? `实体图谱生成中 · ${graphPct}%`
                  : isGraphCompleted
                    ? `实体图谱已生成完成（${entityNodes.length} 个实体 / ${entityEdges.length} 条关系）`
                    : '实体图谱生成失败'}
              </span>
              {graphTrace.process_duration ? (
                <span className="text-[11px] opacity-75">
                  · 耗时 {Math.round(graphTrace.process_duration)}s
                </span>
              ) : null}
              {latestTraceLine ? (
                <span className="hidden max-w-[420px] truncate text-[11px] opacity-80 md:inline">
                  · {latestTraceLine}
                </span>
              ) : null}
            </div>
            {traceLogLines.length > 0 && (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] opacity-80 hover:opacity-100"
                onClick={() => setShowTraceLogs((v) => !v)}
              >
                <span>{showTraceLogs ? '收起日志' : '查看构建日志'}</span>
                {showTraceLogs ? (
                  <ChevronUp className="size-3" />
                ) : (
                  <ChevronDown className="size-3" />
                )}
              </button>
            )}
          </div>

          {isGraphRunning && (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.1]">
              <div
                className="h-full rounded-full bg-[#00beb4] transition-all duration-500"
                style={{ width: `${Math.max(4, graphPct)}%` }}
              />
            </div>
          )}

          {showTraceLogs && traceLogLines.length > 0 && (
            <pre className="mt-2 max-h-36 overflow-auto rounded-lg bg-black/[0.05] p-2 font-mono text-[11px] leading-relaxed text-text-secondary dark:bg-black/30">
              {traceLogLines.join('\n')}
            </pre>
          )}
        </div>
      )}

      {notice && (
        <div
          className={
            'flex items-center justify-between rounded-md border px-3 py-2 text-xs ' +
            (noticeTone === 'error'
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300'
              : noticeTone === 'success'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-border-button bg-bg-card text-text-secondary')
          }
        >
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')}>
            <X className="size-3.5" />
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-3">
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-border-button bg-bg-base">
          {renderBody()}

          {!isEmpty && !loading && (
            <>
              <div className="pointer-events-auto absolute bottom-3 left-3 flex max-w-[70%] flex-wrap items-center gap-1.5 rounded-lg border border-border-button bg-bg-card/85 px-2 py-1.5 backdrop-blur">
                {presentTypes.map((type) => {
                  const hidden = hiddenTypes.has(type);
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => toggleType(type)}
                      className={
                        'flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-opacity ' +
                        (hidden
                          ? 'opacity-35 text-text-secondary'
                          : 'text-text-primary hover:bg-bg-base')
                      }
                    >
                      <span
                        className="size-2 rounded-full"
                        style={{ backgroundColor: TYPE_DOT[type] ?? '#94a3b8' }}
                      />
                      {t('knowledgeDetails.graphNodeTypes.' + type, {
                        defaultValue: type,
                      })}
                    </button>
                  );
                })}
              </div>
              <div className="pointer-events-none absolute bottom-3 right-3 flex items-center gap-1.5 rounded-lg border border-border-button bg-bg-card/80 px-2 py-1 text-[11px] text-text-secondary backdrop-blur">
                <Maximize2 className="size-3" />
                {projection === '3d'
                  ? t('knowledgeDetails.graphHint3d')
                  : t('knowledgeDetails.graphHint2d')}
              </div>
            </>
          )}
        </div>

        {selectedNode && (
          <aside className="flex w-[320px] shrink-0 flex-col overflow-hidden rounded-xl border border-border-button bg-bg-card">
            <div className="flex items-start justify-between gap-2 border-b border-border-button px-4 py-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-text-secondary">
                  <span
                    className="size-2 rounded-full"
                    style={{
                      backgroundColor: TYPE_DOT[selectedNode.type] ?? '#94a3b8',
                    }}
                  />
                  {t('knowledgeDetails.graphNodeTypes.' + selectedNode.type, {
                    defaultValue: selectedNode.type,
                  })}
                </div>
                <h3 className="break-words text-sm font-medium text-text-primary">
                  {selectedNode.label}
                </h3>
              </div>
              <button
                type="button"
                className="rounded p-1 text-text-secondary hover:bg-bg-base"
                onClick={() => setSelectedId(null)}
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
              {selectedNode.description ? (
                <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-text-secondary">
                  {selectedNode.description}
                </p>
              ) : null}

              <dl className="grid grid-cols-[88px_1fr] gap-y-1.5 text-xs">
                {selectedNode.doc_name && (
                  <>
                    <dt className="text-text-secondary">
                      {t('knowledgeDetails.graphFieldDoc')}
                    </dt>
                    <dd className="break-words text-text-primary">
                      {selectedNode.doc_name}
                    </dd>
                  </>
                )}
                {typeof selectedNode.page === 'number' && (
                  <>
                    <dt className="text-text-secondary">
                      {t('knowledgeDetails.graphFieldPage')}
                    </dt>
                    <dd className="text-text-primary">{selectedNode.page}</dd>
                  </>
                )}
                {typeof selectedNode.order === 'number' && (
                  <>
                    <dt className="text-text-secondary">
                      {t('knowledgeDetails.graphFieldOrder')}
                    </dt>
                    <dd className="text-text-primary">{selectedNode.order + 1}</dd>
                  </>
                )}
                {typeof selectedNode.value === 'number' && (
                  <>
                    <dt className="text-text-secondary">
                      {t('knowledgeDetails.graphFieldLength')}
                    </dt>
                    <dd className="text-text-primary">{selectedNode.value}</dd>
                  </>
                )}
                {typeof selectedNode.weight === 'number' && (
                  <>
                    <dt className="text-text-secondary">
                      {t('knowledgeDetails.graphFieldDegree')}
                    </dt>
                    <dd className="text-text-primary">{selectedNode.weight}</dd>
                  </>
                )}
              </dl>

              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-text-secondary">
                  <History className="size-3" />
                  {t('knowledgeDetails.graphNeighbors', {
                    count: neighbors.length,
                  })}
                </div>
                <ul className="space-y-1">
                  {neighbors.map(({ node, edge }) => (
                    <li key={edge + ':' + node.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(node.id)}
                        className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs text-text-primary hover:bg-bg-base"
                      >
                        <span
                          className="size-1.5 shrink-0 rounded-full"
                          style={{
                            backgroundColor: TYPE_DOT[node.type] ?? '#94a3b8',
                          }}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {node.label}
                        </span>
                        <span className="shrink-0 text-[10px] text-text-secondary">
                          {edge}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
