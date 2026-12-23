import { useEffect, useRef } from 'react';
import * as THREE from 'three';

import { readCoreTheme } from './core-mesh-shaders';

/**
 * 环绕中心球形建模的 3D 环形切分柱体阵（参照实景装置）。
 *
 * 几何与运动规律：
 * - 由一整个圆环（内半径 238px、外半径 400px）等分切出的 40 根细长梯形扇环柱体
 *   （默认 20 对 = 40 根；若协作智能体超过 40 个则自动扩容），越靠近中心越窄、
 *   越靠外越宽，相邻柱体之间保持均匀紧凑的缝隙，无贯穿连接圆环。
 * - 每两根主柱体（偶数位）中间的交错柱体（奇数位）与相邻柱体保持约 80° 的固定夹角，
 *   形成立体的纵深穿插层次。
 * - 围绕中心按顺时针顺序依次执行连续顺滑的延迟翻转波浪：整圈按 16 档阶梯梯度
 *   （每档 22.5°）分配延迟相位，始终同时呈现由平铺 → 微倾 → 半立 → 竖立的连续
 *   多角度梯度，无机械卡位停顿。
 * - 正面采用 6 种多样化立体凹凸哑光纹理（叠层板岩、锻打锤纹、建筑凹槽、
 *   斜纹编织、蜂窝压花、火山玄武岩），彻底摒弃尖锐晶面闪烁；背面采用低反光
 *   喷砂拉丝冷钛灰，翻转时呈现温润克制的实体雕塑质感。
 *
 * WebGL 不可用时静默退化为空容器。
 */
export const DEFAULT_PAIR_COUNT = 20;
export const KINETIC_RING_PAD = 48;

const CAMERA_FOV = 38;
const CAMERA_Z = 14;
const GEOMETRY_VARIANT_COUNT = 4;
const TEXTURE_VARIANT_COUNT = 6;

/* 与 VoteOrbit 880×820 舞台精确对齐：内盘半径 232px，外环半径 405px。 */
const INNER_RADIUS_PX = 238;
const OUTER_RADIUS_PX = 400;
const MID_RADIUS_PX = (INNER_RADIUS_PX + OUTER_RADIUS_PX) * 0.5;
const PILLAR_LENGTH_PX = OUTER_RADIUS_PX - INNER_RADIUS_PX;
const PILLAR_THICK_PX = 20;
const SECTOR_FILL_RATIO = 0.85;
const SECTOR_GAP_PX = 10;

/* 奇数位交错柱体与相邻偶数位柱体的基准夹角（约 79°）。 */
const INTERLEAVE_ANGLE_RAD = Math.PI * 0.44;
/* 整圈 360° 按 16 档阶梯梯度（每档 22.5°）分配延迟相位，并做连续顺滑翻转。 */
const STEPS_PER_TURN = 16;

export const computeKineticPairCount = (agentCount: number) =>
  Math.max(DEFAULT_PAIR_COUNT, Math.ceil(Math.max(agentCount, 0) / 2));

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/* 确定性 2D 哈希与值噪声，用于生成多样化立体凹凸高度场与微喷砂肌理。 */
const hash2 = (x: number, y: number, seed: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
};

const valueNoise2 = (x: number, y: number, seed: number) => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
};

const fbm2 = (x: number, y: number, seed: number, octaves = 4) => {
  let sum = 0;
  let amp = 0.52;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o += 1) {
    sum += valueNoise2(x * freq, y * freq, seed + o * 17.3) * amp;
    norm += amp;
    freq *= 2.05;
    amp *= 0.5;
  }
  return sum / norm;
};

/* 2D Voronoi 细胞距场，用于锻打锤纹凹坑与矿石气孔。 */
const voronoi2 = (x: number, y: number, seed: number) => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let f1 = 10;
  let f2 = 10;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const cx = ix + dx;
      const cy = iy + dy;
      const px = cx + 0.14 + hash2(cx, cy, seed) * 0.72;
      const py = cy + 0.14 + hash2(cx, cy, seed + 31.7) * 0.72;
      const dist = Math.hypot(x - px, y - py);
      if (dist < f1) {
        f2 = f1;
        f1 = dist;
      } else if (dist < f2) {
        f2 = dist;
      }
    }
  }
  return { f1, f2 };
};

/* 六边形网格距离场，用于建筑蜂窝压花浮雕。 */
const hexEdgeDist = (x: number, y: number) => {
  const s3 = 1.7320508;
  const rx = 1;
  const ry = s3;
  const hx = rx * 0.5;
  const hy = ry * 0.5;

  const ax = ((x % rx) + rx) % rx - hx;
  const ay = ((y % ry) + ry) % ry - hy;
  const bx = (((x - hx) % rx) + rx) % rx - hx;
  const by = (((y - hy) % ry) + ry) % ry - hy;

  const gx = ax * ax + ay * ay < bx * bx + by * by ? ax : bx;
  const gy = ax * ax + ay * ay < bx * bx + by * by ? ay : by;

  const px = Math.abs(gx);
  const py = Math.abs(gy);
  const d = Math.max(px * 0.8660254 + py * 0.5, py);
  return 0.5 - d;
};

