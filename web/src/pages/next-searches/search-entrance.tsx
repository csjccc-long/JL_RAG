import { useEffect, useMemo, useRef, useState } from 'react';
import './search-entrance.css';

/**
 * RAG 搜索界面入场动效 + 3D 参差方柱交互背景：
 * 1. 搜索内容区（不遮挡顶部导航栏与页面按钮）铺满莫兰迪冷暖交替的正方形格子，
 *    正中为纯色偏旁「扌」，其余格子为去掉「扌」的镂空汉字部件；
 * 2. 整体网格先向左偏移 1 格（中心偏旁「扌」静止不动），伴随向左惯性晃动，
 *    右侧「叟」滑入与「扌」合成为「搜」；
 * 3. 再整体向右偏移至 +1 格（中心偏旁仍不动）并伴随向右惯性晃动，
 *    左侧「戈」滑入与「扌」合成为「找」；
 * 4. 镜头推近下压呈现 3D 贴地镜头，并保持贴地视角直至动画结束；
 * 5. 全部格子翻面成双色圆形，内容变为完整汉字，按离中心距离的奇偶分环
 *    绕中心顺时针/逆时针公转，同时圆形先放大（严格不重叠）再缩回原尺寸；
 * 6. 各环反转并同时翻面恢复成斜 45° 正方形网格；
 * 7. 最终各正方形格子沿 Z 轴升起为参差不齐的 3D 立体方柱矩阵作为页面常驻背景，
 *    鼠标悬停移动时触发范围性凹陷（越靠近光标凹陷越深），平滑回弹。
 */

export const RADICAL_CHAR = '扌';

export interface GlyphPair {
  part: string;
  full: string;
}

export const GLYPH_PAIRS: readonly GlyphPair[] = [
  { part: '叟', full: '搜' }, // 第 1 次左移合成：搜（初始位于中心右侧 1 格）
  { part: '戈', full: '找' }, // 第 2 次右移合成：找（初始位于中心左侧 1 格）
  { part: '是', full: '提' },
  { part: '合', full: '拾' },
  { part: '石', full: '拓' },
  { part: '屈', full: '掘' },
  { part: '甫', full: '捕' },
  { part: '安', full: '按' },
  { part: '广', full: '扩' },
  { part: '并', full: '拼' },
  { part: '支', full: '技' },
  { part: '斤', full: '折' },
  { part: '旦', full: '担' },
  { part: '巨', full: '拒' },
  { part: '居', full: '据' },
  { part: '屋', full: '握' },
  { part: '兆', full: '挑' },
  { part: '足', full: '捉' },
  { part: '白', full: '拍' },
  { part: '立', full: '拉' },
  { part: '由', full: '抽' },
  { part: '召', full: '招' },
  { part: '包', full: '抱' },
  { part: '申', full: '伸' },
  { part: '寺', full: '持' },
  { part: '昔', full: '措' },
  { part: '共', full: '拱' },
  { part: '京', full: '掠' },
];

// 同心圆环绕中心反向旋转时的严格无重合约束：
// 相邻圆环径向间距 = 1.0 * cellSize；最内圈(ring=1, 8个圆)弦距 = 2*sin(π/8) ≈ 0.765 * cellSize。
// 取基础直径 0.60 * cellSize、放大峰值 1.20 → 峰值直径 0.72 * cellSize < 0.765 < 1.0，
// 无论同环相邻还是相邻反向旋转环之间都绝不重合。
export const CIRCLE_BASE_RATIO = 0.6;
export const CIRCLE_PEAK_SCALE = 1.2;

// 3D 参差方柱高度范围与鼠标范围凹陷参数
export const MIN_PILLAR_HEIGHT = 22;
export const MAX_PILLAR_HEIGHT = 114;
export const PILLAR_WALL_UNIT = 120;
export const PILLAR_COVER_BOOST = 480;
export const MIN_DEPRESSED_HEIGHT = 6;
export const MAX_HOVER_PRESS = 86;
export const HOVER_RADIUS_CELLS = 2.35;

