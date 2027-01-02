import { MessageType } from '@/constants/chat';
import { IMessage } from '@/interfaces/database/chat';
import { cn } from '@/lib/utils';
import { buildMessageUuidWithRole } from '@/utils/chat';
import { ArrowDown, ArrowUp, Pin, PinOff } from 'lucide-react';
import { memo, RefObject, useCallback, useEffect, useMemo, useState } from 'react';

interface ChatHistoryRailProps {
  messages: IMessage[];
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  isStreaming?: boolean;
  onJumpToMessage?: (anchorId: string) => void;
}

interface HistoryTurn {
  anchorId: string;
  index: number;
  title: string;
  isLatest: boolean;
}

function summarizeQuestion(raw: string): string {
  const cleaned = (raw || '')
    .replace(/\s+/g, ' ')
    .replace(/[#*`>]/g, '')
    .trim();
  if (!cleaned) return '（附件/语音消息）';
  return cleaned.length > 42 ? `${cleaned.slice(0, 42)}…` : cleaned;
}

/**
 * Antigravity 同款左侧历史定位栏：
 * - 默认收起为贴靠左侧边缘的极简刻度轨道（每条短横线对应一轮提问），当前视口所在提问高亮加长；
 * - 鼠标悬停或点击图钉固定时平滑展开毛玻璃提问定位卡，点击任意项平滑滚动直达该轮对话。
 */
export const ChatHistoryRail = memo(function ChatHistoryRail({
  messages,
  scrollContainerRef,
  isStreaming = false,
  onJumpToMessage,
}: ChatHistoryRailProps) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [activeAnchorId, setActiveAnchorId] = useState<string>('');

  const turns = useMemo<HistoryTurn[]>(() => {
    const userTurns: HistoryTurn[] = [];
    messages.forEach((msg) => {
      if (msg.role !== MessageType.User) return;
      userTurns.push({
        anchorId: buildMessageUuidWithRole(msg),
        index: userTurns.length + 1,
        title: summarizeQuestion(msg.content),
        isLatest: false,
      });
    });
    if (userTurns.length > 0) {
      userTurns[userTurns.length - 1].isLatest = true;
    }
    return userTurns;
  }, [messages]);

  // 监听滚动容器，实时计算当前视口中最接近顶部的提问节点
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || turns.length === 0) return;

    let rafId = 0;
    const syncActive = () => {
      rafId = 0;
      const containerRect = container.getBoundingClientRect();
      const thresholdY = containerRect.top + Math.min(160, containerRect.height * 0.28);

      let currentId = turns[0].anchorId;
      for (const turn of turns) {
        const el = container.querySelector<HTMLElement>(
          `[data-msg-anchor="${CSS.escape(turn.anchorId)}"]`,
        );
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= thresholdY) {
          currentId = turn.anchorId;
        } else {
          break;
        }
      }
      setActiveAnchorId((prev) => (prev === currentId ? prev : currentId));
    };

    const onScroll = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(syncActive);
    };

    syncActive();
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [scrollContainerRef, turns]);

  const jumpTo = useCallback(
    (anchorId: string) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const el = container.querySelector<HTMLElement>(
        `[data-msg-anchor="${CSS.escape(anchorId)}"]`,
      );
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setActiveAnchorId(anchorId);
        onJumpToMessage?.(anchorId);
      }
    },
    [scrollContainerRef, onJumpToMessage],
  );

  const scrollToEdge = useCallback(
    (edge: 'top' | 'bottom') => {
      const container = scrollContainerRef.current;
      if (!container) return;
      container.scrollTo({
        top: edge === 'top' ? 0 : container.scrollHeight,
        behavior: 'smooth',
      });
    },
    [scrollContainerRef],
  );

  if (turns.length === 0) return null;

  const isExpanded = hovered || pinned;

  return (
    <aside
      aria-label="历史对话定位栏"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={cn(
        'pointer-events-auto absolute left-2.5 top-1/2 z-20 hidden -translate-y-1/2 sm:flex flex-col items-start transition-all duration-200',
      )}
    >
      {/* 收起态：Antigravity 极简刻度轨道 */}
      <div
        className={cn(
          'flex flex-col items-start gap-2 rounded-full px-1.5 py-2.5 transition-all duration-200',
          isExpanded
            ? 'pointer-events-none opacity-0 scale-95'
            : 'opacity-80 hover:opacity-100',
        )}
      >
        {turns.map((turn) => {
          const isActive = turn.anchorId === activeAnchorId;
          return (
            <button
              key={turn.anchorId}
              type="button"
              title={`#${turn.index} ${turn.title}`}
              onClick={() => jumpTo(turn.anchorId)}
              className="group flex h-2.5 items-center py-1 outline-none"
            >
              <span
                className={cn(
                  'block h-[3px] rounded-full transition-all duration-200',
                  isActive
                    ? 'w-5 bg-accent-primary shadow-[0_0_8px_rgba(var(--accent-primary),0.45)]'
                    : 'w-2.5 bg-text-secondary/35 group-hover:w-4 group-hover:bg-text-primary/70',
                )}
              />
            </button>
          );
        })}
      </div>

      {/* 展开态：毛玻璃历史提问定位卡片 */}
      <div
        className={cn(
          'absolute left-0 top-1/2 -translate-y-1/2 w-[232px] origin-left rounded-xl border border-border-default/70 bg-bg-base/95 shadow-[0_12px_36px_-12px_rgba(0,0,0,0.22)] backdrop-blur-md transition-all duration-200',
          isExpanded
            ? 'pointer-events-auto opacity-100 scale-100 translate-x-0'
            : 'pointer-events-none opacity-0 scale-95 -translate-x-2',
        )}
      >
        <div className="flex items-center justify-between border-b border-border-default/55 px-3 py-2">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold tracking-tight text-text-primary">
            <span>历史定位</span>
            <span className="rounded-md bg-text-primary/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-medium text-text-secondary tabular-nums">
              {turns.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setPinned((p) => !p)}
            title={pinned ? '取消固定' : '固定定位栏'}
            className={cn(
              'inline-flex size-6 items-center justify-center rounded-md transition-colors',
              pinned
                ? 'bg-accent-primary/14 text-accent-primary'
                : 'text-text-secondary hover:bg-text-primary/[0.06] hover:text-text-primary',
            )}
          >
            {pinned ? (
              <PinOff className="size-3.5" />
            ) : (
              <Pin className="size-3.5" />
            )}
          </button>
        </div>

        <nav className="max-h-[320px] overflow-y-auto p-1.5 space-y-0.5 scrollbar-auto">
          {turns.map((turn) => {
            const isActive = turn.anchorId === activeAnchorId;
            return (
              <button
                key={turn.anchorId}
                type="button"
                onClick={() => jumpTo(turn.anchorId)}
                className={cn(
                  'group flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                  isActive
                    ? 'bg-accent-primary/12 text-text-primary'
                    : 'text-text-secondary hover:bg-text-primary/[0.05] hover:text-text-primary',
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 shrink-0 font-mono text-[10px] tabular-nums',
                    isActive
                      ? 'font-semibold text-accent-primary'
                      : 'text-text-secondary/65 group-hover:text-text-secondary',
                  )}
                >
                  {String(turn.index).padStart(2, '0')}
                </span>
                <span className="min-w-0 flex-1 line-clamp-2 text-[12px] leading-[1.45]">
                  {turn.title}
                </span>
                {turn.isLatest && isStreaming && (
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent-primary animate-pulse" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center justify-between border-t border-border-default/50 px-2 py-1.5 text-[11px] text-text-secondary">
          <button
            type="button"
            onClick={() => scrollToEdge('top')}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors hover:bg-text-primary/[0.06] hover:text-text-primary"
          >
            <ArrowUp className="size-3" />
            <span>顶部</span>
          </button>
          <button
            type="button"
            onClick={() => scrollToEdge('bottom')}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors hover:bg-text-primary/[0.06] hover:text-text-primary"
          >
            <ArrowDown className="size-3" />
            <span>底部</span>
          </button>
        </div>
      </div>
    </aside>
  );
});
