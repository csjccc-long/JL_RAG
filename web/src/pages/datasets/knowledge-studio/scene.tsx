import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BoxModel, BoxSurface, Camera3D, createCamera, Point, Tone } from './model';
import { FloorPetals } from './petals';

/**
 * 知识库 3D 展厅入场镜头桥接状态：
 * 由 KnowledgeHall 在入场俯冲围绕期间每帧更新，供 DatasetMelliBee 读取，
 * 实现蜜蜂模型第三人称跟随镜头视角并在镜头内有机随机游走。
 */
export interface KsIntroCameraBridge {
  active: boolean;
  progress: number;
  /** 当前镜头相对终态的偏航角差 (rad)，用于蜜蜂顺势压翼转弯 */
  yawDelta: number;
  /** 当前镜头俯冲角速度估计 (0..1)，用于增强振翅与俯冲倾角 */
  diveSpeed: number;
}

declare global {
  interface Window {
    __ksIntroBridge?: KsIntroCameraBridge;
  }
}

const VIEW_W = 1440;
const VIEW_H = 900;

const REST_CAM_OPTS = {
  focal: 1700,
  originX: 720,
  originY: 666,
  tilt: (31 * Math.PI) / 180,
  eye: 7.6,
  yaw: (-10 * Math.PI) / 180,
};

const CAMERA = createCamera(REST_CAM_OPTS);

const INTRO_DURATION_MS = 2300;

const deg = (value: number) => (value * Math.PI) / 180;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeOutQuart = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 4);
const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

/**
 * 入场镜头曲线：起始拉至更远的高空俯视（eye=44, focal=720, tilt=68°, yaw=-64°），
 * 保留远距定场感后快速围绕弧线前推俯冲靠近到展厅默认视角，充分展现镜头前推纵深。
 */
function buildIntroCamera(progress: number): {
  cam: Camera3D;
  yawDelta: number;
  diveSpeed: number;
} {
  const p = clamp(progress, 0, 1);
  if (p >= 1) {
    return { cam: CAMERA, yawDelta: 0, diveSpeed: 0 };
  }

  const approach = 0.58 * easeOutCubic(p) + 0.42 * easeInOutCubic(p);
  const orbitArc = Math.sin(p * Math.PI) * deg(20); // 围绕弧线外摆增强环绕感
  const startYaw = deg(-64);
  const yaw = startYaw + (REST_CAM_OPTS.yaw - startYaw) * easeInOutCubic(p) + orbitArc;
  const tilt = deg(68) + (REST_CAM_OPTS.tilt - deg(68)) * approach;
  const eye = 44.0 + (REST_CAM_OPTS.eye - 44.0) * approach;
  const focal = 720 + (REST_CAM_OPTS.focal - 720) * approach;
  const originX = 600 + (REST_CAM_OPTS.originX - 600) * approach;
  const originY = 405 + (REST_CAM_OPTS.originY - 405) * approach;

  const cam = createCamera({
    focal,
    originX,
    originY,
    tilt,
    eye,
    yaw,
  });

  const diveSpeed = Math.sin(p * Math.PI) * (1 - p * 0.35);
  return {
    cam,
    yawDelta: yaw - REST_CAM_OPTS.yaw,
    diveSpeed,
  };
}

interface GroupSpec {
  key: string;
  tone: Tone;
  kind?: 'cabinet' | 'unit';
  z: number;
  screenCenter: number;
  screenUnit: number;
  screenHeight: number;
  count: number;
  depth: number;
  yawDeg?: number;
  y0?: number;
}

