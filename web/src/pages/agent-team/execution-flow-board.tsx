import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  FileSearch,
  Gauge,
  ListChecks,
  X,
} from 'lucide-react';
import { IAgentTeamProgressEntry } from '@/interfaces/database/agent';
import { ChatMascotAvatar } from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import { ITeamRunSnapshot } from './hooks/use-team-run';
import { ITeamBoardCard } from './utils/board';
import { IAgentTeamSummary } from './utils/extract-teams';
import { type VoteAgentStatus } from './vote-orbit';
import './execution-flow-board.css';

export interface ParsedChecklistItem {
  text: string;
  done: boolean;
}

export interface ParsedExecutionStages {
  action: string;
  choice: string;
  thought: string;
  checklist: ParsedChecklistItem[];
  evidence: string[];
  /** 0..100 的百分比置信度；无法解析时为 null */
  confidence: number | null;
}

const STATUS_KEY: Record<VoteAgentStatus, string> = {
  running: 'flow.agentTeam.page.workerStatus.running',
  waiting: 'flow.agentTeam.page.workerStatus.waiting',
  waitingResult: 'flow.agentTeam.page.workerStatus.waitingResult',
  done: 'flow.agentTeam.page.workerStatus.done',
  failed: 'flow.agentTeam.page.workerStatus.failed',
};

const RUNNING_STAGE_LABELS = [
  { key: 'action', label: '动作' },
  { key: 'thought', label: '思考决策' },
  { key: 'checklist', label: '列清单' },
  { key: 'evidence', label: '列证据' },
  { key: 'confidence', label: '置信程度' },
] as const;

const normalizeConfidence = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const pct = value > 0 && value <= 1 ? value * 100 : value;
    return Math.max(0, Math.min(100, Math.round(pct)));
  }
  if (typeof value === 'string') {
    const num = Number(value.replace(/%/g, '').trim());
    if (Number.isFinite(num)) return normalizeConfidence(num);
  }
  return null;
};

const tryParseObject = (raw: string): Record<string, any> | undefined => {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) return undefined;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const toStringList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        return String(
          obj.text ?? obj.title ?? obj.summary ?? obj.source ?? obj.quote ?? '',
        ).trim();
      }
      return '';
    })
    .filter(Boolean);
};

/**
 * 从子任务文本、输出 JSON / Markdown `<think>` / 条目清单以及团队 structured
 * 快照中提取 5 个可视化阶段（动作、思考决策、列清单、列证据、置信程度）。
 */
