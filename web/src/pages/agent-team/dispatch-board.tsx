import { useTranslation } from 'react-i18next';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ChatMascotAvatar } from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import {
  BOARD_COLUMNS,
  groupCardsByColumn,
  ITeamBoardCard,
} from './utils/board';

interface DispatchBoardProps {
  cards: ITeamBoardCard[];
  onSelectCard?: (cardId: string) => void;
}

const DispatchBoard = ({ cards, onSelectCard }: DispatchBoardProps) => {
  const { t } = useTranslation();
  const grouped = groupCardsByColumn(cards);

  return (
    <div data-testid="dispatch-board" className="gk-kanban-grid">
      {BOARD_COLUMNS.map((column) => (
        <div key={column} className="gk-kanban-col" data-status={column}>
          <div className="gk-kanban-col-head">
            <span className="flex items-center gap-2 min-w-0">
              <span className="gk-status-dot" data-state={column} />
              <span className="truncate text-xs font-semibold text-[var(--gk-text)]">
                {t(`flow.agentTeam.page.board.${column}`)}
              </span>
            </span>
            <span
              data-testid={`dispatch-count-${column}`}
              className="gk-kanban-col-count"
            >
              {grouped[column].length}
            </span>
          </div>

          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-2 p-2">
              {grouped[column].length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--gk-border)] px-2 py-7 text-center text-[11px] text-[var(--gk-text-muted)]">
                  {t('flow.agentTeam.page.boardEmpty')}
                </div>
              ) : (
                grouped[column].map((card) => (
                  <div
                    key={card.id}
                    role={onSelectCard ? 'button' : undefined}
                    tabIndex={onSelectCard ? 0 : undefined}
                    className="gk-board-card gk-board-card--compact"
                    data-status={card.status}
                    data-clickable={String(Boolean(onSelectCard))}
                    onClick={() => onSelectCard?.(card.id)}
                    onKeyDown={(e) => {
                      if (
                        onSelectCard &&
                        (e.key === 'Enter' || e.key === ' ')
                      ) {
                        e.preventDefault();
                        onSelectCard(card.id);
                      }
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <ChatMascotAvatar
                          seed={card.workerId || card.workerName}
                          size={20}
                          thinking={card.status === 'running'}
                          animateEyes={false}
                        />
                        <span className="truncate text-xs font-semibold text-[var(--gk-text)]">
                          {card.workerName || card.workerId}
                        </span>
                      </div>
                      {card.round > 1 ? (
                        <span className="shrink-0 rounded bg-[var(--gk-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gk-text-muted)]">
                          {t('flow.agentTeam.page.roundLabel', {
                            round: card.round,
                          })}
                        </span>
                      ) : null}
                    </div>
                    <div className="line-clamp-3 text-xs leading-relaxed text-[var(--gk-text-secondary)]">
                      {card.task}
                    </div>
                    {card.status === 'failed' && card.error ? (
                      <div className="rounded-md bg-[var(--gk-error-soft)] px-2 py-1.5 text-[10.5px] leading-snug text-[var(--gk-error)]">
                        <span className="line-clamp-2 block">{card.error}</span>
                      </div>
                    ) : null}
                    {card.status === 'done' && card.result ? (
                      <div className="rounded-md bg-[var(--gk-surface)] px-2 py-1.5 text-[10.5px] leading-snug text-[var(--gk-text-muted)]">
                        <span className="line-clamp-2 block">
                          {card.result}
                        </span>
                      </div>
                    ) : null}
                    {typeof card.elapsedMs === 'number' &&
                    card.elapsedMs > 0 ? (
                      <div className="text-[10px] tabular-nums text-[var(--gk-text-muted)]">
                        耗时 {(card.elapsedMs / 1000).toFixed(1)}s
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </ScrollArea>
        </div>
      ))}
    </div>
  );
};

export default DispatchBoard;
