import { create } from 'zustand';
import {
  AgentTeamProcess,
  IAgentTeamProgressEntry,
} from '@/interfaces/database/agent';
import { IDelegationLike } from '@/pages/agent-team/utils/board';
import { IAgentTeamSummary } from '@/pages/agent-team/utils/extract-teams';

export type CollabPhase = 'idle' | 'configuring' | 'running' | 'done' | 'error';

export type CollabLaneStatus = 'pending' | 'running' | 'done' | 'failed';

export interface ICollabLaneTask {
  /** Stable 1-to-1 link ID shared by center task row and right swimlane node */
  id: string;
  index: number;
  workerId: string;
  workerName: string;
  role: string;
  task: string;
  color: string;
  status: CollabLaneStatus;
  elapsedMs: number | null;
  output: string;
  error: string;
}

export const LANE_COLORS = [
  '#3b82f6', // blue
  '#8b5cf6', // violet
  '#10b981', // emerald
  '#f43f5e', // rose
  '#f59e0b', // amber
  '#06b6d4', // cyan
] as const;

export const COLLAB_PROCESS_META: Array<{
  value: AgentTeamProcess;
  label: string;
  desc: string;
}> = [
  { value: 'hierarchical', label: '层级主管', desc: '主管拆解并分派任务' },
  { value: 'parallel', label: '并行协作', desc: '多智能体同步并行执行' },
  { value: 'sequential', label: '顺序接力', desc: '按序流水线接力交付' },
  { value: 'debate', label: '辩论推演', desc: '多视角交锋提炼结论' },
  { value: 'vote', label: '投票表决', desc: '独立作答后票选最优' },
  { value: 'consensus', label: '共识收敛', desc: '多轮迭代达成一致' },
];

/**
 * Splits a user prompt into smart initial per-agent task descriptions
 * while keeping everything editable before execution starts.
 */
export function buildInitialLaneTasks(
  team: IAgentTeamSummary | undefined,
  query: string,
): ICollabLaneTask[] {
  const workers = team?.workers ?? [];
  const planTasks = team?.tasks ?? [];
  const trimmed = query.trim();

  // Extract numbered/bulleted clauses if user wrote a structured multi-part request
  const clauses = trimmed
    .split(/\n+|(?=[；;])/)
    .map((s) => s.replace(/^[\s\-*•\d.、)）]+/, '').trim())
    .filter((s) => s.length >= 4);

  if (workers.length === 0) {
    return [];
  }

  return workers.map((worker, idx) => {
    const presetTask = planTasks.find((t) => t.worker === worker.id)?.task;
    const workerLabel = worker.name || worker.id;
    let assignedTask = '';

    if (clauses.length >= workers.length) {
      assignedTask = clauses[idx];
    } else if (presetTask && presetTask.trim()) {
      assignedTask = `${presetTask.trim()}：${trimmed.slice(0, 60)}`;
    } else if (idx === 0) {
      assignedTask = `围绕「${trimmed.slice(0, 48)}」展开核心信息拆解与检索`;
    } else if (idx === workers.length - 1) {
      assignedTask = `整合各维度分析，校验并输出最终结论与建议`;
    } else {
      assignedTask = `从 ${workerLabel} 视角补充深度对比与关键依据`;
    }

    return {
      id: `lane-${worker.id}-${idx}`,
      index: idx,
      workerId: worker.id,
      workerName: workerLabel,
      role: worker.role || worker.description || '协作智能体',
      task: assignedTask,
      color: LANE_COLORS[idx % LANE_COLORS.length],
      status: 'pending',
      elapsedMs: null,
      output: '',
      error: '',
    };
  });
}

/**
 * Merges real backend progress entries and final node delegations onto the
 * 1-to-1 lane tasks so every right-hand flow node reflects live backend state.
 */
export function mergeLiveProgressIntoLanes(
  lanes: ICollabLaneTask[],
  progress: IAgentTeamProgressEntry[],
  delegations: IDelegationLike[],
  isRunning: boolean,
): ICollabLaneTask[] {
  if (lanes.length === 0) return lanes;

  return lanes.map((lane, idx) => {
    // Match latest progress entry for this worker (fallback by task_index)
    const matchedProgress = [...progress]
      .reverse()
      .find(
        (entry) =>
          entry.worker_id === lane.workerId ||
          (entry.worker_name && entry.worker_name === lane.workerName) ||
          entry.task_index === idx,
      );

    const matchedDelegation = [...delegations]
      .reverse()
      .find(
        (rec) =>
          rec.worker_id === lane.workerId ||
          Number(rec.metadata?.task_index ?? -1) === idx,
      );

    if (matchedProgress) {
      const status: CollabLaneStatus =
        matchedProgress.status === 'running'
          ? 'running'
          : matchedProgress.status === 'ok'
            ? 'done'
            : 'failed';
      return {
        ...lane,
        status,
        elapsedMs:
          matchedProgress.elapsed_ms ?? lane.elapsedMs,
        output: matchedProgress.result || lane.output,
        error: matchedProgress.error || lane.error,
      };
    }

    if (matchedDelegation) {
      const status: CollabLaneStatus =
        matchedDelegation.status === 'ok' ? 'done' : 'failed';
      return {
        ...lane,
        status,
        elapsedMs: matchedDelegation.duration_ms ?? lane.elapsedMs,
        output: matchedDelegation.result || lane.output,
        error: matchedDelegation.error || lane.error,
      };
    }

    // While running, if no live entry has arrived yet for this lane, keep pending
    // (or mark first lane as running if sequential/hierarchical is dispatching)
    if (isRunning && lane.status === 'pending' && idx === 0 && progress.length === 0) {
      return { ...lane, status: 'running' };
    }

    return lane;
  });
}