export const parseExecutionStages = ({
  task,
  result,
  structuredEntry,
  isDone,
}: {
  task: string;
  result: string;
  structuredEntry?: Record<string, any>;
  isDone: boolean;
}): ParsedExecutionStages => {
  const raw = (result || '').trim();
  const json = tryParseObject(raw);
  const merged = { ...(json ?? {}), ...(structuredEntry ?? {}) };

  const action =
    String(merged.action ?? merged.tool ?? '').trim() ||
    task.trim() ||
    '等待分配任务';

  const choice = String(merged.choice ?? merged.decision ?? '').trim();

  // 提取 <think>...</think> 思考块
  const thinkMatch = raw.match(/<think>([\s\S]*?)<\/think>/i);
  const thinkText = thinkMatch ? thinkMatch[1].trim() : '';
  const bodyWithoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  const jsonThought = String(
    merged.rationale ??
      merged.thought ??
      merged.thinking ??
      merged.reasoning ??
      merged.summary ??
      '',
  ).trim();

  // 1. 清单（优先 JSON 数组，其次 Markdown 列表/复选框）
  const checklist: ParsedChecklistItem[] = [];
  const rawChecklist =
    merged.checklist ?? merged.steps ?? merged.items ?? merged.plan;
  if (Array.isArray(rawChecklist)) {
    rawChecklist.forEach((item) => {
      if (typeof item === 'string' && item.trim()) {
        checklist.push({ text: item.trim(), done: isDone });
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const text = String(obj.text ?? obj.title ?? obj.step ?? '').trim();
        if (text) {
          checklist.push({
            text,
            done:
              typeof obj.done === 'boolean'
                ? obj.done
                : typeof obj.completed === 'boolean'
                  ? obj.completed
                  : isDone,
          });
        }
      }
    });
  } else if (!json && bodyWithoutThink) {
    bodyWithoutThink.split(/\r?\n/).forEach((line) => {
      const cb = line.match(/^\s*[-*]\s*\[(x|X| )\]\s+(.+)$/);
      if (cb) {
        checklist.push({ text: cb[2].trim(), done: cb[1].toLowerCase() === 'x' });
        return;
      }
      const bullet = line.match(/^\s*(?:[-*•]|\d+[.)、])\s+(.+)$/);
      if (bullet && !/^(?:来源|依据|证据)[:：]/.test(bullet[1].trim())) {
        checklist.push({ text: bullet[1].trim(), done: isDone });
      }
    });
  }

  // 2. 证据（优先 JSON 数组，其次「证据/依据/来源：」或引用行）
  const evidence: string[] = [
    ...toStringList(merged.evidence),
    ...toStringList(merged.citations),
    ...toStringList(merged.sources),
    ...toStringList(merged.references),
  ];
  if (evidence.length === 0 && !json && bodyWithoutThink) {
    bodyWithoutThink.split(/\r?\n/).forEach((line) => {
      const ev = line.match(/^\s*(?:[-*•]\s*)?(?:证据|依据|来源|reference|source)[:：]\s*(.+)$/i);
      if (ev) evidence.push(ev[1].trim());
    });
  }

  // 3. 置信度（优先 JSON / structured 字段，其次文本正则）
  let confidence = normalizeConfidence(
    merged.confidence ?? merged.score ?? merged.certainty,
  );
  if (confidence === null && raw) {
    const confMatch = raw.match(
      /(?:置信度|置信程度|可信度|confidence)[:：\s]*(\d+(?:\.\d+)?)\s*%?/i,
    );
    if (confMatch) confidence = normalizeConfidence(confMatch[1]);
  }

  // 4. 思考决策正文兜底（非 JSON 且无显式 rationale 时截取干净段落）
  let thought = jsonThought || thinkText;
  if (!thought && !json && bodyWithoutThink) {
    const plainLines = bodyWithoutThink
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(
        (l) =>
          l &&
          !/^(?:[-*•]|\d+[.)、])\s+/.test(l) &&
          !/^(?:证据|依据|来源|置信度|置信程度)[:：]/i.test(l),
      );
    thought = plainLines.join(' ').slice(0, 180);
    if (plainLines.join(' ').length > 180) thought += '…';
  }

  return {
    action,
    choice,
    thought,
    checklist: checklist.slice(0, 5),
    evidence: evidence.slice(0, 4),
    confidence,
  };
};

