import {
  AgentTeamProcess,
  IAgentTeamWorker,
} from '@/interfaces/database/agent';
import {
  ChatMascotAvatar,
  type MascotExpression,
} from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import '@/pages/agent-avatar-lab/collab-motion-stage.css';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Compass,
  Crown,
  Gavel,
  GitBranch,
  Scale,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ITeamRunSnapshot } from './hooks/use-team-run';
import { ITeamBoardCard } from './utils/board';
import { IAgentTeamSummary } from './utils/extract-teams';

type LiveVisualStatus =
  | 'pending'
  | 'alert'
  | 'reading'
  | 'running'
  | 'handoff'
  | 'done'
  | 'failed';

interface PlaneFlightSpec {
  id: string;
  from: [number, number];
  to: [number, number];
  delayMs: number;
  arcSign: number;
}

/** 头像旁黑白极简「阅读任务纸」微动效 */
function ReadingPaperMini() {
  return (
    <div
      className="pointer-events-none absolute -right-4 -top-2 z-25"
      style={{
        animation: 'cms-bubble-enter 0.32s cubic-bezier(0.22, 1.35, 0.36, 1) forwards',
      }}
    >
      <svg
        width="28"
        height="32"
        viewBox="0 0 30 34"
        fill="none"
        className="drop-shadow-[0_4px_8px_rgba(0,0,0,0.14)] dark:drop-shadow-[0_4px_8px_rgba(0,0,0,0.5)]"
      >
        <rect
          x="3"
          y="3"
          width="24"
          height="28"
          rx="5"
          className="fill-white stroke-[#18181b] dark:fill-[#f5f5f5] dark:stroke-[#27272a]"
          strokeWidth="1.4"
        />
        <line x1="8" y1="10" x2="22" y2="10" stroke="#71717a" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="8" y1="16" x2="20" y2="16" stroke="#71717a" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="8" y1="22" x2="16" y2="22" stroke="#71717a" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="6" y1="10" x2="24" y2="10" stroke="#18181b" strokeWidth="1.4" strokeLinecap="round" opacity="0.65">
          <animate attributeName="y1" values="9;23;9" dur="1.1s" repeatCount="indefinite" />
          <animate attributeName="y2" values="9;23;9" dur="1.1s" repeatCount="indefinite" />
        </line>
      </svg>
    </div>
  );
}