type ReliefKind =
  | 'slate'
  | 'hammered'
  | 'fluted'
  | 'woven'
  | 'hex'
  | 'basalt';

const RELIEF_KINDS: ReliefKind[] = [
  'slate',
  'hammered',
  'fluted',
  'woven',
  'hex',
  'basalt',
];

/**
 * 计算 6 种不同风格立体凹凸纹理的归一化高度场 h ∈ [0, 1]。
 * u 沿柱体长度（0..1，宽高比 2:1），v 沿柱体宽度（0..1）。
 */
const sampleReliefHeight = (
  kind: ReliefKind,
  u: number,
  v: number,
  seed: number,
): number => {
  const x = u * 2.0; // 与 256×128 比例对齐，避免各向异性拉伸
  const y = v;

  switch (kind) {
    case 'slate': {
      // 1. 风化叠层板岩：斜向层理阶梯 + 微断裂缝 + 细颗粒矿面
      const warp = (fbm2(x * 2.8, y * 3.4, seed + 2.1, 3) - 0.5) * 0.3;
      const strata = (x * 3.6 + y * 1.4 + warp * 2.2) % 1;
      const stepProfile =
        smoothstep(0.05, 0.22, strata) *
        (1 - smoothstep(0.82, 0.98, strata) * 0.42);
      const crackNoise = Math.abs(
        fbm2(x * 6.2, y * 7.5, seed + 8.4, 3) - 0.5,
      );
      const crack = smoothstep(0.028, 0.09, crackNoise);
      const grain = (fbm2(x * 16, y * 16, seed + 14.2, 2) - 0.5) * 0.14;
      return clamp01(0.18 + stepProfile * 0.66 * crack + grain);
    }

    case 'hammered': {
      // 2. 手工锻打锤纹：圆润凹坑 + 柔和锤脊，哑光铸铁/锻铜触感
      const { f1, f2 } = voronoi2(x * 3.8, y * 3.8, seed + 5.3);
      const bowl = smoothstep(0.06, 0.64, f1);
      const ridge = smoothstep(0.18, 0.0, f2 - f1) * 0.3;
      const fine = (fbm2(x * 14, y * 14, seed + 19.1, 3) - 0.5) * 0.1;
      return clamp01(0.14 + bowl * 0.62 + ridge + fine);
    }

    case 'fluted': {
      // 3. 建筑精密凹槽：沿径向的清晰立体圆弧肋条 + 细微横向铣削刀纹
      const ribs = 6.5;
      const phase = (y * ribs) % 1;
      const flute = Math.sin(phase * Math.PI);
      const bevel = Math.pow(Math.max(0, flute), 0.72);
      const crossBand = Math.sin(x * Math.PI * 5.0) * 0.08;
      const microTool =
        (valueNoise2(x * 36, y * 7, seed + 23.5) - 0.5) * 0.08;
      return clamp01(0.1 + bevel * 0.8 + crossBand + microTool);
    }

    case 'woven': {
      // 4. 斜纹编织浮雕：清晰交错的经纬立体织带起伏
      const freq = 5.6;
      const gx = x * freq;
      const gy = y * freq;
      const cellX = Math.floor(gx);
      const cellY = Math.floor(gy);
      const fx = gx - cellX;
      const fy = gy - cellY;
      const diag = (cellX + cellY) % 2 === 0;
      const strandA =
        Math.sin(fx * Math.PI) * (0.52 + 0.48 * Math.sin(fy * Math.PI));
      const strandB =
        Math.sin(fy * Math.PI) * (0.52 + 0.48 * Math.sin(fx * Math.PI));
      const primary = diag ? strandA : strandB;
      const secondary = (diag ? strandB : strandA) * 0.36;
      const weave = Math.max(primary, secondary);
      const fiber = (fbm2(x * 20, y * 20, seed + 11.7, 2) - 0.5) * 0.08;
      return clamp01(0.08 + weave * 0.84 + fiber);
    }

    case 'hex': {
      // 5. 六边形蜂窝压花：精密微凸框边 + 略凹磨砂芯面
      const edge = hexEdgeDist(x * 4.1, y * 4.1);
      const wall = 1 - smoothstep(0.035, 0.14, edge);
      const innerDome = smoothstep(0.12, 0.34, edge) * 0.24;
      const grit = (fbm2(x * 18, y * 18, seed + 27.4, 2) - 0.5) * 0.09;
      return clamp01(0.16 + wall * 0.68 + innerDome + grit);
    }

    case 'basalt':
    default: {
      // 6. 火山玄武岩蚀刻：粗矿砂岩基底 + 深浅错落的气孔凹坑 + 风蚀沟槽
      const baseRock = fbm2(x * 4.2, y * 4.2, seed + 3.8, 4);
      const { f1: poreA } = voronoi2(x * 6.0, y * 6.0, seed + 41.2);
      const { f1: poreB } = voronoi2(x * 11.0 + 3.1, y * 11.0, seed + 53.6);
      const pitA = smoothstep(0.12, 0.32, poreA);
      const pitB = smoothstep(0.1, 0.28, poreB);
      const groove = smoothstep(
        0.34,
        0.52,
        Math.abs(fbm2(x * 2.6, y * 6.8, seed + 61.1, 3) - 0.5) + 0.34,
      );
      const grain = (valueNoise2(x * 28, y * 28, seed + 72.3) - 0.5) * 0.1;
      return clamp01(
        0.2 + baseRock * 0.58 * pitA * (0.62 + 0.38 * pitB) * groove + grain,
      );
    }
  }
};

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

