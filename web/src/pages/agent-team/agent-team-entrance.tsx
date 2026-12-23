import { useEffect, useRef } from 'react';

import {
  CORE_CAMERA_FOV,
  CORE_CAMERA_Z,
  readCoreTheme,
} from './core-mesh-shaders';

/**
 * 多智能体协作台入场动效（参照 HelixRibbonHero 螺旋丝带编排）：
 *
 * 1. 阶段一（螺旋上升）：12 张无图流体晕染卡片弯曲贴合在 3D 圆柱螺旋丝带上，
 *    从屏幕下方盘旋旋转上升并掠过整个舞台，直至从屏幕顶部完全升出消失；
 * 2. 阶段二（上方重现 + 边降落边形变 + 重合化身）：螺旋消失后，8 张晕染卡片
 *    从屏幕上方错落降落，一边从 3:2 卡片形变为圆润鹅卵石梯形并旋转对齐径向角，
 *    一边精准飞向 VoteKineticRing 对应锚点柱体的真实屏幕坐标，重合瞬间无缝交接
 *    化身为具体 3D 凹凸纹理模型；
 * 3. 阶段三（其余模型依次涌现）：触发 onCascadeStart，圆环上其余 3D 柱体依次
 *    顺时针涌现，中心类球体与轨道线随之柔和显现，完成后自动卸载覆盖层。
 */

const ENTRANCE_CAMERA_Z = 6.0;
const FALLBACK_STAGE_W = 880;
const FALLBACK_STAGE_H = 820;
const MID_RADIUS_PX = 319; // 与 VoteKineticRing (238 + 400) / 2 完全同源
const PILLAR_LENGTH_PX = 162; // 与 VoteKineticRing 400 - 238 完全同源
const PILLAR_WIDTH_PX = 38;

const HELIX = { perTurn: 7, slices: 4, pitch: 1.34, tiltZ: -17, tiltX: -9 };
const RIBBON_CARD_COUNT = 12;
const ANCHOR_COUNT = 8;

/* 时间轴（总计约 3.15s，节奏紧凑顺滑） */
const HELIX_START_MS = 0;
const HELIX_END_MS = 1620;
const DROP_START_MS = 1480;
const DROP_STAGGER_MS = 75;
const DROP_DURATION_MS = 760;
const CASCADE_TRIGGER_MS = 2320;
const COMPLETE_MS = 3150;

export const computeAnchorIndices = (totalCount: number): number[] => {
  const safeTotal = Math.max(8, totalCount);
  const set = new Set<number>();
  for (let k = 0; k < ANCHOR_COUNT; k += 1) {
    set.add(Math.round((k * safeTotal) / ANCHOR_COUNT) % safeTotal);
  }
  return Array.from(set).sort((a, b) => a - b);
};

export interface LandingRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LandingTransform {
  worldX: number;
  worldY: number;
  scale: number;
}

/**
 * 保留供单测与中心落点换算使用：将目标 DOM 矩形换算为透视相机 z=0 平面上的世界坐标与缩放。
 */
export const computeLandingTransform = (
  rect: LandingRect,
  viewportW: number,
  viewportH: number,
  cameraZ = ENTRANCE_CAMERA_Z,
): LandingTransform => {
  const safeW = Math.max(viewportW, 1);
  const safeH = Math.max(viewportH, 1);
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const discPx = Math.max(Math.min(rect.width, rect.height), 1);

  const halfH = cameraZ * Math.tan((CORE_CAMERA_FOV * Math.PI) / 360);
  const aspect = safeW / safeH;
  const ndcX = (cx / safeW) * 2 - 1;
  const ndcY = 1 - (cy / safeH) * 2;

  return {
    worldX: ndcX * halfH * aspect,
    worldY: ndcY * halfH,
    scale: (discPx / safeH) * (cameraZ / CORE_CAMERA_Z),
  };
};

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
const easeInOutCubic = (t: number) => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const easeSine = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(t));
const px = (v: number) => `${v.toFixed(2)}px`;

type RgbTuple = [number, number, number];

const hslToRgb = (hDeg: number, s: number, l: number): RgbTuple => {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h * 6) % 2) - 1));
  const m = l - c * 0.5;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 1 / 6) [r, g, b] = [c, x, 0];
  else if (h < 2 / 6) [r, g, b] = [x, c, 0];
  else if (h < 3 / 6) [r, g, b] = [0, c, x];
  else if (h < 4 / 6) [r, g, b] = [0, x, c];
  else if (h < 5 / 6) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
};