const formatElapsed = (ms: number | null) => {
  if (ms === null || !Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
};

const confidenceTier = (pct: number): 'high' | 'mid' | 'low' => {
  if (pct >= 75) return 'high';
  if (pct >= 45) return 'mid';
  return 'low';
};

const confidenceLabel = (tier: 'high' | 'mid' | 'low') => {
  if (tier === 'high') return '高置信';
  if (tier === 'mid') return '中置信';
  return '低置信';
};

const toFlowStatus = (
  status: ITeamBoardCard['status'],
  running: boolean,
): VoteAgentStatus => {
  if (status === 'running') return 'running';
  if (status === 'failed') return 'failed';
  if (status === 'done') return running ? 'waitingResult' : 'done';
  return 'waiting';
};

interface ExecutionFlowBoardProps {
  team?: IAgentTeamSummary;
  cards: ITeamBoardCard[];
  progress?: IAgentTeamProgressEntry[];
  snapshot?: ITeamRunSnapshot;
  running: boolean;
  query?: string;
}

/**
 * 右侧按需呈现的执行流程看板：
 * - 未开始任务（无 running 且无真实 live 执行记录）时不渲染，保持主舞台居中留白；
 * - 任务开始后，按后端实际派发/执行顺序（sequence → started_at → round → taskIndex）
 *   逐张动态追加卡片（同一队员多轮执行按实际轮次分别呈现，不预先固定列出所有队员）；
 * - 运行结束后保留本次执行轨迹供回看，支持点击右上角「×」收起。
 */
const ExecutionFlowBoard = ({
  team,
  cards,
  progress = [],
  snapshot,
  running,
  query = '',
}: ExecutionFlowBoardProps) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [dismissed, setDismissed] = useState(false);
  const [pulseStep, setPulseStep] = useState(0);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // 只取真实运行期产生的 live 记录（排除未开始的 plan 占位任务）
  const liveCards = useMemo(
    () => cards.filter((c) => c.source === 'live'),
    [cards],
  );

  // 新一轮运行开始或有新 live 卡进入时，自动取消先前的手动关闭状态
  const firstLiveId = liveCards[0]?.id ?? '';
  useEffect(() => {
    if (running || liveCards.length > 0) {
      setDismissed(false);
    }
  }, [running, firstLiveId, liveCards.length]);

  // 切换团队且未在运行时，重置折叠与关闭态
  useEffect(() => {
    setExpanded({});
    setDismissed(false);
  }, [team?.agentId, team?.componentId]);

  const hasRunning = useMemo(
    () => running || liveCards.some((c) => c.status === 'running'),
    [running, liveCards],
  );

  // 运行中队员的 5 阶段呼吸扫描指针（约 1.15s 依次推进一格）
  useEffect(() => {
    if (!hasRunning) {
      setPulseStep(0);
      return undefined;
    }
    const timer = window.setInterval(() => {
      setPulseStep((prev) => (prev + 1) % RUNNING_STAGE_LABELS.length);
    }, 1150);
    return () => window.clearInterval(timer);
  }, [hasRunning]);

  // 用 progress 的 sequence / started_at 还原真实派发先后顺序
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

  // 从 snapshot.outputs.structured 中按 worker_id 索引 votes / results
  const structuredByWorker = useMemo(() => {
    const map = new Map<string, Record<string, any>>();
    const structured = snapshot?.outputs?.structured as
      | Record<string, any>
      | undefined;
    if (!structured) return map;
    const lists = [structured.votes, structured.results, structured.rounds];
    lists.forEach((list) => {
      if (!Array.isArray(list)) return;
      list.forEach((item: Record<string, any>) => {
        const id = String(item?.worker_id ?? item?.worker ?? '').trim();
        if (id) map.set(id, { ...(map.get(id) ?? {}), ...item });
      });
    });
    return map;
  }, [snapshot]);

  const items = useMemo(() => {
    const workers = team?.workers ?? [];
    return liveCards
      .map((card, index) => {
        const worker = workers.find((w) => w.id === card.workerId);
        const order = progressOrderById.get(card.id);
        const status = toFlowStatus(card.status, running);
        const stages = parseExecutionStages({
          task: card.task,
          result: card.result,
          structuredEntry: structuredByWorker.get(card.workerId),
          isDone: status === 'done' || status === 'waitingResult',
        });
        return {
          id: card.id,
          workerId: card.workerId,
          name: card.workerName || worker?.name || card.workerId,
          role: card.role || worker?.role || '',
          round: card.round,
          avatarSeed:
            worker?.agent_id || card.workerId || card.workerName || String(index),
          status,
          elapsedMs: card.elapsedMs,
          error: card.error,
          hasOutput: Boolean(
            card.result ||
              card.error ||
              card.task ||
              structuredByWorker.has(card.workerId),
          ),
          stages,
          sequence: order?.sequence ?? Number.MAX_SAFE_INTEGER,
          startedAt: order?.startedAt ?? Number.MAX_SAFE_INTEGER,
          taskIndex: card.taskIndex,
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
  }, [liveCards, team?.workers, progressOrderById, running, structuredByWorker]);

  // 自动滚动到最新到达或正在执行的步骤卡片
  const latestItemId =
    items.find((item) => item.status === 'running')?.id ??
    items[items.length - 1]?.id;
  useEffect(() => {
    if (!latestItemId) return;
    rowRefs.current[latestItemId]?.scrollIntoView?.({
      behavior: 'smooth',
      block: 'nearest',
    });
  }, [latestItemId]);

  const shouldShow = running || items.length > 0;
  if (!team || !shouldShow || (dismissed && !running)) return null;

  const doneCount = items.filter(
    (item) => item.status === 'done' || item.status === 'waitingResult',
  ).length;

  const toggleCard = (id: string, currentlyOpen: boolean) => {
    setExpanded((prev) => ({ ...prev, [id]: !currentlyOpen }));
  };

  return (
    <aside
      data-testid="execution-flow-board"
      className="ef-board"
      aria-label="执行流程看板"
    >
      <div className="ef-header">
        <div className="ef-header-left">
          <span className="ef-header-dot" data-running={String(hasRunning)} />
          <span className="ef-header-title">执行流程</span>
          <span className="ef-header-mode">
            {t(`flow.agentTeam.process.${team.process}.label`)}
          </span>
        </div>
        <div className="ef-header-right">
          {items.length > 0 ? (
            <span className="ef-header-count">
              {doneCount}/{items.length}
            </span>
          ) : null}
          {!running ? (
            <button
              type="button"
              className="ef-dismiss"
              aria-label={t('flow.agentTeam.page.dock.collapse')}
              onClick={() => setDismissed(true)}
            >
              <X size={13} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="ef-scroll">
        <div className="ef-timeline">
          {items.length === 0 && running ? (
            <div className="ef-waiting" data-testid="ef-waiting">
              <div className="ef-waiting-title">
                <span className="ef-header-dot" data-running="true" />
                正在派发任务…
              </div>
              {query ? <p className="ef-waiting-query">{query}</p> : null}
              <div className="ef-shimmer-bar" />
            </div>
          ) : null}
          {items.map((item, index) => {
            const isOpen = expanded[item.id] ?? true;
            const isLast = index === items.length - 1;
            const { stages } = item;
            const tier =
              stages.confidence !== null
                ? confidenceTier(stages.confidence)
                : null;

            return (
              <div
                key={item.id}
                ref={(el) => {
                  rowRefs.current[item.id] = el;
                }}
                className="ef-row"
                data-testid={`ef-worker-${item.workerId}`}
                style={{ '--i': 0 } as CSSProperties}
              >
                <div className="ef-rail" aria-hidden="true">
                  <span className="ef-node" data-status={item.status}>
                    {item.status === 'done' ? (
                      <Check size={12} strokeWidth={2.6} />
                    ) : item.status === 'failed' ? (
                      <AlertCircle size={12} strokeWidth={2.4} />
                    ) : (
                      String(index + 1).padStart(2, '0')
                    )}
                  </span>
                  {!isLast ? (
                    <span className="ef-line" data-status={item.status} />
                  ) : null}
                </div>

                <div className="ef-card" data-status={item.status}>
                  <button
                    type="button"
                    className="ef-card-head"
                    aria-expanded={isOpen}
                    onClick={() => toggleCard(item.id, isOpen)}
                  >
                    <span className="ef-card-avatar">
                      <ChatMascotAvatar
                        seed={item.avatarSeed}
                        size={28}
                        thinking={item.status === 'running'}
                        animateEyes={item.status === 'running'}
                      />
                    </span>
                    <span className="ef-card-meta">
                      <span className="ef-card-name-row">
                        <span className="ef-card-name" title={item.name}>
                          {item.name}
                        </span>
                        {item.round > 1 ? (
                          <span className="ef-card-role">R{item.round}</span>
                        ) : null}
                        {item.role && item.role !== 'participant' ? (
                          <span className="ef-card-role">{item.role}</span>
                        ) : null}
                      </span>
                      <span className="ef-card-sub">
                        <span
                          className="ef-status-pill"
                          data-status={item.status}
                        >
                          {t(STATUS_KEY[item.status])}
                        </span>
                        {item.elapsedMs !== null ? (
                          <span className="ef-elapsed">
                            · {formatElapsed(item.elapsedMs)}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <ChevronDown
                      size={14}
                      className="ef-chev"
                      data-open={String(isOpen)}
                    />
                  </button>

                  {isOpen ? (
                    <div className="ef-stages">
                      {item.status === 'running' ? (
                        <>
                          <div
                            className="ef-stage"
                            data-state={pulseStep === 0 ? 'active' : 'done'}
                            style={{ '--s': 0 } as CSSProperties}
                          >
                            <span className="ef-stage-dot" />
                            <span className="ef-stage-label">
                              <Activity size={11} /> 动作
                            </span>
                            <div className="ef-stage-content">
                              {stages.action}
                            </div>
                          </div>
                          {RUNNING_STAGE_LABELS.slice(1).map((st, sIdx) => {
                            const realIdx = sIdx + 1;
                            const state =
                              realIdx === pulseStep
                                ? 'active'
                                : realIdx < pulseStep
                                  ? 'done'
                                  : 'pending';
                            const Icon =
                              st.key === 'thought'
                                ? Brain
                                : st.key === 'checklist'
                                  ? ListChecks
                                  : st.key === 'evidence'
                                    ? FileSearch
                                    : Gauge;
                            return (
                              <div
                                key={st.key}
                                className="ef-stage"
                                data-state={state}
                                style={{ '--s': realIdx } as CSSProperties}
                              >
                                <span className="ef-stage-dot" />
                                <span className="ef-stage-label">
                                  <Icon size={11} /> {st.label}
                                </span>
                                {state === 'active' ? (
                                  <div className="ef-stage-content">
                                    <div className="ef-shimmer-bar" />
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </>
                      ) : (
                        <>
                          {/* 1. 动作 */}
                          <div
                            className="ef-stage"
                            data-state={
                              item.status === 'done' ||
                              item.status === 'waitingResult'
                                ? 'done'
                                : 'pending'
                            }
                            style={{ '--s': 0 } as CSSProperties}
                          >
                            <span className="ef-stage-dot" />
                            <span className="ef-stage-label">
                              <Activity size={11} /> 动作
                            </span>
                            <div
                              className={
                                item.hasOutput
                                  ? 'ef-stage-content'
                                  : 'ef-stage-content ef-stage-content--muted'
                              }
                            >
                              {stages.action}
                            </div>
                          </div>

                          {/* 错误提示 */}
                          {item.error ? (
                            <div className="ef-error">{item.error}</div>
                          ) : null}

                          {/* 2. 思考决策 */}
                          {stages.choice || stages.thought ? (
                            <div
                              className="ef-stage"
                              data-state="done"
                              data-stage="thought"
                              style={{ '--s': 1 } as CSSProperties}
                            >
                              <span className="ef-stage-dot" />
                              <span className="ef-stage-label">
                                <Brain size={11} /> 思考决策
                              </span>
                              <div className="ef-stage-content">
                                {stages.choice ? (
                                  <span className="ef-decision-chip">
                                    决策：{stages.choice}
                                  </span>
                                ) : null}
                                {stages.thought ? (
                                  <div>{stages.thought}</div>
                                ) : null}
                              </div>
                            </div>
                          ) : null}

                          {/* 3. 列清单 */}
                          {stages.checklist.length > 0 ? (
                            <div
                              className="ef-stage"
                              data-state="done"
                              data-stage="checklist"
                              style={{ '--s': 2 } as CSSProperties}
                            >
                              <span className="ef-stage-dot" />
                              <span className="ef-stage-label">
                                <ListChecks size={11} /> 列清单
                              </span>
                              <div className="ef-stage-content">
                                <ul className="ef-checklist">
                                  {stages.checklist.map((entry, k) => (
                                    <li
                                      key={k}
                                      className="ef-check-item"
                                      style={{ '--k': k } as CSSProperties}
                                    >
                                      <span
                                        className="ef-check-box"
                                        data-done={String(entry.done)}
                                      >
                                        {entry.done ? (
                                          <Check size={9} strokeWidth={3} />
                                        ) : null}
                                      </span>
                                      <span>{entry.text}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          ) : null}

                          {/* 4. 列证据 */}
                          {stages.evidence.length > 0 ? (
                            <div
                              className="ef-stage"
                              data-state="done"
                              data-stage="evidence"
                              style={{ '--s': 3 } as CSSProperties}
                            >
                              <span className="ef-stage-dot" />
                              <span className="ef-stage-label">
                                <FileSearch size={11} /> 列证据
                              </span>
                              <div className="ef-stage-content ef-evidence-list">
                                {stages.evidence.map((ev, k) => (
                                  <div key={k} className="ef-evidence-item">
                                    {ev}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : null}

                          {/* 5. 置信程度 */}
                          {stages.confidence !== null && tier ? (
                            <div
                              className="ef-stage"
                              data-state="done"
                              data-stage="confidence"
                              style={{ '--s': 4 } as CSSProperties}
                            >
                              <span className="ef-stage-dot" />
                              <span className="ef-stage-label">
                                <Gauge size={11} /> 置信程度
                              </span>
                              <div className="ef-stage-content ef-conf-wrap">
                                <div className="ef-conf-top">
                                  <span className="ef-conf-val">
                                    {stages.confidence}%
                                  </span>
                                  <span
                                    className="ef-conf-tier"
                                    data-tier={tier}
                                  >
                                    {confidenceLabel(tier)}
                                  </span>
                                </div>
                                <div className="ef-conf-track">
                                  <div
                                    className="ef-conf-fill"
                                    data-tier={tier}
                                    style={{ width: `${stages.confidence}%` }}
                                  />
                                </div>
                              </div>
                            </div>
                          ) : null}

                          {!item.hasOutput ? (
                            <p className="ef-idle-hint">
                              分发任务后将按序展示动作、思考、清单、证据与置信度
                            </p>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
};

export default ExecutionFlowBoard;