const mixRgb = (a: RgbTuple, b: RgbTuple, t: number): RgbTuple => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/**
 * 根据圆环色盘角度 hueDeg 生成 4 层邻近多重晕染色盘：
 * 整体严格遵循 360° 色盘顺序，单颗内部由邻近色相 (-30° / 0° / +28° / +54°) 交融晕染，
 * 保持克制高级的艺术哑光矿石/琉璃质感，避免廉价荧光彩虹感。
 */
const buildWheelPalette = (
  hueDeg: number,
  isDark: boolean,
): [RgbTuple, RgbTuple, RgbTuple, RgbTuple] => {
  if (isDark) {
    return [
      hslToRgb(hueDeg - 28, 0.36, 0.16), // 深沉暗底
      hslToRgb(hueDeg, 0.52, 0.36), // 主色盘流彩
      hslToRgb(hueDeg + 28, 0.58, 0.56), // 邻近亮晕染
      hslToRgb(hueDeg + 54, 0.46, 0.74), // 丝绸柔光点缀
    ];
  }
  return [
    hslToRgb(hueDeg - 26, 0.34, 0.22), // 沉稳深调
    hslToRgb(hueDeg, 0.48, 0.4), // 主色盘流彩
    hslToRgb(hueDeg + 28, 0.54, 0.6), // 邻近亮晕染
    hslToRgb(hueDeg + 54, 0.42, 0.78), // 柔光高光点缀
  ];
};

