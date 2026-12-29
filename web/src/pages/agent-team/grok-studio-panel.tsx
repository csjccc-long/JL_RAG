import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  FileSearch,
  Gauge,
  Kanban,
  ListChecks,
  Lock,
  Maximize2,
  Minimize2,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  AgentTeamProcess,
  IAgentTeamProgressEntry,
  IFlow,
} from '@/interfaces/database/agent';
import { AGENT_TEAM_PROCESSES } from '@/pages/agent/form/agent-team-form/interface';
import { ChatMascotAvatar } from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import DispatchBoard from './dispatch-board';
import { parseExecutionStages } from './execution-flow-board';
import { ITeamRunSnapshot } from './hooks/use-team-run';
import { PROCESS_ICONS } from './process-menu';
import {
  BOARD_COLUMNS,
  groupCardsByColumn,
  ITeamBoardCard,
  TeamCardStatus,
} from './utils/board';
import { IAgentTeamSummary } from './utils/extract-teams';

export type StudioTab = 'timeline' | 'board' | 'config';

const NO_BRAIN = 'no model step';

interface GrokStudioPanelProps {
  open: boolean;
  tab: StudioTab;
  onTabChange: (tab: StudioTab) => void;
  onClose: () => void;
  wide?: boolean;
  onWideChange?: (wide: boolean) => void;
  team?: IAgentTeamSummary;
  cards: ITeamBoardCard[];
  progress?: IAgentTeamProgressEntry[];
  snapshot?: ITeamRunSnapshot;
  running: boolean;
  query?: string;
  focusedCardId?: string;
  roster: IFlow[];
  processSaving?: boolean;
  processError?: unknown;
  onProcessChange: (process: AgentTeamProcess) => void;
  onAssign: (team: IAgentTeamSummary, workerIds: string[]) => void;
  assigning?: boolean;
  assignFailure?: string;
  onOpenCanvas: (team: IAgentTeamSummary) => void;
}