const buildWheelCardPalette = (
  hueDeg: number,
  isDark: boolean,
): [RgbTuple, RgbTuple, RgbTuple, RgbTuple] => {
  if (isDark) {
    return [
      hslToRgb(hueDeg - 28, 0.36, 0.16),
      hslToRgb(hueDeg, 0.54, 0.38),
      hslToRgb(hueDeg + 28, 0.6, 0.58),
      hslToRgb(hueDeg + 54, 0.5, 0.78),
    ];
  }
  return [
    hslToRgb(hueDeg - 26, 0.34, 0.24),
    hslToRgb(hueDeg, 0.5, 0.44),
    hslToRgb(hueDeg + 28, 0.56, 0.64),
    hslToRgb(hueDeg + 54, 0.46, 0.84),
  ];
};

const washHash = (x: number, y: number, seed: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
};

const washNoise = (x: number, y: number, seed: number) => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = washHash(ix, iy, seed);
  const b = washHash(ix + 1, iy, seed);
  const c = washHash(ix, iy + 1, seed);
  const d = washHash(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
};

const washFbm = (x: number, y: number, seed: number) =>
  washNoise(x, y, seed) * 0.54 +
  washNoise(x * 2.04, y * 2.04, seed + 13.7) * 0.3 +
  washNoise(x * 4.12, y * 4.12, seed + 29.1) * 0.16;

const mixRgb = (a: RgbTuple, b: RgbTuple, t: number): RgbTuple => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/**
 * 域扭曲流体晕染 + 磨砂玻璃微粒 + 丝绸折射光带：
 * 按指定色盘主色相 hueDeg 逐像素生成多重邻近色交融的艺术流彩卡片贴图。
 */