interface ReliefGeometryMaps {
  width: number;
  height: number;
  heights: Float32Array;
  cavities: Float32Array;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * 为 6 种凹凸纹理之一烘焙复用的切线空间法线贴图、哑光粗糙度贴图与高度/凹槽 AO 缓存。
 */
const createReliefSharedMaps = (
  kind: ReliefKind,
  seed: number,
  anisotropy: number,
): ReliefGeometryMaps => {
  const width = 192;
  const height = 96;
  const heights = new Float32Array(width * height);
  const cavities = new Float32Array(width * height);

  for (let py = 0; py < height; py += 1) {
    const v = py / (height - 1);
    for (let px = 0; px < width; px += 1) {
      const u = px / (width - 1);
      heights[py * width + px] = sampleReliefHeight(kind, u, v, seed);
    }
  }

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = width;
  normalCanvas.height = height;
  const normalCtx = normalCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = width;
  roughCanvas.height = height;
  const roughCtx = roughCanvas.getContext('2d');

  if (normalCtx && roughCtx) {
    const normalImg = normalCtx.createImageData(width, height);
    const roughImg = roughCtx.createImageData(width, height);

    const sampleH = (x: number, y: number) => {
      const cx = Math.max(0, Math.min(width - 1, x));
      const cy = Math.max(0, Math.min(height - 1, y));
      return heights[cy * width + cx];
    };

    const normalStrength = 5.4;

    for (let py = 0; py < height; py += 1) {
      for (let px = 0; px < width; px += 1) {
        const idx = py * width + px;
        const p4 = idx * 4;
        const h = heights[idx];

        const tl = sampleH(px - 1, py - 1);
        const t = sampleH(px, py - 1);
        const tr = sampleH(px + 1, py - 1);
        const l = sampleH(px - 1, py);
        const r = sampleH(px + 1, py);
        const bl = sampleH(px - 1, py + 1);
        const b = sampleH(px, py + 1);
        const br = sampleH(px + 1, py + 1);

        const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * normalStrength;
        const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * normalStrength;
        const invLen = 1 / Math.hypot(dX, dY, 1);

        normalImg.data[p4] = Math.round((-dX * invLen * 0.5 + 0.5) * 255);
        normalImg.data[p4 + 1] = Math.round((-dY * invLen * 0.5 + 0.5) * 255);
        normalImg.data[p4 + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
        normalImg.data[p4 + 3] = 255;

        const avgNeighbor = (tl + t + tr + l + r + bl + b + br) * 0.125;
        const cavity = clamp01(0.5 + (h - avgNeighbor) * 3.2);
        cavities[idx] = cavity;

        // 凹处约 0.88 极哑光，凸脊约 0.56 柔和漫射，彻底杜绝晶体闪烁
        const rough = clamp01(0.88 - h * 0.3 - (cavity - 0.5) * 0.08);
        const roughByte = Math.round(rough * 255);
        roughImg.data[p4] = roughByte;
        roughImg.data[p4 + 1] = roughByte;
        roughImg.data[p4 + 2] = roughByte;
        roughImg.data[p4 + 3] = 255;
      }
    }

    normalCtx.putImageData(normalImg, 0, 0);
    roughCtx.putImageData(roughImg, 0, 0);
  }

  const configure = (canvas: HTMLCanvasElement) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    width,
    height,
    heights,
    cavities,
    normalMap: configure(normalCanvas),
    roughnessMap: configure(roughCanvas),
  };
};

/**
 * 为圆环第 i 颗柱体合成专属的「色盘多重流体晕染 × 立体凹凸 AO」漫反射贴图。
 */
const createWheelWashAlbedoMap = (
  hueDeg: number,
  relief: ReliefGeometryMaps,
  seed: number,
  isDark: boolean,
  anisotropy: number,
): THREE.CanvasTexture => {
  const { width, height, heights, cavities } = relief;
  const [c0, c1, c2, c3] = buildWheelPalette(hueDeg, isDark);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const img = ctx.createImageData(width, height);
    const angle = 0.42 + ((seed * 0.37) % 1.4);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    for (let py = 0; py < height; py += 1) {
      const v = py / (height - 1);
      for (let px = 0; px < width; px += 1) {
        const u = px / (width - 1);
        const idx = py * width + px;
        const p4 = idx * 4;

        // 域扭曲流体晕染：单颗内部呈现多层次邻近色彩自然交融
        const rx = (u - 0.5) * 2.4;
        const ry = (v - 0.5) * 1.4;
        const gx = rx * cosA - ry * sinA + 2.2;
        const gy = rx * sinA + ry * cosA + 2.2;

        const qx = fbm2(gx * 1.35, gy * 1.35, seed, 2);
        const qy = fbm2(gx * 1.35 + 3.9, gy * 1.35 + 1.7, seed + 8.3, 2);
        const flow = fbm2(
          gx * 1.45 + qx * 1.9,
          gy * 1.45 + qy * 1.9,
          seed + 19.7,
          3,
        );
        const vein = Math.pow(clamp01(1 - Math.abs(flow * 2 - 1)), 2.3);

        let rgb = mixRgb(c0, c1, clamp01(flow * 1.35));
        rgb = mixRgb(
          rgb,
          c2,
          clamp01((qx * 0.52 + flow * 0.65 - 0.24) * 1.35),
        );
        rgb = mixRgb(rgb, c3, vein * 0.45);

        // 叠加凹凸高度场与局部 Cavity AO，让立体雕刻起伏在多重晕染上依然刀刻般清晰
        const h = heights[idx];
        const cavity = cavities[idx];
        const aoFactor = 0.64 + h * 0.42 + (cavity - 0.5) * 0.34;

        img.data[p4] = Math.max(0, Math.min(255, Math.round(rgb[0] * aoFactor)));
        img.data[p4 + 1] = Math.max(
          0,
          Math.min(255, Math.round(rgb[1] * aoFactor)),
        );
        img.data[p4 + 2] = Math.max(
          0,
          Math.min(255, Math.round(rgb[2] * aoFactor)),
        );
        img.data[p4 + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
};

/**
 * 背面（-Z 冷钛灰）低反光阳极氧化喷砂 + 细拉丝肌理套装：
 * 将实际粗糙度控制在 0.68 ~ 0.84，彻底压制过度刺眼的镜面反光，同时用细微明暗肌理避免呆板纯平。
 */
const createMatteBackTextures = (isDark: boolean, anisotropy: number) => {
  const width = 256;
  const height = 128;
  const heights = new Float32Array(width * height);

  for (let py = 0; py < height; py += 1) {
    const v = py / (height - 1);
    const streak = hash2(py, 3.7, 19.4);
    for (let px = 0; px < width; px += 1) {
      const u = px / (width - 1);
      const bead = valueNoise2(u * 48, v * 24, 91.2);
      const brush = valueNoise2(u * 6, v * 58, 37.5);
      heights[py * width + px] = clamp01(
        0.5 + (streak - 0.5) * 0.24 + (brush - 0.5) * 0.36 + (bead - 0.5) * 0.28,
      );
    }
  }

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = width;
  albedoCanvas.height = height;
  const albedoCtx = albedoCanvas.getContext('2d');

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = width;
  normalCanvas.height = height;
  const normalCtx = normalCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = width;
  roughCanvas.height = height;
  const roughCtx = roughCanvas.getContext('2d');

  if (albedoCtx && normalCtx && roughCtx) {
    const albedoImg = albedoCtx.createImageData(width, height);
    const normalImg = normalCtx.createImageData(width, height);
    const roughImg = roughCtx.createImageData(width, height);

    const sampleH = (x: number, y: number) => {
      const cx = Math.max(0, Math.min(width - 1, x));
      const cy = Math.max(0, Math.min(height - 1, y));
      return heights[cy * width + cx];
    };

    const baseBack = isDark ? 148 : 146;

    for (let py = 0; py < height; py += 1) {
      for (let px = 0; px < width; px += 1) {
        const idx = py * width + px;
        const p4 = idx * 4;
        const h = heights[idx];

        const dX = (sampleH(px + 1, py) - sampleH(px - 1, py)) * 1.65;
        const dY = (sampleH(px, py + 1) - sampleH(px, py - 1)) * 1.65;
        const invLen = 1 / Math.hypot(dX, dY, 1);

        normalImg.data[p4] = Math.round((-dX * invLen * 0.5 + 0.5) * 255);
        normalImg.data[p4 + 1] = Math.round((-dY * invLen * 0.5 + 0.5) * 255);
        normalImg.data[p4 + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
        normalImg.data[p4 + 3] = 255;

        const shade = Math.max(
          95,
          Math.min(182, Math.round(baseBack + (h - 0.5) * 24)),
        );
        albedoImg.data[p4] = shade - 4;
        albedoImg.data[p4 + 1] = shade;
        albedoImg.data[p4 + 2] = Math.min(255, shade + 8);
        albedoImg.data[p4 + 3] = 255;

        // 0.68 ~ 0.84 温润哑光喷砂粗糙度，柔和漫反射绝不刺眼反白
        const roughByte = Math.round(clamp01(0.68 + (1 - h) * 0.16) * 255);
        roughImg.data[p4] = roughByte;
        roughImg.data[p4 + 1] = roughByte;
        roughImg.data[p4 + 2] = roughByte;
        roughImg.data[p4 + 3] = 255;
      }
    }

    albedoCtx.putImageData(albedoImg, 0, 0);
    normalCtx.putImageData(normalImg, 0, 0);
    roughCtx.putImageData(roughImg, 0, 0);
  }

  const albedoMap = new THREE.CanvasTexture(albedoCanvas);
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.anisotropy = anisotropy;
  albedoMap.needsUpdate = true;

  const normalMap = new THREE.CanvasTexture(normalCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.anisotropy = anisotropy;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = anisotropy;
  roughnessMap.needsUpdate = true;

  return { albedoMap, normalMap, roughnessMap };
};

/**
 * 合并重合顶点的法线：保留 BoxGeometry 6 个面各自的 UV 与正反面材质分组，
 * 同时让相邻面交界处法线 100% 连续平滑，彻底消除生硬方盒棱线。
 */
const smoothNormalsByPosition = (geo: THREE.BufferGeometry) => {
  geo.computeVertexNormals();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const accum = new Map<string, [number, number, number]>();

  const keyOf = (i: number) =>
    `${Math.round(pos.getX(i) * 10000)}_${Math.round(pos.getY(i) * 10000)}_${Math.round(pos.getZ(i) * 10000)}`;

  for (let i = 0; i < pos.count; i += 1) {
    const key = keyOf(i);
    const cur = accum.get(key);
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    if (cur) {
      cur[0] += nx;
      cur[1] += ny;
      cur[2] += nz;
    } else {
      accum.set(key, [nx, ny, nz]);
    }
  }

  for (let i = 0; i < pos.count; i += 1) {
    const sum = accum.get(keyOf(i));
    if (!sum) continue;
    const len = Math.hypot(sum[0], sum[1], sum[2]) || 1;
    norm.setXYZ(i, sum[0] / len, sum[1] / len, sum[2] / len);
  }
  norm.needsUpdate = true;
};

/**
 * 构建由圆环等分切出的圆润梯形扇环柱体（内窄外宽，全向大圆角胶囊/鹅卵石轮廓）。
 * 保持平滑跨面法线与温润起伏，立体凹凸细节由 6 种多样化法线/AO/粗糙度贴图呈现。
 *
 * BoxGeometry 面组顺序：
 * 0: +X（外端面，曜石）   1: -X（内端面，曜石）
 * 2: +Y（窄侧面，曜石）   3: -Y（窄侧面，冷钛灰）
 * 4: +Z（宽正面，多样化凹凸纹理） 5: -Z（宽背面，哑光喷砂冷钛灰）
 */
const buildWedgePillarGeometry = ({
  length,
  innerRadius,
  outerRadius,
  thickness,
  halfSectorRad,
  gap,
  seed,
}: {
  length: number;
  innerRadius: number;
  outerRadius: number;
  thickness: number;
  halfSectorRad: number;
  gap: number;
  seed: number;
}) => {
  const segX = 24;
  const segY = 12;
  const segZ = 8;
  // 先以单位宽度 1 构建高细分方柱，再通过 3D 超椭圆圆角映射塑造成圆润饱满的扇环柱体。
  const geo = new THREE.BoxGeometry(length, 1, thickness, segX, segY, segZ);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const halfX = length * 0.5;
  const halfZ = thickness * 0.5;
  const tanHalf = Math.tan(halfSectorRad);
  const minWidth = thickness * 0.52;
  const gentleRelief = thickness * 0.085;

  for (let i = 0; i < pos.count; i += 1) {
    const rawX = pos.getX(i);
    const nx = Math.max(-1, Math.min(1, rawX / halfX)); // [-1, 1]
    const ny = Math.max(-1, Math.min(1, pos.getY(i) * 2)); // [-1, 1]
    const nz = Math.max(-1, Math.min(1, pos.getZ(i) / halfZ)); // [-1, 1]

    // 1. 横截面 (ny, nz) 柔和圆角映射：将方正截面变为饱满圆润的胶囊/鹅卵石截面
    const ax = Math.abs(nx);
    const ay = Math.abs(ny);
    const az = Math.abs(nz);
    const crossP = 2.4;
    const crossNorm = Math.pow(
      Math.pow(ay, crossP) + Math.pow(az, crossP) + 1e-8,
      1 / crossP,
    );
    const crossMax = Math.max(ay, az, 1e-6);
    const crossScale = crossMax / crossNorm;
    let sy = ny * crossScale;
    let sz = nz * crossScale;

    // 2. 两端 (|nx| 接近 1) 圆润收口与弧形端头，彻底消除平直方头与尖角
    const endStart = 0.72;
    let sx = nx;
    if (ax > endStart) {
      const t = (ax - endStart) / (1 - endStart); // 0 -> 1
      const tipCurve = Math.sqrt(Math.max(0.06, 1 - t * t * 0.88));
      sy *= 0.28 + 0.72 * tipCurve;
      sz *= 0.34 + 0.66 * tipCurve;
      // 端面随截面边缘微微内收，形成圆润倒角端盖
      const edgeRadial = Math.min(1, Math.hypot(sy, sz));
      const capPull = (1 - Math.sqrt(Math.max(0.1, 1 - edgeRadial * edgeRadial * 0.65))) * 0.065;
      sx = Math.sign(nx) * Math.max(0, ax - capPull * t);
    }

    const x = sx * halfX;
    const u = clamp01((x + halfX) / length);
    const r = innerRadius + u * (outerRadius - innerRadius);
    const widthAtX = Math.max(
      minWidth,
      2 * r * tanHalf * SECTOR_FILL_RATIO - gap,
    );
    const y = sy * widthAtX * 0.5;
    let z = sz * halfZ * 1.12;

    // 3. 宽正面 (+Z) 叠加轻微枕形饱满拱起与低频有机起伏
    if (nz > 0.15) {
      const topWeight = smoothstep(0.15, 0.9, nz);
      const dome = Math.max(0, 1 - sx * sx * 0.62 - sy * sy * 0.75);
      const swell = fbm2(u * 2.6 + 0.7, sy * 0.8 + 0.5, seed, 3) - 0.5;
      z += topWeight * (dome * thickness * 0.14 + swell * gentleRelief * dome);
    }

    pos.setXYZ(i, x, y, z);
  }

  smoothNormalsByPosition(geo);
  return geo;
};

/* 柔和中性漫射影棚环境：大幅压低亮箱过曝，提供克制立体的暗部与轮廓过渡。 */
const buildStudioEnvMap = (renderer: THREE.WebGLRenderer, isDark: boolean) => {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(isDark ? 0x1a1e26 : 0x242932);

  const addPanel = (
    color: number,
    w: number,
    h: number,
    pos: [number, number, number],
    look: [number, number, number],
  ) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
    );
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(look[0], look[1], look[2]);
    envScene.add(mesh);
  };

  addPanel(0x9ca5b3, 20, 9, [-3, 10, 6], [0, 0, 0]);
  addPanel(0x838d9c, 8, 16, [-12, 2, 6], [0, 0, 0]);
  addPanel(0x788291, 8, 16, [12, -1, 6], [0, 0, 0]);
  addPanel(0x6d7685, 14, 7, [0, -8, 9], [0, 0, 0]);
  addPanel(0x12151b, 22, 18, [0, 0, -12], [0, 0, 0]);

  const rt = pmrem.fromScene(envScene, 0.06);
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();
  return rt;
};

interface PillarEntry {
  mesh: THREE.Mesh;
  index: number;
  baseAngle: number;
  delay: number;
  revealStart: number | null;
  isAnchor: boolean;
}

interface VoteKineticRingProps {
  running?: boolean;
  agentCount?: number;
  entranceActive?: boolean;
  landedAnchors?: ReadonlySet<number>;
  cascadeStarted?: boolean;
}

const VoteKineticRing = ({
  running = false,
  agentCount = 0,
  entranceActive = false,
  landedAnchors,
  cascadeStarted = false,
}: VoteKineticRingProps) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const runningRef = useRef(running);
  runningRef.current = running;
  const entranceActiveRef = useRef(entranceActive);
  entranceActiveRef.current = entranceActive;
  const landedAnchorsRef = useRef<ReadonlySet<number> | undefined>(
    landedAnchors,
  );
  landedAnchorsRef.current = landedAnchors;
  const cascadeStartedRef = useRef(cascadeStarted);
  cascadeStartedRef.current = cascadeStarted;

  const pairCount = computeKineticPairCount(agentCount);
  const totalCount = pairCount * 2;

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || typeof WebGLRenderingContext === 'undefined') return;

    const width = mount.clientWidth;
    const height = mount.clientHeight;
    if (!width || !height) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return;
    }

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setSize(width, height);
    renderer.setPixelRatio(pixelRatio);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mount.appendChild(renderer.domElement);

    const theme = readCoreTheme();
    const scene = new THREE.Scene();
    const envRT = buildStudioEnvMap(renderer, theme.isDark);
    scene.environment = envRT.texture;

    const camera = new THREE.PerspectiveCamera(
      CAMERA_FOV,
      width / height,
      0.1,
      100,
    );
    camera.position.set(0, 0, CAMERA_Z);

    const ambient = new THREE.AmbientLight(
      0xf2f5fa,
      theme.isDark ? 0.96 : 0.88,
    );
    scene.add(ambient);

    // 侧上方掠射主光：专门勾勒 6 种立体凹凸纹理的明暗起伏，避免正打闪白
    const keyLight = new THREE.DirectionalLight(0xf7f9fc, 1.55);
    keyLight.position.set(-7, 9, 8.5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xcfd7e3, 0.85);
    rimLight.position.set(10, -4, 6.5);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xb6c0cf, 0.62);
    fillLight.position.set(-8, -7, 7);
    scene.add(fillLight);