const formatElapsed = (ms: number | null) => {
  if (ms === null || !Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
};

const GrokStudioPanel = ({
  open,
  tab,
  onTabChange,
  onClose,
  wide: controlledWide,
  onWideChange,
  team,
  cards,
  progress = [],
  snapshot,
  running,
  query = '',
  focusedCardId,
  roster,
  processSaving = false,
  processError,
  onProcessChange,
  onAssign,
  assigning = false,
  assignFailure,
  onOpenCanvas,
}: GrokStudioPanelProps) => {
  const { t } = useTranslation();
  const [innerWide, setInnerWide] = useState(false);
  const wide = controlledWide ?? innerWide;
  const setWide = (next: boolean) => {
    if (onWideChange) onWideChange(next);
    else setInnerWide(next);
  };
  const [boardFilter, setBoardFilter] = useState<'all' | TeamCardStatus>('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [expandedBoardCard, setExpandedBoardCard] = useState<
    Record<string, boolean>
  >({});
  const [rosterSearch, setRosterSearch] = useState('');

  // 从中央结果卡点击某个成员芯片时，自动展开对应时间线卡片
  useEffect(() => {
    if (!focusedCardId) return;
    setExpanded((prev) => ({ ...prev, [focusedCardId]: true }));
  }, [focusedCardId]);

  const grouped = useMemo(() => groupCardsByColumn(cards), [cards]);

  const progressOrderById = useMemo(() => {
    const map = new Map<string, { sequence: number; startedAt: number }>();
    progress.forEach((entry) => {
      map.set(entry.id, {
        sequence: Number(entry.sequence ?? 0),
        startedAt: Number(entry.started_at ?? 0),
      });
    });
    return map;
  }, [progress]);

  const structuredByWorker = useMemo(() => {
    const map = new Map<string, Record<string, any>>();
    const structured = snapshot?.outputs?.structured as
      | Record<string, any>
      | undefined;
    if (!structured) return map;
    [structured.votes, structured.results, structured.rounds].forEach((list) => {
      if (!Array.isArray(list)) return;
      list.forEach((item: Record<string, any>) => {
        const id = String(item?.worker_id ?? item?.worker ?? '').trim();
        if (id) map.set(id, { ...(map.get(id) ?? {}), ...item });
      });
    });
    return map;
  }, [snapshot]);

  const timelineItems = useMemo(() => {
    const workers = team?.workers ?? [];
    return cards
      .filter((c) => c.source === 'live')
      .map((card, index) => {
        const worker = workers.find((w) => w.id === card.workerId);
        const order = progressOrderById.get(card.id);
        const stages = parseExecutionStages({
          task: card.task,
          result: card.result,
          structuredEntry: structuredByWorker.get(card.workerId),
          isDone: card.status === 'done',
        });
        return {
          ...card,
          name: card.workerName || worker?.name || card.workerId,
          avatarSeed:
            worker?.agent_id || card.workerId || card.workerName || String(index),
          stages,
          sequence: order?.sequence ?? Number.MAX_SAFE_INTEGER,
          startedAt: order?.startedAt ?? Number.MAX_SAFE_INTEGER,
          fallbackIndex: index,
        };
      })
      .sort(
        (a, b) =>
          a.sequence - b.sequence ||
          a.startedAt - b.startedAt ||
          a.round - b.round ||
          a.taskIndex - b.taskIndex ||
          a.fallbackIndex - b.fallbackIndex,
      );
  }, [cards, team?.workers, progressOrderById, structuredByWorker]);

  const filteredBoardCards = useMemo(() => {
    if (boardFilter === 'all') return cards;
    return grouped[boardFilter];
  }, [cards, grouped, boardFilter]);

  const rosterOptions = useMemo(() => {
    if (!team) return [];
    const inRoster = new Set(roster.map((a) => a.id));
    const extra = team.workers
      .filter((w) => !inRoster.has(w.id))
      .map((w) => ({
        id: w.id,
        name: w.name || w.id,
        desc: t('flow.agentTeam.page.assignExtra'),
      }));
    const known = roster.map((a) => ({
      id: a.id,
      name: a.title || a.id,
      desc: a.description || t('flow.agentTeam.page.assignAgent'),
    }));
    const all = [...known, ...extra];
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (o) =>
        o.name.toLowerCase().includes(q) || o.desc.toLowerCase().includes(q),
    );
  }, [team, roster, rosterSearch, t]);

  if (!open) return null;

  const pickedIds = team?.workers.map((w) => w.id) ?? [];

  const handleToggleWorker = (workerId: string) => {
    if (!team || running) return;
    const next = pickedIds.includes(workerId)
      ? pickedIds.filter((id) => id !== workerId)
      : [...pickedIds, workerId];
    onAssign(team, next);
  };

  const allTimelineExpanded =
    timelineItems.length > 0 &&
    timelineItems.every((item) => expanded[item.id] ?? true);

  const toggleAllTimeline = () => {
    const nextVal = !allTimelineExpanded;
    const nextMap: Record<string, boolean> = {};
    timelineItems.forEach((item) => {
      nextMap[item.id] = nextVal;
    });
    setExpanded(nextMap);
  };

  const liveDoneCount = timelineItems.filter((i) => i.status === 'done').length;
  const liveProgressPct =
    timelineItems.length > 0
      ? Math.round((liveDoneCount / timelineItems.length) * 100)
      : 0;

  return (
    <>
      <div
        className="gk-studio-backdrop"
        aria-hidden="true"
        onClick={onClose}
      />
      <aside
        data-testid="grok-studio-panel"
        data-wide={String(wide && tab !== 'config')}
        className="gk-studio"
        aria-label={t('flow.agentTeam.page.dock.title')}
      >
        <div className="gk-studio-head">
          <div className="gk-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              data-testid="studio-tab-timeline"
              aria-selected={tab === 'timeline'}
              data-active={String(tab === 'timeline')}
              className="gk-tab"
              onClick={() => onTabChange('timeline')}
            >
              <Activity size={13} />
              <span>执行流程</span>
            </button>
            <button
              type="button"
              role="tab"
              data-testid="studio-tab-board"
              aria-selected={tab === 'board'}
              data-active={String(tab === 'board')}
              className="gk-tab"
              onClick={() => onTabChange('board')}
            >
              <Kanban size={13} />
              <span>看板</span>
              <span className="tabular-nums opacity-70">{cards.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              data-testid="studio-tab-config"
              aria-selected={tab === 'config'}
              data-active={String(tab === 'config')}
              className="gk-tab"
              onClick={() => onTabChange('config')}
            >
              <SlidersHorizontal size={13} />
              <span>协作调整</span>
            </button>
          </div>

          <div className="flex items-center gap-1">
            {tab !== 'config' ? (
              <button
                type="button"
                className="gk-icon-btn"
                title={wide ? '恢复标准宽度' : '展开宽屏视图'}
                aria-label={wide ? '恢复标准宽度' : '展开宽屏视图'}
                onClick={() => setWide(!wide)}
              >
                {wide ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            ) : null}
            <button
              type="button"
              className="gk-icon-btn"
              aria-label={t('flow.agentTeam.page.dock.collapse')}
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="gk-studio-body">
          {tab === 'timeline' ? (
            <div data-testid="execution-flow-board">
              {timelineItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--gk-border-strong)] bg-[var(--gk-card)] px-5 py-14 text-center">
                  <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gk-surface)] text-[var(--gk-text-muted)]">
                    <Activity size={18} />
                  </span>
                  <p className="text-xs font-semibold text-[var(--gk-text)]">
                    {running ? '正在向团队成员派发任务…' : '暂无实时执行轨迹'}
                  </p>
                  {running && query ? (
                    <p className="mt-1.5 line-clamp-2 max-w-[280px] text-[11.5px] leading-relaxed text-[var(--gk-text-muted)]">
                      {query}
                    </p>
                  ) : (
                    <p className="mt-1.5 max-w-[260px] text-[11.5px] leading-relaxed text-[var(--gk-text-muted)]">
                      发送任务后，这里将沿时间轴实时呈现每位智能体的动作、思考决策、清单、证据与置信度
                    </p>
                  )}
                </div>
              ) : (
                <>
                  {/* 顶部执行进度与一键折叠控制 */}
                  <div className="gk-tl-summary">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-2 font-semibold text-[var(--gk-text)]">
                        <span
                          className="gk-status-dot"
                          data-state={
                            running
                              ? 'running'
                              : grouped.failed.length > 0
                                ? 'failed'
                                : 'done'
                          }
                        />
                        <span>
                          完成进度 {liveDoneCount}/{timelineItems.length}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="gk-micro-btn"
                        onClick={toggleAllTimeline}
                      >
                        {allTimelineExpanded ? (
                          <>
                            <ChevronsDownUp size={12} />
                            <span>全部收起</span>
                          </>
                        ) : (
                          <>
                            <ChevronsUpDown size={12} />
                            <span>全部展开</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gk-surface)]">
                      <div
                        className="h-full rounded-full bg-[var(--gk-brand)] transition-all duration-300"
                        style={{ width: `${liveProgressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* 左侧时间轴导轨 */}
                  <div className="gk-tl-rail">
                    {timelineItems.map((item, idx) => {
                      const isOpen = expanded[item.id] ?? true;
                      const isFocused = focusedCardId === item.id;
                      return (
                        <div key={item.id} className="gk-tl-node">
                          <span
                            className="gk-tl-node-dot"
                            data-state={item.status}
                          />
                          <div
                            className="gk-tl-card"
                            data-status={item.status}
                            data-focused={String(isFocused)}
                          >
                            <button
                              type="button"
                              className="gk-tl-head"
                              aria-expanded={isOpen}
                              onClick={() =>
                                setExpanded((prev) => ({
                                  ...prev,
                                  [item.id]: !isOpen,
                                }))
                              }
                            >
                              <span className="shrink-0">
                                <ChatMascotAvatar
                                  seed={item.avatarSeed}
                                  size={28}
                                  thinking={item.status === 'running'}
                                  animateEyes={item.status === 'running'}
                                />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  <span className="truncate text-xs font-semibold">
                                    {String(idx + 1).padStart(2, '0')} ·{' '}
                                    {item.name}
                                  </span>
                                  {item.round > 1 ? (
                                    <span className="rounded bg-[var(--gk-surface)] px-1.5 py-0.5 text-[10px] text-[var(--gk-text-muted)]">
                                      R{item.round}
                                    </span>
                                  ) : null}
                                </span>
                                <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--gk-text-muted)]">
                                  <span>
                                    {t(
                                      `flow.agentTeam.page.board.${item.status}`,
                                    )}
                                  </span>
                                  {item.elapsedMs !== null ? (
                                    <span className="tabular-nums">
                                      · {formatElapsed(item.elapsedMs)}
                                    </span>
                                  ) : null}
                                </span>
                              </span>
                              <ChevronDown
                                size={14}
                                className={`shrink-0 text-[var(--gk-text-muted)] transition-transform ${
                                  isOpen ? 'rotate-180' : ''
                                }`}
                              />
                            </button>

                            {isOpen ? (
                              <div className="gk-tl-stages">
                                <div className="gk-tl-stage-block">
                                  <div className="gk-tl-stage-label">
                                    <Activity size={11} /> 动作
                                  </div>
                                  <div className="gk-tl-stage-text">
                                    {item.stages.action}
                                  </div>
                                </div>

                                {item.error ? (
                                  <div className="gk-alert gk-alert--error flex items-start gap-1.5">
                                    <AlertCircle
                                      size={13}
                                      className="mt-0.5 shrink-0"
                                    />
                                    <span>{item.error}</span>
                                  </div>
                                ) : null}

                                {item.stages.choice || item.stages.thought ? (
                                  <div className="gk-tl-stage-block">
                                    <div className="gk-tl-stage-label">
                                      <Brain size={11} /> 思考决策
                                    </div>
                                    <div className="gk-tl-stage-text">
                                      {item.stages.choice ? (
                                        <span className="mr-1.5 inline-block rounded-full bg-[var(--gk-brand-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--gk-brand)]">
                                          决策：{item.stages.choice}
                                        </span>
                                      ) : null}
                                      {item.stages.thought}
                                    </div>
                                  </div>
                                ) : null}

                                {item.stages.checklist.length > 0 ? (
                                  <div className="gk-tl-stage-block">
                                    <div className="gk-tl-stage-label">
                                      <ListChecks size={11} /> 列清单
                                    </div>
                                    <ul className="flex flex-col gap-1.5">
                                      {item.stages.checklist.map((entry, k) => (
                                        <li
                                          key={k}
                                          className="flex items-start gap-1.5 text-xs text-[var(--gk-text-secondary)]"
                                        >
                                          <Check
                                            size={12}
                                            className="mt-0.5 shrink-0 text-[var(--gk-success)]"
                                          />
                                          <span>{entry.text}</span>
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                ) : null}

                                {item.stages.evidence.length > 0 ? (
                                  <div className="gk-tl-stage-block">
                                    <div className="gk-tl-stage-label">
                                      <FileSearch size={11} /> 列证据
                                    </div>
                                    <div className="flex flex-col gap-1.5">
                                      {item.stages.evidence.map((ev, k) => (
                                        <div
                                          key={k}
                                          className="rounded-lg border border-[var(--gk-border)] bg-[var(--gk-card)] px-2.5 py-1.5 text-[11.5px] text-[var(--gk-text-secondary)]"
                                        >
                                          {ev}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                ) : null}

                                {item.stages.confidence !== null ? (
                                  <div className="gk-tl-stage-block">
                                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[var(--gk-text-muted)]">
                                      <span className="inline-flex items-center gap-1">
                                        <Gauge size={11} /> 置信程度
                                      </span>
                                      <span className="tabular-nums text-[var(--gk-text)]">
                                        {item.stages.confidence}%
                                      </span>
                                    </div>
                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gk-card)]">
                                      <div
                                        className="h-full rounded-full bg-[var(--gk-brand)]"
                                        style={{
                                          width: `${item.stages.confidence}%`,
                                        }}
                                      />
                                    </div>
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          ) : null}

          {tab === 'board' ? (
            wide ? (
              <div className="h-full min-h-[420px]">
                <DispatchBoard
                  cards={cards}
                  onSelectCard={(cardId) => {
                    setExpanded((prev) => ({ ...prev, [cardId]: true }));
                    onTabChange('timeline');
                  }}
                />
              </div>
            ) : (
              <div data-testid="dispatch-board">
                <div className="gk-board-filters">
                  <button
                    type="button"
                    className="gk-filter-pill"
                    data-active={String(boardFilter === 'all')}
                    onClick={() => setBoardFilter('all')}
                  >
                    全部 {cards.length}
                  </button>
                  {BOARD_COLUMNS.map((col) => (
                    <button
                      key={col}
                      type="button"
                      data-testid={`dispatch-count-${col}`}
                      className="gk-filter-pill"
                      data-active={String(boardFilter === col)}
                      onClick={() => setBoardFilter(col)}
                    >
                      <span className="gk-status-dot" data-state={col} />
                      <span>{t(`flow.agentTeam.page.board.${col}`)}</span>
                      <span>{grouped[col].length}</span>
                    </button>
                  ))}
                </div>

                {filteredBoardCards.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--gk-border-strong)] bg-[var(--gk-card)] px-4 py-10 text-center text-xs text-[var(--gk-text-muted)]">
                    {t('flow.agentTeam.page.boardEmpty')}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {filteredBoardCards.map((card) => {
                      const isCardOpen = Boolean(expandedBoardCard[card.id]);
                      return (
                        <div
                          key={card.id}
                          className="gk-board-card"
                          data-status={card.status}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <ChatMascotAvatar
                                seed={card.workerId || card.workerName}
                                size={22}
                                thinking={card.status === 'running'}
                                animateEyes={false}
                              />
                              <span className="truncate text-xs font-semibold">
                                {card.workerName || card.workerId}
                              </span>
                              {card.round > 1 ? (
                                <span className="rounded bg-[var(--gk-surface)] px-1.5 py-0.5 text-[10px] text-[var(--gk-text-muted)]">
                                  {t('flow.agentTeam.page.roundLabel', {
                                    round: card.round,
                                  })}
                                </span>
                              ) : null}
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--gk-text-muted)]">
                              <span
                                className="gk-status-dot"
                                data-state={card.status}
                              />
                              <span>
                                {t(`flow.agentTeam.page.board.${card.status}`)}
                              </span>
                            </span>
                          </div>
                          <p className="line-clamp-3 text-xs leading-relaxed text-[var(--gk-text-secondary)]">
                            {card.task}
                          </p>
                          {card.status === 'failed' && card.error ? (
                            <p className="rounded-lg bg-[var(--gk-error-soft)] px-2.5 py-1.5 text-[11px] text-[var(--gk-error)]">
                              {card.error}
                            </p>
                          ) : null}
                          {card.status === 'done' && card.result ? (
                            <button
                              type="button"
                              className="w-full rounded-lg bg-[var(--gk-surface)] px-2.5 py-2 text-left text-[11px] leading-relaxed text-[var(--gk-text-secondary)] transition-colors hover:bg-[var(--gk-surface-hover)]"
                              onClick={() =>
                                setExpandedBoardCard((prev) => ({
                                  ...prev,
                                  [card.id]: !isCardOpen,
                                }))
                              }
                            >
                              <span
                                className={
                                  isCardOpen
                                    ? 'whitespace-pre-wrap'
                                    : 'line-clamp-2'
                                }
                              >
                                {card.result}
                              </span>
                            </button>
                          ) : null}
                          {typeof card.elapsedMs === 'number' &&
                          card.elapsedMs > 0 ? (
                            <div className="text-[10.5px] tabular-nums text-[var(--gk-text-muted)]">
                              耗时 {(card.elapsedMs / 1000).toFixed(1)}s
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )
          ) : null}

          {tab === 'config' ? (
            team ? (
              <div data-testid="grok-config-panel">
                <div className="gk-config-section">
                  <div className="gk-config-title">
                    <span>{t('flow.agentTeam.page.processLabel')}</span>
                    {running ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-normal text-[var(--gk-text-muted)]">
                        <Lock size={11} /> 执行中锁定
                      </span>
                    ) : processSaving ? (
                      <span className="text-[11px] font-normal text-[var(--gk-brand)]">
                        保存中…
                      </span>
                    ) : null}
                  </div>
                  <div className="gk-process-grid" role="radiogroup">
                    {AGENT_TEAM_PROCESSES.map((proc) => {
                      const Icon = PROCESS_ICONS[proc];
                      const selected = team.process === proc;
                      return (
                        <button
                          key={proc}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-selected={String(selected)}
                          data-process={proc}
                          disabled={running || processSaving}
                          className="gk-process-card"
                          onClick={() => {
                            if (proc !== team.process) onProcessChange(proc);
                          }}
                        >
                          <span className="gk-process-card-top">
                            <span className="gk-process-card-title">
                              {Icon ? <Icon size={13} /> : null}
                              <span className="truncate">
                                {t(`flow.agentTeam.process.${proc}.label`)}
                              </span>
                            </span>
                            {selected ? (
                              <Check
                                size={13}
                                className="shrink-0 text-[var(--proc-fg,var(--gk-brand))]"
                              />
                            ) : null}
                          </span>
                          <span className="gk-process-card-desc">
                            {t(`flow.agentTeam.process.${proc}.description`)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {processError ? (
                    <p className="mt-2 text-xs text-[var(--gk-error)]">
                      {t('flow.agentTeam.page.processFailed')}
                    </p>
                  ) : null}
                </div>

                <div className="gk-config-section">
                  <div className="gk-config-title">
                    <span>
                      {t('flow.agentTeam.page.assignHint')} (
                      {team.workers.length})
                    </span>
                    {assigning ? (
                      <span className="text-[11px] font-normal text-[var(--gk-brand)]">
                        同步中…
                      </span>
                    ) : null}
                  </div>

                  {team.workers.length > 0 ? (
                    <div className="gk-selected-members-bar">
                      {team.workers.map((w) => (
                        <span key={w.id} className="gk-selected-member-pill">
                          <ChatMascotAvatar
                            seed={w.agent_id || w.id || w.name || ''}
                            size={16}
                            animateEyes={false}
                          />
                          <span className="max-w-[100px] truncate font-medium">
                            {w.name || w.id}
                          </span>
                          {!running ? (
                            <button
                              type="button"
                              className="inline-flex text-[var(--gk-text-muted)] hover:text-[var(--gk-error)]"
                              aria-label={`移除 ${w.name || w.id}`}
                              onClick={() => handleToggleWorker(w.id)}
                            >
                              <X size={11} />
                            </button>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {assignFailure ? (
                    <div className="gk-alert gk-alert--error mb-2">
                      {t(
                        assignFailure.includes(NO_BRAIN)
                          ? 'flow.agentTeam.page.assignNoBrain'
                          : 'flow.agentTeam.page.assignFailed',
                      )}
                    </div>
                  ) : null}

                  <div className="gk-search-box !mx-0 mb-2">
                    <Search size={13} className="gk-search-icon" />
                    <input
                      type="text"
                      className="gk-search-input"
                      value={rosterSearch}
                      onChange={(e) => setRosterSearch(e.target.value)}
                      placeholder="筛选已有智能体…"
                    />
                  </div>

                  {rosterOptions.length === 0 ? (
                    <p className="py-4 text-center text-xs text-[var(--gk-text-muted)]">
                      {t('flow.agentTeam.page.assignEmptyRoster')}
                    </p>
                  ) : (
                    rosterOptions.map((option) => {
                      const selected = pickedIds.includes(option.id);
                      return (
                        <button
                          key={option.id}
                          type="button"
                          disabled={running}
                          data-selected={String(selected)}
                          className="gk-roster-row"
                          onClick={() => handleToggleWorker(option.id)}
                        >
                          <ChatMascotAvatar
                            seed={option.id}
                            size={30}
                            animateEyes={false}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold">
                              {option.name}
                            </span>
                            <span className="block truncate text-[11px] text-[var(--gk-text-muted)]">
                              {option.desc}
                            </span>
                          </span>
                          <span className="gk-check-circle">
                            {selected ? (
                              <Check size={11} strokeWidth={3} />
                            ) : null}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="gk-config-section border-t border-[var(--gk-border)] pt-3">
                  <div className="gk-config-title">
                    <span>运行约束与编排</span>
                  </div>
                  <div className="gk-guardrail-grid">
                    <div className="gk-guardrail-stat">
                      <div className="gk-guardrail-stat-label">最大委派次数</div>
                      <div className="gk-guardrail-stat-value">
                        {team.maxDelegations}
                      </div>
                    </div>
                    <div className="gk-guardrail-stat">
                      <div className="gk-guardrail-stat-label">最大嵌套深度</div>
                      <div className="gk-guardrail-stat-value">
                        {team.maxDepth}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="gk-pill-btn w-full justify-center"
                    onClick={() => onOpenCanvas(team)}
                  >
                    <ExternalLink size={13} />
                    <span>{t('flow.agentTeam.page.viewCanvas')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-[var(--gk-text-muted)]">
                请先在左侧选择一个协作团队
              </p>
            )
          ) : null}
        </div>
      </aside>
    </>
  );
};

export default GrokStudioPanel;