interface InChatCollabState {
  open: boolean;
  phase: CollabPhase;
  query: string;
  selectedTeamKey: string;
  process: AgentTeamProcess;
  lanes: ICollabLaneTask[];
  focusedLaneId: string | null;
  startedAt: number | null;
  answer: string;
  error: string;
  /** Monotonic counter to trigger pulse SVG recalculation */
  layoutTick: number;

  triggerFromChat: (query: string) => void;
  setOpen: (open: boolean) => void;
  setSelectedTeam: (teamKey: string, team: IAgentTeamSummary | undefined) => void;
  setProcess: (process: AgentTeamProcess) => void;
  updateLaneTask: (laneId: string, task: string) => void;
  setFocusedLaneId: (laneId: string | null) => void;
  markRunning: () => void;
  syncLiveState: (
    progress: IAgentTeamProgressEntry[],
    delegations: IDelegationLike[],
    isRunning: boolean,
    answer: string,
    error: string,
  ) => void;
  bumpLayout: () => void;
  reset: () => void;
}

export const useInChatCollabStore = create<InChatCollabState>((set, get) => ({
  open: false,
  phase: 'idle',
  query: '',
  selectedTeamKey: '',
  process: 'hierarchical',
  lanes: [],
  focusedLaneId: null,
  startedAt: null,
  answer: '',
  error: '',
  layoutTick: 0,

  triggerFromChat: (query) =>
    set((state) => ({
      open: true,
      phase: 'configuring',
      query: query.trim(),
      focusedLaneId: null,
      startedAt: null,
      answer: '',
      error: '',
      layoutTick: state.layoutTick + 1,
    })),

  setOpen: (open) =>
    set((state) => ({
      open,
      layoutTick: state.layoutTick + 1,
    })),

  setSelectedTeam: (teamKey, team) => {
    const query = get().query;
    set((state) => ({
      selectedTeamKey: teamKey,
      process: team?.process ?? state.process,
      lanes: buildInitialLaneTasks(team, query),
      layoutTick: state.layoutTick + 1,
    }));
  },

  setProcess: (process) =>
    set((state) => ({
      process,
      layoutTick: state.layoutTick + 1,
    })),

  updateLaneTask: (laneId, task) =>
    set((state) => ({
      lanes: state.lanes.map((lane) =>
        lane.id === laneId ? { ...lane, task } : lane,
      ),
    })),

  setFocusedLaneId: (focusedLaneId) =>
    set((state) => ({
      focusedLaneId,
      layoutTick: state.layoutTick + 1,
    })),

  markRunning: () =>
    set((state) => ({
      phase: 'running',
      startedAt: Date.now(),
      answer: '',
      error: '',
      lanes: state.lanes.map((lane) => ({
        ...lane,
        status: 'pending',
        elapsedMs: null,
        output: '',
        error: '',
      })),
      layoutTick: state.layoutTick + 1,
    })),

  syncLiveState: (progress, delegations, isRunning, answer, error) =>
    set((state) => {
      if (state.phase !== 'running' && state.phase !== 'done') {
        return state;
      }
      const nextLanes = mergeLiveProgressIntoLanes(
        state.lanes,
        progress,
        delegations,
        isRunning,
      );
      let nextPhase: CollabPhase = state.phase;
      if (!isRunning) {
        if (error && !answer) {
          nextPhase = 'error';
        } else {
          nextPhase = 'done';
        }
      }
      return {
        lanes: nextLanes,
        phase: nextPhase,
        answer: answer || state.answer,
        error: error || state.error,
        layoutTick: state.layoutTick + 1,
      };
    }),

  bumpLayout: () =>
    set((state) => ({
      layoutTick: state.layoutTick + 1,
    })),

  reset: () =>
    set((state) => ({
      open: false,
      phase: 'idle',
      query: '',
      focusedLaneId: null,
      startedAt: null,
      answer: '',
      error: '',
      lanes: [],
      layoutTick: state.layoutTick + 1,
    })),
}));