export const VISIBLE_COLS = 7;
export const VISIBLE_ROWS = 5;
const EXTRA_COLS = 3;
const EXTRA_ROWS = 3;
export const GRID_COLS = VISIBLE_COLS + EXTRA_COLS * 2; // 13
export const GRID_ROWS = VISIBLE_ROWS + EXTRA_ROWS * 2; // 11
export const CENTER_ROW = Math.floor(GRID_ROWS / 2); // 5
export const CENTER_COL = Math.floor(GRID_COLS / 2); // 6

export type EntranceStage =
  | 'intro'
  | 'shift1'
  | 'shift2'
  | 'lowAngle'
  | 'flip'
  | 'reverseFlip'
  | 'terrain'
  | 'rising'
  | 'detailCover'
  | 'detailFadeOut'
  | 'done';

export type SearchEntranceMode = 'entrance' | 'detailReveal';

export interface EntranceCell {
  key: string;
  row: number;
  col: number;
  tone: 0 | 1;
  part: string;
  full: string;
  isInitialCenter: boolean;
  /** 左移(-1)再右移(+1)后相对屏幕中心的最终格子偏移 (dx, dy) */
  finalDx: number;
  finalDy: number;
  /** 翻面变圆时平滑落到同心圆环半径 ring*cell 所需的偏移增量（以 cell 为单位） */
  orbitShiftX: number;
  orbitShiftY: number;
  /** 离中心的欧氏环距离（取整），用于按奇偶分环绕中心公转 */
  finalRingDistance: number;
  /** 距离偶数顺时针 (+1)，奇数逆时针 (-1) */
  spinDirection: 1 | -1;
  /** 背景地形阶段该方柱的自然参差高度 (px) */
  baseHeight: number;
}

export interface EntranceRingGroup {
  ring: number;
  spinDirection: 1 | -1;
  cells: EntranceCell[];
}

/**
 * 为每个格子生成确定性的参差起伏高度（山脊波动 + 错落随机，模拟立体柱状地形）。
 */
export const computePillarBaseHeight = (row: number, col: number): number => {
  const wave =
    0.5 +
    0.28 * Math.sin(row * 0.95 + col * 0.65) +
    0.22 * Math.cos(row * 0.55 - col * 1.15);
  const hash = Math.sin(row * 127.1 + col * 311.7) * 43758.5453;
  const jitter = hash - Math.floor(hash);
  const t = Math.min(1, Math.max(0, wave * 0.55 + jitter * 0.45));
  return Math.round(
    MIN_PILLAR_HEIGHT + t * (MAX_PILLAR_HEIGHT - MIN_PILLAR_HEIGHT),
  );
};

/**
 * 鼠标范围性凹陷衰减函数：距离越近凹陷越深，超出半径为 0。
 */
export const computeHoverDepression = (
  distancePx: number,
  radiusPx: number,
  maxPressPx = MAX_HOVER_PRESS,
): number => {
  if (radiusPx <= 0 || distancePx >= radiusPx) return 0;
  const u = Math.max(0, distancePx / radiusPx);
  const falloff = Math.pow(Math.cos((u * Math.PI) / 2), 1.75);
  return falloff * maxPressPx;
};

