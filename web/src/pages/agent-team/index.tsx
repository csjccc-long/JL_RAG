import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Compass,
  ExternalLink,
  Gavel,
  Kanban,
  ListTodo,
  PanelLeftOpen,
  Plus,
  RotateCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { AgentTeamProcess } from '@/interfaces/database/agent';
import { ChatMascotAvatar } from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import { Routes } from '@/routes';

const LazyCursorSwarmIntro = lazy(() => import('./cursor-swarm-intro'));
import GrokPromptBar from './grok-prompt-bar';
import {
  buildConclusion,
  IRunHistoryEntry,
} from './grok-result-view';
import GrokSidebar from './grok-sidebar';
import GrokStudioPanel, { StudioTab } from './grok-studio-panel';
import { useAgentRoster } from './hooks/use-agent-roster';
import { useAgentTeams } from './hooks/use-agent-teams';
import { useAssignWorkers } from './hooks/use-assign-workers';
import { useSetProcess } from './hooks/use-set-process';
import { useTeamProgress } from './hooks/use-team-progress';
import { useTeamRun } from './hooks/use-team-run';
import NewTeamDialog from './new-team-dialog';
import { PROCESS_ICONS } from './process-menu';
import TeamLiveCollabStage from './team-live-collab-stage';
import { teamKey } from './team-list';
import {
  buildBoardCards,
  groupCardsByColumn,
  IDelegationLike,
} from './utils/board';
import { IAgentTeamSummary } from './utils/extract-teams';
import './grok-workspace.css';

const QUICK_PROMPT_CARDS = [
  {
    icon: ShieldAlert,
    tag: '风险研判',
    title: '供应链风险评估',
    prompt: '拆解并评估当前供应链核心风险与应对方案',
  },
  {
    icon: Compass,
    tag: '多维推演',
    title: '增长策略对比',
    prompt: '从多角度对比分析产品增长策略并给出结论',
  },
  {
    icon: ListTodo,
    tag: '行动规划',
    title: '执行清单与优先级',
    prompt: '梳理项目执行清单、潜在阻塞点与优先级建议',
  },
];

const TOPOLOGY_HUB_LABEL: Partial<Record<AgentTeamProcess, string>> = {
  hierarchical: '主管统筹',
  parallel: '并行派发',
};

const memberRoleBadge = (
  process: AgentTeamProcess,
  index: number,
): string | null => {
  if (process === 'hierarchical') return index === 0 ? '主管' : '执行';
  if (process === 'sequential') return `#${index + 1}`;
  if (process === 'debate') return index % 2 === 0 ? '正方' : '反方';
  if (process === 'vote') return `票 ${index + 1}`;
  if (process === 'consensus') return `方 ${index + 1}`;
  return null;
};

/**
 * 智流RAG · 多智能体协作工作台：
 * - 左侧浮岛团队导航栏（搜索、按策略筛选、成员头像预览、新建团队、跳转画布）
 * - 中央浮岛主画布（空闲态团队编排拓扑 + 胶囊输入栏 + 三列场景卡片；运行态协作总览 + Markdown 报告 + 历史记录）
 * - 右侧浮岛执行工作台（时间轴导轨 / 四态看板与宽屏四列看板 / 策略与成员调整）
 */
