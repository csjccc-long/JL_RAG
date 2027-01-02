'use client';

import { useIsDarkTheme } from '@/components/theme-provider';
import { Button } from '@/components/ui/button';
import { HindsightMemory } from '@/interfaces/database/hindsight';
import { formatTime, memoryText } from '@/utils/hindsight-util';
import { ChevronLeft, ChevronRight, Eye } from 'lucide-react';
import {
  CSSProperties,
  KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { MemoryCard } from './index';
import './memory-riffle-tray.css';

export interface MemoryRiffleTrayProps {
  memories: HindsightMemory[];
  /** 每叠托盘最多承载 8 张文件夹卡片 */
  pageSize?: number;
  /** 翻阅波纹向相邻卡片扩散的幅度（0~1，默认 0.75） */
  intensity?: number;
  removeLabel?: string;
  onRemove?: (memory: HindsightMemory) => void;
  removePending?: boolean;
  onSelect?: (memory: HindsightMemory, globalIndex: number) => void;
}

const STAGE_W = 760;
const STAGE_H = 520;
const CARD_W = 240;
const CARD_H = 186;
const TAB_W = 64;
const TAB_H = 22;

/**
 * 8 档错落的文件夹顶部标签耳水平起始位置（两排 4 档错落，与参考图一致）
 */
const TAB_X_POSITIONS = [12, 62, 112, 160, 18, 68, 118, 160];

/**
 * 生成带顶部圆角标签耳的文件夹卡片 SVG 路径
 */
function buildFolderCardPath(tabX: number): string {
  const w = CARD_W;
  const h = CARD_H;
  const th = TAB_H;
  const tw = TAB_W;
  const r = 10;
  const tr = 6.5;
  const x1 = Math.max(r + 2, Math.min(tabX, w - tw - r - 2));
  const x2 = x1 + tw;

  return [
    `M 0 ${th + r}`,
    `Q 0 ${th} ${r} ${th}`,
    `L ${x1 - tr} ${th}`,
    `Q ${x1} ${th} ${x1} ${th - tr}`,
    `L ${x1} ${tr}`,
    `Q ${x1} 0 ${x1 + tr} 0`,
    `L ${x2 - tr} 0`,
    `Q ${x2} 0 ${x2} ${tr}`,
    `L ${x2} ${th - tr}`,
    `Q ${x2} ${th} ${x2 + tr} ${th}`,
    `L ${w - r} ${th}`,
    `Q ${w} ${th} ${w} ${th + r}`,
    `L ${w} ${h - r}`,
    `Q ${w} ${h} ${w - r} ${h}`,
    `L ${r} ${h}`,
    `Q 0 ${h} 0 ${h - r}`,
    'Z',
  ].join(' ');
}

/**
 * 精确等轴测几何校验（2:1 斜率，严格匹配 SVG 盒体与卡片）：
 *
 * 托盘盒口（顶缘 4 个顶点）：
 * - 左角 L = (82, 338)
 * - 前角 F = (322, 458)   [L -> F: dx = +240, dy = +120, 斜率 +0.5]
 * - 右角 R = (622, 308)   [F -> R: dx = +300, dy = -150, 斜率 -0.5]
 * - 后角 B = (382, 188)   [L -> B: dx = +300, dy = -150, 斜率 -0.5]
 *
 * 盒壁高度 H_WALL = 54px（实色不透明前壁，包住卡片底缘）：
 * - 左底角 L_bot = (82, 392)
 * - 前底角 F_bot = (322, 512)
 * - 右底角 R_bot = (622, 362)
 *
 * 卡片底边（宽 240 * 0.894 = 214.6px, dy = +107.3px）：
 * - 左右内边距各留 ~12px：从 L 向内偏 (+14, +14) => startX = 96, startY = 352
 *   此时 idx=0 底边：(96, 352) -> (310.6, 459.3)，底缘完美沉入盒口内侧且高于盒底 (512) 52px！
 * - 沿纵深轴 (dx=+232, dy=-116) 均匀排布 8 张卡：
 *   idx=last 底边：(328, 236) -> (542.6, 343.3)，完全落在盒口右后角 (622, 308) 内侧！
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
  const uid = useId().replace(/:/g, '');
  const isDark = useIsDarkTheme();
  const stageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [page, setPage] = useState(0);
  const [pulledIndex, setPulledIndex] = useState<number | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setScale(Math.min(1, w / STAGE_W));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
  const clampedIntensity = Math.max(0.25, Math.min(1, intensity));

  const cardSlots = useMemo(() => {
    const startX = 96;
    const startY = 352;
    const spanX = 232;
    const spanY = -116; // 精确 2:1 等轴测纵深轴
    if (count <= 1) {
      return [{ x: startX + spanX * 0.25, y: startY + spanY * 0.25 }];
    }
    return Array.from({ length: count }, (_, i) => {
      const t = i / (count - 1);
      return {
        x: startX + spanX * t,
        y: startY + spanY * t,
      };
    });
  }, [count]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (count === 0) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
        event.preventDefault();
        setPulledIndex((prev) =>
          prev === null ? 0 : Math.min(count - 1, prev + 1),
        );
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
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

  const getFolderStyle = (idx: number): CSSProperties => {
    const slot = cardSlots[idx] ?? { x: 154, y: 323 };
    // 参考图静息态：最前卡直立，后面卡片整齐向后斜靠在盒子里
    let lean = idx === 0 ? 0.02 : 0.22 + (idx / Math.max(1, count - 1)) * 0.06;
    let liftY = 0;
    let shiftAlong = 0;
    let delayMs = 0;
    let zIndex = 40 - idx;

    if (pulledIndex !== null) {
      const dist = idx - pulledIndex;
      const absDist = Math.abs(dist);
      delayMs = Math.min(absDist * 30, 150);

      if (dist === 0) {
        lean = 0;
        liftY = -42;
        shiftAlong = 0;
        zIndex = 50 - idx;
      } else if (dist < 0) {
        const falloff = Math.exp(-0.45 * (absDist - 1)) * clampedIntensity;
        lean = -0.14 * falloff;
        shiftAlong = -12 * falloff;
        zIndex = 48 - idx;
      } else {
        const falloff = Math.exp(-0.45 * (absDist - 1)) * clampedIntensity;
        lean = 0.3 + 0.12 * falloff;
        shiftAlong = 10 * falloff;
        zIndex = 40 - idx;
      }
    }

    const tx = slot.x + shiftAlong * 0.894;
    const ty = slot.y - CARD_H + shiftAlong * -0.447 + liftY;

    const a = 0.894;
    const b = 0.447;
    const c = -lean * 0.82;
    const d = 1 - Math.abs(lean) * 0.12;

    return {
      zIndex,
      transform: `matrix(${a.toFixed(4)}, ${b.toFixed(4)}, ${c.toFixed(4)}, ${d.toFixed(4)}, ${tx.toFixed(1)}, ${ty.toFixed(1)})`,
      transitionDelay: `${delayMs}ms`,
    };
  };

  const activeItem = pulledIndex !== null ? pageItems[pulledIndex] : undefined;
  const activeGlobalIndex =
    pulledIndex !== null ? safePage * pageSize + pulledIndex : -1;

  // 实色不透明托盘盒壁（彻底包住卡片下缘，杜绝穿帮）
  const trayStroke = isDark
    ? 'rgba(148, 163, 184, 0.48)'
    : 'rgba(100, 116, 139, 0.55)';
  const trayInnerStroke = isDark
    ? 'rgba(148, 163, 184, 0.24)'
    : 'rgba(148, 163, 184, 0.38)';
  const trayWallFill = isDark ? '#111622' : '#ffffff';
  const traySideFill = isDark ? '#161d2c' : '#f8fafc';
  const trayInsideFill = isDark ? '#0c1018' : '#f1f5f9';
  const trayReflectStroke = isDark
    ? 'rgba(148, 163, 184, 0.12)'
    : 'rgba(148, 163, 184, 0.18)';

  return (
    <div
      className="hr-riffle"
      role="group"
      tabIndex={0}
      aria-label="A tray of isometric folder memory cards. Hover or use the arrow keys to pull a card; Escape puts it back."
      onKeyDown={handleKeyDown}
      onMouseLeave={() => setPulledIndex(null)}
    >
      <div
        ref={stageRef}
        className="hr-riffle__stage"
        style={{ height: `${Math.round(STAGE_H * scale) + 20}px` }}
      >
        <div
          className="hr-riffle__canvas"
          style={{ transform: `scale(${scale.toFixed(4)})` }}
        >
          {/* 1. 底层 SVG：托盘内腔底面、后壁边框与底部淡倒影 */}
          <svg
            className="hr-riffle__svg-back"
            viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}
            aria-hidden="true"
          >
            {/* 底部淡倒影轮廓 */}
            <path
              d="M 82 406 L 314 522 Q 322 526 330 522 L 622 376"
              fill="none"
              stroke={trayReflectStroke}
              strokeWidth="1.2"
            />
            {/* 盒口完整内腔底面（L -> B -> R -> F） */}
            <path
              d="M 82 338 L 374 192 Q 382 188 390 192 L 622 308 L 322 458 Z"
              fill={trayInsideFill}
              stroke={trayInnerStroke}
              strokeWidth="1.25"
              strokeLinejoin="round"
            />
            {/* 盒口内倒角双线 */}
            <path
              d="M 94 342 L 378 200 Q 382 198 386 200 L 610 312"
              fill="none"
              stroke={trayInnerStroke}
              strokeWidth="1"
            />
          </svg>

          {/* 2. 中间层：最多 8 张带错落圆角标签耳 + 2×4 点阵的文件夹记忆卡 */}
          {pageItems.map((memory, idx) => {
            const globalIdx = safePage * pageSize + idx;
            const isPulled = pulledIndex === idx;
            const tabX = TAB_X_POSITIONS[idx % TAB_X_POSITIONS.length];
            const folderPath = buildFolderCardPath(tabX);
            const clipId = `hr-clip-${uid}-${idx}`;

            return (
              <div
                key={memory.id}
                className="hr-riffle__folder"
                data-pulled={isPulled ? 'true' : 'false'}
                style={getFolderStyle(idx)}
                onMouseEnter={() => setPulledIndex(idx)}
                onClick={() => onSelect?.(memory, globalIdx)}
              >
                <div className="hr-riffle__folder-body">
                  <svg
                    width="0"
                    height="0"
                    style={{ position: 'absolute' }}
                    aria-hidden="true"
                  >
                    <defs>
                      <clipPath id={clipId}>
                        <path d={folderPath} />
                      </clipPath>
                    </defs>
                  </svg>

                  <div
                    className="hr-riffle__folder-clip"
                    style={{ clipPath: `url(#${clipId})` }}
                  >
                    <MemoryCard
                      heading={`记忆${String(globalIdx + 1).padStart(2, '0')}`}
                      title={memoryText(memory) || '-'}
                      meta={String(
                        formatTime(memory.mentioned_at || memory.created_at) ||
                          '',
                      )}
                      badge={String(memory.type || 'memory').toUpperCase()}
                      removeLabel={removeLabel}
                      onRemove={onRemove ? () => onRemove(memory) : undefined}
                      removePending={removePending}
                    />
                  </div>

                  {/* 文件夹外轮廓描边 + 标签耳 2×4 点阵 */}
                  <svg
                    className="hr-riffle__folder-outline"
                    viewBox={`0 0 ${CARD_W} ${CARD_H}`}
                    aria-hidden="true"
                  >
                    <path
                      d={folderPath}
                      fill="none"
                      stroke={
                        isPulled
                          ? 'rgb(var(--accent-primary))'
                          : isDark
                            ? 'rgba(148, 163, 184, 0.44)'
                            : 'rgba(100, 116, 139, 0.56)'
                      }
                      strokeWidth={isPulled ? '1.8' : '1.25'}
                      strokeLinejoin="round"
                    />
                    {Array.from({ length: 8 }, (_, dotIdx) => {
                      const col = dotIdx % 4;
                      const row = Math.floor(dotIdx / 4);
                      const cx = tabX + 14 + col * 11.5;
                      const cy = 8.5 + row * 7.5;
                      const isDotActive = dotIdx === idx;
                      return (
                        <circle
                          key={dotIdx}
                          cx={cx}
                          cy={cy}
                          r={isDotActive ? 2.3 : 1.65}
                          fill={
                            isDotActive
                              ? isPulled
                                ? 'rgb(var(--accent-primary))'
                                : 'rgba(248, 250, 252, 0.95)'
                              : 'rgba(148, 163, 184, 0.42)'
                          }
                        />
                      );
                    })}
                  </svg>
                </div>
              </div>
            );
          })}

          {/* 3. 前景 SVG：实色左前壁（带胶囊凹槽拉手）+ 实色右前壁，完整包住全部 8 张卡片底缘 */}
          <svg
            className="hr-riffle__svg-front"
            viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}
            aria-hidden="true"
          >
            {/* 左前壁：L(82,338) -> F(322,458) -> F_bot(322,512) -> L_bot(82,392) */}
            <path
              d="M 82 344 Q 82 336 90 340 L 314 452 Q 322 456 322 464 L 322 504 Q 322 512 314 508 L 90 396 Q 82 392 82 384 Z"
              fill={trayWallFill}
              stroke={trayStroke}
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
            {/* 右前壁：F(322,458) -> R(622,308) -> R_bot(622,362) -> F_bot(322,512) */}
            <path
              d="M 322 464 Q 322 456 330 452 L 614 310 Q 622 306 622 314 L 622 354 Q 622 362 614 366 L 330 508 Q 322 512 322 504 Z"
              fill={traySideFill}
              stroke={trayStroke}
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
            {/* 盒口前缘内边高光线 */}
            <path
              d="M 90 338 L 318 452 Q 322 454 326 452 L 614 308"
              fill="none"
              stroke={trayInnerStroke}
              strokeWidth="1"
            />
            {/* 左前壁居中胶囊凹槽拉手 */}
            <g transform="translate(174, 410) skewY(26.565)">
              <rect
                x="0"
                y="0"
                width="54"
                height="16"
                rx="8"
                fill="none"
                stroke={trayStroke}
                strokeWidth="1.25"
              />
              <rect
                x="4"
                y="3.5"
                width="46"
                height="9"
                rx="4.5"
                fill="none"
                stroke={trayInnerStroke}
                strokeWidth="1"
              />
            </g>
          </svg>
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
              悬停或按 ← / → 键翻阅文件夹记忆托盘，点击拉起卡片查看完整详情，按 Esc 放回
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
