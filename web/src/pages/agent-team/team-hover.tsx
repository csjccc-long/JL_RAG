import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Plus, Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { IFlow } from '@/interfaces/database/agent';
import { cn } from '@/lib/utils';
import TeamList, { teamKey } from './team-list';
import { IAgentTeamSummary } from './utils/extract-teams';

interface TeamHoverProps {
  teams: IAgentTeamSummary[];
  loading: boolean;
  selectedKey?: string;
  teamsError?: string;
  roster: IFlow[];
  assigningKey?: string;
  assignFailedKey?: string;
  assignFailure?: string;
  onSelect: (team: IAgentTeamSummary, key: string) => void;
  onOpenCanvas: (team: IAgentTeamSummary) => void;
  onAssign: (team: IAgentTeamSummary, workerIds: string[]) => void;
  onRetry: () => void;
  onCreate: () => void;
}

/* 团队入口以悬浮卡片按钮常驻左侧，点击展开/收起（不再由 hover 触发）。
   选中团队、新建、打开画布、按 Esc 或点击面板外部区域时自动收起。 */
const TeamHover = ({
  teams,
  loading,
  selectedKey,
  teamsError,
  roster,
  assigningKey,
  assignFailedKey,
  assignFailure,
  onSelect,
  onOpenCanvas,
  onAssign,
  onRetry,
  onCreate,
}: TeamHoverProps) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const asideRef = useRef<HTMLElement | null>(null);

  const selectedTeam = useMemo(
    () => teams.find((team) => teamKey(team) === selectedKey),
    [teams, selectedKey],
  );

  const handleClose = useCallback(() => setOpen(false), []);
  const handleToggle = useCallback(() => setOpen((current) => !current), []);

  const handleSelect = useCallback(
    (team: IAgentTeamSummary, key: string) => {
      onSelect(team, key);
      setOpen(false);
    },
    [onSelect],
  );

  const handleOpenCanvas = useCallback(
    (team: IAgentTeamSummary) => {
      onOpenCanvas(team);
      setOpen(false);
    },
    [onOpenCanvas],
  );

  const handleCreate = useCallback(() => {
    onCreate();
    setOpen(false);
  }, [onCreate]);

  useEffect(() => {
    if (!open) return undefined;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (asideRef.current?.contains(target)) return;
      // 成员选择下拉与卡片扇形按钮挂载在 document.body，点击它们不应关闭团队面板。
      if (target.closest('.pk-card, .nod-fan')) return;
      setOpen(false);
    };
    window.addEventListener('keydown', handleEscape);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleEscape);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [open]);

  return (
    <aside
      ref={asideRef}
      data-testid="team-hover"
      className={cn(
        'pointer-events-none absolute inset-y-0 left-0 z-30',
        open ? 'w-[296px]' : 'w-auto',
      )}
    >
      <button
        type="button"
        data-testid="team-hover-trigger"
        aria-expanded={open}
        aria-controls="team-hover-panel"
        aria-label={t('flow.agentTeam.page.teams')}
        className={cn(
          'pointer-events-auto absolute bottom-3 left-0 flex w-[204px] items-center gap-3 rounded-2xl border border-border-button bg-bg-component/95 px-3.5 py-3 text-left shadow-lg backdrop-blur-md transition-all hover:border-accent-primary/50 hover:bg-bg-accent',
          open && 'pointer-events-none opacity-0',
        )}
        onClick={handleToggle}
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-button bg-bg-base/80 text-text-primary">
          <Users className="h-4.5 w-4.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold leading-tight text-text-primary">
            {t('flow.agentTeam.page.teams')}
          </span>
          <span className="mt-1 block truncate text-xs text-text-secondary">
            {selectedTeam?.agentTitle ??
              t('flow.agentTeam.page.teamsEmpty')}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-text-secondary" />
      </button>

      {open ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-[390px] bg-gradient-to-r from-bg-base from-70% via-bg-base via-78% to-transparent"
          />
          <div
            id="team-hover-panel"
            data-testid="team-hover-panel"
            role="dialog"
            aria-label={t('flow.agentTeam.page.teams')}
            className="pointer-events-auto absolute inset-y-0 left-0 flex w-[296px] flex-col overflow-hidden rounded-2xl border border-border-button bg-bg-base shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border-button py-2.5 pl-4 pr-2.5">
              <span className="text-sm font-semibold text-text-primary">
                {t('flow.agentTeam.page.teams')}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="new-team"
                  className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-text-secondary transition-colors hover:bg-bg-accent hover:text-text-primary"
                  onClick={handleCreate}
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t('flow.agentTeam.page.newTeamCta')}
                </button>
                <button
                  type="button"
                  aria-label={t('flow.agentTeam.page.dock.collapse')}
                  className="rounded-md p-1 text-text-secondary transition-colors hover:bg-bg-accent hover:text-text-primary"
                  onClick={handleClose}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1">
              {teamsError ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 px-3 text-center">
                  <p className="text-xs text-text-secondary">
                    {t('flow.agentTeam.page.teamsError')}
                  </p>
                  <p className="break-all text-xs text-text-disabled">
                    {teamsError}
                  </p>
                  <Button variant="transparent" onClick={onRetry}>
                    {t('flow.agentTeam.page.retry')}
                  </Button>
                </div>
              ) : (
                <TeamList
                  teams={teams}
                  loading={loading}
                  selectedKey={selectedKey}
                  onSelect={handleSelect}
                  onOpenCanvas={handleOpenCanvas}
                  roster={roster}
                  onAssign={onAssign}
                  assigningKey={assigningKey}
                  assignFailedKey={assignFailedKey}
                  assignFailure={assignFailure}
                />
              )}
            </div>
          </div>
        </>
      ) : null}
    </aside>
  );
};

export default TeamHover;