    // 柔和跟随指针的掠光，大幅降低强度防止高光过曝
    const pointerLight = new THREE.PointLight(0xf2f5fa, 3.6, 22, 1.8);
    pointerLight.position.set(0, 3, 7);
    scene.add(pointerLight);

    const visibleH = 2 * CAMERA_Z * Math.tan((CAMERA_FOV * Math.PI) / 360);
    const pxToWorld = visibleH / height;
    const innerRadius = INNER_RADIUS_PX * pxToWorld;
    const outerRadius = OUTER_RADIUS_PX * pxToWorld;
    const midRadius = MID_RADIUS_PX * pxToWorld;
    const pillarLength = PILLAR_LENGTH_PX * pxToWorld;
    const scaleRatio = Math.min(1, DEFAULT_PAIR_COUNT / pairCount);
    const pillarThick =
      PILLAR_THICK_PX * pxToWorld * Math.max(0.65, scaleRatio);
    const gap = SECTOR_GAP_PX * pxToWorld * Math.max(0.6, scaleRatio);
    const halfSectorRad = Math.PI / totalCount;

    const maxAnisotropy = Math.min(
      8,
      renderer.capabilities.getMaxAnisotropy(),
    );

    // 背面材质：低反光哑光喷砂冷钛灰（压低金属度与环境反射，提高粗糙度并带细微肌理）
    const matteBackTextures = createMatteBackTextures(
      theme.isDark,
      maxAnisotropy,
    );
    const backMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: matteBackTextures.albedoMap,
      metalness: 0.22,
      roughness: 1.0,
      roughnessMap: matteBackTextures.roughnessMap,
      normalMap: matteBackTextures.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      envMapIntensity: theme.isDark ? 0.42 : 0.36,
    });

    // 6 套复用的立体凹凸法线/粗糙度贴图
    const reliefSharedList: ReliefGeometryMaps[] = [];
    for (let t = 0; t < TEXTURE_VARIANT_COUNT; t += 1) {
      const kind = RELIEF_KINDS[t % RELIEF_KINDS.length];
      reliefSharedList.push(
        createReliefSharedMaps(kind, 4.1 + t * 17.9, maxAnisotropy),
      );
    }

    const geometries = Array.from({ length: GEOMETRY_VARIANT_COUNT }, (_, v) =>
      buildWedgePillarGeometry({
        length: pillarLength,
        innerRadius,
        outerRadius,
        thickness: pillarThick,
        halfSectorRad,
        gap,
        seed: 2.3 + v * 13.7,
      }),
    );

    const ringGroup = new THREE.Group();
    scene.add(ringGroup);

    const pillarAlbedoMaps: THREE.CanvasTexture[] = [];
    const pillarFrontMaterials: THREE.MeshStandardMaterial[] = [];

    const entries: PillarEntry[] = [];
    for (let i = 0; i < totalCount; i += 1) {
      // 从 12 点钟方向顺时针等分排布，同步沿 360° 色盘走完一整轮渐变
      const theta = Math.PI * 0.5 - (i * Math.PI * 2) / totalCount;
      const isEven = i % 2 === 0;
      const wheelHue = (348 + (i / totalCount) * 360) % 360;

      const pivot = new THREE.Group();
      pivot.position.set(
        Math.cos(theta) * midRadius,
        Math.sin(theta) * midRadius,
        0,
      );
      // 局部 +X 沿径向朝外（梯形宽端），局部 +Y 沿圆环切向（翻转轴），局部 +Z 朝向镜头
      pivot.rotation.z = theta;

      // 错落分配 6 种立体凹凸纹理，避免相邻柱体重复
      const texIndex =
        (i + Math.floor(i / TEXTURE_VARIANT_COUNT) * 2) % TEXTURE_VARIANT_COUNT;
      const relief = reliefSharedList[texIndex];
      const albedoMap = createWheelWashAlbedoMap(
        wheelHue,
        relief,
        5.3 + i * 7.1,
        theme.isDark,
        maxAnisotropy,
      );
      pillarAlbedoMaps.push(albedoMap);

      const frontMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: albedoMap,
        normalMap: relief.normalMap,
        normalScale: new THREE.Vector2(1.9, 1.9),
        roughness: 1.0,
        roughnessMap: relief.roughnessMap,
        metalness: theme.isDark ? 0.24 : 0.18,
        envMapIntensity: theme.isDark ? 0.62 : 0.48,
      });
      pillarFrontMaterials.push(frontMat);

      const mesh = new THREE.Mesh(geometries[i % GEOMETRY_VARIANT_COUNT], [
        frontMat, // +X
        frontMat, // -X
        frontMat, // +Y
        backMaterial, // -Y
        frontMat, // +Z（色盘多重晕染 × 立体凹凸正面）
        backMaterial, // -Z（低反光哑光冷钛灰背面）
      ]);
      pivot.add(mesh);
      ringGroup.add(pivot);

      entries.push({
        mesh,
        index: i,
        // 奇数位柱体与两侧偶数位柱体始终保持约 79° 夹角
        baseAngle: isEven ? 0 : INTERLEAVE_ANGLE_RAD,
        // 按 16 档阶梯梯度（每档 22.5°）分配顺时针延迟相位
        delay: Math.floor((i * STEPS_PER_TURN) / totalCount) / STEPS_PER_TURN,
        revealStart: null,
        isAnchor: false,
      });
    }

    let cascadeT0: number | null = null;

    const applyPose = (cycles: number, now: number) => {
      const inEntrance = entranceActiveRef.current;
      const landed = landedAnchorsRef.current;
      const cascade = cascadeStartedRef.current;

      if (inEntrance && cascade && cascadeT0 === null) {
        cascadeT0 = now;
      }
      if (!inEntrance) {
        cascadeT0 = null;
      }

      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const targetRotY =
          entry.baseAngle + (cycles - entry.delay) * Math.PI * 2;

        if (!inEntrance) {
          entry.mesh.visible = true;
          entry.mesh.scale.setScalar(1);
          entry.mesh.rotation.y = targetRotY;
          continue;
        }

        // 1. 首批锚点：对应降落形变卡片抵达落点瞬间原地接管
        if (entry.revealStart === null && landed?.has(entry.index)) {
          entry.revealStart = now;
          entry.isAnchor = true;
        }

        // 2. 其余柱体：待首批锚点全部落定后，按顺时针波浪依次出现
        if (entry.revealStart === null && cascadeT0 !== null) {
          const staggerMs = entry.index * 22;
          if (now >= cascadeT0 + staggerMs) {
            entry.revealStart = cascadeT0 + staggerMs;
            entry.isAnchor = false;
          }
        }

        if (entry.revealStart === null) {
          entry.mesh.visible = false;
          continue;
        }

        entry.mesh.visible = true;
        const dur = entry.isAnchor ? 220 : 360;
        const p = clamp01((now - entry.revealStart) / dur);
        const eased = 1 - Math.pow(1 - p, 3);
        const s = entry.isAnchor ? 0.92 + 0.08 * eased : 0.04 + 0.96 * eased;
        entry.mesh.scale.setScalar(s);
        // 锚点原地零角度跳变接管；其余柱体伴随轻盈翻转到位
        const spinOffset = entry.isAnchor ? 0 : (1 - eased) * 0.85;
        entry.mesh.rotation.y = targetRotY - spinOffset;
      }
    };

    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    let frameId = 0;
    let lastNow = performance.now();
    // 初始相位：静态帧即展现完整 360° 多角度阶梯梯度
    let cycles = 0.12;
    // 完整 360° 阶梯翻转频率（周期/秒）：待机约 4.4s/全圈（2.2s/半圈），运行中约 2.8s/全圈
    let currentRate = runningRef.current ? 1 / 2.8 : 1 / 4.4;

    const animate = (now: number) => {
      const dt = Math.min((now - lastNow) * 0.001, 0.05);
      lastNow = now;
      const targetRate = runningRef.current ? 1 / 2.8 : 1 / 4.4;
      currentRate += (targetRate - currentRate) * 0.05;
      cycles += dt * currentRate;

      applyPose(cycles, now);
      renderer.render(scene, camera);
      frameId = requestAnimationFrame(animate);
    };

    if (reduceMotion) {
      applyPose(cycles, lastNow);
      renderer.render(scene, camera);
    } else {
      frameId = requestAnimationFrame(animate);
    }

    const handlePointerMove = (event: PointerEvent) => {
      const rect = mount.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
      pointerLight.position.set(nx * 6.5, ny * 6.5, 7);
    };

    const handleResize = () => {
      const nextW = mount.clientWidth;
      const nextH = mount.clientHeight;
      if (!nextW || !nextH) return;
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);
    };

    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(handleResize);
    observer?.observe(mount);
    window.addEventListener('pointermove', handlePointerMove);

    return () => {
      cancelAnimationFrame(frameId);
      observer?.disconnect();
      window.removeEventListener('pointermove', handlePointerMove);
      geometries.forEach((g) => g.dispose());
      pillarFrontMaterials.forEach((m) => m.dispose());
      pillarAlbedoMaps.forEach((t) => t.dispose());
      reliefSharedList.forEach((r) => {
        r.normalMap.dispose();
        r.roughnessMap.dispose();
      });
      backMaterial.dispose();
      matteBackTextures.albedoMap.dispose();
      matteBackTextures.normalMap.dispose();
      matteBackTextures.roughnessMap.dispose();
      envRT.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, [pairCount, totalCount]);

  return (
    <div
      ref={mountRef}
      data-testid="vote-kinetic-ring"
      data-bar-count={totalCount}
      aria-hidden="true"
      className="pointer-events-none absolute z-20"
      style={{
        inset: -KINETIC_RING_PAD,
      }}
    />
  );
};

export default VoteKineticRing;