const buildGroup = (spec: GroupSpec): BoxModel[] => {
  const yaw = deg(spec.yawDeg ?? 0);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);

  const sinCam = Math.sin(CAMERA.yaw);
  const cosCam = Math.cos(CAMERA.yaw);
  const sinTilt = Math.sin(CAMERA.tilt);
  const cosTilt = Math.cos(CAMERA.tilt);
  const offset = spec.screenCenter - CAMERA.originX;
  const centerX =
    (offset * (CAMERA.eye * sinTilt + spec.z * cosCam * cosTilt) +
      CAMERA.focal * spec.z * sinCam) /
    (CAMERA.focal * cosCam - offset * sinCam * cosTilt);

  const depth = CAMERA.eye * sinTilt + (centerX * sinCam + spec.z * cosCam) * cosTilt;
  const unitWidth = (spec.screenUnit * depth) / CAMERA.focal;
  const bodyHeight = (spec.screenHeight * depth) / CAMERA.focal;
  const step = unitWidth * 1.03;
  const start = -((spec.count - 1) / 2) * step;

  return Array.from({ length: spec.count }, (_, index) => {
    const shift = start + index * step;
    return {
      key: spec.key + '-' + index,
      kind: spec.kind ?? 'cabinet',
      tone: spec.tone,
      x: centerX + shift * cos,
      z: spec.z + shift * sin,
      w: unitWidth,
      h: bodyHeight,
      d: spec.depth,
      y0: spec.y0 ?? 0,
      yaw,
    };
  });
};

const WALL_Z = 24.4;

const GROUPS: GroupSpec[] = [
  { key: 'north-left', tone: 'white', z: 22.8, screenCenter: 268, screenUnit: 46, screenHeight: 86, count: 4, depth: 1.15 },
  { key: 'north-mid', tone: 'white', z: 22.8, screenCenter: 735, screenUnit: 47, screenHeight: 90, count: 5, depth: 1.15 },
  { key: 'north-right', tone: 'white', z: 22.8, screenCenter: 1175, screenUnit: 46, screenHeight: 84, count: 4, depth: 1.15 },
  { key: 'row-yellow', tone: 'white', z: 19.3, screenCenter: 356, screenUnit: 50, screenHeight: 106, count: 4, depth: 1.15 },
  { key: 'row-right-mid', tone: 'white', z: 19.1, screenCenter: 1110, screenUnit: 49, screenHeight: 94, count: 2, depth: 1.15 },
  { key: 'unit-front-a', tone: 'white', kind: 'unit', z: 16.2, screenCenter: 472, screenUnit: 92, screenHeight: 112, count: 1, depth: 1.2, yawDeg: 4 },
  { key: 'unit-lag', tone: 'white', kind: 'unit', z: 15.5, screenCenter: 705, screenUnit: 100, screenHeight: 118, count: 1, depth: 1.24, yawDeg: 0 },
  { key: 'unit-front-b', tone: 'white', kind: 'unit', z: 16.1, screenCenter: 938, screenUnit: 92, screenHeight: 112, count: 1, depth: 1.2, yawDeg: -3 },
  { key: 'unit-front-c', tone: 'white', kind: 'unit', z: 16.8, screenCenter: 1138, screenUnit: 86, screenHeight: 104, count: 1, depth: 1.16, yawDeg: -5 },
];

const BOXES: BoxModel[] = GROUPS.flatMap(buildGroup);
const SORTED_BOXES = [...BOXES].sort((left, right) => right.z - left.z);

const cross2D = (o: Point, a: Point, b: Point) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

const buildBoxHull = (box: BoxModel): Point[] => {
  const yaw = box.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const base = box.y0 ?? 0;
  const pts: Point[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (const y of [base, base + box.h]) {
        const lx = (sx * box.w) / 2;
        const lz = (sz * box.d) / 2;
        pts.push(CAMERA.project(box.x + lx * cos - lz * sin, y, box.z + lx * sin + lz * cos));
      }
    }
  }
  const s = [...pts].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const half = (arr: Point[]) => {
    const st: Point[] = [];
    for (const p of arr) {
      while (st.length >= 2 && cross2D(st[st.length - 2], st[st.length - 1], p) <= 0) st.pop();
      st.push(p);
    }
    st.pop();
    return st;
  };
  return [...half(s), ...half([...s].reverse())];
};

