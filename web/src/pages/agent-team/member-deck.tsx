import { type CSSProperties, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AgentTeamProcess } from '@/interfaces/database/agent';
import { cn } from '@/lib/utils';
import { ChatMascotAvatar } from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import { teamKey } from './team-list';
import { ITeamBoardCard } from './utils/board';
import { IAgentTeamSummary } from './utils/extract-teams';
import { buildVoteAgents, type IVoteAgent, type VoteAgentStatus } from './vote-orbit';
import './member-deck.css';

const STATUS_KEY: Record<VoteAgentStatus, string> = {
  running: 'flow.agentTeam.page.workerStatus.running',
  waiting: 'flow.agentTeam.page.workerStatus.waiting',
  waitingResult: 'flow.agentTeam.page.workerStatus.waitingResult',
  done: 'flow.agentTeam.page.workerStatus.done',
  failed: 'flow.agentTeam.page.workerStatus.failed',
};

const CONSENSUS_W = 304;
const CONSENSUS_H = 420;
const CONSENSUS_CX = CONSENSUS_W / 2;
const CONSENSUS_CY = CONSENSUS_H / 2;
const CONSENSUS_RX = 94;
const CONSENSUS_RY = 152;

interface MemberDeckProps {
  team?: IAgentTeamSummary;
  cards: ITeamBoardCard[];
  running: boolean;
}

const renderAvatar = (agent: IVoteAgent, size = 36) => (
  <span className="mdeck-avatar">
    <ChatMascotAvatar seed={agent.avatarSeed} size={size} animateEyes={false} />
    <span className="mdeck-status-dot" data-status={agent.status} />
  </span>
);

