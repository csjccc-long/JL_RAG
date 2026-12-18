import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import memoryService from '@/services/memory-service';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  Hash,
  Inbox,
  Link2,
  Loader2,
  Power,
  Search,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { useFetchMemoryBaseConfiguration } from '../hooks/use-memory-setting';
import { useFetchMemoryMessageList, useMessageAction } from './hook';
import { IMessageContentProps, IMessageInfo } from './interface';

const TYPE_META: Record<
  string,
  { label: string; colorLight: string; colorDark: string; tintLight: string; tintDark: string }
> = {
  semantic: {
    label: '语义',
    colorLight: '#2b7a8c',
    colorDark: '#7dd3e8',
    tintLight: 'rgba(43, 122, 140, 0.11)',
    tintDark: 'rgba(125, 211, 232, 0.14)',
  },
  episodic: {
    label: '情景',
    colorLight: '#a06a38',
    colorDark: '#e4b27a',
    tintLight: 'rgba(160, 106, 56, 0.12)',
    tintDark: 'rgba(228, 178, 122, 0.15)',
  },
  procedural: {
    label: '程序',
    colorLight: '#6c5a9e',
    colorDark: '#c0b0f0',
    tintLight: 'rgba(108, 90, 158, 0.11)',
    tintDark: 'rgba(192, 176, 240, 0.14)',
  },
  raw: {
    label: '原始',
    colorLight: '#645c55',
    colorDark: '#b8b0a8',
    tintLight: 'rgba(100, 92, 85, 0.11)',
    tintDark: 'rgba(184, 176, 168, 0.14)',
  },
};

const FILTER_ORDER = ['all', 'semantic', 'episodic', 'procedural', 'raw'] as const;

const agentLabel = (message: IMessageInfo) =>
  message.agent_name && message.agent_name !== 'Unknown'
    ? message.agent_name
    : `${TYPE_META[message.message_type]?.label ?? message.message_type}记忆 #${message.message_id}`;

function useIsDarkMode() {
  const [dark, setDark] = useState(
    () =>
      typeof document !== 'undefined' &&
      document.documentElement.classList.contains('dark'),
  );
  useEffect(() => {
    const update = () =>
      setDark(document.documentElement.classList.contains('dark'));
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => mo.disconnect();
  }, []);
  return dark;
}

function EmbeddingSparkline({ values }: { values: number[] }) {
  if (!values.length) return null;
  const bars = 56;
  const stride = Math.max(1, Math.floor(values.length / bars));
  const sampled: number[] = [];
  let maxAbs = 0.0001;
  for (let i = 0; i < values.length && sampled.length < bars; i += stride) {
    const v = values[i];
    if (Number.isFinite(v)) {
      sampled.push(v);
      const a = Math.abs(v);
      if (a > maxAbs) maxAbs = a;
    }
  }
  const width = bars * 4;
  return (
    <svg
      width={width}
      height={20}
      viewBox={`0 0 ${width} 20`}
      className="shrink-0 opacity-85"
      aria-hidden="true"
    >
      <line
        x1={0}
        y1={10}
        x2={width}
        y2={10}
        stroke="var(--memd-hairline)"
        strokeWidth={1}
      />
      {sampled.map((v, idx) => {
        const norm = v / maxAbs;
        const h = Math.max(1.5, Math.abs(norm) * 8.5);
        const y = norm >= 0 ? 10 - h : 10;
        return (
          <rect
            key={idx}
            x={idx * 4 + 1}
            y={y}
            width={2}
            height={h}
            rx={1}
            fill={norm >= 0 ? 'var(--memd-bronze)' : 'var(--memd-ice)'}
          />
        );
      })}
    </svg>
  );
}

