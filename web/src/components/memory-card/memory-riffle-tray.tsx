'use client';

import { Button } from '@/components/ui/button';
import { HindsightMemory } from '@/interfaces/database/hindsight';
import { formatTime, memoryText } from '@/utils/hindsight-util';
import { ChevronLeft, ChevronRight, Eye } from 'lucide-react';
import { CSSProperties, KeyboardEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { MemoryCard } from './index';
import './memory-riffle-tray.css';

export interface MemoryRiffleTrayProps {
  memories: HindsightMemory[];
  /** 每叠托盘展示的卡片张数，默认 8 张（与 Hairline Riffle 一致） */
  pageSize?: number;
  removeLabel?: string;
  onRemove?: (memory: HindsightMemory) => void;
  removePending?: boolean;
  onSelect?: (memory: HindsightMemory, globalIndex: number) => void;
}

/**
 * Hairline Riffle 等轴测 3D 记忆卡片翻阅托盘：
 * - 完整保留现有 <MemoryCard /> 粒子星域卡片样式；
 * - 指针悬停或方向键 ←/→ 选中某张卡片时，该卡立起并上浮（700ms 弹性抬升曲线），
 *   前方的卡片向前倾、后方的卡片向后仰，向两侧错落散开；Esc 放回；
 * - 点击任意卡片可立即打开记忆详情弹窗。
 */
export function MemoryRiffleTray({
  memories,
  pageSize = 8,
  removeLabel,
  onRemove,
  removePending,
  onSelect,
}: MemoryRiffleTrayProps) {
  const [page, setPage] = useState(0);
  const [pulledIndex, setPulledIndex] = useState<number | null>(null);

  const totalPages = Math.max(1, Math.ceil(memories.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);

  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  const pageItems = useMemo(() => {
    const start = safePage * pageSize;
    return memories.slice(start, start + pageSize);
  }, [memories, safePage, pageSize]);

  const count = pageItems.length;

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (count === 0) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault();
        setPulledIndex((prev) =>
          prev === null ? 0 : Math.min(count - 1, prev + 1),
        );
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        setPulledIndex((prev) =>
          prev === null ? count - 1 : Math.max(0, prev - 1),
        );
      } else if (event.key === 'Escape') {
        event.preventDefault();
        setPulledIndex(null);
      } else if (event.key === 'Enter' && pulledIndex !== null) {
        event.preventDefault();
        const item = pageItems[pulledIndex];
        if (item) onSelect?.(item, safePage * pageSize + pulledIndex);
      }
    },
    [count, pulledIndex, pageItems, onSelect, safePage, pageSize],
  );

  // 计算每张卡片在等轴测 3D 托盘中的位置、倾斜与错落延迟
  const getSlotStyle = (idx: number): CSSProperties => {
    const mid = (count - 1) / 2;
    const baseStep = count <= 4 ? 118 : count <= 6 ? 88 : 66;
    const baseX = (idx - mid) * baseStep;
    const baseY = (idx - mid) * 7;
    const baseZ = -Math.abs(idx - mid) * 14;

    if (pulledIndex === null) {
      return {
        zIndex: idx + 1,
        transform: `translate3d(${baseX.toFixed(1)}px, ${baseY.toFixed(1)}px, ${baseZ.toFixed(1)}px) rotateX(16deg) rotateY(-24deg) rotateZ(-4deg)`,
        transitionDelay: '0ms',
      };
    }

    const dist = idx - pulledIndex;
    const absDist = Math.abs(dist);
    const staggerMs = Math.min(absDist * 28, 160);

    if (dist === 0) {
      // 指针选中的卡片：立起扶正并向上拉出
      return {
        zIndex: 50,
        transform: `translate3d(${baseX.toFixed(1)}px, -46px, 96px) rotateX(0deg) rotateY(0deg) rotateZ(0deg) scale(1.06)`,
        transitionDelay: '0ms',
      };
    }

    if (dist < 0) {
      // 前方的卡片：向前倾倒让路，越靠近偏转越明显
      const push = 56 + (absDist - 1) * 14;
      const tiltX = 24 + Math.max(0, 10 - absDist * 3);
      const tiltY = -30 - Math.max(0, 8 - absDist * 2);
      return {
        zIndex: 20 - absDist,
        transform: `translate3d(${(baseX - push).toFixed(1)}px, ${(baseY + 14).toFixed(1)}px, ${(baseZ - 24).toFixed(1)}px) rotateX(${tiltX}deg) rotateY(${tiltY}deg) rotateZ(-6deg) scale(0.96)`,
        transitionDelay: `${staggerMs}ms`,
        opacity: Math.max(0.68, 1 - absDist * 0.06),
      };
    }

    // 后方的卡片：向后仰开，向外错落
    const push = 62 + (absDist - 1) * 14;
    const tiltX = 8 - Math.max(0, 6 - absDist * 2);
    const tiltY = -12 + Math.max(0, 10 - absDist * 2);
    return {
      zIndex: 20 - absDist,
      transform: `translate3d(${(baseX + push).toFixed(1)}px, ${(baseY - 6).toFixed(1)}px, ${(baseZ - 32).toFixed(1)}px) rotateX(${tiltX}deg) rotateY(${tiltY}deg) rotateZ(-1deg) scale(0.96)`,
      transitionDelay: `${staggerMs}ms`,
      opacity: Math.max(0.68, 1 - absDist * 0.06),
    };
  };

  const activeItem =
    pulledIndex !== null ? pageItems[pulledIndex] : undefined;
  const activeGlobalIndex =
    pulledIndex !== null ? safePage * pageSize + pulledIndex : -1;

  return (
    <div
      className="memory-riffle"
      role="group"
      tabIndex={0}
      aria-label="等轴测 3D 记忆卡片托盘，悬停或使用方向键翻阅，点击查看详情，Esc 放回"
      onKeyDown={handleKeyDown}
      onMouseLeave={() => setPulledIndex(null)}
    >
      <div className="memory-riffle__stage">
        <div className="memory-riffle__tray-floor" aria-hidden="true" />
        <div className="memory-riffle__deck">
          {pageItems.map((memory, idx) => {
            const globalIdx = safePage * pageSize + idx;
            const isPulled = pulledIndex === idx;
            return (
              <div
                key={memory.id}
                className="memory-riffle__slot"
                data-pulled={isPulled ? 'true' : 'false'}
                style={getSlotStyle(idx)}
                onMouseEnter={() => setPulledIndex(idx)}
              >
                <MemoryCard
                  heading={`记忆${String(globalIdx + 1).padStart(2, '0')}`}
                  title={memoryText(memory) || '-'}
                  meta={String(
                    formatTime(memory.mentioned_at || memory.created_at) || '',
                  )}
                  badge={String(memory.type || 'memory').toUpperCase()}
                  removeLabel={removeLabel}
                  onRemove={onRemove ? () => onRemove(memory) : undefined}
                  removePending={removePending}
                  onClick={() => onSelect?.(memory, globalIdx)}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* 底部无障碍实时字幕 + 翻页控制 */}
      <div className="memory-riffle__caption" aria-live="polite">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {activeItem ? (
            <>
              <span className="shrink-0 rounded-md bg-accent-primary/14 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-accent-primary">
                记忆{String(activeGlobalIndex + 1).padStart(2, '0')}
              </span>
              <span className="min-w-0 truncate text-text-primary">
                {memoryText(activeItem)}
              </span>
              <button
                type="button"
                onClick={() => onSelect?.(activeItem, activeGlobalIndex)}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border-default/70 px-2 py-0.5 text-[11px] text-text-primary transition-colors hover:bg-text-primary/[0.06]"
              >
                <Eye className="size-3" />
                <span>查看详情</span>
              </button>
            </>
          ) : (
            <span>
              悬停或按 ← / → 键翻阅记忆卡片，点击任意卡片查看完整详情，按 Esc 放回
            </span>
          )}
        </div>

        {totalPages > 1 && (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              className="h-6 w-6"
              disabled={safePage === 0}
              onClick={() => {
                setPulledIndex(null);
                setPage((p) => Math.max(0, p - 1));
              }}
            >
              <ChevronLeft className="size-3.5" />
            </Button>
            <span className="font-mono text-[11px] tabular-nums">
              {safePage + 1} / {totalPages}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              className="h-6 w-6"
              disabled={safePage >= totalPages - 1}
              onClick={() => {
                setPulledIndex(null);
                setPage((p) => Math.min(totalPages - 1, p + 1));
              }}
            >
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
