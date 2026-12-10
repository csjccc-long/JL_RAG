import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  CheckCircle2,
  Clock,
  GitBranch,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  COLLAB_PROCESS_META,
  CollabLaneStatus,
  useInChatCollabStore,
} from './store';

function formatElapsed(ms: number | null): string {
  if (ms === null || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const STATUS_TEXT: Record<CollabLaneStatus, string> = {
  pending: '等待任务栏触发',
  running: '实时执行中…',
  done: '已完成交付',
  failed: '执行异常',
};

export function CollabSwimlanePanel() {
  const open = useInChatCollabStore((s) => s.open);
  const phase = useInChatCollabStore((s) => s.phase);
  const process = useInChatCollabStore((s) => s.process);
  const lanes = useInChatCollabStore((s) => s.lanes);
  const focusedLaneId = useInChatCollabStore((s) => s.focusedLaneId);
  const startedAt = useInChatCollabStore((s) => s.startedAt);
  const setFocusedLaneId = useInChatCollabStore((s) => s.setFocusedLaneId);
  const setOpen = useInChatCollabStore((s) => s.setOpen);
  const bumpLayout = useInChatCollabStore((s) => s.bumpLayout);

  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (phase !== 'running' || !startedAt) {
      if (phase === 'configuring' || phase === 'idle') setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase, startedAt]);

  if (!open) return null;

  const processLabel =
    COLLAB_PROCESS_META.find((p) => p.value === process)?.label ?? process;
  const visibleLanes = focusedLaneId
    ? lanes.filter((l) => l.id === focusedLaneId)
    : lanes;
  const doneCount = lanes.filter((l) => l.status === 'done').length;

  return (
    <aside
      data-testid="inchat-collab-swimlane-panel"
      className="w-[440px] xl:w-[490px] shrink-0 rounded-2xl border border-border-default/60 bg-bg-base/85 shadow-[0_1px_3px_rgba(0,0,0,0.03)] backdrop-blur-sm overflow-hidden flex flex-col"
    >
      {/* Header: 协作流程 · 泳道 */}
      <header className="mx-3 mt-2.5 h-12 shrink-0 rounded-xl bg-bg-card/45 border border-border-default/40 px-3.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <GitBranch className="size-4 text-accent-primary shrink-0" />
          <span className="text-sm font-medium tracking-tight text-text-primary truncate">
            协作流程 · 泳道
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="rounded-full bg-bg-base/80 px-2 py-0.5 text-[11px] text-text-secondary border border-border-default/50">
            {lanes.length} 条 · {processLabel}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary"
            onClick={() => setOpen(false)}
            aria-label="隐藏右侧流程栏"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </header>

      {/* Top Lane Summary Cards Strip: 1 horizontal column per agent (matching reference screenshot) */}
      {lanes.length > 0 && (
        <div className="px-3 pt-2.5 pb-1 overflow-x-auto no-scrollbar">
          <div
            className="grid gap-1.5"
            style={{
              gridTemplateColumns: `repeat(${lanes.length}, minmax(92px, 1fr))`,
            }}
          >
            {lanes.map((lane) => {
              const active = focusedLaneId === lane.id;
              const pct =
                lane.status === 'done'
                  ? 100
                  : lane.status === 'running'
                    ? 58
                    : lane.status === 'failed'
                      ? 100
                      : 12;
              const stepRatio =
                lane.status === 'done'
                  ? '3/3 · 产物'
                  : lane.status === 'running'
                    ? '2/3 · 执行'
                    : lane.status === 'failed'
                      ? '异常'
                      : '0/3 · 待命';
              return (
                <button
                  key={lane.id}
                  type="button"
                  onClick={() => setFocusedLaneId(active ? null : lane.id)}
                  className={cn(
                    'flex flex-col gap-1 rounded-xl border p-2 text-left transition-all duration-150 min-w-0',
                    active
                      ? 'border-accent-primary/50 bg-bg-card shadow-sm'
                      : 'border-border-default/50 bg-bg-card/45 hover:bg-bg-card/80',
                  )}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={cn(
                        'size-2 rounded-full shrink-0',
                        lane.status === 'running' && 'animate-pulse',
                      )}
                      style={{ backgroundColor: lane.color }}
                    />
                    <span className="truncate text-[11.5px] font-medium text-text-primary">
                      {lane.workerName}
                    </span>
                  </div>
                  <div className="truncate text-[10.5px] text-text-secondary tabular-nums">
                    #{lane.index + 1} ·{' '}
                    {lane.elapsedMs !== null
                      ? formatElapsed(lane.elapsedMs)
                      : STATUS_TEXT[lane.status]}
                  </div>
                  <div className="h-[3px] w-full rounded-full bg-border-default/50 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${pct}%`, backgroundColor: lane.color }}
                    />
                  </div>
                  <div className="text-[10px] text-text-secondary/80 truncate">
                    {stepRatio}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Focus Filter Bar + Live Clock */}
      <div className="mx-3 mt-2 rounded-xl bg-bg-card/45 border border-border-default/40 px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="text-[11px] text-text-secondary shrink-0">聚焦</span>
          <button
            type="button"
            onClick={() => setFocusedLaneId(null)}
            className={cn(
              'rounded-lg px-2 py-0.5 text-[11px] transition-colors shrink-0',
              focusedLaneId === null
                ? 'bg-text-primary text-bg-base font-medium'
                : 'bg-bg-card/60 text-text-secondary hover:text-text-primary',
            )}
          >
            全部泳道 ({doneCount}/{lanes.length})
          </button>
          {lanes.map((lane) => (
            <button
              key={lane.id}
              type="button"
              onClick={() =>
                setFocusedLaneId(focusedLaneId === lane.id ? null : lane.id)
              }
              className={cn(
                'inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] transition-colors shrink-0',
                focusedLaneId === lane.id
                  ? 'bg-bg-card text-text-primary font-medium border border-border-default'
                  : 'text-text-secondary hover:bg-bg-card/60',
              )}
            >
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: lane.color }}
              />
              <span>{lane.workerName}</span>
            </button>
          ))}
        </div>

        <span className="inline-flex items-center gap-1 text-[11px] text-text-secondary tabular-nums shrink-0">
          <Clock className="size-3" />
          {formatClock(elapsedSec)}
        </span>
      </div>

      {/* Side-by-Side Vertical Swimlane Columns (1 column per agent, matching reference worktree) */}
      <div
        className="flex-1 overflow-auto p-3 scrollbar-auto"
        onScroll={bumpLayout}
      >
        {visibleLanes.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12 text-xs text-text-secondary gap-2">
            <GitBranch className="size-6 opacity-40" />
            <span>
              在中间对话栏确认协作模式与任务分配后，右侧泳道将实时承接每个智能体的执行流程。
            </span>
          </div>
        ) : (
          <div
            className="grid gap-2 items-start min-h-full"
            style={{
              gridTemplateColumns: `repeat(${visibleLanes.length}, minmax(${visibleLanes.length === 1 ? '100%' : '102px'}, 1fr))`,
            }}
          >
            {visibleLanes.map((lane) => {
              const isRunning = lane.status === 'running';
              const isDone = lane.status === 'done';
              const isFailed = lane.status === 'failed';
              const railHeight = isDone
                ? 'calc(100% - 14px)'
                : isRunning
                  ? '58%'
                  : '22%';
              const topOffset =
                visibleLanes.length > 1 ? (lane.index % 3) * 10 : 0;

              return (
                <div
                  key={lane.id}
                  style={{ marginTop: `${topOffset}px` }}
                  className={cn(
                    'relative rounded-xl border px-2 py-2.5 transition-all duration-200 min-w-0',
                    isRunning
                      ? 'border-border-default/70 bg-bg-card/70 shadow-sm'
                      : 'border-transparent hover:border-border-default/50 hover:bg-bg-card/40',
                  )}
                >
                  {/* Vertical Git-Worktree Step Track */}
                  <div className="relative pl-4 space-y-4">
                    {/* Dashed full-height background track */}
                    <span
                      aria-hidden
                      className="absolute left-[5px] top-2 bottom-2 border-l-[1.5px] border-dashed border-border-default/70"
                    />
                    {/* Solid colored active progress rail */}
                    <span
                      aria-hidden
                      className="absolute left-[5px] top-2 w-[2px] rounded-full transition-all duration-300"
                      style={{
                        backgroundColor: lane.color,
                        height: railHeight,
                      }}
                    />

                    {/* Node 1: Task received from center Task List (Pulse Target Anchor!) */}
                    <div className="relative">
                      <span
                        data-collab-lane-id={lane.id}
                        className={cn(
                          'absolute -left-[15px] top-1 size-2.5 rounded-full border-2 bg-bg-base z-[2] transition-all',
                          isRunning && 'animate-pulse',
                        )}
                        style={{
                          borderColor: lane.color,
                          backgroundColor:
                            isRunning || isDone ? lane.color : undefined,
                        }}
                      />
                      <div className="text-[11.5px] font-medium text-text-primary leading-snug">
                        任务已接入
                      </div>
                      <div className="text-[10.5px] text-text-secondary truncate">
                        {lane.workerName} · #{lane.index + 1}
                      </div>
                      <div className="mt-1 rounded-lg border border-border-default/50 bg-bg-base/85 px-2 py-1 text-[10.5px] leading-relaxed text-text-primary break-words">
                        {lane.task || '等待分配具体任务'}
                      </div>
                    </div>

                    {/* Node 2: Live execution step */}
                    <div
                      className={cn(
                        'relative transition-opacity',
                        lane.status === 'pending' && 'opacity-50',
                      )}
                    >
                      <span
                        className={cn(
                          'absolute -left-[15px] top-1 size-2.5 rounded-full border-2 bg-bg-base z-[2]',
                          isRunning && 'animate-ping',
                        )}
                        style={{
                          borderColor: lane.color,
                          backgroundColor: isDone ? lane.color : undefined,
                        }}
                      />
                      <div className="flex items-center gap-1 text-[11.5px] font-medium text-text-primary">
                        {isRunning && (
                          <Loader2
                            className="size-3 animate-spin shrink-0"
                            style={{ color: lane.color }}
                          />
                        )}
                        {isDone && (
                          <CheckCircle2 className="size-3 text-emerald-500 shrink-0" />
                        )}
                        {isFailed && (
                          <XCircle className="size-3 text-rose-500 shrink-0" />
                        )}
                        <span className="truncate">
                          {isRunning
                            ? '正在执行…'
                            : isDone
                              ? '推演完成'
                              : isFailed
                                ? '执行异常'
                                : '等待触发'}
                        </span>
                      </div>
                      <div className="text-[10.5px] text-text-secondary tabular-nums">
                        {lane.elapsedMs !== null
                          ? `耗时 ${formatElapsed(lane.elapsedMs)}`
                          : STATUS_TEXT[lane.status]}
                      </div>
                    </div>

                    {/* Node 3: Output / Deliverable */}
                    <div
                      className={cn(
                        'relative transition-opacity',
                        !isDone && !isFailed && 'opacity-45',
                      )}
                    >
                      <span
                        className="absolute -left-[15px] top-1 size-2.5 rounded-full border-2 bg-bg-base z-[2]"
                        style={{
                          borderColor: isDone ? lane.color : undefined,
                          backgroundColor: isDone ? lane.color : undefined,
                        }}
                      />
                      <div className="text-[11.5px] font-medium text-text-primary">
                        {isDone ? '产物交付' : '等待交付'}
                      </div>
                      {lane.error ? (
                        <p className="mt-1 rounded-lg bg-rose-500/8 px-2 py-1 text-[10.5px] text-rose-500 break-words">
                          {lane.error}
                        </p>
                      ) : lane.output ? (
                        <p className="mt-1 rounded-lg bg-bg-base/85 border border-border-default/45 px-2 py-1 text-[10.5px] leading-relaxed text-text-primary line-clamp-5 whitespace-pre-wrap break-words">
                          {lane.output}
                        </p>
                      ) : (
                        <p className="mt-0.5 text-[10.5px] text-text-secondary">
                          {phase === 'configuring'
                            ? '脉冲触发后同步'
                            : `等待 ${lane.workerName} 输出…`}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
