import { useEffect, useRef, useState } from 'react';
import { loadKraftHandSprites, type HandSprite } from './kraft-hand-sprites';
import { consumeSearchClothHandedOff } from './search-ghost-bridge';
import './search-entrance.css';

/**
 * RAG 搜索模块入场动效（原图级牛皮纸手绘剪纸手 · 自然有机拼贴多层遮挡旋转展开）：
 * - 画布背景完全透明，不填充任何底色，纯粹依靠 6 层真实牛皮纸手绘剪纸手自然交错堆叠将整个屏幕严密遮挡；
 * - 严格还原参考图的手工拼贴质感：非均匀角间距、前后参差的径向深度、自由交错的手部倾角、
 *   相邻不重样手型、以及洗牌打乱的层内叠放顺序（彻底消除机械鱼鳞/扑克扇感）；
 * - unfolding：从最内层到最外层依次由中心向外放射展开，每层以不同速度与方向持续旋转。
 */

export type EntranceStage =
  | 'gathering'
  | 'unfolding'
  | 'fading'
  | 'done'
  // 保留兼容类型供历史组件类型检查使用
  | 'cloth'
  | 'typing'
  | 'keyboard'
  | 'terrain'
  | 'rising'
  | 'detailCover'
  | 'detailFadeOut';

export type SearchEntranceMode = 'entrance' | 'detailReveal';

export type KeyZone = 'center' | 'home' | 'index' | 'middle' | 'ring' | 'outer';

/** 保留兼容接口供历史 3D 舞台组件类型检查使用 */
export interface KeycapCell {
  key: string;
  row: number;
  col: number;
  label: string;
  tone: 0 | 1;
  keyVariant: 'ghost' | 'shadow';
  zone: KeyZone;
  typingOrder: number;
  spawnDelayMs: number;
  isCenterGhost: boolean;
  isHomeBump: boolean;
  rowStagger: number;
  isPinyinKey: boolean;
}

export interface HandRingLayerConfig {
  /** 层索引：0 为最内层（最先展开、叠在最上方），5 为最外层（最后展开） */
  layerIndex: number;
  /** 该层剪纸手数量 */
  handCount: number;
  /** 初始指尖半径占视口对角线半长的比例（负值表示指尖越过中心交错封口） */
  startRadiusRatio: number;
  /** 展开结束时指尖半径占视口对角线半长的比例（>1 = 完全移出屏幕） */
  endRadiusRatio: number;
  /** 相对于基准手掌高度的缩放倍率 */
  handScale: number;
  /** 相对展开阶段起点的分层延迟 (ms) */
  unfoldDelayMs: number;
  /** 该层从中心展开到完全移出屏幕的持续时间 (ms) */
  unfoldDurationMs: number;
  /** 旋转角速度（度/秒），正数为顺时针、负数为逆时针，每层速度各不相同 */
  rotationSpeedDegPerSec: number;
  /** 初始相位偏移角度（度） */
  initialAngleOffsetDeg: number;
  /** 该层整体涡旋倾向基准角（度） */
  swirlTiltDeg: number;
  /** 纸板立体投影模糊度 */
  shadowBlur: number;
}

export interface HandPlacement {
  /** 该手在层内的基础极角（弧度，含非均匀自然扰动） */
  baseAngleRad: number;
  /** 径向参差偏移（占对角线半长比例，让同层指尖前后错落） */
  radiusJitterRatio: number;
  /** 独立手部倾斜角（度，自由交错、避免相邻手平行成鱼鳞） */
  tiltDeg: number;
  /** 独立尺寸倍率（0.86 ~ 1.16 自然起伏） */
  scaleFactor: number;
  /** 选用的高清剪纸手贴图索引（保证相邻两只手不重复同款） */
  spriteIdx: number;
}

