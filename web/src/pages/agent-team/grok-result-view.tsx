import { Fragment, ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  Check,
  ChevronDown,
  Clock,
  Copy,
  FileText,
  History,
  Kanban,
  RotateCcw,
  Sparkles,
  Vote,
} from 'lucide-react';
import { ChatMascotAvatar } from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import { ITeamRunSnapshot } from './hooks/use-team-run';
import { localizeWarning } from './result-panel';
import { groupCardsByColumn, ITeamBoardCard } from './utils/board';
import { IAgentTeamSummary } from './utils/extract-teams';

export interface IRunHistoryEntry {
  id: string;
  teamKey: string;
  teamTitle: string;
  query: string;
  conclusion: string;
  elapsedMs?: number;
  cardCount: number;
  failed: boolean;
  timestamp: number;
}

interface GrokResultViewProps {
  team?: IAgentTeamSummary;
  query: string;
  cards: ITeamBoardCard[];
  snapshot?: ITeamRunSnapshot;
  answer: string;
  error: string;
  running: boolean;
  history?: IRunHistoryEntry[];
  onOpenStudio: (focusCardId?: string) => void;
  onRerun?: (prompt: string) => void;
}

const asText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return '';
  }
};

const tryParseJson = (value: unknown): Record<string, any> | undefined => {
  if (!value) return undefined;
  if (typeof value === 'object') return value as Record<string, any>;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text.startsWith('{') || !text.endsWith('}')) return undefined;
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
};

export const buildConclusion = (
  structured: Record<string, any>,
  outputs: Record<string, any>,
  answer: string,
): string => {
  const summary = asText(structured.summary).trim();
  if (summary) return summary;

  const parsed = tryParseJson(outputs.content) ?? tryParseJson(answer);
  const results = Array.isArray(structured.results)
    ? structured.results
    : Array.isArray(parsed?.results)
      ? parsed?.results
      : [];
  if (results.length > 0) {
    return results
      .map((item: Record<string, any>, index: number) => {
        const who =
          asText(item.worker_name || item.worker_id) || `#${index + 1}`;
        const body = asText(item.result ?? item.content ?? item.answer).trim();
        return body ? `### ${who}\n\n${body}` : `### ${who}`;
      })
      .join('\n\n');
  }

  const single = asText(structured.result).trim();
  if (single) return single;

  const fallback = asText(parsed?.summary || parsed?.result).trim();
  if (fallback) return fallback;

  return asText(outputs.content).trim() || answer;
};

const normalizeConfidencePct = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const pct = value > 0 && value <= 1 ? value * 100 : value;
    return Math.max(0, Math.min(100, Math.round(pct)));
  }
  if (typeof value === 'string') {
    const num = Number(value.replace(/%/g, '').trim());
    if (Number.isFinite(num)) return normalizeConfidencePct(num);
  }
  return null;
};

/* ── 轻量零依赖结构化 Markdown 渲染器（兼容 Jest 与生产环境） ─────────────── */
const renderInline = (text: string): ReactNode[] => {
  const tokens: ReactNode[] = [];
  const pattern =
    /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('`')) {
      tokens.push(<code key={key++}>{raw.slice(1, -1)}</code>);
    } else if (raw.startsWith('**') || raw.startsWith('__')) {
      tokens.push(<strong key={key++}>{raw.slice(2, -2)}</strong>);
    } else if (raw.startsWith('*')) {
      tokens.push(<em key={key++}>{raw.slice(1, -1)}</em>);
    } else if (match[2] && match[3]) {
      tokens.push(
        <a
          key={key++}
          href={match[3]}
          target="_blank"
          rel="noreferrer"
          className="underline decoration-[var(--gk-brand)] underline-offset-2"
        >
          {match[2]}
        </a>,
      );
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens;
};

const isTableSeparator = (line: string) =>
  /^\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(line.trim());

const splitTableRow = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());

