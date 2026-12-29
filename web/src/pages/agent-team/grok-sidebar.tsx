import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  ExternalLink,
  Layers,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { AgentTeamProcess } from '@/interfaces/database/agent';
import { ChatMascotAvatar } from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import { PROCESS_ICONS } from './process-menu';
import { teamKey } from './team-list';
import { IAgentTeamSummary } from './utils/extract-teams';

interface GrokSidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  teams: IAgentTeamSummary[];
  loading: boolean;
  teamsError?: Error | string | null;
  selectedKey?: string;
  runningTeamKey?: string;
  onSelect: (team: IAgentTeamSummary, key: string) => void;
  onOpenCanvas: (team: IAgentTeamSummary) => void;
  onCreate: () => void;
  onRetry: () => void;
  onBackToChat: () => void;
}

const GrokSidebar = ({
  collapsed,
  onToggleCollapse,
  teams,
  loading,
  teamsError,
  selectedKey,
  runningTeamKey,
  onSelect,
  onOpenCanvas,
  onCreate,
  onRetry,
  onBackToChat,
}: GrokSidebarProps) => {
  const { t } = useTranslation();
  const [keyword, setKeyword] = useState('');
  const [processFilter, setProcessFilter] = useState<'all' | AgentTeamProcess>(
    'all',
  );

  const availableProcesses = useMemo(() => {
    const seen = new Set<AgentTeamProcess>();
    teams.forEach((team) => seen.add(team.process));
    return Array.from(seen);
  }, [teams]);

  const filteredTeams = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return teams.filter((team) => {
      if (processFilter !== 'all' && team.process !== processFilter) {
        return false;
      }
      if (!q) return true;
      const procLabel = t(
        `flow.agentTeam.process.${team.process}.label`,
      ).toLowerCase();
      return (
        team.agentTitle.toLowerCase().includes(q) ||
        team.process.toLowerCase().includes(q) ||
        procLabel.includes(q) ||
        team.workers.some((w) =>
          (w.name || w.id).toLowerCase().includes(q),
        )
      );
    });
  }, [teams, keyword, processFilter, t]);

  return (
    <aside
      data-testid="grok-sidebar"
      data-collapsed={String(collapsed)}
      className="gk-sidebar"
      aria-label={t('flow.agentTeam.page.title')}
    >
      <div className="gk-sidebar-top">
        <div className="gk-brand">
          <span className="gk-brand-badge" aria-hidden="true">
            <Layers size={15} />
          </span>
          <span className="gk-brand-title">
            {t('flow.agentTeam.page.title')}
          </span>
          <span className="gk-brand-count">{teams.length}</span>
        </div>
        <button
          type="button"
          className="gk-icon-btn"
          title="收起侧边栏"
          aria-label="收起侧边栏"
          onClick={onToggleCollapse}
        >
          <PanelLeftClose size={16} />
        </button>
      </div>

      <button
        type="button"
        data-testid="grok-new-team-btn"
        className="gk-new-team-btn"
        onClick={onCreate}
      >
        <Plus size={15} strokeWidth={2.2} />
        <span>{t('flow.agentTeam.page.newTeam')}</span>
      </button>

      <div className="gk-search-box">
        <Search size={13} className="gk-search-icon" />
        <input
          type="text"
          className="gk-search-input"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder="搜索团队、策略或成员…"
          aria-label="搜索协作团队"
        />
        {keyword ? (
          <button
            type="button"
            className="gk-search-clear"
            aria-label="清空搜索"
            onClick={() => setKeyword('')}
          >
            <X size={12} />
          </button>
        ) : null}
      </div>

      {availableProcesses.length > 1 ? (
        <div className="gk-sidebar-filters" role="group" aria-label="按策略筛选">
          <button
            type="button"
            className="gk-sidebar-filter-chip"
            data-active={String(processFilter === 'all')}
            onClick={() => setProcessFilter('all')}
          >
            全部
          </button>
          {availableProcesses.map((proc) => (
            <button
              key={proc}
              type="button"
              className="gk-sidebar-filter-chip"
              data-active={String(processFilter === proc)}
              onClick={() => setProcessFilter(proc)}
            >
              {t(`flow.agentTeam.process.${proc}.label`)}
            </button>
          ))}
        </div>
      ) : null}

      <div className="gk-sidebar-section-label">
        <span>协作团队</span>
        <span className="tabular-nums">{filteredTeams.length}</span>
      </div>

      <div className="gk-team-list" data-testid="team-list">
        {loading && teams.length === 0 ? (
          <div className="flex flex-col gap-2 px-1 py-2">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-14 animate-pulse rounded-xl bg-[var(--gk-surface)]"
              />
            ))}
          </div>
        ) : teamsError ? (
          <div className="flex flex-col items-center gap-2.5 rounded-xl border border-dashed border-[var(--gk-border-strong)] px-3 py-6 text-center">
            <p className="text-xs text-[var(--gk-error)]">
              {t('flow.agentTeam.page.teamsError')}
            </p>
            <button type="button" className="gk-pill-btn" onClick={onRetry}>
              <RefreshCw size={12} />
              <span>{t('flow.agentTeam.page.retry')}</span>
            </button>
          </div>
        ) : filteredTeams.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--gk-border-strong)] px-3 py-6 text-center">
            <p className="text-xs font-medium text-[var(--gk-text-secondary)]">
              {keyword || processFilter !== 'all'
                ? '没有匹配的协作团队'
                : t('flow.agentTeam.page.teamsEmpty')}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--gk-text-muted)]">
              {keyword || processFilter !== 'all'
                ? '试试切换筛选条件或清空关键词'
                : t('flow.agentTeam.page.teamsHint')}
            </p>
          </div>
        ) : (
          filteredTeams.map((team) => {
            const key = teamKey(team);
            const active = key === selectedKey;
            const isRunning = key === runningTeamKey;
            const Icon = PROCESS_ICONS[team.process];
            const previewWorkers = team.workers.slice(0, 3);
            const overflowCount = Math.max(0, team.workers.length - 3);

            return (
              <div
                key={key}
                role="button"
                tabIndex={0}
                data-team-key={key}
                data-active={String(active)}
                data-process={team.process}
                className="gk-team-item"
                onClick={() => onSelect(team, key)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(team, key);
                  }
                }}
              >
                <span className="gk-team-item-icon">
                  {Icon ? <Icon size={15} /> : null}
                </span>

                <span className="gk-team-item-body">
                  <span className="gk-team-item-head">
                    <span className="gk-team-item-name" title={team.agentTitle}>
                      {team.agentTitle}
                    </span>
                    {isRunning ? (
                      <span
                        className="gk-status-dot"
                        data-state="running"
                        title="协作执行中"
                      />
                    ) : null}
                  </span>

                  <span className="gk-team-item-meta">
                    <span className="gk-team-item-proc truncate">
                      {t(`flow.agentTeam.process.${team.process}.label`)}
                    </span>

                    {previewWorkers.length > 0 ? (
                      <span
                        className="gk-avatar-stack"
                        title={`${team.workers.length} 位成员`}
                      >
                        {previewWorkers.map((w) => (
                          <span key={w.id} className="gk-avatar-stack-item">
                            <ChatMascotAvatar
                              seed={w.agent_id || w.id || w.name || ''}
                              size={15}
                              animateEyes={false}
                            />
                          </span>
                        ))}
                        {overflowCount > 0 ? (
                          <span className="gk-avatar-stack-more">
                            +{overflowCount}
                          </span>
                        ) : null}
                      </span>
                    ) : (
                      <span>0 成员</span>
                    )}
                  </span>
                </span>

                <button
                  type="button"
                  className="gk-team-item-canvas"
                  title={t('flow.agentTeam.page.viewCanvas')}
                  aria-label={t('flow.agentTeam.page.viewCanvas')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenCanvas(team);
                  }}
                >
                  <ExternalLink size={13} />
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="gk-sidebar-footer">
        <button type="button" className="gk-back-btn" onClick={onBackToChat}>
          <ArrowLeft size={14} />
          <span>{t('flow.agentTeam.page.backToChat')}</span>
        </button>
        {runningTeamKey ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--gk-running)]">
            <span className="gk-status-dot" data-state="running" />
            <span>协作中</span>
          </span>
        ) : null}
      </div>
    </aside>
  );
};

export default GrokSidebar;
