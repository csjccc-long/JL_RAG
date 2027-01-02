'use client';

import { Button } from '@/components/ui/button';
import { HindsightMemory } from '@/interfaces/database/hindsight';
import { formatTime, memoryText } from '@/utils/hindsight-util';
import { ChevronLeft, ChevronRight, Eye } from 'lucide-react';
import {
  CSSProperties,
  KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { MemoryCard } from './index';
import './memory-riffle-tray.css';

export interface MemoryRiffleTrayProps {
  memories: HindsightMemory[];
  /** 每叠等轴测托盘最多承载 8 张卡片（与 Hairline Riffle 一致） */
  pageSize?: number;
  /** 控制翻阅波纹向相邻卡片扩散的幅度（0~1，默认 0.75） */
  intensity?: number;
  removeLabel?: string;
  onRemove?: (memory: HindsightMemory) => void;
  removePending?: boolean;
  onSelect?: (memory: HindsightMemory, globalIndex: number) => void;
}

const TRAY_DEPTH = 360;
const CARD_HEIGHT = 204;

/**
 * Hairline Riffle — 1:1 等轴测档案托盘翻阅交互：
 * - 完整保留现有 <MemoryCard /> 粒子星域卡片样式；
 * - 最多 8 张卡片沿等轴测纵深轴插在极细发丝线（Hairline）托盘插槽中；
 * - 采用固定命中检测条带（Fixed Hit-Detection Bands），卡片抬起时绝不滑出指针导致抖动；
 * - 选中某张卡片时，该卡片沿 700ms 曲线立起并向上拔出；前方的卡片向前倾倒让路、
 *   后方的卡片向后仰开，从选中卡向外依次错落（staggered outwards）；
 * - 支持鼠标悬停 + 方向键 ←/→ 翻阅 + Enter 查看详情 + Esc 放回。
 */
export function MemoryRiffleTray({
  memories,
  pageSize = 8,
  intensity = 0.75,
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
  const clampedIntensity = Math.max(0.2, Math.min(1, intensity));

  // 计算每张卡片在托盘纵深轴（Y 轴，从后 0 到前 TRAY_DEPTH）上的插槽坐标
  const slotPositions = useMemo(() => {
    if (count <= 1) return [TRAY_DEPTH * 0.56];
    const startY = 36;
    const endY = TRAY_DEPTH - 24;
    const step = (endY - startY) / (count - 1);
    return Array.from({ length: count }, (_, i) => startY + i * step);
  }, [count]);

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

  // 计算每张卡片绕底边铰链（插槽线）的 3D 翻阅姿态
  const getHingeStyle = (idx: number): CSSProperties => {
    const slotY = slotPositions[idx] ?? TRAY_DEPTH * 0.5;
    // 卡片底边对齐 slotY（因为 transform-origin 是 50% 100%）
    const topPx = slotY - CARD_HEIGHT;

    // 静息态：所有卡片统一向后微仰插在托盘槽中（rotateX(-72deg) 使其从托盘底面斜立起来）
    if (pulledIndex === null) {
      return {
        top: `${topPx.toFixed(1)}px`,
        zIndex: idx + 1,
        transform: `translate3d(0px, 0px, 0px) rotateX(-72deg)`,
        transitionDelay: '0ms',
      };
    }

    const dist = idx - pulledIndex;
    const absDist = Math.abs(dist);
    const staggerMs = Math.min(absDist * 34, 180);

    if (dist === 0) {
      // 选中的卡片：沿 700ms 曲线完全立起并沿 Z 轴向上拔出托盘
      return {
        top: `${topPx.toFixed(1)}px`,
        zIndex: 60,
        transform: `translate3d(0px, 0px, 68px) rotateX(-88deg) scale(1.04)`,
        transitionDelay: '0ms',
      };
    }

    // 距离衰减因子：越靠近选中卡片倾倒幅度越大
    const falloff = Math.exp(-0.42 * (absDist - 1)) * clampedIntensity;

    if (dist > 0) {
      // 前方的卡片（更靠近观察者）：向前倾倒并前移让出完整视野
      const forwardLean = 32 * falloff; // 从 -72deg 倾倒向 -40deg（前倾）
      const shiftY = 26 * falloff;
      return {
        top: `${topPx.toFixed(1)}px`,
        zIndex: 10 + idx,
        transform: `translate3d(0px, ${shiftY.toFixed(1)}px, 0px) rotateX(${(-72 + forwardLean).toFixed(1)}deg)`,
        transitionDelay: `${staggerMs}ms`,
        opacity: Math.max(0.76, 1 - absDist * 0.04),
      };
    }

    // 后方的卡片（更远离观察者）：向后仰开并微向后退
    const backLean = 22 * falloff; // 从 -72deg 仰向 -94deg（后仰）
    const shiftY = -18 * falloff;
    return {
      top: `${topPx.toFixed(1)}px`,
      zIndex: 10 + idx,
      transform: `translate3d(0px, ${shiftY.toFixed(1)}px, 0px) rotateX(${(-72 - backLean).toFixed(1)}deg)`,
      transitionDelay: `${staggerMs}ms`,
      opacity: Math.max(0.74, 1 - absDist * 0.04),
    };
  };

  const activeItem = pulledIndex !== null ? pageItems[pulledIndex] : undefined;
  const activeGlobalIndex =
    pulledIndex !== null ? safePage * pageSize + pulledIndex : -1;

  // 计算固定命中条带（Fixed Hit-Detection Bands）覆盖每张卡片的插槽区间
  const hitBands = useMemo(() => {
    return slotPositions.map((y, idx) => {
      const prevY = idx === 0 ? 0 : (slotPositions[idx - 1] + y) / 2;
      const nextY =
        idx === slotPositions.length - 1
          ? TRAY_DEPTH
          : (y + slotPositions[idx + 1]) / 2;
      return {
        top: prevY,
        height: Math.max(24, nextY - prevY),
      };
    });
  }, [slotPositions]);

  return (
    <div
      className="hr-riffle"
      role="group"
      tabIndex={0}
      aria-label="A tray of isometric memory cards. Hover or use the arrow keys to pull a card; Escape puts it back."
      onKeyDown={handleKeyDown}
      onMouseLeave={() => setPulledIndex(null)}
    >
      <div className="hr-riffle__viewport">
        <div className="hr-riffle__world">
          {/* 极细发丝线等轴测托盘底座与厚度框线 */}
          <div className="hr-riffle__tray-depth" aria-hidden="true" />
          <div className="hr-riffle__tray-base" aria-hidden="true" />

          {/* 每张卡片的插槽刻度线 */}
          {slotPositions.map((y, idx) => (
            <div
              key={`slot-${idx}`}
              className="hr-riffle__slot-line"
              style={{ top: `${y.toFixed(1)}px` }}
              aria-hidden="true"
            />
          ))}

          {/* 真实 <MemoryCard /> 卡片层（完整保留现有粒子卡片样式） */}
          {pageItems.map((memory, idx) => {
            const globalIdx = safePage * pageSize + idx;
            const isPulled = pulledIndex === idx;
            return (
              <div
                key={memory.id}
                className="hr-riffle__card-hinge"
                data-pulled={isPulled ? 'true' : 'false'}
                style={getHingeStyle(idx)}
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

          {/* 固定命中检测条带（Fixed Hit-Detection Bands）：稳定响应指针与点击，绝不抖动 */}
          <div className="hr-riffle__hit-layer">
            {hitBands.map((band, idx) => {
              const memory = pageItems[idx];
              const globalIdx = safePage * pageSize + idx;
              return (
                <button
                  key={`hit-${memory?.id ?? idx}`}
                  type="button"
                  aria-label={`拉起记忆${String(globalIdx + 1).padStart(2, '0')}`}
                  className="hr-riffle__hit-band"
                  style={{
                    top: `${band.top.toFixed(1)}px`,
                    height: `${band.height.toFixed(1)}px`,
                  }}
                  onMouseEnter={() => setPulledIndex(idx)}
                  onFocus={() => setPulledIndex(idx)}
                  onClick={() => {
                    if (memory) onSelect?.(memory, globalIdx);
                  }}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* 无障碍 live-region 实时字幕 + 翻叠分页 */}
      <div className="hr-riffle__caption" aria-live="polite">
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
              悬停或按 ← / → 键翻阅等轴测记忆托盘，点击拉起卡片查看详情，按 Esc 放回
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