export default function MemoryMessage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const dark = useIsDarkMode();

  const {
    data,
    loading: listLoading,
    searchString,
    handleInputChange,
    pagination,
    setPagination,
  } = useFetchMemoryMessageList();
  const { data: base } = useFetchMemoryBaseConfiguration();

  const {
    showDeleteDialog,
    setShowDeleteDialog,
    handleClickDeleteMessage,
    handleDeleteMessage,
    handleClickUpdateMessageState,
  } = useMessageAction();

  const messages = useMemo(
    () => data?.messages?.message_list ?? [],
    [data?.messages?.message_list],
  );
  const totalCount = data?.messages?.total_count ?? messages.length;

  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [activeId, setActiveId] = useState<number | null>(null);
  const [content, setContent] = useState<IMessageContentProps | null>(null);
  const [contentLoading, setContentLoading] = useState(false);
  const [embedOpen, setEmbedOpen] = useState(false);
  const [copiedContent, setCopiedContent] = useState(false);
  const [copiedEmbed, setCopiedEmbed] = useState(false);
  const [togglingState, setTogglingState] = useState(false);

  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = { all: messages.length };
    messages.forEach((m) => {
      counts[m.message_type] = (counts[m.message_type] ?? 0) + 1;
    });
    return counts;
  }, [messages]);

  const filteredMessages = useMemo(() => {
    if (typeFilter === 'all') return messages;
    return messages.filter((m) => m.message_type === typeFilter);
  }, [messages, typeFilter]);

  useEffect(() => {
    if (!filteredMessages.length) {
      setActiveId(null);
      return;
    }
    if (
      activeId === null ||
      !filteredMessages.some((m) => m.message_id === activeId)
    ) {
      setActiveId(filteredMessages[0].message_id);
    }
  }, [filteredMessages, activeId]);

  useEffect(() => {
    let alive = true;
    if (activeId === null || !id) {
      setContent(null);
      return;
    }
    setContentLoading(true);
    setEmbedOpen(false);
    memoryService
      .getMessageContent({ memory_id: id, message_id: String(activeId) })
      .then((res) => {
        if (alive) setContent(res.data?.data ?? null);
      })
      .finally(() => {
        if (alive) setContentLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeId, id]);

  const active = useMemo(
    () => messages.find((m) => m.message_id === activeId) ?? null,
    [messages, activeId],
  );

  const { embedNumbers, embedDims, embedText } = useMemo(() => {
    const raw = content?.content_embed;
    if (!raw) return { embedNumbers: [] as number[], embedDims: 0, embedText: '' };
    if (Array.isArray(raw)) {
      return {
        embedNumbers: raw,
        embedDims: raw.length,
        embedText: raw.map((v) => v.toFixed(4)).join(', '),
      };
    }
    const parts = raw
      .replace(/^\[|\]$/g, '')
      .trim()
      .split(/[,\s]+/)
      .filter(Boolean);
    const nums = parts.slice(0, 512).map(Number).filter(Number.isFinite);
    return {
      embedNumbers: nums,
      embedDims: parts.length,
      embedText: raw,
    };
  }, [content?.content_embed]);

  const styleOfType = useCallback(
    (type: string) => {
      const meta = TYPE_META[type] ?? TYPE_META.raw;
      return {
        label: meta.label,
        color: dark ? meta.colorDark : meta.colorLight,
        tint: dark ? meta.tintDark : meta.tintLight,
      };
    },
    [dark],
  );

  const handleCopyText = useCallback((text: string, kind: 'content' | 'embed') => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    if (kind === 'content') {
      setCopiedContent(true);
      window.setTimeout(() => setCopiedContent(false), 1600);
    } else {
      setCopiedEmbed(true);
      window.setTimeout(() => setCopiedEmbed(false), 1600);
    }
  }, []);

  const handleToggleStatus = useCallback(async () => {
    if (!active || togglingState) return;
    setTogglingState(true);
    try {
      await handleClickUpdateMessageState(active, !active.status);
    } finally {
      setTogglingState(false);
    }
  }, [active, togglingState, handleClickUpdateMessageState]);

  const handleClearSearch = useCallback(() => {
    handleInputChange({
      target: { value: '' },
    } as React.ChangeEvent<HTMLInputElement>);
  }, [handleInputChange]);

  const pageSize = pagination.pageSize || 10;
  const currentPage = pagination.current || 1;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const visibleFilterKeys = useMemo(
    () =>
      FILTER_ORDER.filter(
        (k) => k === 'all' || (typeCounts[k] ?? 0) > 0 || typeFilter === k,
      ),
    [typeCounts, typeFilter],
  );

  return (
    <div className="flex size-full min-h-0 min-w-0 flex-col gap-3.5">
      {/* Top Floating Glass Command Bar */}
      <header className="memd-glass memd-glass--bar flex flex-wrap items-center justify-between gap-3 px-4 py-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[16px] font-semibold tracking-tight text-[var(--memd-ink)]">
                {base?.name || t('memory.sideBar.messages')}
              </h1>
              <span className="memd-pill memd-pill--mono tabular-nums">
                {totalCount} 条记忆
              </span>
            </div>
            <p className="truncate text-[11.5px] text-[var(--memd-ink-muted)] mt-0.5">
              {base?.description || t('memory.messages.messageDescription')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="memd-search w-[210px] sm:w-[240px]">
            <Search className="size-3.5 shrink-0 text-[var(--memd-ink-muted)]" />
            <input
              type="text"
              value={searchString}
              onChange={handleInputChange}
              placeholder="检索记忆关键词..."
              aria-label="检索记忆关键词"
            />
            {searchString ? (
              <button
                type="button"
                onClick={handleClearSearch}
                className="text-[var(--memd-ink-muted)] hover:text-[var(--memd-ink)] transition-colors"
                aria-label="清除搜索"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <div
            className="flex items-center gap-1 overflow-x-auto"
            role="tablist"
            aria-label="按记忆类型筛选"
          >
            {visibleFilterKeys.map((key) => {
              const isAll = key === 'all';
              const meta = isAll ? null : styleOfType(key);
              const selected = typeFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTypeFilter(key)}
                  className={cn('memd-chip', selected && 'memd-chip--active')}
                >
                  {meta ? (
                    <span
                      className="size-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: meta.color }}
                    />
                  ) : null}
                  <span>{isAll ? '全部' : meta?.label}</span>
                  <span className="text-[10.5px] opacity-60 tabular-nums">
                    {typeCounts[key] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Dual Floating Glass Panes */}
      <div className="memd-split">
        {/* Left Pane: Message Stream */}
        <section
          className="memd-glass flex min-h-0 flex-col overflow-hidden"
          aria-label="记忆消息列表"
        >
          <div className="flex h-[44px] shrink-0 items-center justify-between border-b border-[var(--memd-hairline)] px-4">
            <span className="text-[10.5px] font-medium uppercase tracking-[0.18em] text-[var(--memd-ink-muted)]">
              Memory Stream
            </span>
            <span className="text-[11px] text-[var(--memd-ink-secondary)] tabular-nums">
              {filteredMessages.length}
              {filteredMessages.length !== totalCount ? ` / ${totalCount}` : ''}
            </span>
          </div>

          <div className="memd-scroll min-h-0 flex-1 overflow-y-auto p-2 space-y-1">
            {listLoading && messages.length === 0 ? (
              <div className="space-y-2 p-2">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="h-[66px] rounded-xl bg-[var(--memd-glass-bg-subtle)] animate-pulse"
                  />
                ))}
              </div>
            ) : filteredMessages.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 px-4 text-center">
                <div className="flex size-10 items-center justify-center rounded-full border border-[var(--memd-hairline)] bg-[var(--memd-glass-bg-subtle)] text-[var(--memd-ink-muted)]">
                  <Inbox className="size-4" />
                </div>
                <p className="text-[12.5px] font-medium text-[var(--memd-ink-secondary)]">
                  {searchString || typeFilter !== 'all'
                    ? '未找到匹配的记忆条目'
                    : '暂无抽取出的记忆消息'}
                </p>
                {searchString || typeFilter !== 'all' ? (
                  <button
                    type="button"
                    className="memd-chip mt-1"
                    onClick={() => {
                      setTypeFilter('all');
                      if (searchString) handleClearSearch();
                    }}
                  >
                    重置筛选
                  </button>
                ) : null}
              </div>
            ) : (
              filteredMessages.map((message) => {
                const selected = message.message_id === activeId;
                const disabled = message.status === false;
                const meta = styleOfType(message.message_type);
                return (
                  <button
                    key={message.message_id}
                    type="button"
                    onClick={() => setActiveId(message.message_id)}
                    className={cn(
                      'memd-msg-item',
                      selected && 'memd-msg-item--active',
                      disabled && 'memd-msg-item--disabled',
                    )}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="size-2 rounded-full shrink-0"
                        style={{
                          backgroundColor: meta.color,
                          boxShadow: selected
                            ? `0 0 10px ${meta.color}`
                            : undefined,
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--memd-ink)]">
                        {agentLabel(message)}
                      </span>
                      <span className="memd-pill--mono shrink-0 text-[10px] text-[var(--memd-ink-muted)] tabular-nums">
                        #{message.message_id}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pl-4">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="inline-flex items-center rounded-full px-2 py-[1px] text-[10.5px] font-medium"
                          style={{
                            color: meta.color,
                            backgroundColor: meta.tint,
                          }}
                        >
                          {meta.label}
                        </span>
                        {disabled ? (
                          <span className="text-[10.5px] text-[var(--memd-ink-muted)]">
                            已停用
                          </span>
                        ) : null}
                      </div>
                      {message.valid_at ? (
                        <span className="truncate text-[10.5px] text-[var(--memd-ink-muted)] tabular-nums">
                          {message.valid_at}
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {totalPages > 1 ? (
            <div className="flex h-[42px] shrink-0 items-center justify-between border-t border-[var(--memd-hairline)] px-3 text-[11.5px] text-[var(--memd-ink-secondary)]">
              <span className="tabular-nums text-[var(--memd-ink-muted)]">
                第 {currentPage} / {totalPages} 页
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() =>
                    setPagination({ page: currentPage - 1, pageSize })
                  }
                  className="memd-icon-btn !h-7 !w-7 !p-0 disabled:opacity-40 disabled:pointer-events-none"
                  aria-label="上一页"
                >
                  <ChevronLeft className="size-3.5" />
                </button>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() =>
                    setPagination({ page: currentPage + 1, pageSize })
                  }
                  className="memd-icon-btn !h-7 !w-7 !p-0 disabled:opacity-40 disabled:pointer-events-none"
                  aria-label="下一页"
                >
                  <ChevronRight className="size-3.5" />
                </button>
              </div>
            </div>
          ) : null}
        </section>

        {/* Right Pane: Editorial Memory Reader */}
        <section
          className="memd-glass memd-glass--elevated flex min-h-0 min-w-0 flex-col overflow-hidden"
          aria-label="记忆内容详情"
        >
          {active ? (
            <>
              {/* Reader Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--memd-hairline)] px-6 py-3.5 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  {(() => {
                    const meta = styleOfType(active.message_type);
                    return (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium shrink-0"
                        style={{
                          color: meta.color,
                          backgroundColor: meta.tint,
                        }}
                      >
                        <span
                          className="size-1.5 rounded-full"
                          style={{ backgroundColor: meta.color }}
                        />
                        {meta.label}记忆
                      </span>
                    );
                  })()}
                  {active.agent_name && active.agent_name !== 'Unknown' ? (
                    <span className="memd-pill truncate">
                      <UserRound className="size-3 opacity-70" />
                      {active.agent_name}
                    </span>
                  ) : null}
                  <span className="memd-pill memd-pill--mono tabular-nums">
                    <Hash className="size-2.5 opacity-60" />
                    {active.message_id}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    className="memd-icon-btn"
                    onClick={() =>
                      handleCopyText(content?.content ?? '', 'content')
                    }
                    disabled={!content?.content}
                    title="复制记忆正文"
                  >
                    {copiedContent ? (
                      <>
                        <Check className="size-3.5 text-emerald-500" />
                        <span>已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3.5" />
                        <span className="hidden sm:inline">复制</span>
                      </>
                    )}
                  </button>

                  {typeof active.status === 'boolean' ? (
                    <button
                      type="button"
                      className="memd-icon-btn"
                      onClick={handleToggleStatus}
                      disabled={togglingState}
                      title={active.status ? '停用该记忆' : '启用该记忆'}
                    >
                      <Power
                        className={cn(
                          'size-3.5',
                          active.status
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-[var(--memd-ink-muted)]',
                        )}
                      />
                      <span className="hidden sm:inline">
                        {active.status ? '已启用' : '已停用'}
                      </span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    className="memd-icon-btn memd-icon-btn--danger"
                    onClick={() => handleClickDeleteMessage(active)}
                    title="删除该记忆"
                    aria-label="删除该记忆"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>

              {/* Metadata Ribbon */}
              {(active.valid_at ||
                active.invalid_at ||
                active.forget_at ||
                active.session_id ||
                (active.source_id && active.source_id !== '-')) && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-[var(--memd-hairline)] bg-[var(--memd-glass-bg-subtle)] px-6 py-2 text-[11px] text-[var(--memd-ink-secondary)] shrink-0">
                  {active.valid_at ? (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Clock className="size-3 text-[var(--memd-bronze)] opacity-80" />
                      <span className="text-[var(--memd-ink-muted)]">生效</span>
                      {active.valid_at}
                    </span>
                  ) : null}
                  {active.invalid_at ? (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <span className="text-[var(--memd-ink-muted)]">失效</span>
                      {active.invalid_at}
                    </span>
                  ) : null}
                  {active.forget_at ? (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <span className="text-[var(--memd-ink-muted)]">遗忘</span>
                      {active.forget_at}
                    </span>
                  ) : null}
                  {active.session_id ? (
                    <span
                      className="inline-flex items-center gap-1.5 max-w-[200px] truncate memd-pill--mono"
                      title={active.session_id}
                    >
                      <span className="font-sans text-[var(--memd-ink-muted)]">
                        会话
                      </span>
                      <span className="truncate">{active.session_id}</span>
                    </span>
                  ) : null}
                  {active.source_id && active.source_id !== '-' ? (
                    <span
                      className="inline-flex items-center gap-1.5 max-w-[200px] truncate memd-pill--mono"
                      title={active.source_id}
                    >
                      <Link2 className="size-3 opacity-60 shrink-0" />
                      <span className="truncate">{active.source_id}</span>
                    </span>
                  ) : null}
                </div>
              )}

              {/* Content Body */}
              <div className="memd-scroll min-h-0 flex-1 overflow-y-auto px-7 py-6 sm:px-9 sm:py-8">
                {contentLoading ? (
                  <div className="flex flex-col gap-3 max-w-[68ch]">
                    <div className="flex items-center gap-2 text-[12px] text-[var(--memd-ink-muted)] mb-2">
                      <Loader2 className="size-3.5 animate-spin text-[var(--memd-bronze)]" />
                      正在读取记忆正文...
                    </div>
                    <div className="h-4 w-5/6 rounded-md bg-[var(--memd-glass-bg-subtle)] animate-pulse" />
                    <div className="h-4 w-full rounded-md bg-[var(--memd-glass-bg-subtle)] animate-pulse" />
                    <div className="h-4 w-4/6 rounded-md bg-[var(--memd-glass-bg-subtle)] animate-pulse" />
                  </div>
                ) : content?.content ? (
                  <article className="max-w-[70ch]">
                    <pre className="whitespace-pre-wrap break-words font-sans text-[14.5px] leading-[1.88] tracking-[0.008em] text-[var(--memd-ink)] selection:bg-[var(--memd-bronze-soft)]">
                      {content.content}
                    </pre>
                  </article>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 py-20 text-center text-[var(--memd-ink-muted)]">
                    <FileText className="size-6 opacity-50" />
                    <p className="text-[13px]">该条目暂无文本内容</p>
                  </div>
                )}

                {active.extract && active.extract.length > 0 ? (
                  <div className="mt-8 max-w-[70ch] rounded-2xl border border-[var(--memd-hairline)] bg-[var(--memd-glass-bg-subtle)] p-4">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--memd-ink-muted)] mb-2.5">
                      <Sparkles className="size-3 text-[var(--memd-bronze)]" />
                      衍生提取 · {active.extract.length}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {active.extract.map((sub) => {
                        const subMeta = styleOfType(sub.message_type);
                        return (
                          <span key={sub.message_id} className="memd-pill">
                            <span
                              className="size-1.5 rounded-full"
                              style={{ backgroundColor: subMeta.color }}
                            />
                            {subMeta.label} #{sub.message_id}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Vector Embedding Drawer */}
              {embedDims > 0 ? (
                <div className="shrink-0 border-t border-[var(--memd-hairline)] bg-[var(--memd-glass-bg-subtle)]">
                  <button
                    type="button"
                    onClick={() => setEmbedOpen((v) => !v)}
                    className="flex w-full items-center justify-between gap-3 px-6 py-2.5 text-left transition-colors hover:bg-[var(--memd-card-hover)]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--memd-ink-secondary)] whitespace-nowrap">
                        向量表征
                      </span>
                      <span className="memd-pill memd-pill--mono tabular-nums">
                        {embedDims}D
                      </span>
                      <div className="hidden md:block overflow-hidden">
                        <EmbeddingSparkline values={embedNumbers} />
                      </div>
                    </div>
                    <ChevronDown
                      className={cn(
                        'size-3.5 text-[var(--memd-ink-muted)] transition-transform duration-200',
                        embedOpen && 'rotate-180',
                      )}
                    />
                  </button>

                  {embedOpen ? (
                    <div className="border-t border-[var(--memd-hairline)] px-6 py-3">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10.5px] text-[var(--memd-ink-muted)]">
                          浮点向量原始分布预览（铜金为正值 · 冰蓝为负值）
                        </span>
                        <button
                          type="button"
                          className="memd-icon-btn !h-6 !text-[10.5px]"
                          onClick={() => handleCopyText(embedText, 'embed')}
                        >
                          {copiedEmbed ? (
                            <>
                              <Check className="size-3 text-emerald-500" />
                              已复制
                            </>
                          ) : (
                            <>
                              <Copy className="size-3" />
                              复制向量
                            </>
                          )}
                        </button>
                      </div>
                      <p className="memd-scroll max-h-28 overflow-y-auto break-all rounded-xl border border-[var(--memd-hairline)] bg-[var(--memd-input-bg)] p-3 font-mono text-[10.5px] leading-relaxed text-[var(--memd-ink-muted)]">
                        {embedText}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <div className="flex size-12 items-center justify-center rounded-2xl border border-[var(--memd-hairline)] bg-[var(--memd-glass-bg-subtle)] text-[var(--memd-bronze)]">
                <Sparkles className="size-5" />
              </div>
              <div className="space-y-1">
                <p className="text-[14px] font-medium text-[var(--memd-ink)]">
                  选择一条记忆开始阅读
                </p>
                <p className="text-[12px] text-[var(--memd-ink-muted)]">
                  在左侧记忆脉络中点击任意条目，即可查看正文、元信息与向量分布
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除该记忆条目？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后该记忆及其向量索引将从当前记忆库中移除，此操作无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteMessage}>
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