const MemberDeck = ({ team, cards, running }: MemberDeckProps) => {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement | null>(null);

  const agents = team
    ? buildVoteAgents({ workers: team.workers, cards, running })
    : [];
  const process: AgentTeamProcess = team?.process ?? 'hierarchical';
  const dealKey = team ? `${teamKey(team)}:${process}` : 'none';

  // 每次选定/切换团队或协作方式时，测量每张卡片到左下角「团队」按钮的真实偏移，
  // 让发牌动画准确从团队卡片中心飞出并落入目标阵型位置。
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || agents.length === 0) return;
    const trigger = document.querySelector<HTMLElement>(
      '[data-testid="team-hover-trigger"]',
    );
    const triggerRect = trigger?.getBoundingClientRect();
    const cardEls = root.querySelectorAll<HTMLElement>('.mdeck-card');
    if (!triggerRect || triggerRect.width === 0 || triggerRect.height === 0) {
      return;
    }
    const originX = triggerRect.left + triggerRect.width * 0.5;
    const originY = triggerRect.top + triggerRect.height * 0.5;

    cardEls.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const dx = originX - (rect.left + rect.width * 0.5);
      const dy = originY - (rect.top + rect.height * 0.5);
      el.style.setProperty('--deal-dx', `${Math.round(dx)}px`);
      el.style.setProperty('--deal-dy', `${Math.round(dy)}px`);
    });
  }, [dealKey, agents.length]);

  if (!team || agents.length === 0) return null;

  const statusLabel = (status: VoteAgentStatus) => t(STATUS_KEY[status]);

  const renderFormation = () => {
    switch (process) {
      case 'sequential': {
        return (
          <div className="mdeck-layout--sequential" data-formation="sequential">
            {agents.map((agent, i) => {
              const indent = Math.min(i % 4, 3 - (i % 4)) * 12;
              return (
                <div
                  key={agent.workerId}
                  className="mdeck-seq-item"
                  style={{ '--seq-indent': `${indent}px` } as CSSProperties}
                >
                  <div
                    className="mdeck-card mdeck-seq-card"
                    data-testid="member-deck-card"
                    data-status={agent.status}
                    style={{ '--i': i } as CSSProperties}
                    title={agent.name}
                  >
                    {renderAvatar(agent)}
                    <div className="mdeck-body">
                      <span className="mdeck-name">{agent.name}</span>
                      <span className="mdeck-sub">
                        {statusLabel(agent.status)}
                      </span>
                    </div>
                    <span className="mdeck-badge mdeck-badge--accent">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                  </div>
                  {i < agents.length - 1 ? (
                    <div className="mdeck-seq-arrow" aria-hidden="true">
                      <span className="mdeck-seq-arrow-line" />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        );
      }

      case 'hierarchical': {
        const [lead, ...rest] = agents;
        return (
          <div
            className="mdeck-layout--hierarchical"
            data-formation="hierarchical"
          >
            <div
              className="mdeck-card mdeck-hier-lead"
              data-testid="member-deck-card"
              data-status={lead.status}
              style={{ '--i': 0 } as CSSProperties}
              title={lead.name}
            >
              {renderAvatar(lead, 38)}
              <div className="mdeck-body">
                <span className="mdeck-name">{lead.name}</span>
                <span className="mdeck-sub">{statusLabel(lead.status)}</span>
              </div>
              <span className="mdeck-badge mdeck-badge--accent">主管</span>
            </div>
            {rest.length > 0 ? (
              <div className="mdeck-hier-children">
                {rest.map((agent, idx) => (
                  <div key={agent.workerId} className="mdeck-hier-branch">
                    <div
                      className="mdeck-card"
                      data-testid="member-deck-card"
                      data-status={agent.status}
                      style={{ '--i': idx + 1 } as CSSProperties}
                      title={agent.name}
                    >
                      {renderAvatar(agent, 34)}
                      <div className="mdeck-body">
                        <span className="mdeck-name">{agent.name}</span>
                        <span className="mdeck-sub">
                          {statusLabel(agent.status)}
                        </span>
                      </div>
                      <span className="mdeck-badge">执行</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        );
      }

      case 'parallel': {
        return (
          <div className="mdeck-layout--parallel" data-formation="parallel">
            {agents.map((agent, i) => (
              <div
                key={agent.workerId}
                className="mdeck-card mdeck-par-card"
                data-testid="member-deck-card"
                data-status={agent.status}
                style={{ '--i': i } as CSSProperties}
                title={agent.name}
              >
                <div className="mdeck-par-top">
                  {renderAvatar(agent, 34)}
                  <span className="mdeck-badge">L{i + 1}</span>
                </div>
                <div className="mdeck-body w-full">
                  <span className="mdeck-name">{agent.name}</span>
                  <span className="mdeck-sub">{statusLabel(agent.status)}</span>
                </div>
              </div>
            ))}
          </div>
        );
      }

      case 'vote': {
        const count = agents.length;
        return (
          <div className="mdeck-layout--vote" data-formation="vote">
            {agents.map((agent, i) => {
              const u = count > 1 ? i / (count - 1) : 0.5;
              const arcX = Math.round(Math.sin(u * Math.PI) * 22);
              const tilt = ((u - 0.5) * 10).toFixed(1);
              return (
                <div
                  key={agent.workerId}
                  className="mdeck-card mdeck-vote-card"
                  data-testid="member-deck-card"
                  data-status={agent.status}
                  style={
                    {
                      '--i': i,
                      '--card-transform': `translateX(${arcX}px) rotate(${tilt}deg)`,
                    } as CSSProperties
                  }
                  title={agent.name}
                >
                  {renderAvatar(agent)}
                  <div className="mdeck-body">
                    <span className="mdeck-name">{agent.name}</span>
                    <span className="mdeck-sub">
                      {statusLabel(agent.status)}
                    </span>
                  </div>
                  <span className="mdeck-badge mdeck-badge--accent">
                    票 {i + 1}
                  </span>
                </div>
              );
            })}
          </div>
        );
      }

      case 'debate': {
        return (
          <div className="mdeck-layout--debate" data-formation="debate">
            <div className="mdeck-debate-axis" aria-hidden="true">
              <span className="mdeck-debate-vs">VS</span>
            </div>
            {agents.map((agent, i) => {
              const isPro = i % 2 === 0;
              return (
                <div
                  key={agent.workerId}
                  className={cn(
                    'mdeck-debate-row',
                    isPro
                      ? 'mdeck-debate-row--left'
                      : 'mdeck-debate-row--right',
                  )}
                >
                  <div
                    className="mdeck-card mdeck-debate-card"
                    data-testid="member-deck-card"
                    data-status={agent.status}
                    style={{ '--i': i } as CSSProperties}
                    title={agent.name}
                  >
                    {renderAvatar(agent, 34)}
                    <div className="mdeck-body">
                      <span className="mdeck-name">{agent.name}</span>
                      <span className="mdeck-sub">
                        {statusLabel(agent.status)}
                      </span>
                    </div>
                    <span
                      className={cn(
                        'mdeck-badge',
                        isPro ? 'mdeck-badge--accent' : 'mdeck-badge--warm',
                      )}
                    >
                      {isPro ? '正方' : '反方'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        );
      }

      case 'consensus': {
        const count = agents.length;
        const points = agents.map((_, i) => {
          const angle = -Math.PI / 2 + (i * Math.PI * 2) / count;
          return {
            x: CONSENSUS_CX + Math.cos(angle) * CONSENSUS_RX,
            y: CONSENSUS_CY + Math.sin(angle) * CONSENSUS_RY,
          };
        });
        return (
          <div className="mdeck-layout--consensus" data-formation="consensus">
            <svg
              className="mdeck-cons-svg"
              viewBox={`0 0 ${CONSENSUS_W} ${CONSENSUS_H}`}
              fill="none"
              aria-hidden="true"
            >
              <ellipse
                cx={CONSENSUS_CX}
                cy={CONSENSUS_CY}
                rx={CONSENSUS_RX}
                ry={CONSENSUS_RY}
                stroke="currentColor"
                strokeOpacity={0.14}
                strokeDasharray="4 5"
                className="text-text-secondary"
              />
              {points.map((pt, i) => (
                <line
                  key={agents[i].workerId}
                  x1={pt.x}
                  y1={pt.y}
                  x2={CONSENSUS_CX}
                  y2={CONSENSUS_CY}
                  stroke="currentColor"
                  strokeOpacity={0.28}
                  strokeWidth={1.2}
                  strokeDasharray="3 4"
                  className="text-accent-primary"
                />
              ))}
            </svg>
            <div className="mdeck-cons-core" aria-hidden="true">
              {t('flow.agentTeam.process.consensus.label')}
            </div>
            {agents.map((agent, i) => (
              <div
                key={agent.workerId}
                className="mdeck-cons-slot"
                style={
                  {
                    '--cx': `${points[i].x}px`,
                    '--cy': `${points[i].y}px`,
                  } as CSSProperties
                }
              >
                <div
                  className="mdeck-card mdeck-cons-card"
                  data-testid="member-deck-card"
                  data-status={agent.status}
                  style={{ '--i': i } as CSSProperties}
                  title={agent.name}
                >
                  {renderAvatar(agent, 34)}
                  <div className="mdeck-body">
                    <span className="mdeck-name">{agent.name}</span>
                    <span className="mdeck-sub">
                      {statusLabel(agent.status)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        );
      }
    }
  };

  return (
    <div
      ref={rootRef}
      key={dealKey}
      data-testid="member-deck"
      data-process={process}
      className="mdeck"
      aria-label={t(`flow.agentTeam.process.${process}.label`)}
    >
      <div className="mdeck-scroll">
        <div className="mdeck-head">
          <span className="mdeck-head-dot" aria-hidden="true" />
          <span>{t(`flow.agentTeam.process.${process}.label`)}</span>
          <span className="opacity-60">· {agents.length}</span>
        </div>
        {renderFormation()}
      </div>
    </div>
  );
};

export default MemberDeck;
