import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GhostKeycap } from './ghost-keycap';
import { GhostKeycapStage } from './ghost-keycap-stage';
import { consumeSearchClothHandedOff } from './search-ghost-bridge';
import './search-entrance.css';

/**
 * RAG 搜索界面入场动效 + 常驻人体工学键帽交互背景：
 * 1. cloth：将当前页面视作一块柔软布料从四周褶皱收拢至正中心，凝结成幽灵键帽
 *    （亮模式白色 GHOST / 暗模式黑色 SHADOW）；
 * 2. typing：中心幽灵键帽依次按动 6 次，头顶逐字打出搜索拼音「s o u s u o」，
 *    同时周边按人体盲打指法习惯（基准行 F/J 食指 → 中指 → 无名指 → 小指与外围）
 *    涌现颜色相交的其他键帽；
 * 3. keyboard：颜色相交的键帽加速铺满整个屏幕；
 * 4. terrain：键帽矩阵退居为柔和常驻交互背景（鼠标滑过触发范围性键帽按压回弹）；
 * 5. rising / detailReveal：点击进入具体搜索页时流畅过渡并在详情页揭幕后卸载。
 */

export const SEARCH_PINYIN = 'sousuo';
export const SEARCH_PINYIN_LETTERS = SEARCH_PINYIN.split('');

export const GRID_ROWS = 9;
export const GRID_COLS = 15;
export const CENTER_ROW = Math.floor(GRID_ROWS / 2); // 4
export const CENTER_COL = Math.floor(GRID_COLS / 2); // 7

export const MAX_KEY_PRESS = 16;
export const HOVER_RADIUS_PX = 240;

export type EntranceStage =
  | 'cloth'
  | 'typing'
  | 'keyboard'
  | 'terrain'
  | 'rising'
  | 'detailCover'
  | 'detailFadeOut'
  | 'done';

export type SearchEntranceMode = 'entrance' | 'detailReveal';

export type KeyZone = 'center' | 'home' | 'index' | 'middle' | 'ring' | 'outer';

export interface KeycapCell {
  key: string;
  row: number;
  col: number;
  label: string;
  /** 相邻颜色交错的 2 种幽灵键帽交替索引 (0 = 白色 GHOST, 1 = 黑色 SHADOW) */
  tone: 0 | 1;
  /** 该位置使用的幽灵键帽外观 */
  keyVariant: 'ghost' | 'shadow';
  /** 键位所属人体工学打字波次 */
  zone: KeyZone;
  /** 涌现优先级（越小越先出现，严格贴合双手盲打习惯） */
  typingOrder: number;
  /** 相对于 typing 开始时的涌现延迟 (ms) */
  spawnDelayMs: number;
  /** 是否为正中心幽灵键帽位置 */
  isCenterGhost: boolean;
  /** 是否为 F / J 盲打定位凸点键 */
  isHomeBump: boolean;
  /** 行交错偏移（真实机械键盘 stagger，单位：倍键宽） */
  rowStagger: number;
  /** 是否与当前拼音「sousuo」相关的高亮键 */
  isPinyinKey: boolean;
}