/** 6 层同心剪纸手配置：纯手部有机堆叠遮满全屏，从内到外分层展开，每层旋转速度严格不同 */
export const HAND_RING_LAYERS: readonly HandRingLayerConfig[] = [
  {
    layerIndex: 0,
    handCount: 11,
    startRadiusRatio: -0.09,
    endRadiusRatio: 1.32,
    handScale: 0.94,
    unfoldDelayMs: 0,
    unfoldDurationMs: 1240,
    rotationSpeedDegPerSec: 138,
    initialAngleOffsetDeg: 6,
    swirlTiltDeg: -10,
    shadowBlur: 15,
  },
  {
    layerIndex: 1,
    handCount: 14,
    startRadiusRatio: 0.08,
    endRadiusRatio: 1.38,
    handScale: 1.0,
    unfoldDelayMs: 100,
    unfoldDurationMs: 1320,
    rotationSpeedDegPerSec: -102,
    initialAngleOffsetDeg: 19,
    swirlTiltDeg: 12,
    shadowBlur: 14,
  },
  {
    layerIndex: 2,
    handCount: 18,
    startRadiusRatio: 0.25,
    endRadiusRatio: 1.44,
    handScale: 1.08,
    unfoldDelayMs: 200,
    unfoldDurationMs: 1380,
    rotationSpeedDegPerSec: 76,
    initialAngleOffsetDeg: 11,
    swirlTiltDeg: -9,
    shadowBlur: 13,
  },
  {
    layerIndex: 3,
    handCount: 22,
    startRadiusRatio: 0.43,
    endRadiusRatio: 1.5,
    handScale: 1.15,
    unfoldDelayMs: 300,
    unfoldDurationMs: 1440,
    rotationSpeedDegPerSec: -54,
    initialAngleOffsetDeg: 4,
    swirlTiltDeg: 11,
    shadowBlur: 12,
  },
  {
    layerIndex: 4,
    handCount: 26,
    startRadiusRatio: 0.62,
    endRadiusRatio: 1.56,
    handScale: 1.22,
    unfoldDelayMs: 400,
    unfoldDurationMs: 1500,
    rotationSpeedDegPerSec: 38,
    initialAngleOffsetDeg: 15,
    swirlTiltDeg: -8,
    shadowBlur: 11,
  },
  {
    layerIndex: 5,
    handCount: 30,
    startRadiusRatio: 0.81,
    endRadiusRatio: 1.64,
    handScale: 1.3,
    unfoldDelayMs: 500,
    unfoldDurationMs: 1560,
    rotationSpeedDegPerSec: -24,
    initialAngleOffsetDeg: 9,
    swirlTiltDeg: 8,
    shadowBlur: 10,
  },
];

export const GATHER_DURATION_MS = 280;
export const UNFOLD_END_MS = 2360;
export const TOTAL_ENTRANCE_MS = 2560;

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * 为指定层生成自然手工拼贴排布：
 * - 角度非均匀错落 + 径向前后参差 + 自由交错倾角 + 相邻不重样手型 + 洗牌打乱叠放顺序
 */
export function buildOrganicLayerPlacements(
  layer: HandRingLayerConfig,
  spriteCount = 10,
): HandPlacement[] {
  const rand = createRng(20261224 + layer.layerIndex * 7919);
  const stepRad = (Math.PI * 2) / layer.handCount;
  const placements: HandPlacement[] = [];
  let prevBaseGroup = -1;

  for (let i = 0; i < layer.handCount; i += 1) {
    // 1. 非均匀角间距：打破机械等分
    const angleJitter = (rand() - 0.5) * stepRad * 0.48;
    const baseAngleRad = i * stepRad + angleJitter;

    // 2. 径向前后参差：奇偶深浅交替 + 随机扰动
    const altDepth = i % 2 === 0 ? -0.028 : 0.032;
    const radiusJitterRatio = altDepth + (rand() - 0.5) * 0.052;

    // 3. 自由交错倾角：模拟参考图中有的直指中心、有的斜切探入的有机姿态，避免相邻平行
    const altSign = i % 2 === 0 ? 1 : -1;
    const tiltDeg =
      layer.swirlTiltDeg + altSign * (8 + rand() * 20) + (rand() - 0.5) * 16;

    // 4. 自然尺寸起伏（0.86x ~ 1.16x）
    const scaleFactor = 0.86 + rand() * 0.3;

    // 5. 确保相邻手不选用同一原图变体（偶数/奇数配对为同图正/镜像）
    let spriteIdx = Math.floor(rand() * spriteCount);
    const groupCount = Math.max(1, Math.floor(spriteCount / 2));
    if (groupCount > 1 && Math.floor(spriteIdx / 2) === prevBaseGroup) {
      spriteIdx = (spriteIdx + 2 + (rand() > 0.5 ? 1 : 0)) % spriteCount;
    }
    prevBaseGroup = Math.floor(spriteIdx / 2);

    placements.push({
      baseAngleRad,
      radiusJitterRatio,
      tiltDeg,
      scaleFactor,
      spriteIdx,
    });
  }

  // 6. Fisher-Yates 洗牌打乱同层绘制顺序：彻底消除“单向鱼鳞/扑克扇”叠压感，实现自然互压
  for (let i = placements.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = placements[i];
    placements[i] = placements[j];
    placements[j] = tmp;
  }

  return placements;
}

function easeInOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutQuart(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - x, 4);
}

export interface ComputedLayerMotion {
  unfoldProgress: number;
  radiusRatio: number;
  rotationDeg: number;
  opacity: number;
  handFlareDeg: number;
}

export function computeLayerMotion(
  layer: HandRingLayerConfig,
  elapsedMs: number,
): ComputedLayerMotion {
  const tSec = Math.max(0, elapsedMs) / 1000;

  if (elapsedMs < GATHER_DURATION_MS) {
    const gatherT = easeOutQuart(elapsedMs / GATHER_DURATION_MS);
    const squeeze = Math.sin(gatherT * Math.PI) * 0.015;
    const preRot = layer.rotationSpeedDegPerSec * 0.28 * tSec;
    return {
      unfoldProgress: 0,
      radiusRatio: layer.startRadiusRatio - squeeze,
      rotationDeg: layer.initialAngleOffsetDeg + preRot,
      opacity: 1,
      handFlareDeg: 0,
    };
  }

  const unfoldElapsed = elapsedMs - GATHER_DURATION_MS - layer.unfoldDelayMs;
  const rawProgress = Math.min(
    1,
    Math.max(0, unfoldElapsed / layer.unfoldDurationMs),
  );
  const eased = easeInOutCubic(rawProgress);

  const radiusRatio =
    layer.startRadiusRatio +
    (layer.endRadiusRatio - layer.startRadiusRatio) * eased;

  const preRotDeg =
    layer.rotationSpeedDegPerSec * 0.28 * (GATHER_DURATION_MS / 1000);
  const activeSec = Math.max(0, elapsedMs - GATHER_DURATION_MS) / 1000;
  const spinBoost = 1 + 0.35 * eased;
  const rotationDeg =
    layer.initialAngleOffsetDeg +
    preRotDeg +
    layer.rotationSpeedDegPerSec * activeSec * spinBoost;

  const rawOpacity =
    rawProgress >= 1
      ? 0
      : rawProgress > 0.8
        ? 1 - (rawProgress - 0.8) / 0.2
        : 1;
  const opacity = rawOpacity < 1e-6 ? 0 : Math.min(1, rawOpacity);
  const handFlareDeg = eased * (layer.rotationSpeedDegPerSec > 0 ? 10 : -10);

  return {
    unfoldProgress: eased,
    radiusRatio,
    rotationDeg,
    opacity,
    handFlareDeg,
  };
}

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
  mode?: SearchEntranceMode;
  rising?: boolean;
  themeMode?: 'light' | 'dark';
  onComplete?: () => void;
}