export const buildSearchEntranceGrid = (): EntranceCell[] => {
  const cells: EntranceCell[] = [];
  const pool = GLYPH_PAIRS.slice(2);
  let poolIndex = 0;

  for (let row = 0; row < GRID_ROWS; row += 1) {
    for (let col = 0; col < GRID_COLS; col += 1) {
      const tone = ((row + col) % 2) as 0 | 1;
      const isInitialCenter = row === CENTER_ROW && col === CENTER_COL;

      let pair: GlyphPair;
      if (row === CENTER_ROW && col === CENTER_COL + 1) {
        pair = GLYPH_PAIRS[0]; // 叟 -> 搜（第 1 次左移进入中心）
      } else if (row === CENTER_ROW && col === CENTER_COL - 1) {
        pair = GLYPH_PAIRS[1]; // 戈 -> 找（第 2 次右移进入中心）
      } else if (isInitialCenter) {
        pair = { part: '是', full: '提' };
      } else {
        pair = pool[poolIndex % pool.length];
        poolIndex += 1;
      }

      const finalDx = col + 1 - CENTER_COL;
      const finalDy = row - CENTER_ROW;
      const euclidean = Math.hypot(finalDx, finalDy);
      const finalRingDistance = Math.round(euclidean);
      const spinDirection: 1 | -1 = finalRingDistance % 2 === 0 ? 1 : -1;

      let orbitShiftX = 0;
      let orbitShiftY = 0;
      if (euclidean > 0.0001) {
        const targetX = (finalDx / euclidean) * finalRingDistance;
        const targetY = (finalDy / euclidean) * finalRingDistance;
        orbitShiftX = targetX - finalDx;
        orbitShiftY = targetY - finalDy;
      }

      cells.push({
        key: `${row}-${col}`,
        row,
        col,
        tone,
        part: pair.part,
        full: pair.full,
        isInitialCenter,
        finalDx,
        finalDy,
        orbitShiftX,
        orbitShiftY,
        finalRingDistance,
        spinDirection,
        baseHeight: computePillarBaseHeight(row, col),
      });
    }
  }

  return cells;
};

export const groupCellsByRing = (
  cells: EntranceCell[],
): EntranceRingGroup[] => {
  const byRing = new Map<number, EntranceCell[]>();
  for (const cell of cells) {
    const list = byRing.get(cell.finalRingDistance);
    if (list) {
      list.push(cell);
    } else {
      byRing.set(cell.finalRingDistance, [cell]);
    }
  }

  return Array.from(byRing.entries())
    .sort(([a], [b]) => a - b)
    .map(([ring, ringCells]) => ({
      ring,
      spinDirection: (ring % 2 === 0 ? 1 : -1) as 1 | -1,
      cells: ringCells,
    }));
};

const computeCellSize = (container?: HTMLElement | null) => {
  if (container && container.clientWidth > 0 && container.clientHeight > 0) {
    return Math.ceil(
      Math.max(
        container.clientWidth / VISIBLE_COLS,
        container.clientHeight / VISIBLE_ROWS,
      ),
    );
  }
  if (typeof window === 'undefined') return 210;
  const vw = window.innerWidth || 1440;
  const vh = window.innerHeight || 900;
  return Math.ceil(Math.max(vw / VISIBLE_COLS, vh / VISIBLE_ROWS));
};

export interface SearchEntranceProps {
  /** 'entrance'：搜索列表页完整入场动效；'detailReveal'：具体搜索页由升起方柱回落揭幕 */
  mode?: SearchEntranceMode;
  /** 点击进入具体搜索时置为 true，所有 3D 方柱迅速升起遮挡页面完成转场 */
  rising?: boolean;
  onComplete?: () => void;
}