const createBlurWashDataUrl = (
  hueDeg: number,
  seedIndex: number,
  isDark: boolean,
): string => {
  const [c0, c1, c2, c3] = buildWheelCardPalette(hueDeg, isDark);
  const w = 240;
  const h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(w, h);
  const seed = 3.7 + seedIndex * 19.3;
  const angle = 0.55 + (seedIndex % 5) * 0.35;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);

  for (let py = 0; py < h; py += 1) {
    const v = py / (h - 1);
    for (let px0 = 0; px0 < w; px0 += 1) {
      const u = px0 / (w - 1);
      // 坐标旋转并做两级域扭曲，生成自然流动的丝绸/水墨晕染纹理
      const rx = (u - 0.5) * 2.5;
      const ry = (v - 0.5) * 1.7;
      const gx = rx * cosA - ry * sinA + 2.0;
      const gy = rx * sinA + ry * cosA + 2.0;

      const qx = washFbm(gx * 1.25, gy * 1.25, seed);
      const qy = washFbm(gx * 1.25 + 4.3, gy * 1.25 + 1.9, seed + 7.1);
      const flow = washFbm(gx * 1.4 + qx * 2.1, gy * 1.4 + qy * 2.1, seed + 21.4);
      const vein = clamp01(1 - Math.abs(flow * 2 - 1));
      const ribbonGlow = Math.pow(vein, 2.4);

      // 三段有机混色：暗底 -> 主流彩 -> 亮晕染 -> 丝绸微光脉络
      let rgb = mixRgb(c0, c1, clamp01(flow * 1.35));
      rgb = mixRgb(rgb, c2, clamp01((qx * 0.55 + flow * 0.65 - 0.25) * 1.35));
      rgb = mixRgb(rgb, c3, ribbonGlow * (isDark ? 0.56 : 0.44));

      // 斜向丝绸磨砂高光扫光 + 边缘微暗角（立体玻璃景深）
      const sheenBand = Math.exp(-Math.pow((u * 0.78 + v * 0.46 - 0.56) * 4.4, 2));
      const edgeDist = Math.min(u, 1 - u, v, 1 - v);
      const vignette = 0.84 + 0.16 * clamp01(edgeDist * 5.0);
      const grain = (washHash(px0, py, seed + 88.2) - 0.5) * (isDark ? 11 : 8);
      const sheenBoost = sheenBand * (isDark ? 24 : 20);

      const p4 = (py * w + px0) * 4;
      img.data[p4] = Math.max(0, Math.min(255, Math.round(rgb[0] * vignette + sheenBoost + grain)));
      img.data[p4 + 1] = Math.max(0, Math.min(255, Math.round(rgb[1] * vignette + sheenBoost + grain)));
      img.data[p4 + 2] = Math.max(0, Math.min(255, Math.round(rgb[2] * vignette + sheenBoost * 1.05 + grain)));
      img.data[p4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // 精致磨砂玻璃双层描边（外缘冷白细光 + 内缘柔和折射）
  const rimGrad = ctx.createLinearGradient(0, 0, w, h);
  rimGrad.addColorStop(0, isDark ? 'rgba(255,255,255,0.38)' : 'rgba(255,255,255,0.92)');
  rimGrad.addColorStop(0.5, isDark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.45)');
  rimGrad.addColorStop(1, isDark ? 'rgba(255,255,255,0.24)' : 'rgba(148,163,184,0.45)');
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, w - 2, h - 2);

  return canvas.toDataURL('image/png');
};

interface StageMetrics {
  cx: number;
  cy: number;
  scale: number;
  totalCount: number;
}

const resolveStageMetrics = (vw: number, vh: number): StageMetrics => {
  const ringEl = document.querySelector('[data-testid="vote-kinetic-ring"]');
  const totalCountAttr = ringEl?.getAttribute('data-bar-count');
  const parsedCount = totalCountAttr ? Number(totalCountAttr) : 40;
  const totalCount =
    Number.isFinite(parsedCount) && parsedCount >= 8 ? parsedCount : 40;

  const stageEl =
    document.querySelector('[data-testid="vote-stage"]') ??
    document.querySelector('[data-testid="agent-team-stage"]');
  if (stageEl) {
    const rect = stageEl.getBoundingClientRect();
    if (rect.width > 80 && rect.height > 80) {
      const isVoteStage =
        stageEl.getAttribute('data-testid') === 'vote-stage';
      const scale = isVoteStage
        ? rect.height / FALLBACK_STAGE_H
        : Math.min(1, rect.height / FALLBACK_STAGE_H);
      return {
        cx: rect.left + rect.width * 0.5,
        cy: rect.top + rect.height * 0.5,
        scale,
        totalCount,
      };
    }
  }

  return {
    cx: vw * 0.5,
    cy: vh * 0.5,
    scale: Math.min(1, vh / FALLBACK_STAGE_H),
    totalCount,
  };
};

export interface AgentTeamEntranceProps {
  onSettling?: () => void;
  onAnchorLand?: (pillarIndex: number) => void;
  onCascadeStart?: () => void;
  onComplete: () => void;
}

const AgentTeamEntrance = ({
  onSettling,
  onAnchorLand,
  onCascadeStart,
  onComplete,
}: AgentTeamEntranceProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const screwRef = useRef<HTMLDivElement>(null);
  const dropLayerRef = useRef<HTMLDivElement>(null);

  const onSettlingRef = useRef(onSettling);
  const onAnchorLandRef = useRef(onAnchorLand);
  const onCascadeStartRef = useRef(onCascadeStart);
  const onCompleteRef = useRef(onComplete);
  onSettlingRef.current = onSettling;
  onAnchorLandRef.current = onAnchorLand;
  onCascadeStartRef.current = onCascadeStart;
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const root = rootRef.current;
    const view = viewRef.current;
    const group = groupRef.current;
    const screw = screwRef.current;
    const dropLayer = dropLayerRef.current;

    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!root || !view || !group || !screw || !dropLayer || reduceMotion) {
      onSettlingRef.current?.();
      onCascadeStartRef.current?.();
      onCompleteRef.current();
      return;
    }

    const theme = readCoreTheme();
    const isDark = theme.isDark;
    const initW = window.innerWidth || root.clientWidth || 1280;
    const initH = window.innerHeight || root.clientHeight || 720;
    const initMetrics = resolveStageMetrics(initW, initH);
    const initAnchors = computeAnchorIndices(initMetrics.totalCount);

    // 螺旋丝带 12 张卡片严格按 360° 色盘一轮渐变生成多重晕染
    const cardUrls = Array.from({ length: RIBBON_CARD_COUNT }, (_, idx) => {
      const hue = (348 + (idx / RIBBON_CARD_COUNT) * 360) % 360;
      return createBlurWashDataUrl(hue, idx, isDark);
    });
    // 上方降落 8 张卡片精准匹配各自目标锚点柱体的色盘角度，实现同色系 0 跳变交接
    const dropUrls = initAnchors.map((pillarIdx, k) => {
      const hue = (348 + (pillarIdx / initMetrics.totalCount) * 360) % 360;
      return createBlurWashDataUrl(hue, k + 20, isDark);
    });

    // 1. 构建螺旋丝带切片 DOM（12 张卡片 × 4 切片 × 正反双面）
    screw.innerHTML = '';
    const slices: HTMLDivElement[] = [];
    const S = HELIX.slices;
    for (let i = 0; i < RIBBON_CARD_COUNT; i += 1) {
      const url = cardUrls[RIBBON_CARD_COUNT - 1 - i];
      for (let k = 0; k < S * 2; k += 1) {
        const el = document.createElement('div');
        el.style.position = 'absolute';
        el.style.left = '0';
        el.style.top = '0';
        el.style.transformOrigin = '0 0';
        el.style.backgroundRepeat = 'no-repeat';
        el.style.backfaceVisibility = 'hidden';
        el.style.backgroundImage = `url("${url}")`;
        el.style.borderRadius = '2px';
        screw.appendChild(el);
        slices.push(el);
      }
    }

    // 2. 构建上方降落并形变落位的 8 张晕染卡片 DOM
    dropLayer.innerHTML = '';
    const dropCards: {
      wrap: HTMLDivElement;
      wash: HTMLDivElement;
      stone: HTMLDivElement;
    }[] = [];

    for (let k = 0; k < ANCHOR_COUNT; k += 1) {
      const wrap = document.createElement('div');
      wrap.style.position = 'absolute';
      wrap.style.left = '0';
      wrap.style.top = '0';
      wrap.style.opacity = '0';
      wrap.style.overflow = 'hidden';
      wrap.style.willChange = 'transform, width, height, border-radius, opacity';
      wrap.style.boxShadow = isDark
        ? '0 14px 36px rgba(0, 0, 0, 0.45)'
        : '0 12px 30px rgba(15, 23, 42, 0.16)';

      const wash = document.createElement('div');
      wash.style.position = 'absolute';
      wash.style.inset = '0';
      wash.style.backgroundImage = `url("${dropUrls[k % dropUrls.length]}")`;
      wash.style.backgroundSize = 'cover';
      wash.style.backgroundPosition = 'center';

      const stone = document.createElement('div');
      stone.style.position = 'absolute';
      stone.style.inset = '0';
      stone.style.opacity = '0';
      stone.style.background =
        'radial-gradient(circle at 50% 45%, rgba(255,255,255,0.08), rgba(0,0,0,0.22) 100%)';

      wrap.appendChild(wash);
      wrap.appendChild(stone);
      dropLayer.appendChild(wrap);
      dropCards.push({ wrap, wash, stone });
    }

    const layoutHelix = () => {
      const W = window.innerWidth || root.clientWidth || 1280;
      const H = window.innerHeight || root.clientHeight || 720;
      const U = Math.max(Math.min(W, H * 1.6), H * 0.62);
      const cw = U * 0.4;
      const ch = cw / 1.5;
      const dTheta = (Math.PI * 2) / HELIX.perTurn;
      const R = cw / dTheta;
      const pitch = ch * HELIX.pitch;
      const persp = U * 1.05;

      view.style.perspective = px(persp);
      const sw = 2 * R * Math.sin(dTheta / S / 2);
      const dy = (pitch * (dTheta / S)) / (Math.PI * 2);
      const skew = (Math.atan2(dy, sw) * 180) / Math.PI;

      for (let k = 0; k < slices.length; k += 1) {
        const back = k % 2;
        const i = Math.floor(k / (2 * S));
        const j = Math.floor(k / 2) % S;
        const a = i * dTheta + (j + 0.5) * (dTheta / S);
        const y = -(pitch * a) / (Math.PI * 2);
        const el = slices[k];
        el.style.width = px(sw + 2);
        el.style.height = px(ch);
        el.style.backgroundSize = `${px(sw * S)} ${px(ch)}`;
        el.style.backgroundPosition = `${px(1 - (back ? S - 1 - j : j) * sw)} 0px`;
        el.style.transform =
          `rotateY(${((a * 180) / Math.PI).toFixed(3)}deg) ` +
          `translate3d(${px(-sw / 2 - 1)},${px(y - ch / 2 + dy / 2)},${px(R)}) ` +
          `skewY(${(-skew).toFixed(3)}deg)` +
          (back ? ` translateX(${px(sw + 2)}) rotateY(180deg)` : '');
      }

      return { W, H, R, cw, ch, pitch, dTheta, persp };
    };

    let L = layoutHelix();
    const handleResize = () => {
      L = layoutHelix();
    };
    window.addEventListener('resize', handleResize);

    const landedSet = new Set<number>();
    let settlingNotified = false;
    let cascadeNotified = false;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;

      if (elapsed >= COMPLETE_MS) {
        if (!cascadeNotified) {
          cascadeNotified = true;
          onCascadeStartRef.current?.();
        }
        onCompleteRef.current();
        return;
      }

      // ---- 阶段一：3D 螺旋丝带上升并从顶部完全消失 ----
      const hxT = clamp01(
        (elapsed - HELIX_START_MS) / (HELIX_END_MS - HELIX_START_MS),
      );
      if (hxT <= 0 || hxT >= 1) {
        group.style.visibility = 'hidden';
      } else {
        group.style.visibility = 'visible';
        const riseProgress = easeSine(hxT) * 0.35 + hxT * 0.65;
        const phi = -0.85 * Math.PI + hxT * 2.15 * Math.PI;
        const span =
          (L.pitch * ((RIBBON_CARD_COUNT - 1) * L.dTheta)) / (Math.PI * 2);
        const reach = L.H * 0.5 + span * 0.5 + L.ch * 1.6;
        const riseY = reach - riseProgress * 2 * reach;
        const screwY = -(L.pitch * phi) / (Math.PI * 2);
        const centre = -span * 0.5 + screwY;

        group.style.transform =
          `translate3d(${px(-L.W * 0.03)},${px(riseY - centre)},${px(-L.R)}) ` +
          `rotateZ(${HELIX.tiltZ}deg) rotateX(${HELIX.tiltX}deg)`;
        screw.style.transform = `rotateY(${((phi * 180) / Math.PI).toFixed(3)}deg) translateY(${px(screwY)})`;

        for (let k = 0; k < slices.length; k += 1) {
          const i = Math.floor(k / (2 * S));
          const j = Math.floor(k / 2) % S;
          const a = i * L.dTheta + (j + 0.5) * (L.dTheta / S) + phi;
          const c = k % 2 ? -Math.cos(a) : Math.cos(a);
          if (c < -0.05) continue;
          const b = 0.66 + 0.34 * Math.max(0, c);
          slices[k].style.filter = `brightness(${b.toFixed(3)})`;
        }
      }

      // ---- 阶段二：螺旋消失后，8 张晕染卡片从上方重现 + 边降落边形变 + 精准落位 ----
      const metrics = resolveStageMetrics(L.W, L.H);
      const anchorIndices = computeAnchorIndices(metrics.totalCount);

      if (!settlingNotified && elapsed >= DROP_START_MS) {
        settlingNotified = true;
        onSettlingRef.current?.();
      }

      const startW = Math.min(200, L.W * 0.16);
      const startH = startW / 1.5;
      const targetLen = PILLAR_LENGTH_PX * metrics.scale;
      const targetThick = PILLAR_WIDTH_PX * metrics.scale;

      for (let k = 0; k < ANCHOR_COUNT; k += 1) {
        const card = dropCards[k];
        const pillarIdx = anchorIndices[k];
        const cardStart = DROP_START_MS + k * DROP_STAGGER_MS;
        const rawT = clamp01((elapsed - cardStart) / DROP_DURATION_MS);

        if (rawT <= 0) {
          card.wrap.style.opacity = '0';
          continue;
        }

        // 柱体在 VoteKineticRing 中的精确屏幕落点与径向角度
        const theta =
          Math.PI * 0.5 - (pillarIdx * Math.PI * 2) / metrics.totalCount;
        const slotCx =
          metrics.cx + Math.cos(theta) * MID_RADIUS_PX * metrics.scale;
        const slotCy =
          metrics.cy - Math.sin(theta) * MID_RADIUS_PX * metrics.scale;
        const targetRotDeg = (-theta * 180) / Math.PI;

        // 从屏幕正上方（螺旋刚升出消失的方向）错落倾泻而下
        const spreadX = (k - (ANCHOR_COUNT - 1) * 0.5) * (L.W * 0.055);
        const fromCx = metrics.cx + spreadX;
        const fromCy = -startH * 0.9 - (k % 3) * 28;
        const fromRotDeg = -18 + (k % 5) * 9;

        const moveT = easeOutCubic(rawT);
        const morphT = easeInOutCubic(clamp01((rawT - 0.12) / 0.84));

        const curCx = fromCx + (slotCx - fromCx) * moveT;
        const curCy = fromCy + (slotCy - fromCy) * moveT;
        const curW = startW + (targetLen - startW) * morphT;
        const curH = startH + (targetThick - startH) * morphT;

        // 最短角度差平滑旋转对齐到圆环径向角
        let deltaRot = ((targetRotDeg - fromRotDeg + 540) % 360) - 180;
        if (deltaRot < -180) deltaRot += 360;
        const curRot = fromRotDeg + deltaRot * morphT;
        const tiltX = (1 - moveT) * 24;
        const blurPx = (1 - moveT) * 6.5;

        // 卡片圆角向圆润鹅卵石胶囊形态靠拢
        const radX = 12 + (50 - 12) * morphT;
        const radY = 12 + (50 - 12) * morphT;
        card.wrap.style.borderRadius = `${radX.toFixed(1)}% / ${radY.toFixed(1)}%`;

        // 保留同色盘多重流彩，仅在临近落点时叠加微弱立体暗角以无痕交接 3D 凹凸模型
        const shadeMix = easeInOutCubic(clamp01((rawT - 0.62) / 0.3));
        card.stone.style.opacity = (shadeMix * 0.45).toFixed(3);
        card.wash.style.opacity = '1';

        // 抵达落点时触发真实 3D 柱体原地接管，卡片本身同步交叉淡出
        if (rawT >= 0.84 && !landedSet.has(pillarIdx)) {
          landedSet.add(pillarIdx);
          onAnchorLandRef.current?.(pillarIdx);
        }

        const fadeIn = clamp01(rawT * 3.8);
        const fadeOut =
          rawT <= 0.84 ? 1 : clamp01(1 - (rawT - 0.84) / 0.16);
        const opacity = fadeIn * fadeOut;

        card.wrap.style.width = px(curW);
        card.wrap.style.height = px(curH);
        card.wrap.style.opacity = opacity.toFixed(3);
        card.wrap.style.filter =
          blurPx > 0.15 ? `blur(${blurPx.toFixed(2)}px)` : '';
        card.wrap.style.transform =
          `translate3d(${px(curCx - curW * 0.5)},${px(curCy - curH * 0.5)},0) ` +
          `perspective(${px(L.persp)}) rotateX(${tiltX.toFixed(2)}deg) rotateZ(${curRot.toFixed(2)}deg)`;
      }

      // ---- 阶段三：首批 8 张卡片化身为具体 3D 模型后，触发其余 3D 模型依次出现 ----
      if (!cascadeNotified && elapsed >= CASCADE_TRIGGER_MS) {
        cascadeNotified = true;
        onCascadeStartRef.current?.();
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      screw.innerHTML = '';
      dropLayer.innerHTML = '';
    };
  }, []);

  return (
    <div
      ref={rootRef}
      data-testid="agent-team-entrance"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden"
    >
      <div
        ref={viewRef}
        className="absolute inset-0"
        style={{ perspectiveOrigin: '50% 50%' }}
      >
        <div
          className="absolute left-1/2 top-1/2 h-0 w-0"
          style={{ transformStyle: 'preserve-3d' }}
        >
          <div
            ref={groupRef}
            className="absolute left-0 top-0 h-0 w-0"
            style={{ transformStyle: 'preserve-3d', visibility: 'hidden' }}
          >
            <div
              ref={screwRef}
              className="absolute left-0 top-0 h-0 w-0"
              style={{ transformStyle: 'preserve-3d' }}
            />
          </div>
        </div>
      </div>
      <div ref={dropLayerRef} className="absolute inset-0" />
    </div>
  );
};

export default AgentTeamEntrance;