const pointInHull = (pt: Point, hull: Point[]) => {
  for (let i = 0; i < hull.length; i++) {
    if (cross2D(hull[i], hull[(i + 1) % hull.length], pt) < -1.0) return false;
  }
  return true;
};

const HIT_BOXES = [...SORTED_BOXES]
  .reverse()
  .map((box) => ({ key: box.key, hull: buildBoxHull(box) }));

const LAG_BOX = BOXES.find((box) => box.key === 'unit-lag-0') ?? BOXES[0];

const TILE = 1.6;
const FLOOR_LINES_X = Array.from({ length: 21 }, (_, index) => (index - 10) * TILE);
const FLOOR_LINES_Z = Array.from({ length: 11 }, (_, index) => 8 + index * TILE);

interface FloorWaveTile {
  key: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** 从左上（远左）到右下（近右）的参差波浪起点进度 [0..0.68] */
  startAt: number;
  /** 每块地板略微参差的波峰高度 */
  crestAmp: number;
  /** 交替微弱明暗色差，增强正方形地板立体层次 */
  alt: 0 | 1;
}

const buildFloorWaveTiles = (): FloorWaveTile[] => {
  const tiles: FloorWaveTile[] = [];
  const minIx = -11;
  const maxIx = 11;
  const minIz = -1;
  const maxIz = 9; // z from 6.4 up to 24.0
  const spanX = maxIx - minIx;
  const spanZ = maxIz - minIz;

  // 按远到近 (iz 降序) 排布，保证 SVG 画家算法前景压背景不穿插
  for (let iz = maxIz; iz >= minIz; iz -= 1) {
    for (let ix = minIx; ix <= maxIx; ix += 1) {
      const x0 = ix * TILE;
      const x1 = (ix + 1) * TILE;
      const z0 = 8 + iz * TILE;
      const z1 = Math.min(WALL_Z, z0 + TILE);
      // 左上角 = 低 ix + 高 iz；右下角 = 高 ix + 低 iz
      const diag = ((ix - minIx) / spanX + (maxIz - iz) / spanZ) * 0.5;
      const hash = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453;
      const frac = hash - Math.floor(hash);
      const jitter = (frac - 0.5) * 0.13;
      const startAt = clamp(diag * 0.54 + jitter + 0.02, 0, 0.6);
      const crestAmp = 0.95 + frac * 0.95;
      tiles.push({
        key: `ft-${ix}-${iz}`,
        x0,
        x1,
        z0,
        z1,
        startAt,
        crestAmp,
        alt: (((ix + iz) & 1) as 0 | 1),
      });
    }
  }
  return tiles;
};

const FLOOR_WAVE_TILES = buildFloorWaveTiles();

const footprint = (
  box: BoxModel,
  cam: Camera3D,
  expand: number,
  shiftX = 0,
  shiftZ = 0,
) => {
  const yaw = box.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const base = box.y0 ?? 0;
  const at = (sx: number, sz: number) => {
    const lx = (sx * box.w * expand) / 2;
    const lz = (sz * box.d * expand) / 2;
    return cam.project(
      box.x + shiftX + lx * cos - lz * sin,
      base,
      box.z + shiftZ + lx * sin + lz * cos,
    );
  };
  const quad = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
  return quad
    .map((point) => point.x.toFixed(1) + ',' + point.y.toFixed(1))
    .join(' ');
};

const estimateLabelWidth = (text: string) => {
  let width = 0;
  for (const char of text) {
    width += /[\u3000-\u9fff\uff00-\uffef]/.test(char) ? 13.4 : 7.2;
  }
  return Math.min(320, Math.max(108, width + 38));
};

const ptsStr = (pts: Point[]) =>
  pts.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ');