export default function SearchEntrance({
  mode = 'entrance',
  rising = false,
  onComplete,
}: SearchEntranceProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const cellNodesRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const [stage, setStage] = useState<EntranceStage>(() =>
    mode === 'detailReveal' ? 'detailCover' : 'intro',
  );
  const [lockedGlyph, setLockedGlyph] = useState<'搜' | '找' | null>(null);
  const [cellSize, setCellSize] = useState<number>(() => computeCellSize());

  const cells = useMemo(() => buildSearchEntranceGrid(), []);
  const ringGroups = useMemo(() => groupCellsByRing(cells), [cells]);

  useEffect(() => {
    if (rising) {
      setStage('rising');
    }
  }, [rising]);

  useEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion) {
      setStage(mode === 'detailReveal' ? 'done' : 'terrain');
      onComplete?.();
      return;
    }

    const updateSize = () => setCellSize(computeCellSize(rootRef.current));
    updateSize();
    window.addEventListener('resize', updateSize);

    if (mode === 'detailReveal') {
      // 具体搜索页：先以升起的 3D 方柱遮挡，随后波浪回落揭幕，最后淡出并彻底卸载，
      // 避免常驻 3D 图层与具体搜索页内的输入框/弹窗/抽屉发生合成闪烁或遮挡。
      const revealTimers = [
        window.setTimeout(() => setStage('terrain'), 50),
        window.setTimeout(() => setStage('detailFadeOut'), 620),
        window.setTimeout(() => {
          setStage('done');
          onComplete?.();
        }, 940),
      ];
      return () => {
        window.removeEventListener('resize', updateSize);
        revealTimers.forEach((id) => window.clearTimeout(id));
      };
    }

    const timers = [
      // 第 1 次左移：右侧「叟」向左滑入静止的「扌」
      window.setTimeout(() => setStage('shift1'), 520),
      // 锁定合成「搜」
      window.setTimeout(() => setLockedGlyph('搜'), 780),
      // 第 2 次右移：「扌」保持原地，左侧「戈」向右滑入
      window.setTimeout(() => {
        setLockedGlyph(null);
        setStage('shift2');
      }, 1300),
      // 锁定合成「找」
      window.setTimeout(() => setLockedGlyph('找'), 1580),
      // 贴地镜头推近压低（之后保持贴地视角至结束）
      window.setTimeout(() => setStage('lowAngle'), 2120),
      // 全页翻面变圆 + 分环绕中心奇偶顺逆时针公转 + 无重合放大缩小
      window.setTimeout(() => setStage('flip'), 2760),
      // 反转并同时翻面恢复成斜 45° 正方形网格
      window.setTimeout(() => setStage('reverseFlip'), 4220),
      // 升起为参差不齐的 3D 立体方柱矩阵，作为页面常驻交互背景
      window.setTimeout(() => {
        setStage('terrain');
        onComplete?.();
      }, 5260),
    ];

    return () => {
      window.removeEventListener('resize', updateSize);
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [mode, onComplete]);

  // 地形背景阶段与转场升起/回落阶段：统一用 rAF 驱动 3D 方柱高度，保证丝滑无跳变
  useEffect(() => {
    if (
      stage !== 'terrain' &&
      stage !== 'rising' &&
      stage !== 'detailCover' &&
      stage !== 'detailFadeOut'
    ) {
      return;
    }

    const pointer = { x: -9999, y: -9999, active: false };
    const centers = new Map<string, { x: number; y: number }>();
    const currentHeights = new Map<string, number>();

    const startCovered = stage === 'detailCover' || mode === 'detailReveal';
    for (const cell of cells) {
      const el = cellNodesRef.current.get(cell.key);
      let initialH = cell.baseHeight;
      if (stage === 'detailCover') {
        initialH = cell.baseHeight + PILLAR_COVER_BOOST;
      } else if (stage === 'terrain' && startCovered) {
        initialH = cell.baseHeight + PILLAR_COVER_BOOST;
      } else if (stage === 'terrain') {
        initialH = 0;
      } else if (stage === 'rising') {
        const raw = el?.style.getPropertyValue('--se-h');
        const parsed = raw ? Number.parseFloat(raw) : Number.NaN;
        initialH = Number.isFinite(parsed) ? parsed : cell.baseHeight;
      }
      currentHeights.set(cell.key, initialH);
      el?.style.setProperty('--se-h', `${initialH.toFixed(2)}px`);
      el?.style.setProperty(
        '--se-scale',
        (initialH / PILLAR_WALL_UNIT).toFixed(4),
      );
    }

    if (stage === 'detailCover' || stage === 'detailFadeOut') {
      return;
    }

    const measureCenters = () => {
      centers.clear();
      cellNodesRef.current.forEach((el, key) => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          centers.set(key, {
            x: rect.left + rect.width * 0.5,
            y: rect.top + rect.height * 0.5,
          });
        }
      });
    };

    const measureTimer1 = window.setTimeout(measureCenters, 120);
    const measureTimer2 = window.setTimeout(measureCenters, 480);
    measureCenters();

    const handlePointerMove = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
    };

    const handlePointerLeave = () => {
      pointer.active = false;
    };

    const handleResize = () => {
      window.setTimeout(measureCenters, 80);
    };

    if (stage === 'terrain') {
      window.addEventListener('pointermove', handlePointerMove, {
        passive: true,
      });
      window.addEventListener('pointerleave', handlePointerLeave);
      window.addEventListener('blur', handlePointerLeave);
      window.addEventListener('resize', handleResize);
    }

    const radiusPx = Math.max(220, cellSize * HOVER_RADIUS_CELLS);
    const riseStart = performance.now();
    let rafId = 0;

    const tick = () => {
      const elapsed = performance.now() - riseStart;
      for (const cell of cells) {
        const el = cellNodesRef.current.get(cell.key);
        if (!el) continue;

        let targetH = cell.baseHeight;
        let ease = 0.14;

        if (stage === 'rising') {
          // 从中心向外波浪式急速升起遮挡页面
          const delayMs = cell.finalRingDistance * 28;
          targetH =
            elapsed >= delayMs
              ? cell.baseHeight + PILLAR_COVER_BOOST
              : cell.baseHeight;
          ease = 0.22;
        } else if (pointer.active) {
          const center = centers.get(cell.key);
          if (center) {
            const dist = Math.hypot(pointer.x - center.x, pointer.y - center.y);
            const press = computeHoverDepression(dist, radiusPx);
            if (press > 0) {
              targetH = Math.max(MIN_DEPRESSED_HEIGHT, cell.baseHeight - press);
            }
          }
        } else if (startCovered) {
          // 详情页揭幕回落：从中心向外波浪式平稳降回背景高度
          const delayMs = cell.finalRingDistance * 26;
          targetH =
            elapsed >= delayMs
              ? cell.baseHeight
              : cell.baseHeight + PILLAR_COVER_BOOST;
          ease = 0.15;
        }

        const prev = currentHeights.get(cell.key) ?? cell.baseHeight;
        const next = prev + (targetH - prev) * ease;
        if (Math.abs(next - prev) > 0.08) {
          currentHeights.set(cell.key, next);
          el.style.setProperty('--se-h', `${next.toFixed(2)}px`);
          el.style.setProperty(
            '--se-scale',
            (next / PILLAR_WALL_UNIT).toFixed(4),
          );
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.clearTimeout(measureTimer1);
      window.clearTimeout(measureTimer2);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerleave', handlePointerLeave);
      window.removeEventListener('blur', handlePointerLeave);
      window.removeEventListener('resize', handleResize);
    };
  }, [stage, mode, cells, cellSize]);

  if (stage === 'done') return null;

  // intro: 0 → shift1(左移): -1 → shift2 及后续(右移): +1
  const shiftSteps = stage === 'intro' ? 0 : stage === 'shift1' ? -1 : 1;
  const isPostFlip =
    stage === 'flip' ||
    stage === 'reverseFlip' ||
    stage === 'terrain' ||
    stage === 'rising' ||
    stage === 'detailCover' ||
    stage === 'detailFadeOut';
  const isPillarActive =
    stage === 'terrain' ||
    stage === 'rising' ||
    stage === 'detailCover' ||
    stage === 'detailFadeOut';
  const combinedGlyph = !isPostFlip ? lockedGlyph : null;

  const isDetailMode = mode === 'detailReveal';
  const rootClassName = isDetailMode
    ? `search-entrance search-entrance--detailMode search-entrance--${stage}`
    : `search-entrance search-entrance--${stage}`;

  return (
    <div
      ref={rootRef}
      data-testid="search-entrance"
      data-stage={stage}
      data-shift={shiftSteps}
      aria-hidden="true"
      className={rootClassName}
      style={
        {
          '--se-cell': `${cellSize}px`,
          '--se-shift-steps': shiftSteps,
          '--se-circle-ratio': CIRCLE_BASE_RATIO,
          '--se-circle-peak': CIRCLE_PEAK_SCALE,
        } as React.CSSProperties
      }
    >
      <div className="search-entrance__shake">
        <div className="search-entrance__camera">
          <div className="search-entrance__grid">
            {ringGroups.map((group) => (
              <div
                key={group.ring}
                data-testid="search-entrance-ring"
                data-ring={group.ring}
                data-spin={group.spinDirection > 0 ? 'cw' : 'ccw'}
                className="search-entrance__ring"
                style={
                  {
                    '--se-ring-delay': `${group.ring * 45}ms`,
                    '--se-orbit': `${group.spinDirection * 180}deg`,
                  } as React.CSSProperties
                }
              >
                {group.cells.map((cell) => {
                  const isHiddenUnderCenter =
                    (stage === 'intro' && cell.isInitialCenter) ||
                    (lockedGlyph === '搜' &&
                      cell.row === CENTER_ROW &&
                      cell.col === CENTER_COL + 1) ||
                    (lockedGlyph === '找' &&
                      cell.row === CENTER_ROW &&
                      cell.col === CENTER_COL - 1);

                  return (
                    <div
                      key={cell.key}
                      ref={(node) => {
                        if (node) {
                          cellNodesRef.current.set(cell.key, node);
                        } else {
                          cellNodesRef.current.delete(cell.key);
                        }
                      }}
                      data-testid="search-entrance-cell"
                      data-tone={cell.tone}
                      data-ring={cell.finalRingDistance}
                      data-spin={cell.spinDirection > 0 ? 'cw' : 'ccw'}
                      className="search-entrance__cell"
                      style={
                        {
                          '--se-dx': cell.finalDx,
                          '--se-dy': cell.finalDy,
                          '--se-orbit-dx': cell.orbitShiftX,
                          '--se-orbit-dy': cell.orbitShiftY,
                          '--se-delay': `${cell.finalRingDistance * 45}ms`,
                          '--se-h': isPillarActive
                            ? `${(stage === 'detailCover' ? cell.baseHeight + PILLAR_COVER_BOOST : cell.baseHeight).toFixed(2)}px`
                            : '0px',
                          '--se-scale': isPillarActive
                            ? (
                                (stage === 'detailCover'
                                  ? cell.baseHeight + PILLAR_COVER_BOOST
                                  : cell.baseHeight) / PILLAR_WALL_UNIT
                              ).toFixed(4)
                            : 0,
                        } as React.CSSProperties
                      }
                    >
                      <div className="search-entrance__card">
                        {/* 正面：入场阶段为平面正方形棋盘格；terrain 阶段沿 Z 轴升起为 3D 参差方柱并带双侧面 */}
                        <div
                          className={`search-entrance__face search-entrance__face--front search-entrance__tone-${cell.tone}`}
                        >
                          <div className="search-entrance__wall search-entrance__wall--south" />
                          <div className="search-entrance__wall search-entrance__wall--east" />
                          <div className="search-entrance__cap">
                            {!isHiddenUnderCenter ? (
                              <span className="search-entrance__hollow">
                                {cell.part}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {/* 背面：双色圆形容器 + 实心完整汉字（先放大再缩回，严格不重合） */}
                        <div className="search-entrance__face search-entrance__face--back">
                          <div
                            className={`search-entrance__circle search-entrance__tone-${cell.tone}`}
                          >
                            <span className="search-entrance__solid">
                              {cell.full}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {/* 固定在容器正中的纯色偏旁层：网格先左移再右移时它始终不动，依次合成「搜」「找」 */}
          {!isPostFlip ? (
            <div
              data-testid="search-entrance-center-radical"
              className="search-entrance__anchor"
            >
              {combinedGlyph ? (
                <span
                  key={combinedGlyph}
                  className="search-entrance__combined"
                >
                  {combinedGlyph}
                </span>
              ) : (
                <span className="search-entrance__radical">{RADICAL_CHAR}</span>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