const StructuredMarkdown = ({ content }: { content: string }) => {
  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const nodes: ReactNode[] = [];
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      // 围栏代码块
      if (trimmed.startsWith('```')) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        nodes.push(
          <pre key={key++}>
            <code>{codeLines.join('\n')}</code>
          </pre>,
        );
        continue;
      }

      // 分割线
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        nodes.push(<hr key={key++} />);
        i += 1;
        continue;
      }

      // 标题
      const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        const level = heading[1].length;
        const inner = renderInline(heading[2]);
        if (level === 1) nodes.push(<h1 key={key++}>{inner}</h1>);
        else if (level === 2) nodes.push(<h2 key={key++}>{inner}</h2>);
        else if (level === 3) nodes.push(<h3 key={key++}>{inner}</h3>);
        else nodes.push(<h4 key={key++}>{inner}</h4>);
        i += 1;
        continue;
      }

      // GFM 表格
      if (
        trimmed.includes('|') &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      ) {
        const headers = splitTableRow(line);
        i += 2;
        const rows: string[][] = [];
        while (
          i < lines.length &&
          lines[i].trim() &&
          lines[i].includes('|')
        ) {
          rows.push(splitTableRow(lines[i]));
          i += 1;
        }
        nodes.push(
          <div key={key++} className="gk-md-table-wrap">
            <table>
              <thead>
                <tr>
                  {headers.map((h, idx) => (
                    <th key={idx}>{renderInline(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {headers.map((_, cIdx) => (
                      <td key={cIdx}>{renderInline(row[cIdx] ?? '')}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // 引用块
      if (trimmed.startsWith('>')) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        nodes.push(
          <blockquote key={key++}>
            {quoteLines.map((ql, idx) => (
              <p key={idx}>{renderInline(ql)}</p>
            ))}
          </blockquote>,
        );
        continue;
      }

      // 无序列表
      if (/^[-*+]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
          i += 1;
        }
        nodes.push(
          <ul key={key++}>
            {items.map((item, idx) => (
              <li key={idx}>{renderInline(item)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      // 有序列表
      if (/^\d+[.)]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
          i += 1;
        }
        nodes.push(
          <ol key={key++}>
            {items.map((item, idx) => (
              <li key={idx}>{renderInline(item)}</li>
            ))}
          </ol>,
        );
        continue;
      }

      // 普通段落
      const paraLines: string[] = [line];
      i += 1;
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('#') &&
        !lines[i].trim().startsWith('```') &&
        !lines[i].trim().startsWith('>') &&
        !/^[-*+]\s+/.test(lines[i].trim()) &&
        !/^\d+[.)]\s+/.test(lines[i].trim()) &&
        !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
      ) {
        paraLines.push(lines[i]);
        i += 1;
      }
      nodes.push(
        <p key={key++}>
          {paraLines.map((pl, idx) => (
            <Fragment key={idx}>
              {idx > 0 ? <br /> : null}
              {renderInline(pl)}
            </Fragment>
          ))}
        </p>,
      );
    }

    return nodes;
  }, [content]);

  return <div className="gk-md">{blocks}</div>;
};

const GrokResultView = ({
  team,
  query,
  cards,
  snapshot,
  answer,
  error,
  running,
  history = [],
  onOpenStudio,
  onRerun,
}: GrokResultViewProps) => {
  const { t } = useTranslation();
  const [thinkingOpen, setThinkingOpen] = useState(true);
  const [auditOpen, setAuditOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'query' | 'answer' | null>(null);
  const [openHistoryId, setOpenHistoryId] = useState<string | null>(null);

  const grouped = groupCardsByColumn(cards);
  const liveCards = cards.filter((c) => c.source === 'live');
  const outputs = snapshot?.outputs ?? {};
  const structured = outputs.structured ?? {};
  const delegations: any[] = Array.isArray(outputs.delegations)
    ? outputs.delegations
    : [];
  const votes: any[] = Array.isArray(outputs.votes) ? outputs.votes : [];
  const finalError = error || String(outputs._ERROR ?? '');
  const conclusion = buildConclusion(structured, outputs, answer);
  const warning = localizeWarning(
    asText(structured.warning ?? outputs.warning).trim(),
    t,
  );

  const statusState = running ? 'running' : finalError ? 'failed' : 'done';
  const totalCount = liveCards.length || cards.length;
  const finishedCount = grouped.done.length + grouped.failed.length;
  const progressPct = running
    ? totalCount > 0
      ? Math.max(14, Math.min(92, Math.round((finishedCount / totalCount) * 100)))
      : 24
    : finalError
      ? 100
      : 100;

  const copyText = (text: string, which: 'query' | 'answer') => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopiedKey(which);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === which ? null : prev));
    }, 1800);
  };

  return (
    <div className="gk-thread" data-testid="result-panel">
      {/* 本会话历史协作记录（可展开回顾） */}
      {history.length > 0 ? (
        <div className="flex flex-col gap-2">
          {history.map((entry) => {
            const opened = openHistoryId === entry.id;
            return (
              <div key={entry.id} className="gk-history-item">
                <button
                  type="button"
                  className="gk-history-head"
                  aria-expanded={opened}
                  onClick={() => setOpenHistoryId(opened ? null : entry.id)}
                >
                  <span className="flex min-w-0 items-center gap-2 text-xs">
                    <History
                      size={13}
                      className="shrink-0 text-[var(--gk-text-muted)]"
                    />
                    <span className="truncate font-medium text-[var(--gk-text)]">
                      {entry.query}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--gk-text-muted)]">
                    <span
                      className="gk-status-dot"
                      data-state={entry.failed ? 'failed' : 'done'}
                    />
                    {typeof entry.elapsedMs === 'number' &&
                    entry.elapsedMs > 0 ? (
                      <span className="tabular-nums">
                        {(entry.elapsedMs / 1000).toFixed(1)}s
                      </span>
                    ) : null}
                    <ChevronDown
                      size={13}
                      className={`transition-transform ${
                        opened ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>
                {opened ? (
                  <div className="gk-history-body">
                    <div className="text-sm leading-relaxed text-[var(--gk-text)]">
                      <StructuredMarkdown
                        content={entry.conclusion || '无结论内容'}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* 当前用户任务气泡 */}
      {query ? (
        <div className="gk-user-row">
          <div className="gk-user-bubble">{query}</div>
          <div className="gk-user-actions">
            <button
              type="button"
              className="gk-micro-btn"
              onClick={() => copyText(query, 'query')}
            >
              {copiedKey === 'query' ? (
                <>
                  <Check size={11} />
                  <span>已复制</span>
                </>
              ) : (
                <>
                  <Copy size={11} />
                  <span>复制任务</span>
                </>
              )}
            </button>
            {onRerun ? (
              <button
                type="button"
                className="gk-micro-btn"
                disabled={running}
                onClick={() => onRerun(query)}
              >
                <RotateCcw size={11} />
                <span>重新执行</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 协作回答主体 */}
      <div className="gk-assistant-block">
        <div className="gk-assistant-head">
          <div className="gk-assistant-identity">
            <span className="gk-assistant-logo-ring">
              <img
                src="/logo.svg?v=zhiliurag"
                alt="logo"
                className="h-4 w-4 dark:invert"
              />
            </span>
            <span className="gk-assistant-name">
              {team?.agentTitle || t('flow.agentTeam.page.title')}
            </span>
            {team ? (
              <span className="gk-mode-badge" data-process={team.process}>
                {t(`flow.agentTeam.process.${team.process}.label`)}
              </span>
            ) : null}
          </div>

          {snapshot?.elapsedMs ? (
            <span className="inline-flex items-center gap-1 text-xs tabular-nums text-[var(--gk-text-muted)]">
              <Clock size={12} />
              <span>{(snapshot.elapsedMs / 1000).toFixed(1)}s</span>
            </span>
          ) : null}
        </div>

        {/* 实时多智能体协作进度总览卡 */}
        <div className="gk-thinking-card" data-state={statusState}>
          <button
            type="button"
            className="gk-thinking-head"
            aria-expanded={thinkingOpen}
            onClick={() => setThinkingOpen((v) => !v)}
          >
            <span className="gk-thinking-left">
              <span className="gk-status-dot" data-state={statusState} />
              <span>
                {running
                  ? '多智能体实时协作中…'
                  : finalError
                    ? '协作执行异常'
                    : `协作完成 · 共 ${totalCount} 项子任务`}
              </span>
            </span>

            <span className="flex items-center gap-3">
              <span className="gk-thinking-counters hidden sm:flex">
                <span>执行中 {grouped.running.length}</span>
                <span className="text-[var(--gk-success)]">
                  完成 {grouped.done.length}
                </span>
                {grouped.failed.length > 0 ? (
                  <span className="text-[var(--gk-error)]">
                    失败 {grouped.failed.length}
                  </span>
                ) : null}
              </span>
              <ChevronDown
                size={14}
                className={`text-[var(--gk-text-muted)] transition-transform ${
                  thinkingOpen ? 'rotate-180' : ''
                }`}
              />
            </span>
          </button>

          <div className="gk-progress-track">
            <div
              className="gk-progress-fill"
              data-state={statusState}
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {thinkingOpen ? (
            <div className="gk-thinking-body">
              {liveCards.length === 0 ? (
                <div className="flex items-center gap-2 text-xs text-[var(--gk-text-muted)]">
                  <Sparkles size={13} className={running ? 'animate-pulse' : ''} />
                  <span>
                    {running
                      ? '主控正在拆解任务并调度团队成员…'
                      : '点击右侧执行看板可查看完整协作轨迹'}
                  </span>
                </div>
              ) : (
                <>
                  {/* 成员状态脉冲矩阵（点击直达右侧对应成员详情） */}
                  <div className="gk-worker-pulse-grid">
                    {liveCards.map((card) => (
                      <button
                        key={card.id}
                        type="button"
                        className="gk-worker-pulse-chip"
                        data-status={card.status}
                        title={`查看 ${card.workerName || card.workerId} 的执行轨迹`}
                        onClick={() => onOpenStudio(card.id)}
                      >
                        <ChatMascotAvatar
                          seed={card.workerId || card.workerName}
                          size={18}
                          thinking={card.status === 'running'}
                          animateEyes={false}
                        />
                        <span className="max-w-[110px] truncate font-medium">
                          {card.workerName || card.workerId}
                        </span>
                        <span className="gk-status-dot" data-state={card.status} />
                        {typeof card.elapsedMs === 'number' &&
                        card.elapsedMs > 0 ? (
                          <span className="tabular-nums text-[10.5px] text-[var(--gk-text-muted)]">
                            {(card.elapsedMs / 1000).toFixed(1)}s
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>

                  {/* 最新动态摘要 */}
                  <div className="flex flex-col gap-1.5 border-t border-[var(--gk-border)] pt-2">
                    {liveCards.slice(-4).map((card) => (
                      <div key={card.id} className="gk-mini-step">
                        <span
                          className="gk-status-dot mt-1.5"
                          data-state={card.status}
                        />
                        <span className="gk-mini-step-name">
                          {card.workerName || card.workerId}
                        </span>
                        <span className="line-clamp-1 flex-1">{card.task}</span>
                        {typeof card.elapsedMs === 'number' &&
                        card.elapsedMs > 0 ? (
                          <span className="shrink-0 tabular-nums text-[var(--gk-text-muted)]">
                            {(card.elapsedMs / 1000).toFixed(1)}s
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  className="gk-pill-btn !h-7 !text-[11px]"
                  onClick={() => onOpenStudio()}
                >
                  <Kanban size={12} />
                  <span>打开完整执行看板</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {finalError ? (
          <div className="gk-alert gk-alert--error flex items-start gap-2">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>{finalError}</span>
          </div>
        ) : null}

        {warning ? (
          <div className="gk-alert gk-alert--warn flex items-start gap-2">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>{warning}</span>
          </div>
        ) : null}

        {/* 最终结论卡片（结构化 Markdown + 复制） */}
        {conclusion ? (
          <div className="gk-conclusion-card">
            <div className="gk-conclusion-bar">
              <span className="gk-conclusion-label">
                <FileText size={13} className="text-[var(--gk-brand)]" />
                <span>{t('flow.agentTeam.page.answer')}</span>
              </span>
              <button
                type="button"
                className="gk-micro-btn"
                onClick={() => copyText(conclusion, 'answer')}
              >
                {copiedKey === 'answer' ? (
                  <>
                    <Check size={12} className="text-[var(--gk-success)]" />
                    <span>已复制结论</span>
                  </>
                ) : (
                  <>
                    <Copy size={12} />
                    <span>复制结论</span>
                  </>
                )}
              </button>
            </div>
            <div className="gk-answer-prose">
              <StructuredMarkdown content={conclusion} />
            </div>
          </div>
        ) : running ? (
          <div className="flex items-center gap-2.5 rounded-2xl border border-dashed border-[var(--gk-border-strong)] bg-[var(--gk-sidebar-bg)] px-4 py-5 text-sm text-[var(--gk-text-secondary)]">
            <Sparkles size={16} className="animate-pulse text-[var(--gk-brand)]" />
            <span>{t('flow.agentTeam.page.resultPending')}</span>
          </div>
        ) : null}

        {/* 评判 / 共识 / 胜出指标卡 */}
        {(team?.judge ||
          (outputs.consensus !== undefined && outputs.consensus !== '') ||
          (outputs.winner !== undefined && outputs.winner !== '')) && (
          <div className="gk-meta-grid">
            {team?.judge ? (
              <div className="gk-meta-card">
                <div className="gk-meta-label">
                  {t('flow.agentTeam.page.judge')}
                </div>
                <div className="gk-meta-value">{team.judge}</div>
              </div>
            ) : null}
            {outputs.consensus !== undefined && outputs.consensus !== '' ? (
              <div className="gk-meta-card">
                <div className="gk-meta-label">
                  {t('flow.agentTeam.page.consensus')}
                </div>
                <div className="gk-meta-value">{asText(outputs.consensus)}</div>
              </div>
            ) : null}
            {outputs.winner !== undefined && outputs.winner !== '' ? (
              <div className="gk-meta-card">
                <div className="gk-meta-label flex items-center gap-1">
                  <Award size={12} className="text-[var(--gk-warn)]" />
                  <span>{t('flow.agentTeam.page.winner')}</span>
                </div>
                <div className="gk-meta-value">{asText(outputs.winner)}</div>
              </div>
            ) : null}
          </div>
        )}

        {/* 投票明细可视化 */}
        {votes.length > 0 ? (
          <div className="gk-meta-card">
            <div className="gk-meta-label mb-2.5 flex items-center gap-1.5">
              <Vote size={12} />
              <span>
                {t('flow.agentTeam.page.votes')} ({votes.length})
              </span>
            </div>
            <div className="flex flex-col gap-2">
              {votes.map((vote, index) => {
                const voter =
                  asText(vote.worker_id || vote.worker || vote.id) ||
                  `#${index + 1}`;
                const choice = asText(vote.choice ?? vote.vote ?? vote.answer);
                const pct = normalizeConfidencePct(vote.confidence);
                const reason = asText(vote.reason ?? vote.rationale).trim();
                return (
                  <div key={index} className="gk-vote-row">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[var(--gk-text)]">
                        {voter}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1.5">
                        {choice ? (
                          <span className="whitespace-nowrap rounded-full bg-[var(--gk-brand-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--gk-brand)]">
                            {choice}
                          </span>
                        ) : null}
                        {pct !== null ? (
                          <span className="tabular-nums text-[11px] text-[var(--gk-text-muted)]">
                            {pct}%
                          </span>
                        ) : null}
                      </span>
                    </div>
                    {pct !== null ? (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gk-surface)]">
                        <div
                          className="h-full rounded-full bg-[var(--gk-brand)]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    ) : null}
                    {reason ? (
                      <p className="text-xs leading-relaxed text-[var(--gk-text-secondary)]">
                        {reason}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* 委派审计记录（可折叠） */}
        {delegations.length > 0 ? (
          <div className="gk-thinking-card">
            <button
              type="button"
              className="gk-thinking-head"
              aria-expanded={auditOpen}
              onClick={() => setAuditOpen((v) => !v)}
            >
              <span className="text-xs font-semibold">
                {t('flow.agentTeam.page.delegations')} ({delegations.length})
              </span>
              <ChevronDown
                size={14}
                className={`text-[var(--gk-text-muted)] transition-transform ${
                  auditOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            {auditOpen ? (
              <div className="gk-thinking-body">
                {delegations.map((record, index) => (
                  <div
                    key={`${record.sequence ?? index}-${index}`}
                    className="rounded-xl border border-[var(--gk-border)] bg-[var(--gk-card)] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 font-semibold text-[var(--gk-text)]">
                        <span
                          className="gk-status-dot"
                          data-state={
                            record.status === 'ok' ? 'done' : 'failed'
                          }
                        />
                        <span>{record.worker_id}</span>
                      </span>
                      <span className="tabular-nums text-[11px] text-[var(--gk-text-muted)]">
                        {record.status === 'ok' ? '已完成' : record.status}
                        {typeof record.duration_ms === 'number'
                          ? ` · ${(record.duration_ms / 1000).toFixed(1)}s`
                          : ''}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[var(--gk-text-secondary)]">
                      {record.task}
                    </p>
                    {record.error ? (
                      <p className="mt-1.5 rounded-md bg-[var(--gk-error-soft)] px-2 py-1 text-[11px] text-[var(--gk-error)]">
                        {record.error}
                      </p>
                    ) : null}
                    {record.result ? (
                      <p className="mt-1.5 line-clamp-4 whitespace-pre-wrap rounded-md bg-[var(--gk-surface)] px-2.5 py-1.5 text-[11px] text-[var(--gk-text-muted)]">
                        {record.result}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default GrokResultView;