export function KnowledgeHall({ label }: { label: string }) {
  const uid = useId().replace(/:/g, '');
  const hallRef = useRef<HTMLDivElement | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const [introProgress, setIntroProgress] = useState<number>(() =>
    reducedMotion ? 1 : 0,
  );

  // 入场镜头俯冲围绕 + 正方形地板左上至右下参差波浪加载，并同步桥接状态给蜜蜂第三视角跟随
  useEffect(() => {
    if (reducedMotion) {
      window.__ksIntroBridge = { active: false, progress: 1, yawDelta: 0, diveSpeed: 0 };
      setIntroProgress(1);
      return;
    }

    const startedAt = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const p = clamp((now - startedAt) / INTRO_DURATION_MS, 0, 1);
      const { yawDelta, diveSpeed } = buildIntroCamera(p);
      window.__ksIntroBridge = {
        active: p < 1,
        progress: p,
        yawDelta,
        diveSpeed,
      };
      setIntroProgress(p);
      if (p < 1) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    window.__ksIntroBridge = {
      active: true,
      progress: 0,
      yawDelta: deg(-54),
      diveSpeed: 0.4,
    };
    rafId = window.requestAnimationFrame(step);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.__ksIntroBridge = { active: false, progress: 1, yawDelta: 0, diveSpeed: 0 };
    };
  }, [reducedMotion]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const host = hallRef.current;
      if (!host) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        target.closest('.ks-header, .ks-cards, .ks-kb, .ks-empty, button, input, a, [role="dialog"]')
      ) {
        setHoveredKey((prev) => (prev === null ? prev : null));
        return;
      }
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const scale = Math.max(rect.width / VIEW_W, rect.height / VIEW_H);
      const offX = (rect.width - VIEW_W * scale) * 0.5;
      const offY = (rect.height - VIEW_H * scale) * 0.5;
      const svgPt: Point = {
        x: (e.clientX - rect.left - offX) / scale,
        y: (e.clientY - rect.top - offY) / scale,
      };
      let hit: string | null = null;
      for (let i = 0; i < HIT_BOXES.length; i++) {
        if (pointInHull(svgPt, HIT_BOXES[i].hull)) {
          hit = HIT_BOXES[i].key;
          break;
        }
      }
      setHoveredKey((prev) => (prev === hit ? prev : hit));
    };
    const onPointerLeave = () => {
      setHoveredKey((prev) => (prev === null ? prev : null));
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  const activeCamera = useMemo(
    () => buildIntroCamera(introProgress).cam,
    [introProgress],
  );
  const isIntro = introProgress < 1;
  const wallBase = activeCamera.project(0, 0, WALL_Z).y;
  let wallYLeft = wallBase;
  let wallYRight = wallBase;
  if (isIntro) {
    const wL = activeCamera.project(-30, 0, WALL_Z);
    const wR = activeCamera.project(30, 0, WALL_Z);
    const dx = wR.x - wL.x;
    if (Math.abs(dx) > 1) {
      const slope = (wR.y - wL.y) / dx;
      const yAt0 = wL.y + slope * (0 - wL.x);
      const yAtW = wL.y + slope * (VIEW_W - wL.x);
      const wallBlend = 1 - smoothstep(0.75, 1.0, introProgress);
      wallYLeft = wallBase + (yAt0 - wallBase) * wallBlend;
      wallYRight = wallBase + (yAtW - wallBase) * wallBlend;
    }
  }
  const floorClipPts = `0,${wallYLeft.toFixed(1)} ${VIEW_W},${wallYRight.toFixed(1)} ${VIEW_W},${VIEW_H + 2000} 0,${VIEW_H + 2000}`;
  const wallPolyPts = `0,-2000 ${VIEW_W},-2000 ${VIEW_W},${(wallYRight + 1).toFixed(1)} 0,${(wallYLeft + 1).toFixed(1)}`;
  const hazePolyPts = `0,${wallYLeft.toFixed(1)} ${VIEW_W},${wallYRight.toFixed(1)} ${VIEW_W},${(wallYRight + 22).toFixed(1)} 0,${(wallYLeft + 22).toFixed(1)}`;
  const gridOpacity = isIntro ? smoothstep(0.68, 1.0, introProgress) : 1;

  const ids = {
    wall: 'ks-wall-' + uid,
    floor: 'ks-floor-grad-' + uid,
    floorGlow: 'ks-floor-glow-' + uid,
    haze: 'ks-haze-' + uid,
    shade: 'ks-shade-' + uid,
    topShade: 'ks-top-shade-' + uid,
    sideShade: 'ks-side-shade-' + uid,
    blur: 'ks-blur-' + uid,
    blurSoft: 'ks-blur-soft-' + uid,
    tagShadow: 'ks-tag-shadow-' + uid,
    clip: 'ks-floor-clip-' + uid,
    vignette: 'ks-vignette-' + uid,
  };
  const shades = { face: ids.shade, top: ids.topShade, side: ids.sideShade };

  const labelWidth = estimateLabelWidth(label);
  const lagTop = activeCamera.project(
    LAG_BOX.x,
    (LAG_BOX.y0 ?? 0) + LAG_BOX.h,
    LAG_BOX.z,
  );
  const labelX = lagTop.x;
  const labelY = lagTop.y - 48;

  return (
    <div className="ks-hall" ref={hallRef} role="presentation">
      <svg
        className="ks-hall__svg ks-scene"
        viewBox={'0 0 ' + VIEW_W + ' ' + VIEW_H}
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id={ids.wall} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ks-hall-wall-top)" />
            <stop offset="100%" stopColor="var(--ks-hall-wall)" />
          </linearGradient>
          <linearGradient id={ids.floor} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ks-hall-floor-far)" />
            <stop offset="45%" stopColor="var(--ks-hall-floor)" />
            <stop offset="100%" stopColor="var(--ks-hall-floor-near)" />
          </linearGradient>
          <radialGradient id={ids.floorGlow} cx="50%" cy="54%" r="48%">
            <stop offset="0%" stopColor="var(--ks-hall-floor-sheen)" stopOpacity="0.22" />
            <stop offset="65%" stopColor="var(--ks-hall-floor-sheen)" stopOpacity="0.06" />
            <stop offset="100%" stopColor="var(--ks-hall-floor-sheen)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={ids.haze} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ks-hall-haze)" stopOpacity="0.85" />
            <stop offset="100%" stopColor="var(--ks-hall-haze)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={ids.shade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.24" />
            <stop offset="32%" stopColor="#ffffff" stopOpacity="0.02" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.11" />
          </linearGradient>
          <linearGradient id={ids.topShade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={ids.sideShade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.12" />
            <stop offset="48%" stopColor="#000000" stopOpacity="0.02" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.24" />
          </linearGradient>
          <radialGradient id={ids.vignette} cx="50%" cy="42%" r="82%">
            <stop offset="58%" stopColor="#000000" stopOpacity="0" />
            <stop offset="100%" stopColor="var(--ks-hall-vignette)" stopOpacity="0.18" />
          </radialGradient>
          <clipPath id={ids.clip}>
            <polygon points={floorClipPts} />
          </clipPath>
          <filter id={ids.blur} x="-70%" y="-220%" width="240%" height="540%">
            <feGaussianBlur stdDeviation="8" />
          </filter>
          <filter id={ids.blurSoft} x="-70%" y="-260%" width="240%" height="620%">
            <feGaussianBlur stdDeviation="2.4" />
          </filter>
          <filter id={ids.tagShadow} x="-25%" y="-40%" width="150%" height="220%">
            <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="var(--ks-tag-shadow)" floodOpacity="0.55" />
          </filter>
        </defs>

        <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={'url(#' + ids.floor + ')'} />
        <rect
          x="0"
          y="0"
          width={VIEW_W}
          height={VIEW_H}
          clipPath={'url(#' + ids.clip + ')'}
          fill={'url(#' + ids.floorGlow + ')'}
        />

        {/* 入场阶段：正方形地板从左上到右下大幅参差波浪起伏加载 */}
        {isIntro ? (
          <g clipPath={'url(#' + ids.clip + ')'}>
            {FLOOR_WAVE_TILES.map((tile) => {
              const localU = clamp((introProgress - tile.startAt) / 0.38, 0, 1);
              if (localU <= 0.005) return null;
              // 先从较深地底大幅升起并带强烈参差波峰过冲，再平滑落平到 y=0
              const rise = easeOutQuart(localU);
              const waveCrest = Math.sin(localU * Math.PI) * tile.crestAmp;
              const tileY = -3.6 * (1 - rise) + waveCrest;
              const fade = smoothstep(0, 0.26, localU);
              const settleFade = 1 - smoothstep(0.84, 1.0, introProgress);
              const op = fade * (0.28 + 0.72 * settleFade);

              const cx = (tile.x0 + tile.x1) * 0.5;
              const cz = (tile.z0 + tile.z1) * 0.5;
              const tileScale = 0.72 + 0.28 * easeOutCubic(localU);
              const tx0 = cx + (tile.x0 - cx) * tileScale;
              const tx1 = cx + (tile.x1 - cx) * tileScale;
              const tz0 = cz + (tile.z0 - cz) * tileScale;
              const tz1 = cz + (tile.z1 - cz) * tileScale;

              const p00 = activeCamera.project(tx0, tileY, tz0);
              const p10 = activeCamera.project(tx1, tileY, tz0);
              const p11 = activeCamera.project(tx1, tileY, tz1);
              const p01 = activeCamera.project(tx0, tileY, tz1);

              // 升起期间给近侧与侧面加立体厚度裙边，强化大幅波浪方块立体起伏感
              const skirtDepth = Math.max(0, (1 - localU) * 1.35 + waveCrest * 1.05);
              const hasSkirt = skirtDepth > 0.03;
              const s00 = hasSkirt
                ? activeCamera.project(tx0, tileY - skirtDepth, tz0)
                : null;
              const s10 = hasSkirt
                ? activeCamera.project(tx1, tileY - skirtDepth, tz0)
                : null;
              const sidePts =
                hasSkirt && s00 && s10
                  ? cx >= 0
                    ? [
                        p01,
                        p00,
                        s00,
                        activeCamera.project(tx0, tileY - skirtDepth, tz1),
                      ]
                    : [
                        p10,
                        p11,
                        activeCamera.project(tx1, tileY - skirtDepth, tz1),
                        s10,
                      ]
                  : null;

              return (
                <g key={tile.key} opacity={op.toFixed(3)}>
                  {s00 && s10 ? (
                    <polygon
                      points={ptsStr([p00, p10, s10, s00])}
                      fill="var(--ks-hall-line)"
                      fillOpacity="0.46"
                    />
                  ) : null}
                  {sidePts ? (
                    <polygon
                      points={ptsStr(sidePts)}
                      fill="var(--ks-hall-baseboard)"
                      fillOpacity="0.52"
                    />
                  ) : null}
                  <polygon
                    points={ptsStr([p00, p10, p11, p01])}
                    fill={
                      tile.alt === 0
                        ? 'var(--ks-hall-floor)'
                        : 'var(--ks-hall-floor-near)'
                    }
                    stroke="var(--ks-hall-line)"
                    strokeWidth="1.25"
                    strokeOpacity="0.72"
                  />
                </g>
              );
            })}
          </g>
        ) : null}

        <g
          clipPath={'url(#' + ids.clip + ')'}
          fill="none"
          strokeLinecap="round"
          opacity={gridOpacity}
        >
          {FLOOR_LINES_Z.map((lineZ) => {
            const left = activeCamera.project(-60, 0, lineZ);
            const right = activeCamera.project(60, 0, lineZ);
            return (
              <line
                key={'floor-z-' + lineZ}
                x1={left.x}
                y1={left.y}
                x2={right.x}
                y2={right.y}
                stroke="var(--ks-hall-line)"
                strokeWidth={lineZ > 20 ? 0.95 : 1.25}
                opacity={Math.max(0.1, 0.42 - (lineZ - 9.6) / 44)}
              />
            );
          })}
          {FLOOR_LINES_X.map((lineX) => {
            const far = activeCamera.project(lineX, 0, WALL_Z);
            const near = activeCamera.project(lineX, 0, 9.4);
            return (
              <line
                key={'floor-x-' + lineX}
                x1={far.x}
                y1={far.y}
                x2={near.x}
                y2={near.y}
                stroke="var(--ks-hall-line)"
                strokeWidth="1.3"
                opacity="0.48"
              />
            );
          })}
        </g>

        <polygon points={wallPolyPts} fill={'url(#' + ids.wall + ')'} />
        <line
          x1="0"
          y1={wallYLeft - 0.6}
          x2={VIEW_W}
          y2={wallYRight - 0.6}
          stroke="var(--ks-hall-baseboard)"
          strokeWidth="1.6"
          opacity="0.55"
        />
        <polygon
          points={hazePolyPts}
          fill={'url(#' + ids.haze + ')'}
          opacity="0.92"
        />

        {SORTED_BOXES.map((spec, index) => (
          <g key={spec.key}>
            <g
              className="ks-pop-shadow"
              style={{ animationDelay: index * 54 + 'ms' }}
            >
              <polygon
                points={footprint(spec, activeCamera, 1.18, 0.24, -0.14)}
                fill="var(--ks-shadow)"
                opacity="0.34"
                filter={'url(#' + ids.blur + ')'}
              />
              <polygon
                points={footprint(spec, activeCamera, 1.035, 0.04, -0.02)}
                fill="var(--ks-shadow)"
                opacity="0.58"
                filter={'url(#' + ids.blurSoft + ')'}
              />
            </g>
            <g className="ks-pop" style={{ animationDelay: index * 54 + 'ms' }}>
              <BoxSurface
                box={hoveredKey === spec.key ? { ...spec, tone: 'yellow' } : spec}
                camera={activeCamera}
                shades={shades}
              />
            </g>
          </g>
        ))}

        <g
          className="ks-hall-tag"
          filter={'url(#' + ids.tagShadow + ')'}
          opacity={isIntro ? smoothstep(0.65, 0.98, introProgress) : 1}
        >
          <rect
            x={labelX - labelWidth / 2}
            y={labelY}
            width={labelWidth}
            height="33"
            rx="11.5"
            fill="var(--ks-tag-bg)"
            stroke="var(--ks-tag-border)"
            strokeWidth="1"
          />
          <path
            d={
              'M' +
              (labelX - 6) +
              ' ' +
              (labelY + 32) +
              ' L' +
              labelX +
              ' ' +
              (labelY + 40) +
              ' L' +
              (labelX + 6) +
              ' ' +
              (labelY + 32) +
              ' Z'
            }
            fill="var(--ks-tag-bg)"
          />
          <text
            x={labelX}
            y={labelY + 21.5}
            textAnchor="middle"
            fontSize="13"
            fontWeight="600"
            fill="var(--ks-tag-text)"
          >
            {label}
          </text>
        </g>

        <rect
          x="0"
          y="0"
          width={VIEW_W}
          height={VIEW_H}
          fill={'url(#' + ids.vignette + ')'}
          pointerEvents="none"
        />
      </svg>

      {!isIntro ? (
        <FloorPetals
          camera={CAMERA}
          viewW={VIEW_W}
          viewH={VIEW_H}
          wallZ={WALL_Z}
          obstacles={BOXES}
        />
      ) : null}
    </div>
  );
}
