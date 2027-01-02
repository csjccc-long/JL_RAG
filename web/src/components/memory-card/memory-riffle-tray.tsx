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
  /** 翻阅波纹向相邻卡片扩散的幅度（0~1，默认 0.78） */
  intensity?: number;
  removeLabel?: string;
  onRemove?: (memory: HindsightMemory) => void;
  removePending?: boolean;
  onSelect?: (memory: HindsightMemory, globalIndex: number) => void;
}

const STAGE_W = 700;
const STAGE_H = 540;
const CARD_W = 246;
const CARD_H = 198;
const TAB_W = 68;
const TAB_H = 24;

/**
 * 8 档错落的文件夹顶部标签耳水平起始位置（两排 4 档错落，与参考图一致）
 * 前 4 张从左到右错开，后 4 张同样错开，整叠插入盒体时全部耳朵清晰可见。
 */
const TAB_X_POSITIONS = [14, 66, 118, 166, 20, 72, 124, 166];

/**
 * 生成带顶部圆角标签耳的文件夹卡片 SVG 路径（用于 clipPath 与外轮廓描边）
 */
function buildFolderCardPath(tabX: number): string {
  const w = CARD_W;
  const h = CARD_H;
  const th = TAB_H;
  const tw = TAB_W;
  const r = 10; // 主体圆角
  const tr = 7; // 耳朵圆角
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
 * Hairline Riffle — 1:1 复刻参考图等轴测文件夹托盘：
 * - 带左前壁拉手槽的圆角立体托盘盒（前壁真实遮挡卡片底部，后壁承托卡片背部）；
 * - 每张记忆卡为带错落顶部圆角标签耳 + 2×4 点阵序号的文件夹外形，内部完整保留现有 <MemoryCard /> 粒子星域样式；
 * - 沿着左下 → 右上等轴测纵深轴排布，悬停或 ←/→ 键翻阅时，当前卡片直立并向上拔出，
 *   前方卡片向前倾、后方卡片向后仰（700ms 弹性曲线 + 向外错落延迟），Esc 放回；
 * - 点击任意卡片查看完整记忆详情。
 */
export function MemoryRiffleTray({
  memories,
  pageSize = 8,
  intensity = 0.78,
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

  // 自适应容器宽度等比缩放 700x540 舞台，保持小屏大屏都严丝合缝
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

  // 托盘内部卡片底边起点（从最前 idx=0 左下 -> 最后 idx=count-1 右上，精确落在盒口内侧）
  const cardSlots = useMemo(() => {
    const startX = 104;
    const startY = 352;
    const spanX = 240;
    const spanY = -120; // 精确 2:1 等轴测斜率 (-0.5)
    if (count <= 1) {
      return [{ x: startX + spanX * 0.35, y: startY + spanY * 0.35 }];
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

  /**
   * 精确等轴测矩阵计算：
   * - 卡片本地 X 轴（宽）映射到等轴测右下方向：(0.894, 0.447)  [2:1 等轴测斜率]
   * - 卡片本地 Y 轴（高）直立时垂直向下：(0, 1)
   * - 向后仰（lean > 0）时，顶部向右上方（+X, -Y）偏移：即局部 Y 向量变为 (-lean*0.86, 1 - lean*0.18)
   * - 向前倾（lean < 0）时，顶部向左下方偏移
   */
  const getFolderStyle = (idx: number): CSSProperties => {
    const slot = cardSlots[idx] ?? { x: 180, y: 310 };
    // 默认参考图姿态：第 0 张略微直立，越往后越整齐向后斜靠在盒子里
    let lean = idx === 0 ? 0.04 : 0.24 + (idx / Math.max(1, count - 1)) * 0.06;
    let liftY = 0;
    let shiftAlong = 0; // 沿纵深轴 (+向后右, -向前左)
    let delayMs = 0;
    let zIndex = 40 - idx; // 前面的卡片天然遮挡后面的卡片（idx=0 在最前）

    if (pulledIndex !== null) {
      const dist = idx - pulledIndex;
      const absDist = Math.abs(dist);
      delayMs = Math.min(absDist * 32, 160);

      if (dist === 0) {
        // 当前选中卡：完全直立并向上拔出托盘
        lean = 0;
        liftY = -44;
        shiftAlong = 0;
        zIndex = 50 - idx; // 保持合理的遮挡层级，同时拔出后清晰完整露出
      } else if (dist < 0) {
        // 选中卡前面的卡片：向前倾倒让路
        const falloff = Math.exp(-0.45 * (absDist - 1)) * clampedIntensity;
        lean = -0.18 * falloff;
        shiftAlong = -16 * falloff;
        zIndex = 48 - idx;
      } else {
        // 选中卡后面的卡片：向后仰开
        const falloff = Math.exp(-0.45 * (absDist - 1)) * clampedIntensity;
        lean = 0.34 + 0.14 * falloff;
        shiftAlong = 14 * falloff;
        zIndex = 40 - idx;
      }
    }

    // 纵深轴单位向量（向后右：+0.894, -0.447）
    const tx = slot.x + shiftAlong * 0.894;
    const ty = slot.y - CARD_H + shiftAlong * -0.447 + liftY;

    // CSS matrix(a, b, c, d, tx, ty):
    // X' = a*x + c*y + tx,  Y' = b*x + d*y + ty
    // 因为 transform-origin 是 (0%, 100%)，局部 y 在 [-H, 0] 之间，所以顶部 y = -H 会偏移 (-c*H, -d*H)
    // 当 lean > 0（向后仰，顶部向右上方偏移）：c 应为负值（因为 c*(-H) > 0 => 向右！）
    const a = 0.894;
    const b = 0.447;
    const c = -lean * 0.85;
    const d = 1 - Math.abs(lean) * 0.14;

    return {
      zIndex,
      transform: `matrix(${a.toFixed(4)}, ${b.toFixed(4)}, ${c.toFixed(4)}, ${d.toFixed(4)}, ${tx.toFixed(1)}, ${ty.toFixed(1)})`,
      transitionDelay: `${delayMs}ms`,
    };
  };

  const activeItem = pulledIndex !== null ? pageItems[pulledIndex] : undefined;
  const activeGlobalIndex =
    pulledIndex !== null ? safePage * pageSize + pulledIndex : -1;

  // 托盘盒体描边色（自适应浅色/深色主题）
  const trayStroke = isDark
    ? 'rgba(148, 163, 184, 0.45)'
    : 'rgba(100, 116, 139, 0.52)';
  const trayInnerStroke = isDark
    ? 'rgba(148, 163, 184, 0.24)'
    : 'rgba(148, 163, 184, 0.36)';
  const trayWallFill = isDark
    ? 'rgba(15, 23, 42, 0.94)'
    : 'rgba(248, 250, 252, 0.96)';
  const traySideFill = isDark
    ? 'rgba(20, 29, 48, 0.94)'
    : 'rgba(241, 245, 249, 0.96)';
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
      <div ref={stageRef} className="hr-riffle__stage">
        <div
          className="hr-riffle__canvas"
          style={{
            transform: `scale(${scale.toFixed(4)})`,
          }}
        >
          {/* 1. 底层 SVG：托盘后壁、内槽边框与底部淡倒影 */}
          <svg
            className="hr-riffle__svg-back"
            viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}
            aria-hidden="true"
          >
            {/* 底部柔和倒影框线（复刻参考图底部淡灰倒影） */}
            <path
              d="M 86 426 L 316 541 Q 326 546 336 541 L 598 410"
              fill="none"
              stroke={trayReflectStroke}
              strokeWidth="1.2"
              transform="translate(0, -14)"
            />
            {/* 托盘顶口后半圈（内壁） */}
            <path
              d="M 96 348 L 358 217 Q 368 212 378 217 L 590 323"
              fill={isDark ? 'rgba(15, 23, 42, 0.55)' : 'rgba(241, 245, 249, 0.6)'}
              stroke={trayInnerStroke}
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
            {/* 托盘内壁双层倒角线 */}
            <path
              d="M 108 354 L 362 227 Q 368 224 374 227 L 578 329"
              fill="none"
              stroke={trayInnerStroke}
              strokeWidth="1"
              strokeDasharray="0"
            />
          </svg>

          {/* 2. 中间层：最多 8 张带错落圆角标签耳 + 2×4 点阵的文件夹记忆卡（内部完整保留 <MemoryCard />） */}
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
                  {/* 用文件夹外形 SVG clipPath 裁剪现有 <MemoryCard /> */}
                  <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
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

                  {/* 文件夹外轮廓发丝描边 + 标签耳 2×4 序号点阵（1:1 复刻参考图耳朵细节） */}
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
                            ? 'rgba(148, 163, 184, 0.42)'
                            : 'rgba(100, 116, 139, 0.55)'
                      }
                      strokeWidth={isPulled ? '1.8' : '1.25'}
                      strokeLinejoin="round"
                    />
                    {/* 标签耳内部 2 行 × 4 列 = 8 颗点阵，当前第 idx 颗点高亮实心 */}
                    {Array.from({ length: 8 }, (_, dotIdx) => {
                      const col = dotIdx % 4;
                      const row = Math.floor(dotIdx / 4);
                      const cx = tabX + 16 + col * 12;
                      const cy = 9 + row * 8;
                      const isDotActive = dotIdx === idx;
                      return (
                        <circle
                          key={dotIdx}
                          cx={cx}
                          cy={cy}
                          r={isDotActive ? 2.4 : 1.75}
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

          {/* 3. 前景 SVG：托盘前左壁（带胶囊凹槽拉手）+ 前右壁，真实包住并遮挡卡片底部 */}
          <svg
            className="hr-riffle__svg-front"
            viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}
            aria-hidden="true"
          >
            {/* 左前壁（带拉手面）：从左角 (88,354) 到前底角 (328,474)，高 58px */}
            <path
              d="M 88 354 Q 88 346 96 350 L 320 462 Q 328 466 328 474 L 328 520 Q 328 528 320 524 L 96 412 Q 88 408 88 400 Z"
              fill={trayWallFill}
              stroke={trayStroke}
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
            {/* 右前侧壁：从前底角 (328,474) 到右后角 (598,339)，高 58px */}
            <path
              d="M 328 474 Q 328 466 336 462 L 590 335 Q 598 331 598 339 L 598 385 Q 598 393 590 397 L 336 524 Q 328 528 328 520 Z"
              fill={traySideFill}
              stroke={trayStroke}
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
            {/* 盒口前缘内边发丝线 */}
            <path
              d="M 96 348 L 324 462 Q 328 464 332 462 L 590 333"
              fill="none"
              stroke={trayInnerStroke}
              strokeWidth="1"
            />
            {/* 左前壁居中胶囊凹槽拉手（1:1 复刻参考图左侧拉手） */}
            <g transform="translate(182, 422) skewY(26.565)">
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