export default function SearchEntrance({
  mode = 'entrance',
  themeMode,
  onComplete,
}: SearchEntranceProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const handoffThemeRef = useRef<'light' | 'dark' | null | undefined>(
    undefined,
  );
  if (handoffThemeRef.current === undefined) {
    handoffThemeRef.current =
      mode === 'entrance' ? consumeSearchClothHandedOff().theme : null;
  }

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (themeMode) return themeMode === 'dark';
    if (handoffThemeRef.current) return handoffThemeRef.current === 'dark';
    return detectDarkMode();
  });

  const [stage, setStage] = useState<EntranceStage>(() =>
    mode === 'detailReveal' ? 'done' : 'gathering',
  );

  useEffect(() => {
    if (themeMode) {
      setIsDark(themeMode === 'dark');
      return;
    }
    const syncTheme = () => setIsDark(detectDarkMode());
    if (!handoffThemeRef.current) {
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
    if (mode === 'detailReveal') {
      setStage('done');
      onCompleteRef.current?.();
      return;
    }

    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion) {
      setStage('done');
      onCompleteRef.current?.();
      return;
    }

    const timers: number[] = [];
    const schedule = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };

    schedule(() => setStage('unfolding'), GATHER_DURATION_MS);
    schedule(() => setStage('fading'), UNFOLD_END_MS);
    schedule(() => {
      setStage('done');
      onCompleteRef.current?.();
    }, TOTAL_ENTRANCE_MS);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [mode]);

  const isDone = stage === 'done';

  useEffect(() => {
    if (isDone) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let width = Math.max(1, window.innerWidth);
    let height = Math.max(1, window.innerHeight);
    let sprites: HandSprite[] = [];
    let layerPlacements: HandPlacement[][] = [];
    let cancelled = false;
    let rafId = 0;

    const resize = () => {
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };

    resize();
    window.addEventListener('resize', resize);

    const startTime = performance.now();

    const renderFrame = (now: number) => {
      if (cancelled) return;
      const elapsedMs = now - startTime;
      const cx = width * 0.5;
      const cy = height * 0.5;
      const diagRadius = Math.hypot(cx, cy);
      const minDim = Math.min(width, height);
      // 贴近参考图比例：完整展现手掌、手腕与手指交错关系，不显拥挤糊团
      const baseHandHeight = Math.max(220, Math.min(410, minDim * 0.43));

      ctx!.save();
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.clearRect(0, 0, width, height);

      if (sprites.length > 0) {
        const globalFade =
          elapsedMs > UNFOLD_END_MS
            ? Math.max(
                0,
                1 -
                  (elapsedMs - UNFOLD_END_MS) /
                    (TOTAL_ENTRANCE_MS - UNFOLD_END_MS),
              )
            : 1;

        const shadowColor = isDark
          ? 'rgba(8, 4, 1, 0.66)'
          : 'rgba(18, 10, 3, 0.56)';

        for (let idx = HAND_RING_LAYERS.length - 1; idx >= 0; idx -= 1) {
          const layer = HAND_RING_LAYERS[idx];
          const motion = computeLayerMotion(layer, elapsedMs);
          if (motion.opacity <= 0.005) continue;

          const placements = layerPlacements[idx] ?? [];
          const rotRad = (motion.rotationDeg * Math.PI) / 180;
          const drawH = baseHandHeight * layer.handScale;

          ctx!.save();
          ctx!.globalAlpha = globalFade * motion.opacity;
          ctx!.shadowColor = shadowColor;
          ctx!.shadowBlur = layer.shadowBlur;
          ctx!.shadowOffsetX = 7;
          ctx!.shadowOffsetY = 11;

          for (const item of placements) {
            const sprite = sprites[item.spriteIdx % sprites.length];
            if (!sprite) continue;

            const handAngle = rotRad + item.baseAngleRad;
            const handRadius =
              (motion.radiusRatio + item.radiusJitterRatio) * diagRadius;
            const finalH = drawH * item.scaleFactor;
            const finalW = finalH * (sprite.width / sprite.height);
            const tipOffset = sprite.tipYRatio * finalH;
            const swirlRad =
              ((item.tiltDeg + motion.handFlareDeg) * Math.PI) / 180;

            ctx!.save();
            ctx!.translate(cx, cy);
            ctx!.rotate(handAngle - Math.PI / 2);
            ctx!.translate(0, handRadius);
            ctx!.rotate(swirlRad);
            ctx!.drawImage(
              sprite.source,
              -finalW * 0.5,
              -tipOffset,
              finalW,
              finalH,
            );
            ctx!.restore();
          }

          ctx!.restore();
        }
      }

      ctx!.restore();

      if (elapsedMs < TOTAL_ENTRANCE_MS) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    loadKraftHandSprites().then((loaded) => {
      if (cancelled) return;
      sprites = loaded;
      layerPlacements = HAND_RING_LAYERS.map((layer) =>
        buildOrganicLayerPlacements(layer, Math.max(1, sprites.length)),
      );
      rafId = window.requestAnimationFrame(renderFrame);
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [isDark, isDone]);

  if (stage === 'done') return null;

  const themeVariant = isDark ? 'dark' : 'light';

  return (
    <div
      data-testid="search-entrance"
      data-stage={stage}
      data-theme={themeVariant}
      data-layers={HAND_RING_LAYERS.length}
      aria-hidden="true"
      className={`search-entrance search-entrance--${themeVariant} search-entrance--${stage}`}
    >
      <canvas
        ref={canvasRef}
        data-testid="search-entrance-canvas"
        className="search-entrance__canvas"
      />
    </div>
  );
}