/** 围绕中心 9x15 的标准 QWERTY + 外围延展键位标签 */
const QWERTY_MAP: readonly (readonly string[])[] = [
  ['', '', '', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', '', ''],
  ['', '`', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', ''],
  ['', 'TAB', 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']', ''],
  ['', 'CAPS', 'A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', "'", '↵', ''],
  ['', '⇧', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/', '⇧', '', ''],
  ['', 'CTRL', 'OPT', '⌘', ' ', ' ', ' ', ' ', ' ', '⌘', 'OPT', 'FN', '', '', ''],
];

const EXTRA_SYMBOLS = ['·', '○', '◇', '＋', '─', '⌘', '⌥', '⌃', '⇧'];

const FINGER_TIER_BY_LABEL: Record<string, number> = {
  // 基准行双手食指（最先搭上键盘，出现最早）
  G: 1,
  H: 1,
  F: 1,
  J: 1,
  // 基准行中指与拼音高频键
  D: 2,
  K: 2,
  S: 2,
  U: 2,
  O: 2,
  // 基准行与上行食指高频伸展
  R: 3,
  T: 3,
  Y: 3,
  E: 3,
  I: 3,
  V: 3,
  B: 3,
  N: 3,
  M: 3,
  // 无名指与下行常用键
  L: 4,
  A: 4,
  W: 4,
  X: 4,
  C: 4,
  Q: 5,
  P: 5,
  Z: 5,
  ',': 5,
  '.': 5,
  '/': 6,
  ';': 6,
  "'": 6,
};

const PINYIN_LABEL_SET = new Set(['S', 'O', 'U']);

/**
 * 确定按键的人体工学区域与出现优先级：
 * 先中心基准行（F/J/G/H）→ 左右食指/中指高频拼音区（S/O/U/D/K/E/I/R/T/Y）
 * → 无名指与下行（A/L/W/C/V/B/N/M）→ 小指、数字行与外围装饰键占满屏幕。
 */
function resolveKeycapLabel(row: number, col: number): string {
  // 将 6 行标准键盘居中映射到 9 行网格（row 2..7 对应 QWERTY 0..5）
  const kbRow = row - 1;
  if (kbRow >= 0 && kbRow < QWERTY_MAP.length) {
    const label = QWERTY_MAP[kbRow]?.[col];
    if (label && label !== ' ') return label;
    if (label === ' ') return 'SPACE';
  }
  return EXTRA_SYMBOLS[(row * 7 + col * 3) % EXTRA_SYMBOLS.length];
}

function resolveZoneAndOrder(
  row: number,
  col: number,
  label: string,
  isCenterGhost: boolean,
): { zone: KeyZone; typingOrder: number } {
  if (isCenterGhost) {
    return { zone: 'center', typingOrder: 0 };
  }

  const dx = Math.abs(col - CENTER_COL);
  const dy = Math.abs(row - CENTER_ROW);
  const dist = Math.hypot(dx * 0.88, dy * 1.12);

  if (label === 'F' || label === 'J' || label === 'G' || label === 'H') {
    return { zone: 'home', typingOrder: 1 + dist * 0.2 };
  }

  const tier = FINGER_TIER_BY_LABEL[label];
  if (tier === 2) {
    return { zone: 'index', typingOrder: 2.2 + dist * 0.35 };
  }
  if (tier === 3) {
    return { zone: 'middle', typingOrder: 3.4 + dist * 0.38 };
  }
  if (tier === 4 || tier === 5 || tier === 6) {
    return { zone: 'ring', typingOrder: 4.8 + dist * 0.42 };
  }

  return { zone: 'outer', typingOrder: 6.2 + dist * 0.72 };
}

/**
 * 构建颜色相交且符合人体大部分打字习惯的键帽矩阵。
 */
export const buildErgonomicKeycapGrid = (seed?: number): KeycapCell[] => {
  const cells: KeycapCell[] = [];
  for (let row = 0; row < GRID_ROWS; row += 1) {
    // 机械键盘真实交错偏移（stagger）
    const rowStagger =
      row === CENTER_ROW
        ? 0
        : row === CENTER_ROW - 1
          ? -0.22
          : row === CENTER_ROW + 1
            ? 0.24
            : row % 2 === 0
              ? -0.1
              : 0.14;

    for (let col = 0; col < GRID_COLS; col += 1) {
      const isCenterGhost = row === CENTER_ROW && col === CENTER_COL;
      const label = isCenterGhost ? 'GHOST' : resolveKeycapLabel(row, col);
      const isHomeBump = label === 'F' || label === 'J';
      const isPinyinKey = PINYIN_LABEL_SET.has(label);

      // 黑白两种幽灵键帽（GHOST 白色 / SHADOW 黑色）棋盘格严格交替出现
      const tone = ((row + col) % 2) as 0 | 1;
      const keyVariant: 'ghost' | 'shadow' = tone === 0 ? 'ghost' : 'shadow';

      const { zone, typingOrder } = resolveZoneAndOrder(
        row,
        col,
        label,
        isCenterGhost,
      );

      const spawnDelayMs = isCenterGhost
        ? 0
        : Math.round(Math.min(1820, Math.max(90, typingOrder * 170)));

      cells.push({
        key: `${row}-${col}`,
        row,
        col,
        label: label === 'SPACE' ? '⎵' : label,
        tone,
        keyVariant,
        zone,
        typingOrder,
        spawnDelayMs,
        isCenterGhost,
        isHomeBump,
        rowStagger,
        isPinyinKey,
      });
    }
  }

  // 为非中心背景键帽分配随机依次出现的错落延迟（Fisher-Yates 洗牌）
  const nonCenter = cells.filter((c) => !c.isCenterGhost);
  let rngState = (seed ?? 20261221) >>> 0;
  const nextRand = () => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  };
  const orderIdx = nonCenter.map((_, i) => i);
  for (let i = orderIdx.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = orderIdx[i];
    orderIdx[i] = orderIdx[j];
    orderIdx[j] = tmp;
  }
  orderIdx.forEach((slotPos, seq) => {
    // 随机依次出现：每颗间隔约 14ms，带轻微随机节奏抖动
    nonCenter[slotPos].spawnDelayMs = Math.round(80 + seq * 14 + nextRand() * 26);
  });

  return cells;
};

/**
 * 鼠标经过常驻键帽背景时的范围按压衰减函数：越近按压越深，超出半径为 0。
 */
export const computeKeycapPressDepth = (
  distancePx: number,
  radiusPx: number,
  maxPressPx = MAX_KEY_PRESS,
): number => {
  if (radiusPx <= 0 || distancePx >= radiusPx) return 0;
  const u = Math.max(0, distancePx / radiusPx);
  return Math.pow(Math.cos((u * Math.PI) / 2), 1.65) * maxPressPx;
};

function detectDarkMode(): boolean {
  if (typeof document !== 'undefined') {
    if (document.documentElement.classList.contains('dark')) return true;
    if (document.documentElement.classList.contains('light')) return false;
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function'
  ) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

export interface SearchEntranceProps {
  /** 'entrance'：搜索列表页完整入场动效；'detailReveal'：具体搜索页揭幕过渡 */
  mode?: SearchEntranceMode;
  /** 点击进入具体搜索时置为 true，键帽波浪弹升完成过渡 */
  rising?: boolean;
  /** 外部可选强制指定主题（未传时自动读取文档亮/暗模式） */
  themeMode?: 'light' | 'dark';
  onComplete?: () => void;
}

export default function SearchEntrance({
  mode = 'entrance',
  rising = false,
  themeMode,
  onComplete,
}: SearchEntranceProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const keycapNodesRef = useRef<Map<string, HTMLDivElement>>(new Map());

  // 检测是否由 RootLayout 跨页布料收缩转场交接而来
  const handoffRef = useRef<{
    skipCloth: boolean;
    theme: 'light' | 'dark' | null;
  } | null>(null);
  if (handoffRef.current === null) {
    handoffRef.current =
      mode === 'entrance'
        ? consumeSearchClothHandedOff()
        : { skipCloth: false, theme: null };
  }

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (themeMode) return themeMode === 'dark';
    if (handoffRef.current?.theme) return handoffRef.current.theme === 'dark';
    return detectDarkMode();
  });

  const [stage, setStage] = useState<EntranceStage>(() => {
    if (mode === 'detailReveal') return 'detailCover';
    return handoffRef.current?.skipCloth ? 'typing' : 'cloth';
  });

  // 中心幽灵键帽当前已按出几个拼音字母 (0..6)
  const [typedCount, setTypedCount] = useState<number>(0);
  // 当前瞬间是否处于按下回弹状态
  const [isPressing, setIsPressing] = useState<boolean>(false);

  const cells = useMemo(() => buildErgonomicKeycapGrid(), []);

  // 动态响应亮/暗主题切换（挂载时尊重外部 themeMode 与跨页交接传入的主题）
  useEffect(() => {
    if (themeMode) {
      setIsDark(themeMode === 'dark');
      return;
    }
    const syncTheme = () => setIsDark(detectDarkMode());
    if (!handoffRef.current?.theme) {
      syncTheme();
    }
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, [themeMode]);

  useEffect(() => {
    if (rising) {
      setStage('rising');
    }
  }, [rising]);

  // 主时间轴调度
  useEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion) {
      setTypedCount(SEARCH_PINYIN_LETTERS.length);
      setStage(mode === 'detailReveal' ? 'done' : 'terrain');
      onComplete?.();
      return;
    }

    const timers: number[] = [];
    const schedule = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };

    if (mode === 'detailReveal') {
      schedule(() => setStage('terrain'), 40);
      schedule(() => setStage('detailFadeOut'), 560);
      schedule(() => {
        setStage('done');
        onComplete?.();
      }, 880);
      return () => {
        timers.forEach((id) => window.clearTimeout(id));
      };
    }

    const skipCloth = Boolean(handoffRef.current?.skipCloth);
    const typingStart = skipCloth ? 60 : 880;
    const stepMs = 260;

    if (!skipCloth) {
      schedule(() => setStage('typing'), typingStart);
    }

    // 中心幽灵键帽依次按动 6 次，每次按动在头顶打出拼音「s o u s u o」
    SEARCH_PINYIN_LETTERS.forEach((_, idx) => {
      const pressAt = typingStart + 140 + idx * stepMs;
      schedule(() => {
        setIsPressing(true);
        setTypedCount(idx + 1);
      }, pressAt);
      schedule(() => {
        setIsPressing(false);
      }, pressAt + 125);
    });

    const keyboardAt =
      typingStart + 140 + SEARCH_PINYIN_LETTERS.length * stepMs + 220;
    schedule(() => setStage('keyboard'), keyboardAt);

    const terrainAt = keyboardAt + 1080;
    schedule(() => {
      setStage('terrain');
      onComplete?.();
    }, terrainAt);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [mode, onComplete]);

  // 常驻键帽背景阶段：鼠标悬停范围性按压与平滑回弹
  useEffect(() => {
    if (stage !== 'terrain') return;

    const pointer = { x: -9999, y: -9999, active: false };
    const centers = new Map<string, { x: number; y: number }>();
    const currentPress = new Map<string, number>();

    const measureCenters = () => {
      centers.clear();
      keycapNodesRef.current.forEach((el, key) => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          centers.set(key, {
            x: rect.left + rect.width * 0.5,
            y: rect.top + rect.height * 0.5,
          });
        }
      });
    };

    measureCenters();
    const measureTimer = window.setTimeout(measureCenters, 220);

    const handlePointerMove = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
    };
    const handlePointerLeave = () => {
      pointer.active = false;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerleave', handlePointerLeave);
    window.addEventListener('blur', handlePointerLeave);
    window.addEventListener('resize', measureCenters);

    let rafId = 0;
    const tick = () => {
      for (const cell of cells) {
        const el = keycapNodesRef.current.get(cell.key);
        if (!el) continue;

        let target = 0;
        if (pointer.active) {
          const center = centers.get(cell.key);
          if (center) {
            const dist = Math.hypot(pointer.x - center.x, pointer.y - center.y);
            target = computeKeycapPressDepth(dist, HOVER_RADIUS_PX);
          }
        }

        const prev = currentPress.get(cell.key) ?? 0;
        const next = prev + (target - prev) * 0.16;
        if (Math.abs(next - prev) > 0.05) {
          currentPress.set(cell.key, next);
          el.style.setProperty('--se-press', `${next.toFixed(2)}px`);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.clearTimeout(measureTimer);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerleave', handlePointerLeave);
      window.removeEventListener('blur', handlePointerLeave);
      window.removeEventListener('resize', measureCenters);
    };
  }, [stage, cells]);

  if (stage === 'done') return null;

  const variant: 'ghost' | 'shadow' = isDark ? 'shadow' : 'ghost';
  const typedText = SEARCH_PINYIN.slice(0, typedCount);
  const typingComplete = typedCount >= SEARCH_PINYIN_LETTERS.length;
  const showKeyboardField =
    stage === 'typing' ||
    stage === 'keyboard' ||
    stage === 'terrain' ||
    stage === 'rising' ||
    stage === 'detailCover' ||
    stage === 'detailFadeOut';

  const isDetailMode = mode === 'detailReveal';
  const rootClassName = [
    'search-entrance',
    `search-entrance--${variant}`,
    `search-entrance--${stage}`,
    isDetailMode ? 'search-entrance--detailMode' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={rootRef}
      data-testid="search-entrance"
      data-stage={stage}
      data-theme={variant}
      data-typed={typedText}
      aria-hidden="true"
      className={rootClassName}
    >
      {/* 实时 3D WebGL 舞台：整张 3D 布料逐顶点收缩塑形成中心幽灵键帽 + 黑白 3D 幽灵键帽交替涌现 */}
      {!isDetailMode && (
        <GhostKeycapStage
          variant={variant}
          stage={stage}
          isPressing={isPressing}
          typedCount={typedCount}
          cells={cells}
          skipCloth={Boolean(handoffRef.current?.skipCloth)}
        />
      )}

      {/* 阶段 1：布料收缩语义层（支持无 WebGL 环境降级与单元测试校验） */}
      {!isDetailMode && stage === 'cloth' && (
        <div
          data-testid="search-entrance-cloth"
          className="search-entrance__cloth-stage"
        >
          <div className="search-entrance__cloth-sheet">
            <div className="search-entrance__cloth-folds" />
            <div className="search-entrance__cloth-sheen" />
          </div>
        </div>
      )}

      {/* 阶段 2-4：符合人体大部分打字习惯涌现的颜色相交键帽海洋 */}
      {showKeyboardField && (
        <div
          data-testid="search-entrance-keyboard"
          className="search-entrance__keyboard"
        >
          {cells.map((cell) => {
            if (cell.isCenterGhost) {
              return (
                <div
                  key={cell.key}
                  data-testid="search-entrance-cell"
                  data-zone={cell.zone}
                  data-center="true"
                  className="search-entrance__keyslot search-entrance__keyslot--center-slot"
                  style={
                    {
                      '--se-row': cell.row,
                      '--se-col': cell.col,
                      '--se-stagger': cell.rowStagger,
                    } as React.CSSProperties
                  }
                />
              );
            }

            // 在 typing 阶段先让基准行和核心拼音键顺着按动节奏逐步现身；
            // 到 keyboard 阶段加速铺满整屏
            const isRevealedEarly =
              stage === 'typing' &&
              cell.spawnDelayMs <= typedCount * 260 + 200;
            const isVisible =
              stage !== 'typing' || isRevealedEarly || isDetailMode;

            return (
              <div
                key={cell.key}
                ref={(node) => {
                  if (node) {
                    keycapNodesRef.current.set(cell.key, node);
                  } else {
                    keycapNodesRef.current.delete(cell.key);
                  }
                }}
                data-testid="search-entrance-cell"
                data-zone={cell.zone}
                data-tone={cell.tone}
                data-variant={cell.keyVariant}
                data-label={cell.label}
                data-order={cell.typingOrder.toFixed(2)}
                className={[
                  'search-entrance__keyslot',
                  `search-entrance__tone-${cell.tone}`,
                  cell.isHomeBump ? 'is-home-bump' : '',
                  cell.isPinyinKey ? 'is-pinyin-key' : '',
                  isVisible ? 'is-visible' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={
                  {
                    '--se-row': cell.row,
                    '--se-col': cell.col,
                    '--se-stagger': cell.rowStagger,
                    '--se-spawn-delay': `${cell.spawnDelayMs}ms`,
                    '--se-wave-order': cell.typingOrder,
                  } as React.CSSProperties
                }
              >
                <div className="search-entrance__keycap">
                  <GhostKeycap variant={cell.keyVariant} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 主角：正中心幽灵键帽（亮模式白色 GHOST / 暗模式黑色 SHADOW）+ 头顶拼音输出 */}
      {!isDetailMode && (
        <div
          data-testid="search-entrance-ghost"
          className={`search-entrance__ghost-wrap ${isPressing ? 'is-pressing' : ''}`}
        >
          {/* 头顶拼音显示气泡：紧贴键帽顶缘上方，只显示拼音，不显示中文 */}
          <div
            data-testid="search-entrance-pinyin"
            className={`search-entrance__pinyin ${typedCount > 0 ? 'has-text' : ''} ${typingComplete ? 'is-complete' : ''}`}
          >
            <div className="search-entrance__pinyin-row">
              {SEARCH_PINYIN_LETTERS.slice(0, typedCount).map((ch, idx) => (
                <span key={`${ch}-${idx}`} className="search-entrance__pinyin-char">
                  {ch}
                </span>
              ))}
              {typedCount > 0 && !typingComplete && (
                <span className="search-entrance__pinyin-cursor" />
              )}
            </div>
          </div>

          {/* 幽灵键帽本体 + 按动光晕涟漪 */}
          <div className="search-entrance__ghost-body">
            <span
              key={`pulse-${typedCount}`}
              className={`search-entrance__ghost-ripple ${typedCount > 0 ? 'is-active' : ''}`}
            />
            <GhostKeycap variant={variant} pressed={isPressing} />
          </div>
        </div>
      )}
    </div>
  );
}