const AgentTeamPage = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const { teams, loading, error: teamsError, refetch } = useAgentTeams();
  const { roster } = useAgentRoster();
  const assign = useAssignWorkers();
  const setProcess = useSetProcess();
  const { run, stop, reset, running, taskId, query, snapshot, answer, error } =
    useTeamRun();

  const [selectedKey, setSelectedKey] = useState<string>();
  const [activeRunTeamKey, setActiveRunTeamKey] = useState<string>();
  const [task, setTask] = useState(searchParams.get('task') ?? '');
  const [createOpen, setCreateOpen] = useState(false);
  const [pendingAgent, setPendingAgent] = useState<string>();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioTab, setStudioTab] = useState<StudioTab>('timeline');
  const [studioWide, setStudioWide] = useState(false);
  const autoCollapsedForWideRef = useRef(false);
  const [focusedCardId, setFocusedCardId] = useState<string>();
  const [topologyExpanded, setTopologyExpanded] = useState(false);
  const [runHistory, setRunHistory] = useState<IRunHistoryEntry[]>([]);
  const autoRunRef = useRef(false);
  const [showIntro, setShowIntro] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      typeof WebGLRenderingContext !== 'undefined',
  );
  const [introRunId, setIntroRunId] = useState(0);

  const handleReplayIntro = useCallback(() => {
    setIntroRunId((n) => n + 1);
    setShowIntro(true);
  }, []);

  const { progress } = useTeamProgress(taskId, running);

  const selectedTeam = useMemo(
    () => teams.find((team) => teamKey(team) === selectedKey),
    [teams, selectedKey],
  );

  // 深链定位：/agent-team?agentId=xxx 或从聊天页带 auto=1&task=... 跳转（优先层级协作台）
  useEffect(() => {
    if (teams.length === 0 || selectedKey) return;
    const targetAgentId = searchParams.get('agentId');
    const matched = targetAgentId
      ? teams.find((team) => team.agentId === targetAgentId)
      : undefined;
    const fromChat =
      searchParams.get('auto') === '1' && !!searchParams.get('task');
    const preferred =
      fromChat && !targetAgentId
        ? teams.find((team) => team.process === 'hierarchical') ?? teams[0]
        : teams[0];
    const fallback = matched ?? preferred;
    setSelectedKey(teamKey(fallback));
  }, [teams, selectedKey, searchParams]);

  // 新建团队完成后自动选中
  useEffect(() => {
    if (!pendingAgent) return;
    const created = teams.find((team) => team.agentId === pendingAgent);
    if (!created) return;
    setSelectedKey(teamKey(created));
    setPendingAgent(undefined);
  }, [teams, pendingAgent]);

  // 每次任务下发时，原地平滑展开对话框上方的「协作编排」容器（不再切换整个页面布局或强弹旧抽屉）
  useEffect(() => {
    if (running || query) {
      setTopologyExpanded(true);
    }
  }, [running, query]);

  const cards = useMemo(
    () =>
      buildBoardCards({
        progress,
        delegations: (snapshot?.outputs?.delegations ??
          []) as IDelegationLike[],
        planTasks: selectedTeam?.tasks ?? [],
        workers: selectedTeam?.workers ?? [],
      }),
    [progress, snapshot, selectedTeam],
  );

  const archiveCurrentRun = useCallback(() => {
    if (!query || running) return;
    const outputs = snapshot?.outputs ?? {};
    const structured = outputs.structured ?? {};
    const conclusion = buildConclusion(structured, outputs, answer);
    const failed = Boolean(error || outputs._ERROR);
    if (!conclusion && !failed) return;

    const ownerKey = activeRunTeamKey || selectedKey || '';
    const ownerTitle =
      teams.find((tm) => teamKey(tm) === ownerKey)?.agentTitle ||
      selectedTeam?.agentTitle ||
      '';

    setRunHistory((prev) => {
      const duplicate = prev.some(
        (item) =>
          item.teamKey === ownerKey &&
          item.query === query &&
          item.conclusion === conclusion,
      );
      if (duplicate) return prev;
      return [
        ...prev,
        {
          id: `${Date.now()}-${prev.length}`,
          teamKey: ownerKey,
          teamTitle: ownerTitle,
          query,
          conclusion,
          elapsedMs: snapshot?.elapsedMs,
          cardCount: cards.filter((c) => c.source === 'live').length,
          failed,
          timestamp: Date.now(),
        },
      ].slice(-12);
    });
  }, [
    query,
    running,
    snapshot,
    answer,
    error,
    activeRunTeamKey,
    selectedKey,
    teams,
    selectedTeam,
    cards,
  ]);

  const handleSelect = useCallback(
    (_team: IAgentTeamSummary, key: string) => {
      if (key === selectedKey) return;
      if (!running && query) {
        archiveCurrentRun();
        reset?.();
        setActiveRunTeamKey(undefined);
        setFocusedCardId(undefined);
      }
      setSelectedKey(key);
    },
    [selectedKey, running, query, archiveCurrentRun, reset],
  );

  const handleNewTask = useCallback(() => {
    if (running) return;
    archiveCurrentRun();
    reset?.();
    setActiveRunTeamKey(undefined);
    setFocusedCardId(undefined);
    setTopologyExpanded(false);
  }, [running, archiveCurrentRun, reset]);

  const handleOpenCreate = useCallback(() => {
    setCreateOpen(true);
  }, []);

  const handleCreated = useCallback((agentId: string) => {
    setCreateOpen(false);
    setPendingAgent(agentId);
  }, []);

  const handleAssign = useCallback(
    (team: IAgentTeamSummary, workerIds: string[]) => {
      assign.mutate({ team, workerIds });
    },
    [assign],
  );

  const handleProcessChange = useCallback(
    (process: AgentTeamProcess) => {
      if (!selectedTeam || running) return;
      setProcess.mutate({
        team: selectedTeam,
        process,
        seed: {
          task: (worker) =>
            t('flow.agentTeam.page.seedTask', {
              name: worker.name || worker.id,
            }),
          expected: t('flow.agentTeam.page.seedExpected'),
          manager: t('flow.agentTeam.page.seedManager', {
            name: selectedTeam.agentTitle,
          }),
        },
      });
    },
    [running, selectedTeam, setProcess, t],
  );

  const handleOpenCanvas = useCallback(
    (team: IAgentTeamSummary) => {
      navigate(`/agent/${team.agentId}`);
    },
    [navigate],
  );

  const dispatchPrompt = useCallback(
    (rawPrompt: string) => {
      if (!selectedTeam || running) return;
      const trimmed = rawPrompt.trim();
      if (!trimmed) return;
      archiveCurrentRun();
      setFocusedCardId(undefined);
      setActiveRunTeamKey(teamKey(selectedTeam));
      run(selectedTeam.agentId, trimmed);
    },
    [selectedTeam, running, archiveCurrentRun, run],
  );

  const handleRun = useCallback(() => {
    if (!selectedTeam || !task.trim() || running) return;
    const trimmed = task.trim();
    dispatchPrompt(trimmed);
    setTask('');
  }, [selectedTeam, task, running, dispatchPrompt]);

  const handleRetry = useCallback(() => {
    refetch();
  }, [refetch]);

  const handleBackToChat = useCallback(() => {
    navigate(Routes.Chats);
  }, [navigate]);

  // 从聊天页跳转（auto=1）自动触发一次协作
  useEffect(() => {
    if (autoRunRef.current) return;
    if (searchParams.get('auto') !== '1') return;
    if (!selectedTeam || !task.trim()) return;
    autoRunRef.current = true;
    setActiveRunTeamKey(teamKey(selectedTeam));
    run(selectedTeam.agentId, task.trim());
  }, [searchParams, selectedTeam, task, run]);

  const grouped = useMemo(() => groupCardsByColumn(cards), [cards]);
  const hasThread = Boolean(running || query || snapshot || answer || error);
  const selectedProcessIcon = selectedTeam
    ? PROCESS_ICONS[selectedTeam.process]
    : undefined;
  const SelectedIcon = selectedProcessIcon;

  const teamHistory = useMemo(
    () =>
      selectedKey
        ? runHistory.filter((item) => item.teamKey === selectedKey)
        : [],
    [runHistory, selectedKey],
  );

  const openStudioWithTab = useCallback(
    (nextTab: StudioTab, focusId?: string) => {
      if (focusId) setFocusedCardId(focusId);
      setStudioTab(nextTab);
      setStudioOpen(true);
    },
    [],
  );

  const toggleStudio = useCallback(() => {
    setStudioOpen((v) => {
      const next = !v;
      if (!next) {
        setStudioWide(false);
        if (autoCollapsedForWideRef.current) {
          autoCollapsedForWideRef.current = false;
          setSidebarCollapsed(false);
        }
      }
      return next;
    });
  }, []);

  const handleStudioWideChange = useCallback(
    (nextWide: boolean) => {
      setStudioWide(nextWide);
      if (nextWide && !sidebarCollapsed && window.innerWidth < 1680) {
        autoCollapsedForWideRef.current = true;
        setSidebarCollapsed(true);
      } else if (!nextWide && autoCollapsedForWideRef.current) {
        autoCollapsedForWideRef.current = false;
        setSidebarCollapsed(false);
      }
    },
    [sidebarCollapsed],
  );

  const handleCloseStudio = useCallback(() => {
    setStudioOpen(false);
    setStudioWide(false);
    if (autoCollapsedForWideRef.current) {
      autoCollapsedForWideRef.current = false;
      setSidebarCollapsed(false);
    }
  }, []);

  const assigningThis =
    Boolean(selectedTeam) &&
    assign.isPending &&
    assign.variables &&
    teamKey(assign.variables.team) === teamKey(selectedTeam!);

  const assignFailureThis =
    selectedTeam &&
    assign.error &&
    assign.variables &&
    teamKey(assign.variables.team) === teamKey(selectedTeam)
      ? assign.error.message
      : undefined;

  const studioStatusState = running
    ? 'running'
    : grouped.failed.length > 0
      ? 'failed'
      : grouped.done.length > 0
        ? 'done'
        : 'idle';

  const topbarWorkers = selectedTeam?.workers.slice(0, 3) ?? [];
  const topbarOverflow = Math.max(
    0,
    (selectedTeam?.workers.length ?? 0) - topbarWorkers.length,
  );
  const topologyHubLabel = selectedTeam
    ? TOPOLOGY_HUB_LABEL[selectedTeam.process]
    : undefined;

  return (
    <section className="gk-root" data-testid="grok-agent-team">
      <GrokSidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(true)}
        teams={teams}
        loading={loading}
        teamsError={teamsError}
        selectedKey={selectedKey}
        runningTeamKey={running ? activeRunTeamKey || selectedKey : undefined}
        onSelect={handleSelect}
        onOpenCanvas={handleOpenCanvas}
        onCreate={handleOpenCreate}
        onRetry={handleRetry}
        onBackToChat={handleBackToChat}
      />

      <main className="gk-main">
        <header className="gk-topbar">
          <div className="gk-topbar-left">
            {sidebarCollapsed ? (
              <button
                type="button"
                data-testid="grok-sidebar-expand"
                className="gk-icon-btn"
                title="展开侧边栏"
                aria-label="展开侧边栏"
                onClick={() => setSidebarCollapsed(false)}
              >
                <PanelLeftOpen size={16} />
              </button>
            ) : null}

            <div className="gk-topbar-team">
              <h1 className="gk-topbar-title">
                {selectedTeam?.agentTitle || t('flow.agentTeam.page.title')}
              </h1>
              {selectedTeam ? (
                <>
                  <span
                    className="gk-mode-badge"
                    data-process={selectedTeam.process}
                  >
                    {SelectedIcon ? <SelectedIcon size={12} /> : null}
                    <span>
                      {t(`flow.agentTeam.process.${selectedTeam.process}.label`)}
                    </span>
                  </span>

                  <button
                    type="button"
                    className="gk-topbar-roster-btn hidden md:inline-flex"
                    title="调整团队成员"
                    onClick={() => openStudioWithTab('config')}
                  >
                    <span className="gk-avatar-stack">
                      {topbarWorkers.map((w) => (
                        <span key={w.id} className="gk-avatar-stack-item">
                          <ChatMascotAvatar
                            seed={w.agent_id || w.id || w.name || ''}
                            size={16}
                            animateEyes={false}
                          />
                        </span>
                      ))}
                    </span>
                    <span className="tabular-nums">
                      {topbarOverflow > 0
                        ? `${selectedTeam.workers.length} 位成员`
                        : `${selectedTeam.workers.length} 成员`}
                    </span>
                  </button>
                </>
              ) : null}
            </div>
          </div>

          <div className="gk-topbar-right">
            {hasThread && !running ? (
              <button
                type="button"
                data-testid="grok-new-task-btn"
                className="gk-pill-btn"
                title="开启新任务"
                onClick={handleNewTask}
              >
                <RotateCw size={12} />
                <span className="gk-topbar-btn-label hidden sm:inline">
                  新任务
                </span>
              </button>
            ) : null}

            <button
              type="button"
              className="gk-icon-btn"
              title="重播入场动画"
              aria-label="重播入场动画"
              onClick={handleReplayIntro}
            >
              <Sparkles size={15} />
            </button>

            {selectedTeam ? (
              <button
                type="button"
                className="gk-icon-btn"
                title={t('flow.agentTeam.page.viewCanvas')}
                aria-label={t('flow.agentTeam.page.viewCanvas')}
                onClick={() => handleOpenCanvas(selectedTeam)}
              >
                <ExternalLink size={15} />
              </button>
            ) : null}

            <button
              type="button"
              data-testid="grok-config-toggle"
              className="gk-pill-btn"
              title="协作调整"
              data-active={String(studioOpen && studioTab === 'config')}
              onClick={() =>
                studioOpen && studioTab === 'config'
                  ? handleCloseStudio()
                  : openStudioWithTab('config')
              }
            >
              <SlidersHorizontal size={13} />
              <span className="gk-topbar-btn-label hidden sm:inline">
                协作调整
              </span>
            </button>

            <button
              type="button"
              data-testid="dispatch-dock-toggle"
              className="gk-pill-btn"
              data-active={String(studioOpen && studioTab !== 'config')}
              onClick={() => {
                if (studioOpen && studioTab !== 'config') {
                  toggleStudio();
                } else {
                  openStudioWithTab(running ? 'timeline' : 'board');
                }
              }}
            >
              <span className="gk-status-dot" data-state={studioStatusState} />
              <Kanban size={13} />
              <span className="gk-topbar-btn-label">
                {t('flow.agentTeam.page.dock.title')}
              </span>
              {cards.length > 0 ? (
                <span className="tabular-nums opacity-75">
                  {grouped.done.length}/{cards.length}
                </span>
              ) : null}
            </button>
          </div>
        </header>

        <div className="gk-stage-scroll" data-testid="agent-team-stage">
          <div
            className={`gk-hero ${hasThread && topologyExpanded ? 'gk-hero--expanded' : ''}`}
          >
            <div className="gk-hero-head">
              <span className="gk-hero-kicker">
                <img
                  src="/logo.svg?v=zhiliurag"
                  alt="logo"
                  className="gk-hero-kicker-logo dark:invert"
                />
                <span>智流RAG · {t('flow.agentTeam.page.title')}</span>
              </span>
              <h2 className="gk-hero-title">
                {selectedTeam
                  ? selectedTeam.agentTitle
                  : t('flow.agentTeam.page.title')}
              </h2>
              <p className="gk-hero-sub">
                {selectedTeam
                  ? t(
                      `flow.agentTeam.process.${selectedTeam.process}.description`,
                    )
                  : t('flow.agentTeam.page.description')}
              </p>
            </div>

            {/* 对话框上方的「协作编排」容器：不改页面布局，每次任务下发原地平滑展开呈现全部动效与 Git 流程图 */}
            {selectedTeam ? (
              <div
                className={`gk-topology-card ${
                  hasThread && topologyExpanded ? 'gk-topology-card--expanded' : ''
                }`}
                data-process={selectedTeam.process}
              >
                <div className="gk-topology-head">
                  <span className="gk-topology-label">
                    {SelectedIcon ? (
                      <SelectedIcon
                        size={13}
                        className="text-[var(--proc-fg,var(--gk-brand))]"
                      />
                    ) : null}
                    <span>
                      {t(
                        `flow.agentTeam.process.${selectedTeam.process}.label`,
                      )}{' '}
                      · 协作编排
                    </span>
                    {hasThread && query ? (
                      <span className="ml-2 max-w-[320px] truncate rounded-full bg-black/5 px-2.5 py-0.5 text-[11px] font-medium text-[var(--gk-text)] dark:bg-white/10">
                        {query}
                      </span>
                    ) : null}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="gk-topology-meta">
                      {selectedTeam.workers.length} 位智能体 · 最大委派{' '}
                      {selectedTeam.maxDelegations} 次
                    </span>
                    {hasThread ? (
                      <button
                        type="button"
                        onClick={() => setTopologyExpanded((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-lg border border-black/10 px-2 py-0.5 text-[11px] font-medium transition hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                      >
                        {topologyExpanded ? (
                          <>
                            <ChevronUp size={12} />
                            收起过程
                          </>
                        ) : (
                          <>
                            <ChevronDown size={12} />
                            展开过程
                          </>
                        )}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="gk-topology-flow">
                  {topologyHubLabel ? (
                    <>
                      <span className="gk-topo-hub">
                        {SelectedIcon ? <SelectedIcon size={13} /> : null}
                        <span>{topologyHubLabel}</span>
                      </span>
                      <ArrowRight size={14} className="gk-topo-arrow" />
                    </>
                  ) : null}

                  {selectedTeam.workers.map((worker, idx) => {
                    const roleTag = memberRoleBadge(
                      selectedTeam.process,
                      idx,
                    );
                    const isSeq = selectedTeam.process === 'sequential';
                    return (
                      <Fragment key={worker.id}>
                        <span
                          className="gk-member-chip"
                          title={
                            worker.description ||
                            worker.role ||
                            worker.name ||
                            worker.id
                          }
                        >
                          <ChatMascotAvatar
                            seed={
                              worker.agent_id || worker.id || worker.name || ''
                            }
                            variant="fluffy"
                            size={22}
                            animateEyes={false}
                          />
                          <span className="max-w-[128px] truncate">
                            {worker.name || worker.id}
                          </span>
                          {roleTag ? (
                            <span className="gk-member-role-tag">
                              {roleTag}
                            </span>
                          ) : null}
                        </span>
                        {isSeq && idx < selectedTeam.workers.length - 1 ? (
                          <ArrowRight size={13} className="gk-topo-arrow" />
                        ) : null}
                      </Fragment>
                    );
                  })}

                  {selectedTeam.judge ? (
                    <>
                      <ArrowRight size={14} className="gk-topo-arrow" />
                      <span className="gk-topo-hub">
                        <Gavel size={13} />
                        <span>裁决 · {selectedTeam.judge}</span>
                      </span>
                    </>
                  ) : null}

                  <button
                    type="button"
                    className="gk-member-edit-chip"
                    onClick={() => openStudioWithTab('config')}
                  >
                    <Plus size={12} />
                    <span>调整成员</span>
                  </button>
                </div>

                {/* 任务下发后平滑展开的实时多智能体协作舞台 + 右侧 Git 提交图 */}
                <div
                  className="gk-topology-expand-wrap"
                  data-open={String(hasThread && topologyExpanded)}
                >
                  <div className="gk-topology-expand-inner">
                    {hasThread ? (
                      <TeamLiveCollabStage
                        team={selectedTeam}
                        query={query}
                        cards={cards}
                        snapshot={snapshot}
                        answer={answer}
                        error={error}
                        running={running}
                      />
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            <GrokPromptBar
              value={task}
              onChange={setTask}
              onSubmit={handleRun}
              onStop={stop}
              running={running}
              disabled={!selectedTeam}
              process={selectedTeam?.process}
              processSaving={setProcess.isPending}
              onProcessChange={handleProcessChange}
              memberCount={selectedTeam?.workers.length ?? 0}
              onOpenMembers={() => openStudioWithTab('config')}
              menuPlacement={hasThread ? 'up' : 'down'}
            />

            {setProcess.error ? (
              <p className="text-xs text-[var(--gk-error)]">
                {t('flow.agentTeam.page.processFailed')}
              </p>
            ) : null}

            {/* 三列结构化场景模板卡（保留原页面布局） */}
            {selectedTeam ? (
              <div className="gk-suggestions-grid">
                {QUICK_PROMPT_CARDS.map((item) => {
                  const CardIcon = item.icon;
                  return (
                    <button
                      key={item.title}
                      type="button"
                      className="gk-suggestion-card"
                      onClick={() => setTask(item.prompt)}
                    >
                      <div className="gk-suggestion-top">
                        <span className="gk-suggestion-icon">
                          <CardIcon size={14} />
                        </span>
                        <span className="gk-suggestion-tag">{item.tag}</span>
                      </div>
                      <span className="gk-suggestion-title">
                        {item.title}
                      </span>
                      <span className="gk-suggestion-desc">
                        {item.prompt}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
      </main>

      <GrokStudioPanel
        open={studioOpen}
        tab={studioTab}
        onTabChange={setStudioTab}
        onClose={handleCloseStudio}
        wide={studioWide}
        onWideChange={handleStudioWideChange}
        team={selectedTeam}
        cards={cards}
        progress={progress}
        snapshot={snapshot}
        running={running}
        query={query}
        focusedCardId={focusedCardId}
        roster={roster}
        processSaving={setProcess.isPending}
        processError={setProcess.error}
        onProcessChange={handleProcessChange}
        onAssign={handleAssign}
        assigning={Boolean(assigningThis)}
        assignFailure={assignFailureThis}
        onOpenCanvas={handleOpenCanvas}
      />

      <NewTeamDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        roster={roster}
        taken={teams.map((team) => team.agentTitle)}
        onCreated={handleCreated}
      />

      {showIntro ? (
        <Suspense fallback={null}>
          <LazyCursorSwarmIntro
            key={introRunId}
            onComplete={() => setShowIntro(false)}
          />
        </Suspense>
      ) : null}
    </section>
  );
};

export default AgentTeamPage;