/** 圆润黑白折纸飞机覆盖层（带机尾短虚线拖尾，零静态线条） */
function LivePlaneFlightOverlay({
  flights,
  flightKey,
}: {
  flights: PlaneFlightSpec[];
  flightKey: string | null;
}) {
  const planeRefs = useRef<(SVGGElement | null)[]>([]);
  const trailRefs = useRef<(SVGPathElement | null)[]>([]);

  useEffect(() => {
    if (!flightKey || flights.length === 0) return;
    let raf = 0;
    const start = performance.now();
    const dur = 760;

    const sampleFlight = (f: PlaneFlightSpec, u: number) => {
      const [x0, y0] = f.from;
      const [x3, y3] = f.to;
      const dy = Math.max(40, Math.abs(y3 - y0));
      const arcOut = Math.min(110, 48 + dy * 0.3) * f.arcSign;
      const p1: [number, number] = [x0 + arcOut, y0 + (y3 - y0) * 0.24];
      const p2: [number, number] = [x3 + arcOut * 0.85, y3 - (y3 - y0) * 0.24];
      const mt = 1 - u;
      const x =
        mt * mt * mt * x0 +
        3 * mt * mt * u * p1[0] +
        3 * mt * u * u * p2[0] +
        u * u * u * x3;
      const y =
        mt * mt * mt * y0 +
        3 * mt * mt * u * p1[1] +
        3 * mt * u * u * p2[1] +
        u * u * u * y3;
      const dx =
        3 * mt * mt * (p1[0] - x0) +
        6 * mt * u * (p2[0] - p1[0]) +
        3 * u * u * (x3 - p2[0]);
      const ddy =
        3 * mt * mt * (p1[1] - y0) +
        6 * mt * u * (p2[1] - p1[1]) +
        3 * u * u * (y3 - p2[1]);
      return { x, y, deg: (Math.atan2(ddy, dx) * 180) / Math.PI };
    };

    const tick = (now: number) => {
      let anyRunning = false;

      flights.forEach((f, idx) => {
        const elapsed = now - start - f.delayMs;
        const plane = planeRefs.current[idx];
        const trail = trailRefs.current[idx];
        if (elapsed < 0) {
          anyRunning = true;
          if (plane) plane.style.opacity = '0';
          if (trail) trail.style.opacity = '0';
          return;
        }
        const raw = Math.min(1, elapsed / dur);
        if (raw < 1) anyRunning = true;
        const u = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
        const pos = sampleFlight(f, u);

        if (plane) {
          const scale =
            raw < 0.14
              ? 0.5 + (raw / 0.14) * 0.5
              : raw > 0.85
                ? 1 - ((raw - 0.85) / 0.15) * 0.25
                : 1;
          plane.setAttribute(
            'transform',
            `translate(${pos.x.toFixed(1)} ${pos.y.toFixed(1)}) rotate(${pos.deg.toFixed(1)}) scale(${scale.toFixed(2)})`,
          );
          const fade = raw > 0.88 ? Math.max(0, 1 - (raw - 0.88) / 0.12) : Math.min(1, raw * 8);
          plane.style.opacity = fade.toFixed(2);
        }

        if (trail) {
          const uEnd = Math.max(0, u - 0.05);
          const uStart = Math.max(0, uEnd - 0.26);
          if (uEnd - uStart > 0.02 && raw < 0.94) {
            const pts: string[] = [];
            for (let i = 0; i <= 10; i += 1) {
              const p = sampleFlight(f, uStart + ((uEnd - uStart) * i) / 10);
              pts.push(`${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
            }
            trail.setAttribute('d', pts.join(' '));
            trail.style.opacity = (
              raw > 0.82 ? (1 - (raw - 0.82) / 0.12) * 0.72 : 0.72
            ).toFixed(2);
          } else {
            trail.style.opacity = '0';
          }
        }
      });

      if (anyRunning) {
        raf = window.requestAnimationFrame(tick);
      }
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [flightKey, flights]);

  if (!flightKey || flights.length === 0) return null;

  return (
    <svg className="pointer-events-none absolute inset-0 z-30 h-full w-full overflow-visible" fill="none">
      {flights.map((f, idx) => (
        <g key={f.id}>
          <path
            ref={(el) => {
              trailRefs.current[idx] = el;
            }}
            d=""
            className="stroke-[#27272a] dark:stroke-[#d4d4d8]"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeDasharray="4 6"
            style={{ opacity: 0 }}
          />
          <g
            ref={(el) => {
              planeRefs.current[idx] = el;
            }}
            style={{ opacity: 0 }}
            className="drop-shadow-[0_4px_8px_rgba(0,0,0,0.16)] dark:drop-shadow-[0_6px_10px_rgba(0,0,0,0.5)]"
          >
            <path
              d="M -14 -9 Q 12 -1.5 18 0 Q 12 1.5 -12 10 Q -8 2.5 -7 0 Q -8 -2.5 -14 -9 Z"
              className="fill-white stroke-[#18181b] dark:fill-[#f5f5f5] dark:stroke-[#27272a]"
              strokeWidth="1.2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <path
              d="M -7 0 L 16 0 Q -2 5 -12 10 Z"
              className="fill-[#e4e4e7] stroke-[#18181b] dark:fill-[#d4d4d8] dark:stroke-[#27272a]"
              strokeWidth="1"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </g>
        </g>
      ))}
    </svg>
  );
}

interface WorkerRowModel {
  id: string;
  worker: IAgentTeamWorker;
  seed: string;
  name: string;
  taskTitle: string;
  result: string;
  error: string;
  elapsedSec: string;
  baseStatus: 'pending' | 'running' | 'done' | 'failed';
  actions: { kind: 'add' | 'edit' | 'check'; label: string; detail: string }[];
}

function shortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(7, '0').slice(0, 6);
}

function extractCommitActions(
  rowName: string,
  result: string,
  status: string,
  error: string,
): { kind: 'add' | 'edit' | 'check'; label: string; detail: string }[] {
  if (error) {
    return [{ kind: 'edit', label: '执行异常', detail: error.slice(0, 64) }];
  }
  if (!result.trim()) {
    return [
      {
        kind: 'check',
        label: status === 'running' ? '正在思考执行' : '等待任务分配',
        detail: status === 'running' ? `${rowName} 正在生成产物…` : '尚未激活',
      },
    ];
  }
  const headings = result
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^#{1,4}\s+/.test(line) || /^[-*•]\s+/.test(line))
    .slice(0, 3)
    .map((line) => line.replace(/^#{1,4}\s+|^[-*•]\s+/, '').trim());

  if (headings.length > 0) {
    return headings.map((h, i) => ({
      kind: i === 0 ? 'add' : i === 1 ? 'edit' : 'check',
      label: h.slice(0, 18),
      detail: h.slice(0, 56),
    }));
  }
  const firstLine = result.replace(/\s+/g, ' ').trim();
  return [
    {
      kind: 'add',
      label: '产出执行结果',
      detail: firstLine.slice(0, 60) + (firstLine.length > 60 ? '…' : ''),
    },
  ];
}

export interface TeamLiveCollabStageProps {
  team: IAgentTeamSummary;
  query: string;
  cards: ITeamBoardCard[];
  snapshot?: ITeamRunSnapshot;
  answer: string;
  error: string;
  running: boolean;
}

export default function TeamLiveCollabStage({
  team,
  query,
  cards,
  snapshot,
  answer,
  error,
  running,
}: TeamLiveCollabStageProps) {
  const process: AgentTeamProcess = team.process;
  const isHierarchical = process === 'hierarchical';
  const isPlanAndExecute =
    (process as string) === 'plan_and_execute' || Boolean(team.hasPlanner);

  // 将真实 workers + cards 映射为统一的行模型
  const rows = useMemo<WorkerRowModel[]>(() => {
    const workers = team.workers ?? [];
    const list: WorkerRowModel[] = workers.map((w, idx) => {
      const matchedCards = cards.filter(
        (c) => c.workerId === w.id || c.workerName === w.name,
      );
      const latest = matchedCards[matchedCards.length - 1];
      const planTask = team.tasks?.[idx];

      let baseStatus: 'pending' | 'running' | 'done' | 'failed' = 'pending';
      if (latest) {
        baseStatus = latest.status;
      } else if (!running && (snapshot || answer)) {
        // 运行结束且无该 worker 记录：hierarchical 下保持 pending 休眠，其他模式若有输出标为 done
        baseStatus = isHierarchical ? 'pending' : 'pending';
      }

      const rawTitle =
        latest?.task ||
        planTask?.task ||
        w.description ||
        w.role ||
        `负责 ${w.name || w.id} 专项子任务`;
      const cleanedTitle = rawTitle.includes('{sys.query}')
        ? query || '处理当前委派任务'
        : rawTitle;
      const resultText = latest?.result || '';
      const errText = latest?.error || '';
      const elapsedSec =
        latest?.elapsedMs != null ? `${(latest.elapsedMs / 1000).toFixed(1)}s` : '—';

      return {
        id: w.id || `worker-${idx}`,
        worker: w,
        seed: w.agent_id || w.id || w.name || `w-${idx}`,
        name: w.name || w.id,
        taskTitle: cleanedTitle,
        result: resultText,
        error: errText,
        elapsedSec,
        baseStatus,
        actions: extractCommitActions(
          w.name || w.id,
          resultText,
          baseStatus,
          errText,
        ),
      };
    });

    // 若配置了 judge 且不在 workers 中，补充一个终审裁决行
    if (
      (process === 'vote' || process === 'debate') &&
      team.judge &&
      !list.some((r) => r.id === team.judge || r.name === team.judge)
    ) {
      const judgeCard = cards.find((c) => c.role === 'judge' || c.workerId === team.judge);
      const jStatus = judgeCard
        ? judgeCard.status
        : !running && (answer || snapshot)
          ? 'done'
          : 'pending';
      const jResult = judgeCard?.result || (!running ? answer : '');
      list.push({
        id: `judge:${team.judge}`,
        worker: { id: team.judge, name: `裁决官 · ${team.judge}`, agent: { params: {} } },
        seed: `judge-${team.judge}`,
        name: `裁决官 · ${team.judge}`,
        taskTitle: process === 'vote' ? '汇总投票并输出最终裁决' : '综合多轮辩论并做出终局裁决',
        result: jResult,
        error: judgeCard?.error || '',
        elapsedSec:
          judgeCard?.elapsedMs != null ? `${(judgeCard.elapsedMs / 1000).toFixed(1)}s` : '—',
        baseStatus: jStatus,
        actions: extractCommitActions('裁决官', jResult, jStatus, judgeCard?.error || ''),
      });
    }

    return list;
  }, [team, cards, query, running, snapshot, answer, isHierarchical, process]);

  // 检测真实状态跃迁（pending -> running / done），自动触发纸飞机 + 感叹号(!) + 阅读任务纸(reading)瞬态过渡
  const [ephemeralStage, setEphemeralStage] = useState<
    Record<string, 'alert' | 'reading'>
  >({});
  const [manualExpanded, setManualExpanded] = useState<Record<string, boolean>>({});
  const [expandedGitCommits, setExpandedGitCommits] = useState<Record<string, boolean>>({});
  const [activeFlights, setActiveFlights] = useState<{
    key: string | null;
    specs: PlaneFlightSpec[];
  }>({ key: null, specs: [] });

  const prevStatusMapRef = useRef<Record<string, string>>({});
  const lastDoneIdRef = useRef<string | null>(null);
  const listContainerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const avatarRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  // 新任务下发时重置展开态并给首轮激活播纸飞机
  useEffect(() => {
    prevStatusMapRef.current = {};
    lastDoneIdRef.current = null;
    setManualExpanded({});
    setExpandedGitCommits({});
    setEphemeralStage({});
    setActiveFlights({ key: null, specs: [] });
  }, [query, team.agentId]);

  const measureAvatarById = useCallback((id: string): [number, number] | null => {
    const c = listContainerRef.current;
    const a = avatarRefs.current[id];
    if (!c || !a) return null;
    const cRect = c.getBoundingClientRect();
    const aRect = a.getBoundingClientRect();
    return [
      aRect.left - cRect.left + aRect.width * 0.5,
      aRect.top - cRect.top + aRect.height * 0.5,
    ];
  }, []);

  useEffect(() => {
    const prev = prevStatusMapRef.current;
    const newlyStarted: string[] = [];
    const newlyFinished: string[] = [];

    rows.forEach((row) => {
      const oldSt = prev[row.id] ?? 'pending';
      if (oldSt === 'pending' && row.baseStatus === 'running') {
        newlyStarted.push(row.id);
      }
      if (oldSt !== 'done' && row.baseStatus === 'done') {
        newlyFinished.push(row.id);
      }
      prev[row.id] = row.baseStatus;
    });

    if (newlyFinished.length > 0) {
      lastDoneIdRef.current = newlyFinished[newlyFinished.length - 1];
    }

    if (newlyStarted.length > 0) {
      // 触发纸飞机飞向新激活的头像 + 感叹号(!) -> 阅读任务纸(reading) -> 正式思考态
      const specs: PlaneFlightSpec[] = [];
      const hubId =
        isHierarchical || isPlanAndExecute ? '__hub_lead__' : lastDoneIdRef.current;
      const hubPt = hubId ? measureAvatarById(hubId) : null;

      newlyStarted.forEach((targetId, i) => {
        const to = measureAvatarById(targetId);
        if (!to) return;
        const from: [number, number] = hubPt ?? [to[0] + 110, Math.max(-18, to[1] - 72)];
        specs.push({
          id: `live-fl-${targetId}-${Date.now()}`,
          from,
          to,
          delayMs: i * 65,
          arcSign: i % 2 === 0 ? 1 : -0.85,
        });
      });

      if (specs.length > 0) {
        setActiveFlights({ key: `live-${Date.now()}`, specs });
        const clearFl = window.setTimeout(
          () => setActiveFlights({ key: null, specs: [] }),
          900,
        );
        timersRef.current.push(clearFl);
      }

      setEphemeralStage((cur) => {
        const next = { ...cur };
        newlyStarted.forEach((id) => {
          next[id] = 'alert';
        });
        return next;
      });

      const tRead = window.setTimeout(() => {
        setEphemeralStage((cur) => {
          const next = { ...cur };
          newlyStarted.forEach((id) => {
            next[id] = 'reading';
          });
          return next;
        });
      }, 520);

      const tDone = window.setTimeout(() => {
        setEphemeralStage((cur) => {
          const next = { ...cur };
          newlyStarted.forEach((id) => {
            delete next[id];
          });
          return next;
        });
      }, 1420);

      timersRef.current.push(tRead, tDone);
    }
  }, [rows, isHierarchical, isPlanAndExecute, measureAvatarById]);

  const visualStatusOf = (row: WorkerRowModel): LiveVisualStatus => {
    if (row.baseStatus === 'running' && ephemeralStage[row.id]) {
      return ephemeralStage[row.id];
    }
    return row.baseStatus;
  };

  const exprOf = (st: LiveVisualStatus): MascotExpression =>
    st === 'alert'
      ? 'alert'
      : st === 'reading'
        ? 'listening'
        : st === 'running'
          ? 'thinking'
          : st === 'handoff'
            ? 'speaking'
            : 'idle';

  const renderAvatarOverlays = (st: LiveVisualStatus) => (
    <>
      {st === 'alert' && (
        <div className="cms-alert-badge" style={{ right: -4, top: -8 }}>
          <div className="cms-alert-badge__inner">
            <svg width="20" height="28" viewBox="0 0 34 46" fill="none">
              <rect
                x="12"
                y="4"
                width="10"
                height="24"
                rx="5"
                className="fill-[#111111] dark:fill-[#f5f5f5]"
              />
              <circle
                cx="17"
                cy="38"
                r="5.2"
                className="fill-[#111111] dark:fill-[#f5f5f5]"
              />
            </svg>
          </div>
        </div>
      )}
      {st === 'reading' && <ReadingPaperMini />}
      {st === 'running' && (
        <div
          className="cms-think-bubble"
          style={{ left: 'calc(50% + 10px)', top: -16, transform: 'scale(0.82)' }}
        >
          <div className="cms-think-bubble__pill">
            <span className="cms-think-bubble__dot cms-think-bubble__dot--1" />
            <span className="cms-think-bubble__dot cms-think-bubble__dot--2" />
            <span className="cms-think-bubble__dot cms-think-bubble__dot--3" />
          </div>
        </div>
      )}
    </>
  );

  const toggleCardExpand = useCallback((id: string, current: boolean) => {
    setManualExpanded((prev) => ({ ...prev, [id]: !current }));
  }, []);

  const focusStepFromTree = useCallback((id: string) => {
    setManualExpanded((prev) => ({ ...prev, [id]: true }));
    cardRefs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);

  const completedCount = useMemo(
    () => rows.filter((r) => r.baseStatus === 'done').length,
    [rows],
  );
  const allFinished = !running && (Boolean(answer) || completedCount === rows.length);

  // Vote 真实票数统计
  const voteStats = useMemo(() => {
    if (process !== 'vote') return null;
    const rawVotes = Array.isArray(snapshot?.outputs?.votes)
      ? (snapshot?.outputs?.votes as Array<{ choice?: string; worker_id?: string }>)
      : [];
    const tally = new Map<string, { count: number; seeds: string[] }>();
    if (rawVotes.length > 0) {
      rawVotes.forEach((v, idx) => {
        const choice = String(v.choice || '方案 A').trim();
        const cur = tally.get(choice) ?? { count: 0, seeds: [] };
        cur.count += 1;
        cur.seeds.push(v.worker_id || `v-${idx}`);
        tally.set(choice, cur);
      });
    } else {
      // 运行中按已完成评审员进度动态占位展示
      const doneVoters = rows.filter(
        (r) => !r.id.startsWith('judge:') && r.baseStatus === 'done',
      );
      doneVoters.forEach((r, idx) => {
        const key = idx % 2 === 0 ? '主流方案' : '备选方案';
        const cur = tally.get(key) ?? { count: 0, seeds: [] };
        cur.count += 1;
        cur.seeds.push(r.seed);
        tally.set(key, cur);
      });
    }
    const totalVoters = Math.max(
      1,
      rows.filter((r) => !r.id.startsWith('judge:')).length,
    );
    return {
      totalVoters,
      castCount: Array.from(tally.values()).reduce((s, item) => s + item.count, 0),
      entries: Array.from(tally.entries()),
    };
  }, [process, snapshot, rows]);

  // Debate 实时势能计算
  const debateStats = useMemo(() => {
    if (process !== 'debate') return null;
    const proDone = rows.filter((_, i) => i % 2 === 0 && rows[i].baseStatus === 'done').length;
    const conDone = rows.filter((_, i) => i % 2 === 1 && rows[i].baseStatus === 'done').length;
    const proRunning = rows.some((r, i) => i % 2 === 0 && r.baseStatus === 'running');
    const conRunning = rows.some((r, i) => i % 2 === 1 && r.baseStatus === 'running');
    let proPct = 50;
    if (proRunning && !conRunning) proPct = 62;
    else if (conRunning && !proRunning) proPct = 40;
    else if (proDone !== conDone) proPct = proDone > conDone ? 58 : 42;
    else if (!running && answer) proPct = 55;
    return { proPct, conPct: 100 - proPct };
  }, [process, rows, running, answer]);

  // 主控容器（Hierarchical Manager / Plan & Execute Planner）
  const leadRow = isHierarchical || isPlanAndExecute ? rows[0] : undefined;
  const childRows = isHierarchical || isPlanAndExecute ? rows.slice(1) : rows;
  const leadStatus: LiveVisualStatus = leadRow
    ? visualStatusOf(leadRow)
    : running
      ? 'running'
      : allFinished
        ? 'done'
        : 'pending';

  const renderWorkerCard = (row: WorkerRowModel, idx: number, compact = false) => {
    const st = visualStatusOf(row);
    const isActive = st === 'alert' || st === 'reading' || st === 'running' || st === 'handoff';
    const isDone = st === 'done';
    const isPending = st === 'pending';
    const isFailed = st === 'failed';
    const isExpanded =
      manualExpanded[row.id] !== undefined ? manualExpanded[row.id] : isActive || isFailed;

    return (
      <div
        key={row.id}
        ref={(el) => {
          cardRefs.current[row.id] = el;
        }}
        className="relative"
      >
        <article
          className={`relative rounded-2xl border transition-all duration-300 ${
            isPending
              ? 'border-slate-200/70 bg-slate-100/80 text-slate-400 grayscale opacity-65 dark:border-white/5 dark:bg-[#121620] dark:text-slate-500'
              : isActive
                ? 'border-black/80 bg-white ring-1 ring-black/10 shadow-sm dark:border-white/55 dark:bg-[#161c2a] dark:ring-white/15'
                : 'border-slate-200/90 bg-white dark:border-white/10 dark:bg-[#161c2a]'
          }`}
        >
          <div
            role="button"
            tabIndex={0}
            onClick={() => toggleCardExpand(row.id, isExpanded)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleCardExpand(row.id, isExpanded);
              }
            }}
            className={`flex cursor-pointer items-center gap-3.5 select-none ${
              compact ? 'px-3.5 py-2.5' : 'px-4 py-3.5'
            }`}
          >
            <div
              ref={(el) => {
                avatarRefs.current[row.id] = el;
              }}
              className={`relative flex shrink-0 items-center justify-center ${
                compact ? 'h-11 w-11' : 'h-12 w-12'
              }`}
            >
              <ChatMascotAvatar
                seed={row.seed}
                variant="fluffy"
                size={compact ? 40 : 46}
                expression={exprOf(st)}
                thinking={st === 'running'}
                showStatus={isActive || isDone}
              />
              {renderAvatarOverlays(st)}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200">
                  #{idx + 1} · {row.name}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    isActive
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : isFailed
                        ? 'bg-red-500/15 text-red-600'
                        : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300'
                  }`}
                >
                  {st === 'alert'
                    ? '! 收到任务'
                    : st === 'reading'
                      ? '阅读任务纸…'
                      : st === 'running'
                        ? '思考执行中…'
                        : isDone
                          ? `✓ 已完成 · ${row.elapsedSec}`
                          : isFailed
                            ? '执行失败'
                            : '未激活 · 等待流向'}
                </span>
              </div>
              <h4 className={`mt-1 truncate font-bold tracking-tight ${compact ? 'text-xs' : 'text-[13px]'}`}>
                {row.taskTitle}
              </h4>
              {!isExpanded && (
                <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {row.error
                    ? row.error
                    : row.result
                      ? row.result.replace(/\s+/g, ' ').slice(0, 72)
                      : '未激活，等待任务流抵达…'}
                </p>
              )}
            </div>

            {isExpanded ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
            )}
          </div>

          {isExpanded && (
            <div className="border-t border-slate-100 bg-slate-50/75 px-4 py-3 text-xs leading-relaxed text-slate-700 dark:border-white/10 dark:bg-black/20 dark:text-slate-200">
              {isPending ? (
                <span className="text-slate-400">等待任务纸飞机送达后自动激活…</span>
              ) : st === 'reading' ? (
                <span className="text-slate-500">正在展开并阅读上游递交的任务纸…</span>
              ) : row.error ? (
                <span className="text-red-500">{row.error}</span>
              ) : row.result ? (
                <div className="max-h-[240px] overflow-y-auto whitespace-pre-wrap break-words font-sans text-xs">
                  {row.result}
                </div>
              ) : (
                <span className="text-slate-500">
                  正在深度思考并生成结果…
                  <span className="ml-1 inline-block h-3 w-1.5 animate-pulse bg-black align-middle dark:bg-white" />
                </span>
              )}
            </div>
          )}
        </article>
      </div>
    );
  };

  return (
    <div className="mt-4 border-t border-black/5 pt-4 dark:border-white/10">
      {/* Main Split: Left Live Agent Cards + Right Centered Bold-Spine Git Graph */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* LEFT */}
        <div ref={listContainerRef} className="relative flex flex-col gap-3">
          <LivePlaneFlightOverlay flights={activeFlights.specs} flightKey={activeFlights.key} />

          {/* Vote 实时票数进度条容器 */}
          {voteStats && (
            <div className="rounded-2xl border border-slate-200/90 bg-slate-50/90 p-3.5 dark:border-white/10 dark:bg-[#141926]">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold">
                  <Scale className="h-3.5 w-3.5" />
                  实时票数统计
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  已投 {voteStats.castCount}/{voteStats.totalVoters} 票
                </span>
              </div>
              {voteStats.entries.length === 0 ? (
                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-white/10" />
              ) : (
                <div className="space-y-2">
                  {voteStats.entries.map(([choice, info], i) => {
                    const pct = Math.round((info.count / voteStats.totalVoters) * 100);
                    return (
                      <div key={choice}>
                        <div className="mb-1 flex items-center justify-between text-[11px]">
                          <span className="inline-flex items-center gap-1 font-semibold">
                            <span>{choice}</span>
                            {info.seeds.map((sd, k) => (
                              <ChatMascotAvatar
                                key={`${sd}-${k}`}
                                seed={sd}
                                variant="fluffy"
                                size={14}
                                animateEyes={false}
                              />
                            ))}
                          </span>
                          <span className="font-mono font-bold">
                            {info.count} 票 ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              i === 0 ? 'bg-black dark:bg-white' : 'bg-slate-500 dark:bg-slate-400'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Debate 实时势能拔河进度条容器 */}
          {debateStats && (
            <div className="rounded-2xl border border-slate-200/90 bg-slate-50/90 p-3.5 dark:border-white/10 dark:bg-[#141926]">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold">
                  <Gavel className="h-3.5 w-3.5" />
                  辩论实时势能
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  正方 {debateStats.proPct}% : 反方 {debateStats.conPct}%
                </span>
              </div>
              <div className="relative flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                <div
                  className="h-full bg-black transition-all duration-500 dark:bg-white"
                  style={{ width: `${debateStats.proPct}%` }}
                />
                <div
                  className="h-full bg-slate-400 transition-all duration-500 dark:bg-slate-500"
                  style={{ width: `${debateStats.conPct}%` }}
                />
                <span className="pointer-events-none absolute left-1/2 top-0 bottom-0 w-[1.5px] -translate-x-1/2 bg-white dark:bg-[#0d111a]" />
              </div>
            </div>
          )}

          {/* Plan & Execute：大容器包裹所有被规划的子 Agent */}
          {isPlanAndExecute && leadRow ? (
            <div className="rounded-3xl border-2 border-black/80 bg-slate-50/70 p-4 shadow-sm dark:border-white/30 dark:bg-[#131826]">
              <div className="flex items-center gap-4 pb-3">
                <div
                  ref={(el) => {
                    avatarRefs.current.__hub_lead__ = el;
                    avatarRefs.current[leadRow.id] = el;
                  }}
                  className="relative flex h-16 w-16 shrink-0 items-center justify-center"
                >
                  <ChatMascotAvatar
                    seed={leadRow.seed}
                    variant="fluffy"
                    size={60}
                    expression={exprOf(leadStatus)}
                    thinking={leadStatus === 'running'}
                    showStatus={leadStatus !== 'pending'}
                  />
                  {renderAvatarOverlays(leadStatus)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded bg-black px-2 py-0.5 font-mono text-[10px] font-bold text-white dark:bg-white dark:text-black">
                      <Compass className="h-3 w-3" />
                      PLANNER · 规划主容器
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {leadRow.name}
                    </span>
                  </div>
                  <h4 className="mt-1 truncate text-sm font-bold">{query || leadRow.taskTitle}</h4>
                </div>
              </div>
              <div className="rounded-2xl border border-slate-200/90 bg-white/85 p-3 dark:border-white/10 dark:bg-[#0d111a]/80">
                <div className="grid grid-cols-1 gap-2.5">
                  {childRows.map((row, idx) => renderWorkerCard(row, idx + 1, true))}
                </div>
              </div>
            </div>
          ) : isHierarchical && leadRow ? (
            <>
              {/* Hierarchical：顶部更大的主控 Manager 容器 + 下方缩进按需激活下级 */}
              <div className="rounded-3xl border-2 border-black/80 bg-white p-4 shadow-sm dark:border-white/40 dark:bg-[#161c2a]">
                <div className="flex items-center gap-4">
                  <div
                    ref={(el) => {
                      avatarRefs.current.__hub_lead__ = el;
                      avatarRefs.current[leadRow.id] = el;
                    }}
                    className="relative flex h-16 w-16 shrink-0 items-center justify-center"
                  >
                    <ChatMascotAvatar
                      seed={leadRow.seed}
                      variant="fluffy"
                      size={60}
                      expression={exprOf(leadStatus)}
                      thinking={leadStatus === 'running'}
                      showStatus={leadStatus !== 'pending'}
                    />
                    {renderAvatarOverlays(leadStatus)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded bg-black px-2 py-0.5 font-mono text-[10px] font-bold text-white dark:bg-white dark:text-black">
                        <Crown className="h-3 w-3" />
                        MANAGER · 主控委派
                      </span>
                      <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        {leadRow.name}
                      </span>
                    </div>
                    <h4 className="mt-1 truncate text-sm font-bold">{query || leadRow.taskTitle}</h4>
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-2.5 pl-4">
                {childRows.map((row, idx) => renderWorkerCard(row, idx + 1, true))}
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-3">
              {rows.map((row, idx) => renderWorkerCard(row, idx, false))}
            </div>
          )}

          {/* 最终汇总输出区（运行结束后展示） */}
          {(answer || error) && (
            <div className="mt-1 rounded-2xl border border-black/15 bg-white p-4 dark:border-white/15 dark:bg-[#141926]">
              <div className="mb-2 flex items-center justify-between text-xs font-bold">
                <span>{error ? '执行异常' : '最终协作结论'}</span>
                {snapshot?.elapsedMs ? (
                  <span className="font-mono text-[11px] font-normal text-slate-500">
                    耗时 {(snapshot.elapsedMs / 1000).toFixed(1)}s
                  </span>
                ) : null}
              </div>
              <div className="max-h-[320px] overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                {error || answer}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT: Bold-Spine Centered Alternating Git Graph (默认不展示详情，点击展开) */}
        <aside className="h-fit rounded-2xl border border-slate-200/90 bg-slate-50/85 p-3.5 dark:border-white/10 dark:bg-[#0d111a]">
          <div className="mb-3 flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <GitBranch className="h-3.5 w-3.5" />
              <h4 className="text-xs font-bold">Git 执行提交图</h4>
            </div>
            <span className="font-mono text-[10px] text-slate-500">
              {completedCount}/{rows.length} commits
            </span>
          </div>

          <div className="relative">
            {/* 贯穿全程加粗中轴主干线 (3.5px) */}
            <div
              aria-hidden
              className="pointer-events-none absolute left-1/2 top-3 bottom-5 w-[3.5px] -translate-x-1/2 rounded-full bg-slate-600 dark:bg-white/40"
            />

            {/* 顶部起点 */}
            <div className="relative z-10 mb-3 flex flex-col items-center">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-black text-white dark:bg-white dark:text-black">
                <Circle className="h-2 w-2 fill-current" />
              </span>
              <span className="mt-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 font-mono text-[9px] font-bold text-slate-800 dark:border-white/15 dark:bg-[#161c2a] dark:text-slate-200">
                main · init
              </span>
            </div>

            {/* 左右交错 Git 分支提交节点 */}
            <div className="space-y-2.5">
              {rows.map((row, idx) => {
                const isLeft = idx % 2 === 0;
                const st = visualStatusOf(row);
                const isActive = st === 'alert' || st === 'reading' || st === 'running' || st === 'handoff';
                const isDone = st === 'done';
                const isPending = st === 'pending';
                const isOpen = Boolean(expandedGitCommits[row.id]);
                const isBranch = process !== 'sequential';
                const branchX = !isBranch ? 24 : isLeft ? 7 : 41;
                const hash = shortHash(`${query}:${row.id}`);
                const branchLabel =
                  process === 'sequential'
                    ? 'main'
                    : process === 'debate'
                      ? idx % 2 === 0
                        ? 'pro'
                        : 'con'
                      : `b-${idx + 1}`;

                const commitCard = (
                  <div
                    className={`rounded-xl border transition-all ${
                      isPending
                        ? 'border-slate-200/70 bg-slate-100/80 text-slate-400 grayscale opacity-60 dark:border-white/5 dark:bg-[#121620]'
                        : isActive
                          ? 'border-black/75 bg-white shadow-xs dark:border-white/50 dark:bg-[#161c2a]'
                          : 'border-slate-200/90 bg-white dark:border-white/10 dark:bg-[#161c2a]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGitCommits((p) => ({ ...p, [row.id]: !p[row.id] }))
                      }
                      className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left"
                    >
                      <ChatMascotAvatar
                        seed={row.seed}
                        variant="fluffy"
                        size={16}
                        animateEyes={false}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <span className="rounded bg-slate-100 px-1 font-mono text-[8px] font-bold text-slate-700 dark:bg-white/10 dark:text-slate-200">
                            {branchLabel}
                          </span>
                          <span className="font-mono text-[8.5px] text-slate-400">{hash}</span>
                        </div>
                        <div className="mt-0.5 truncate text-[10.5px] font-semibold">
                          {row.name}
                        </div>
                      </div>
                      <ChevronRight
                        className={`h-3 w-3 shrink-0 text-slate-400 transition-transform ${
                          isOpen ? 'rotate-90' : ''
                        }`}
                      />
                    </button>

                    {isOpen && (
                      <div className="border-t border-slate-100 bg-slate-50/80 px-2 py-1.5 text-[9.5px] dark:border-white/10 dark:bg-black/25">
                        <div className="mb-1 flex items-center justify-between">
                          <span className="font-mono text-slate-400">
                            {isDone ? row.elapsedSec : isActive ? 'HEAD' : 'wait'}
                          </span>
                          <button
                            type="button"
                            onClick={() => focusStepFromTree(row.id)}
                            className="font-semibold underline underline-offset-2"
                          >
                            定位左侧
                          </button>
                        </div>
                        <ul className="space-y-1">
                          {row.actions.map((act, aIdx) => (
                            <li key={aIdx}>
                              <span className="mr-1 rounded bg-black/10 px-1 font-mono text-[8px] font-bold dark:bg-white/15">
                                {act.kind === 'add' ? 'NEW' : act.kind === 'edit' ? 'MOD' : 'CHK'}
                              </span>
                              <span className="font-medium">{act.label}</span>
                              <div className="truncate font-mono text-[8.5px] text-slate-500">
                                {act.detail}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );

                return (
                  <div
                    key={row.id}
                    className="relative grid grid-cols-[1fr_48px_1fr] items-center"
                  >
                    <div className="min-w-0">{isLeft && commitCard}</div>
                    <div className="relative z-10 flex items-center justify-center">
                      <svg width="48" height="46" viewBox="0 0 48 46" fill="none" className="overflow-visible">
                        {isBranch ? (
                          <>
                            <path
                              d={`M 24 0 C 24 10, ${branchX} 8, ${branchX} 23`}
                              className={
                                isPending
                                  ? 'stroke-slate-300 dark:stroke-white/20'
                                  : 'stroke-black dark:stroke-white'
                              }
                              strokeWidth="2.1"
                              strokeDasharray={isPending ? '3 3' : undefined}
                            />
                            <path
                              d={`M ${branchX} 23 C ${branchX} 38, 24 36, 24 46`}
                              className={
                                isDone
                                  ? 'stroke-black dark:stroke-white'
                                  : 'stroke-slate-300 dark:stroke-white/20'
                              }
                              strokeWidth="2.1"
                              strokeDasharray={isDone ? undefined : '3 3'}
                            />
                            <line
                              x1={branchX}
                              y1="23"
                              x2={isLeft ? 0 : 48}
                              y2="23"
                              className={
                                isPending
                                  ? 'stroke-slate-300 dark:stroke-white/20'
                                  : 'stroke-black dark:stroke-white'
                              }
                              strokeWidth="1.9"
                              strokeDasharray={isPending ? '2 2' : undefined}
                            />
                          </>
                        ) : (
                          <line
                            x1="24"
                            y1="23"
                            x2={isLeft ? 0 : 48}
                            y2="23"
                            className={
                              isPending
                                ? 'stroke-slate-300 dark:stroke-white/20'
                                : 'stroke-black dark:stroke-white'
                            }
                            strokeWidth="1.9"
                            strokeDasharray={isPending ? '2 2' : undefined}
                          />
                        )}
                        {isActive ? (
                          <>
                            <circle cx={branchX} cy="23" r="7" className="fill-black/15 dark:fill-white/20" />
                            <circle cx={branchX} cy="23" r="4" className="fill-black dark:fill-white" />
                          </>
                        ) : isDone ? (
                          <circle cx={branchX} cy="23" r="4" className="fill-black dark:fill-white" />
                        ) : (
                          <circle
                            cx={branchX}
                            cy="23"
                            r="3.6"
                            className="fill-slate-50 stroke-slate-300 dark:fill-[#0d111a] dark:stroke-white/20"
                            strokeWidth="1.6"
                          />
                        )}
                      </svg>
                    </div>
                    <div className="min-w-0">{!isLeft && commitCard}</div>
                  </div>
                );
              })}
            </div>

            {/* 底部汇合节点 */}
            <div className={`relative z-10 mt-3 flex flex-col items-center ${allFinished ? '' : 'opacity-50'}`}>
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full ${
                  allFinished
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'border border-slate-300 bg-white text-slate-400 dark:border-white/20 dark:bg-[#0d111a]'
                }`}
              >
                <Check className="h-3 w-3 stroke-[2.5]" />
              </span>
              <span className="mt-1 font-mono text-[9px] font-bold text-slate-500">
                {allFinished ? 'HEAD · merged' : 'pending merge'}
              </span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
