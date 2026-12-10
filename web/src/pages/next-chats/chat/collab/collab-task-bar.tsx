import MarkdownContent from '@/components/markdown-content';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { teamKey } from '@/pages/agent-team/team-list';
import { IAgentTeamSummary } from '@/pages/agent-team/utils/extract-teams';
import { Routes } from '@/routes';
import { AgentTeamProcess } from '@/interfaces/database/agent';
import {
  CheckCircle2,
  ChevronRight,
  Loader2,
  MessageSquare,
  Play,
  Sparkles,
  Square,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { EmptyReference } from '../../utils';
import {
  COLLAB_PROCESS_META,
  CollabLaneStatus,
  useInChatCollabStore,
} from './store';

interface CollabTaskBarProps {
  teams: IAgentTeamSummary[];
  teamsLoading: boolean;
  selectedTeam?: IAgentTeamSummary;
  running: boolean;
  onSelectTeam: (key: string) => void;
  onChangeProcess: (process: AgentTeamProcess) => void;
  onStart: () => void;
  onStop: () => void;
  onFallbackToNormalChat?: (query: string) => void;
}

const STATUS_BADGE: Record<
  CollabLaneStatus,
  { label: string; className: string }
> = {
  pending: {
    label: '待启动',
    className: 'bg-bg-card text-text-secondary border-border-default/60',
  },
  running: {
    label: '执行中',
    className: 'bg-blue-500/10 text-blue-500 border-blue-500/30',
  },
  done: {
    label: '已完成',
    className: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30',
  },
  failed: {
    label: '失败',
    className: 'bg-rose-500/10 text-rose-500 border-rose-500/30',
  },
};

export function CollabTaskBar({
  teams,
  teamsLoading,
  selectedTeam,
  running,
  onSelectTeam,
  onChangeProcess,
  onStart,
  onStop,
  onFallbackToNormalChat,
}: CollabTaskBarProps) {
  const navigate = useNavigate();
  const open = useInChatCollabStore((s) => s.open);
  const phase = useInChatCollabStore((s) => s.phase);
  const query = useInChatCollabStore((s) => s.query);
  const process = useInChatCollabStore((s) => s.process);
  const lanes = useInChatCollabStore((s) => s.lanes);
  const focusedLaneId = useInChatCollabStore((s) => s.focusedLaneId);
  const answer = useInChatCollabStore((s) => s.answer);
  const error = useInChatCollabStore((s) => s.error);
  const updateLaneTask = useInChatCollabStore((s) => s.updateLaneTask);
  const setFocusedLaneId = useInChatCollabStore((s) => s.setFocusedLaneId);
  const reset = useInChatCollabStore((s) => s.reset);

  if (!open || phase === 'idle') return null;

  const isStarted = phase === 'running' || phase === 'done' || phase === 'error';

  return (
    <div
      className="mx-4 mt-3 mb-1 rounded-2xl border border-border-default/60 bg-bg-card/45 p-3.5 shadow-[0_1px_4px_rgba(0,0,0,0.03)] backdrop-blur-sm"
      data-testid="inchat-collab-task-bar"
    >
      {/* Top Row: Collaboration Title + Team Picker + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex size-6 items-center justify-center rounded-lg bg-accent-primary/12 text-accent-primary shrink-0">
            <Users className="size-3.5" />
          </span>
          <span className="text-[13px] font-medium text-text-primary">
            多智能体协作编排
          </span>
          {teams.length > 1 && (
            <select
              value={selectedTeam ? teamKey(selectedTeam) : ''}
              onChange={(e) => onSelectTeam(e.target.value)}
              disabled={running}
              className="h-6 rounded-lg border border-border-default/60 bg-bg-base/80 px-2 text-xs text-text-primary outline-none"
            >
              {teams.map((tm) => (
                <option key={teamKey(tm)} value={teamKey(tm)}>
                  {tm.agentTitle}
                </option>
              ))}
            </select>
          )}
          {teams.length === 1 && selectedTeam && (
            <span className="rounded-md bg-bg-base/70 px-2 py-0.5 text-[11px] text-text-secondary border border-border-default/50">
              {selectedTeam.agentTitle}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onFallbackToNormalChat && !running && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 rounded-lg px-2 text-xs text-text-secondary hover:text-text-primary gap-1"
              onClick={() => {
                const q = query;
                reset();
                onFallbackToNormalChat(q);
              }}
            >
              <MessageSquare className="size-3" />
              <span>改用普通对话</span>
            </Button>
          )}

          {running ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 rounded-lg px-2.5 text-xs gap-1 border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
              onClick={onStop}
            >
              <Square className="size-3 fill-current" />
              <span>停止</span>
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="h-7 rounded-lg px-3 text-xs gap-1.5"
              disabled={!selectedTeam || lanes.length === 0}
              onClick={onStart}
              data-testid="inchat-collab-start"
            >
              <Play className="size-3 fill-current" />
              <span>{phase === 'done' ? '重新执行' : '开始协作'}</span>
            </Button>
          )}

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary"
            onClick={reset}
            aria-label="关闭协作"
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Step 1: Collaboration Mode Selector */}
      <div className="mb-2.5 flex flex-wrap items-center gap-1.5 rounded-xl bg-bg-base/65 px-2.5 py-2 border border-border-default/40">
        <span className="text-[11px] font-medium text-text-secondary mr-1">
          协作模式
        </span>
        {COLLAB_PROCESS_META.map((item) => {
          const active = process === item.value;
          return (
            <button
              key={item.value}
              type="button"
              disabled={running}
              onClick={() => onChangeProcess(item.value)}
              title={item.desc}
              className={cn(
                'rounded-lg px-2.5 py-1 text-xs transition-all duration-150 border',
                active
                  ? 'border-accent-primary/40 bg-accent-primary/12 text-accent-primary font-medium shadow-[0_1px_2px_rgba(0,0,0,0.04)]'
                  : 'border-transparent text-text-secondary hover:bg-bg-card/80 hover:text-text-primary',
                running && 'opacity-70 cursor-not-allowed',
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Step 2: Participating Agents & Per-Agent Task Assignment List */}
      {teamsLoading ? (
        <div className="flex items-center gap-2 py-3 px-2 text-xs text-text-secondary">
          <Loader2 className="size-3.5 animate-spin" />
          <span>正在加载协作智能体团队…</span>
        </div>
      ) : !selectedTeam || lanes.length === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-border-default/70 bg-bg-base/50 px-3 py-2.5 text-xs text-text-secondary">
          <span>
            当前尚未配置包含协作智能体的团队画布，可前往团队工作台创建或改用普通对话。
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 shrink-0 rounded-lg text-xs"
            onClick={() => navigate(Routes.AgentTeam)}
          >
            前往配置团队
          </Button>
        </div>
      ) : (
        <div className="space-y-1.5">
          {lanes.map((lane) => {
            const badge = STATUS_BADGE[lane.status];
            const isFocused = focusedLaneId === lane.id;
            return (
              <div
                key={lane.id}
                onClick={() =>
                  setFocusedLaneId(isFocused ? null : lane.id)
                }
                className={cn(
                  'group relative flex items-center gap-2 rounded-xl border px-2.5 py-1.5 transition-all duration-150 cursor-pointer',
                  isFocused
                    ? 'border-accent-primary/45 bg-bg-base shadow-sm'
                    : 'border-border-default/45 bg-bg-base/70 hover:bg-bg-base hover:border-border-default/80',
                )}
              >
                {/* Lane color dot */}
                <span
                  className={cn(
                    'size-2 rounded-full shrink-0',
                    lane.status === 'running' && 'animate-pulse',
                  )}
                  style={{ backgroundColor: lane.color }}
                />

                {/* Agent Pill Badge (matching reference screenshot style) */}
                <span
                  className="inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-medium shrink-0 bg-bg-card/80 text-text-primary"
                  style={{
                    borderColor: `${lane.color}55`,
                  }}
                >
                  <span>{lane.workerName}</span>
                </span>

                <ChevronRight className="size-3 text-text-secondary/60 shrink-0" />

                {/* Per-agent Task Assignment (editable before start, clean display after start) */}
                {!isStarted ? (
                  <input
                    type="text"
                    value={lane.task}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateLaneTask(lane.id, e.target.value)}
                    placeholder={`分配给 ${lane.workerName} 的子任务…`}
                    className="flex-1 min-w-0 bg-transparent text-xs text-text-primary placeholder:text-text-disabled outline-none focus:bg-bg-card/50 rounded-md px-1.5 py-0.5"
                  />
                ) : (
                  <span className="flex-1 min-w-0 truncate text-xs text-text-primary">
                    {lane.task}
                  </span>
                )}

                {/* Status Badge */}
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] shrink-0',
                    badge.className,
                  )}
                >
                  {lane.status === 'running' && (
                    <Loader2 className="size-2.5 animate-spin" />
                  )}
                  {lane.status === 'done' && (
                    <CheckCircle2 className="size-2.5" />
                  )}
                  {lane.status === 'failed' && (
                    <XCircle className="size-2.5" />
                  )}
                  <span>{badge.label}</span>
                </span>

                {/* Right-edge Pulse Connector Source Anchor */}
                <span
                  data-collab-task-id={lane.id}
                  className={cn(
                    'size-2.5 rounded-full border-2 shrink-0 transition-transform duration-200',
                    isStarted ? 'scale-100 opacity-100' : 'scale-75 opacity-40',
                  )}
                  style={{
                    borderColor: lane.color,
                    backgroundColor:
                      lane.status === 'running' || lane.status === 'done'
                        ? lane.color
                        : 'transparent',
                  }}
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Error notice if backend returned an error */}
      {error && (
        <div className="mt-2.5 rounded-xl border border-rose-500/30 bg-rose-500/8 px-3 py-2 text-xs text-rose-500">
          {error}
        </div>
      )}

      {/* Synthesized Final Collaboration Answer */}
      {answer && (
        <div className="mt-2.5 rounded-xl border border-border-default/60 bg-bg-base/90 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-text-primary">
            <Sparkles className="size-3.5 text-accent-primary" />
            <span>多智能体协作结论</span>
          </div>
          <div className="max-h-60 overflow-auto text-sm leading-relaxed text-text-primary scrollbar-auto">
            <MarkdownContent
              loading={running}
              content={answer}
              reference={EmptyReference}
            />
          </div>
        </div>
      )}
    </div>
  );
}
