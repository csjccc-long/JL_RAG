import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Camera3D } from './model';

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

function hash3(x: number, y: number, z: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return h - Math.floor(h);
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  return lerp(
    lerp(
      lerp(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), ux),
      lerp(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), ux),
      uy,
    ),
    lerp(
      lerp(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), ux),
      lerp(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), ux),
      uy,
    ),
    uz,
  );
}

/** Multi-octave vertical-striated ridged FBM matching real carved glacial ice-rock */
function glacierMacroNoise(x: number, y: number, z: number): number {
  let sum = 0;
  let amp = 0.54;
  let fx = 2.8;
  let fy = 1.25; // Elongated vertically -> bold vertical glacial erosion flutes
  let norm = 0;
  for (let i = 0; i < 4; i += 1) {
    const n = noise3(x * fx, y * fy, z * fx);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += ridge * ridge * amp;
    norm += amp;
    amp *= 0.48;
    fx *= 2.06;
    fy *= 1.98;
  }
  return sum / norm; // [0..1]
}

/** 3D Voronoi cell ID for organic blocky chipping (instead of a flat horizontal wipe) */
function voronoiCellTime(x: number, y: number, z: number, seed: number): number {
  const sx = x * 3.1 + seed * 7.3;
  const sy = y * 5.2 + seed * 4.1;
  const sz = z * 3.1 + seed * 11.7;
  const ix = Math.floor(sx);
  const iy = Math.floor(sy);
  const iz = Math.floor(sz);
  let minD = 999;
  let bestHash = 0.5;
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const cx = ix + dx;
        const cy = iy + dy;
        const cz = iz + dz;
        const px = cx + hash3(cx, cy, cz);
        const py = cy + hash3(cx + 19.1, cy, cz);
        const pz = cz + hash3(cx, cy + 37.3, cz);
        const d = (px - sx) * (px - sx) + (py - sy) * (py - sy) + (pz - sz) * (pz - sz);
        if (d < minD) {
          minD = d;
          bestHash = hash3(cx + 53.7, cy + 11.3, cz + 29.9);
        }
      }
    }
  }
  // Top chips away first, cascading organically downward in discrete jagged rock chunks
  return clamp((1 - y) * 0.68 + bestHash * 0.24, 0.0, 0.9);
}

interface DebrisChunk {
  pillarIdx: number;
  /** Local start position on the pillar block where this solid volume was chipped away */
  lx: number;
  ly: number;
  lz: number;
  /** Outward face normal */
  nx: number;
  ny: number;
  nz: number;
  /** Threshold in pillar carveProgress when this chunk snaps off */
  detachAt: number;
  /** Thickness / scale proportional to actual removed volume */
  sx: number;
  sy: number;
  sz: number;
  /** Blast/pop velocity & lateral scatter */
  vx: number;
  vy: number;
  vz: number;
  /** Tumbling angular velocity (rad/s) */
  wx: number;
  wy: number;
  wz: number;
  /** Initial random orientation */
  rx0: number;
  ry0: number;
  rz0: number;
  /** Petal palette index 0..4 matching FloorPetals */
  paletteIdx: number;
  /** Breeze flutter phase */
  flutterPhase: number;
}

const PILLAR_VERT = /* glsl */ `
  attribute vec3 aCarvePos;
  attribute vec3 aCarveNormal;
  attribute float aCarveDepth;
  attribute float aCarveMask;

  uniform vec4 uCamA; // originX, originY, focal, eye
  uniform vec4 uCamB; // sinYaw, cosYaw, sinTilt, cosTilt
  uniform vec4 uViewMap; // ax, bx, ay, by (maps SVG VIEW_W x VIEW_H -> WebGL NDC with slice)
  uniform vec4 uTransform; // cx, baseY, cz, size
  uniform vec2 uHeightCarve; // height, carveProgress
  uniform float uHasModel; // 1.0 when inner carved GLB model is loaded (shell chips away to reveal model)

  varying vec3 vNormal;
  varying vec3 vLocalPos;
  varying float vIsTop;
  varying float vCarved;
  varying float vCarveDepth;
  varying float vCarveMask;
  varying float vFreshFlash;

  vec4 projectHall(vec3 wp) {
    float right = wp.x * uCamB.y - wp.z * uCamB.x;
    float fwd = wp.x * uCamB.x + wp.z * uCamB.y;
    float depth = max(0.6, (uCamA.w - wp.y) * uCamB.z + fwd * uCamB.w);
    float sx = uCamA.x + (uCamA.z * right) / depth;
    float sy = uCamA.y - (uCamA.z * ((wp.y - uCamA.w) * uCamB.w + fwd * uCamB.z)) / depth;
    float ndcX = uViewMap.x * sx + uViewMap.y;
    float ndcY = uViewMap.z * sy + uViewMap.w;
    float ndcZ = (depth - 0.6) / 60.0 * 2.0 - 1.0;
    return vec4(ndcX * depth, ndcY * depth, ndcZ * depth, depth);
  }

  void main() {
    float carveP = uHeightCarve.y;
    float localCarve = smoothstep(aCarveMask, aCarveMask + 0.06, carveP);
    vCarved = localCarve;
    vCarveMask = aCarveMask;
    vCarveDepth = aCarveDepth * localCarve;
    vFreshFlash = smoothstep(aCarveMask - 0.015, aCarveMask + 0.025, carveP)
                * (1.0 - smoothstep(aCarveMask + 0.04, aCarveMask + 0.13, carveP));

    // When a carved GLB model is ready, keep the outer white block crisp as a chiseling shell
    float deformFactor = localCarve * (1.0 - uHasModel);
    vec3 unitPos = mix(position, aCarvePos, deformFactor);
    vLocalPos = unitPos;
    vIsTop = smoothstep(0.7, 0.95, normal.y);
    // Smoothly blend pre-computed vertex normal (zero dFdx/dFdy 2x2 pixelation!)
    vNormal = normalize(mix(normal, aCarveNormal, deformFactor));

    vec3 wp = vec3(
      uTransform.x + unitPos.x * uTransform.w,
      uTransform.y + unitPos.y * uHeightCarve.x,
      uTransform.z + unitPos.z * uTransform.w
    );
    gl_Position = projectHall(wp);
  }
`;

const PILLAR_FRAG = /* glsl */ `
  uniform float uIsDark;
  uniform float uOpacity;
  uniform float uHasModel;
  uniform vec2 uHeightCarve;

  varying vec3 vNormal;
  varying vec3 vLocalPos;
  varying float vIsTop;
  varying float vCarved;
  varying float vCarveDepth;
  varying float vCarveMask;
  varying float vFreshFlash;

  void main() {
    if (uOpacity <= 0.01) discard;
    if (uHasModel > 0.5 && uHeightCarve.y > vCarveMask + 0.05) discard;

    vec3 N = normalize(vNormal);

    // Clean, soft studio clay lighting (matte white-model / 白模 aesthetic — no textures, no harsh noise!)
    vec3 keyDir  = normalize(vec3(0.58, 0.72, -0.38));
    vec3 fillDir = normalize(vec3(-0.68, 0.42, -0.60));
    vec3 rimDir  = normalize(vec3(0.75, 0.35, 0.56));

    float key  = clamp((dot(N, keyDir)  + 0.48) / 1.48, 0.0, 1.0);
    float fill = clamp((dot(N, fillDir) + 0.65) / 1.65, 0.0, 1.0);
    float rim  = pow(max(0.0, dot(N, rimDir)), 3.0);

    // Gentle ambient occlusion in carved glacial grooves & base contact
    float baseAO = mix(0.88, 1.0, smoothstep(0.0, 0.22, vLocalPos.y));
    float grooveAO = 1.0 - vCarveDepth * 0.16;
    float ao = baseAO * grooveAO;

    // Pure matte architectural white-clay palette (clean white with soft cool-gray shading in grooves)
    vec3 shadowCol = mix(vec3(0.79, 0.81, 0.85), vec3(0.56, 0.59, 0.65), uIsDark);
    vec3 midCol    = mix(vec3(0.92, 0.93, 0.94), vec3(0.78, 0.80, 0.84), uIsDark);
    vec3 litCol    = mix(vec3(0.995, 0.995, 0.995), vec3(0.93, 0.94, 0.96), uIsDark);

    float lum = (key * 0.66 + fill * 0.34) * ao;
    vec3 col = mix(shadowCol, midCol, smoothstep(0.28, 0.64, lum));
    col = mix(col, litCol, smoothstep(0.60, 0.92, lum));

    // Keep top plateau softly bright while preserving visible 3D sculpted shading across its uneven ridges
    col = mix(col, litCol, vIsTop * 0.24);

    // Subtle crisp right-edge studio rim highlight
    col = mix(col, vec3(1.0), rim * 0.22 * vCarved);

    // Brief subtle white highlight along the freshly chipped fracture edge
    col = mix(col, vec3(1.0), vFreshFlash * 0.45);

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), uOpacity);
  }
`;

const DEBRIS_VERT = /* glsl */ `
  attribute vec3 aPetalPos;
  attribute vec3 aPetalNormal;
  attribute vec4 aInstanceState; // x: morph (0=rock chunk, 1=petal), y: alpha, z: paletteIdx (0..4), w: unused

  uniform vec4 uCamA;
  uniform vec4 uCamB;
  uniform vec4 uViewMap;

  varying vec3 vNormal;
  varying float vMorph;
  varying float vAlpha;
  varying float vPaletteIdx;
  varying float vTipGrad;

  void main() {
    float morph = aInstanceState.x;
    vMorph = morph;
    vAlpha = aInstanceState.y;
    vPaletteIdx = aInstanceState.z;
    vTipGrad = clamp(aPetalPos.y * 0.9 + 0.5, 0.0, 1.0);

    vec3 localP = mix(position, aPetalPos, morph);
    vec3 localN = normalize(mix(normal, aPetalNormal, morph));

    vec4 wp4 = instanceMatrix * vec4(localP, 1.0);
    vec3 wp = wp4.xyz;
    vNormal = normalize(mat3(instanceMatrix) * localN);

    float right = wp.x * uCamB.y - wp.z * uCamB.x;
    float fwd = wp.x * uCamB.x + wp.z * uCamB.y;
    float depth = max(0.6, (uCamA.w - wp.y) * uCamB.z + fwd * uCamB.w);
    float sx = uCamA.x + (uCamA.z * right) / depth;
    float sy = uCamA.y - (uCamA.z * ((wp.y - uCamA.w) * uCamB.w + fwd * uCamB.z)) / depth;
    float ndcX = uViewMap.x * sx + uViewMap.y;
    float ndcY = uViewMap.z * sy + uViewMap.w;
    float ndcZ = (depth - 0.6) / 60.0 * 2.0 - 1.0;
    gl_Position = vec4(ndcX * depth, ndcY * depth, ndcZ * depth, depth);
  }
`;

const DEBRIS_FRAG = /* glsl */ `
  uniform float uIsDark;
  varying vec3 vNormal;
  varying float vMorph;
  varying float vAlpha;
  varying float vPaletteIdx;
  varying float vTipGrad;

  void getPetalColors(float idx, float dark, out vec3 baseC, out vec3 tipC) {
    if (idx < 0.5) {
      // sakura blush
      baseC = mix(vec3(0.949, 0.635, 0.690), vec3(0.851, 0.533, 0.600), dark);
      tipC  = mix(vec3(0.992, 0.863, 0.886), vec3(0.953, 0.761, 0.800), dark);
    } else if (idx < 1.5) {
      // pale rose
      baseC = mix(vec3(0.969, 0.773, 0.812), vec3(0.898, 0.682, 0.725), dark);
      tipC  = mix(vec3(0.996, 0.914, 0.933), vec3(0.973, 0.863, 0.886), dark);
    } else if (idx < 2.5) {
      // periwinkle blue
      baseC = mix(vec3(0.608, 0.722, 0.961), vec3(0.435, 0.588, 0.922), dark);
      tipC  = mix(vec3(0.847, 0.898, 1.000), vec3(0.722, 0.812, 0.988), dark);
    } else if (idx < 3.5) {
      // warm ivory
      baseC = mix(vec3(0.969, 0.969, 0.949), vec3(0.847, 0.851, 0.839), dark);
      tipC  = mix(vec3(1.000, 1.000, 1.000), vec3(0.949, 0.949, 0.937), dark);
    } else {
      // pale sage
      baseC = mix(vec3(0.769, 0.875, 0.816), vec3(0.522, 0.729, 0.627), dark);
      tipC  = mix(vec3(0.906, 0.961, 0.929), vec3(0.737, 0.878, 0.808), dark);
    }
  }

  void main() {
    if (vAlpha <= 0.01) discard;
    vec3 N = normalize(vNormal);
    if (!gl_FrontFacing) N = -N;
    vec3 keyDir = normalize(vec3(0.58, 0.72, -0.38));
    float ndl = clamp((dot(N, keyDir) + 0.55) / 1.55, 0.0, 1.0);

    // Matte white clay rock chunk color (before morph)
    vec3 rockDark = mix(vec3(0.84, 0.85, 0.88), vec3(0.62, 0.65, 0.70), uIsDark);
    vec3 rockLight = mix(vec3(1.0, 1.0, 1.0), vec3(0.94, 0.95, 0.97), uIsDark);
    vec3 rockCol = mix(rockDark, rockLight, ndl);

    // Delicate translucent FloorPetals color (after morph)
    vec3 pBase;
    vec3 pTip;
    getPetalColors(vPaletteIdx, uIsDark, pBase, pTip);
    vec3 petalCol = mix(pBase, pTip, vTipGrad) * (0.86 + 0.14 * ndl);

    vec3 col = mix(rockCol, petalCol, smoothstep(0.05, 0.95, vMorph));
    gl_FragColor = vec4(col, vAlpha);
  }
`;

const SHADOW_VERT = /* glsl */ `
  uniform vec4 uCamA;
  uniform vec4 uCamB;
  uniform vec4 uViewMap;
  uniform vec4 uShadowRect; // cx, cz, halfW, halfD

  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec3 wp = vec3(
      uShadowRect.x + position.x * uShadowRect.z,
      0.01,
      uShadowRect.y + position.z * uShadowRect.w
    );
    float right = wp.x * uCamB.y - wp.z * uCamB.x;
    float fwd = wp.x * uCamB.x + wp.z * uCamB.y;
    float depth = max(0.6, (uCamA.w - wp.y) * uCamB.z + fwd * uCamB.w);
    float sx = uCamA.x + (uCamA.z * right) / depth;
    float sy = uCamA.y - (uCamA.z * ((wp.y - uCamA.w) * uCamB.w + fwd * uCamB.z)) / depth;
    float ndcX = uViewMap.x * sx + uViewMap.y;
    float ndcY = uViewMap.z * sy + uViewMap.w;
    float ndcZ = (depth - 0.6) / 60.0 * 2.0 - 1.0;
    gl_Position = vec4(ndcX * depth, ndcY * depth, ndcZ * depth, depth);
  }
`;

const SHADOW_FRAG = /* glsl */ `
  uniform float uShadowAlpha;
  varying vec2 vUv;

  void main() {
    vec2 d = abs(vUv - 0.5) * 2.0;
    float edge = max(d.x, d.y);
    float soft = 1.0 - smoothstep(0.62, 1.0, edge);
    float a = soft * soft * uShadowAlpha;
    if (a <= 0.005) discard;
    gl_FragColor = vec4(0.08, 0.11, 0.16, a);
  }
`;

const HOLO_FLOOR_VERT = /* glsl */ `
  uniform vec4 uCamA;
  uniform vec4 uCamB;
  uniform vec4 uViewMap;

  varying vec2 vWorldXZ;

  void main() {
    vec3 wp = vec3(position.x, 0.0, position.z);
    vWorldXZ = wp.xz;
    float right = wp.x * uCamB.y - wp.z * uCamB.x;
    float fwd = wp.x * uCamB.x + wp.z * uCamB.y;
    float depth = max(0.6, (uCamA.w - wp.y) * uCamB.z + fwd * uCamB.w);
    float sx = uCamA.x + (uCamA.z * right) / depth;
    float sy = uCamA.y - (uCamA.z * ((wp.y - uCamA.w) * uCamB.w + fwd * uCamB.z)) / depth;
    float ndcX = uViewMap.x * sx + uViewMap.y;
    float ndcY = uViewMap.z * sy + uViewMap.w;
    float ndcZ = (depth - 0.6) / 60.0 * 2.0 - 1.0;
    gl_Position = vec4(ndcX * depth, ndcY * depth, ndcZ * depth, depth);
  }
`;

const HOLO_FLOOR_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uClock;
  uniform float uFrame;
  uniform float uIsDark;
  uniform float uIntroElapsed;
  uniform float uFloorOpacity;
  uniform vec2 uLight;
  uniform vec4 uHover; // xy: worldXZ on floor, z: radius (world), w: strength
  uniform vec4 uWaves[6]; // xy: worldXZ, z: startClock, w: active
  uniform vec4 uDropTriggers[9]; // xy: piece finalXZ, z: firstImpactSec, w: active

  varying vec2 vWorldXZ;

  float h21(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float h31(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float vn3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(h31(i), h31(i + vec3(1.0, 0.0, 0.0)), f.x), mix(h31(i + vec3(0.0, 1.0, 0.0)), h31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
      mix(mix(h31(i + vec3(0.0, 0.0, 1.0)), h31(i + vec3(1.0, 0.0, 1.0)), f.x), mix(h31(i + vec3(0.0, 1.0, 1.0)), h31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
      f.z
    );
  }

  vec3 bump3y(vec3 x, vec3 yo) {
    return clamp(1.0 - x * x - yo, 0.0, 1.0);
  }

  vec3 spectral(float w) {
    float x = clamp((w - 400.0) / 300.0, 0.0, 1.0);
    vec3 c1 = vec3(3.54585104, 2.93225262, 2.41593945);
    vec3 x1 = vec3(0.69549072, 0.49228336, 0.27699880);
    vec3 y1 = vec3(0.02312639, 0.15225084, 0.52607955);
    vec3 c2 = vec3(3.90307140, 3.21182957, 3.96587128);
    vec3 x2 = vec3(0.11748627, 0.86755042, 0.66077860);
    vec3 y2 = vec3(0.84897130, 0.88445281, 0.73949448);
    return bump3y(c1 * (x - x1), y1) + bump3y(c2 * (x - x2), y2);
  }

  vec3 band(float lam) {
    float win = smoothstep(380.0, 425.0, lam) * (1.0 - smoothstep(680.0, 780.0, lam));
    if (win <= 0.0) return vec3(0.0);
    return spectral(mix(400.0, 700.0, clamp((lam - 380.0) / 400.0, 0.0, 1.0))) * win;
  }

  float boxDist(vec2 p, float b, float r, out vec2 grad) {
    vec2 q = abs(p) - b + r;
    vec2 m = max(q, 0.0);
    float outside = length(m);
    vec2 sg = vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
    grad = outside > 0.0 ? sg * m / outside : sg * (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
    return outside + min(max(q.x, q.y), 0.0) - r;
  }

  void main() {
    // 对齐 1.6 x 1.6 展厅地板方格，远端截止于 WALL_Z = 24.4
    if (vWorldXZ.y > 24.42) discard;

    float TILE = 1.6;
    vec2 g = vec2(vWorldXZ.x / TILE, (vWorldXZ.y - 8.0) / TILE);
    vec2 id = floor(g);
    vec2 f = g - id - 0.5;
    vec2 cellWorld = vec2((id.x + 0.5) * TILE, 8.0 + (id.y + 0.5) * TILE);

    // 归一化表面坐标 s（供 HoloMosaic 衍射流场、涟漪与聚光灯计算）
    vec2 s = vec2((vWorldXZ.x + 2.4) / 14.0, (vWorldXZ.y - 17.5) / 10.5);

    float h1 = h21(id);
    float h2 = h21(id + 19.7);
    float h3 = h21(id + 41.3);

    // 1) 棋子快落地前触发的 HoloMosaic 3D 翻面（0 -> π，过 90° 翻出黑白棋盘格）
    float trigSec = 999.0;
    for (int i = 0; i < 9; i++) {
      vec4 dt = uDropTriggers[i];
      if (dt.w > 0.5) {
        float dist = length(cellWorld - dt.xy);
        float wT = dt.z - 0.24 + dist * 0.030 + h1 * 0.04;
        trigSec = min(trigSec, wT);
      }
    }
    float kIntro = clamp((uIntroElapsed - trigSec) / 0.52, 0.0, 1.0);
    float eIntro = kIntro * kIntro * kIntro * (kIntro * (kIntro * 6.0 - 15.0) + 10.0);
    float flip = eIntro * 3.1415927;
    float revealed = step(0.5, eIntro); // 过 90° 后切换为黑白相间全息马赛克

    // 2) 点击地板触发的 HoloMosaic 波浪翻面（flipOnClick）
    for (int i = 0; i < 6; i++) {
      vec4 w = uWaves[i];
      if (w.w <= 0.5) continue;
      float distW = length(cellWorld - w.xy) * 0.075;
      float kW = clamp(((uClock - w.z) * 0.95 - distW) / 0.22, 0.0, 1.0);
      flip += kW * kW * (3.0 - 2.0 * kW) * 3.1415927;
    }

    float ca = cos(flip);
    float sa = sin(flip);
    float squash = max(abs(ca), 0.02);

    // HoloMosaic 参数：gap=0.08, roundness=0.15, bevel=0.35, scatter=0.3, tilt=0.35,
    // saturation=0.1, intensity=1.25, ripple=0.6, glitter=0.85, sheen=0.8, grain=0.08, swirl=1.0, bands=1.3, softness=0.5
    float uGap = 0.08;
    float uRound = 0.15;
    float uBevel = 0.35;
    float uScatter = 0.30;
    float uTilt = 0.35;
    float uSwirl = 1.0;
    float uRipple = 0.60;
    float uBands = 1.30;
    float uSoft = 0.02 + 0.20 * 0.50;
    float uIntensity = 1.25;
    float uSaturation = 0.10;
    float uGlitter = 0.85;
    float uSheen = 0.80;
    float uGrain = 0.08;

    float half_ = 0.5 - 0.5 * uGap;
    vec2 grad;
    float d = boxDist(vec2(f.x, f.y / squash), half_, uRound * half_, grad);
    float fw = max(length(fwidth(g)), 0.008);
    float aaD = mix(fw * 1.15, (fw * 1.15) / squash, abs(grad.y));
    float cover = (1.0 - smoothstep(-aaD, aaD, d)) * smoothstep(0.02, 0.08, abs(ca));

    // 未开始翻面前（kIntro == 0）完全透明，保留原展厅暗纹地板；一旦翻起立即显现全息马赛克
    float appearAlpha = smoothstep(0.0, 0.06, kIntro);
    float alpha = cover * appearAlpha;
    if (alpha <= 0.004) discard;

    float edge = smoothstep(-0.02 - 0.07 * uBevel, 0.0, d) * uBevel;
    float inner = smoothstep(0.0, -0.09, d);
    vec3 n = normalize(vec3((vec2(h2, h3) - 0.5) * (0.5 * uTilt) + grad * edge * 0.55, 1.0));
    n = vec3(n.x, n.y * ca + n.z * sa, abs(n.z * ca - n.y * sa));
    vec3 N = n;

    // 鼠标悬停微倾交互（mouseInteraction）
    vec2 hv = cellWorld - uHover.xy;
    float hRad = max(uHover.z, 0.25);
    float hw = exp(-dot(hv, hv) / (hRad * hRad)) * uHover.w;
    N = normalize(N + vec3(-hv / hRad * hw * 1.25, 0.0));
    float turn = abs(sin(flip));

    float t = uTime;
    float flow = vn3(vec3(s * (1.4 * uSwirl), t * 0.05));
    vec2 rc = vec2(0.15 + 0.22 * sin(t * 0.07), -0.05 + 0.16 * cos(t * 0.053));
    float rip = sin(length(s - rc) * 26.0 - t * 1.2) * 0.5 + 0.5;
    float phi = 6.2831853 * mix(flow, h1, uScatter) + uRipple * 0.9 * rip;
    vec3 T = vec3(cos(phi), sin(phi), 0.0);
    T = normalize(T - dot(T, N) * N);
    vec3 V = normalize(vec3(-s * 0.65, 1.15));
    vec3 L = normalize(vec3(uLight, 1.0));
    float D = 1450.0 * uBands;
    vec3 sh = vec3(0.0);
    for (int k = 0; k < 3; k++) {
      float a = float(k) * 2.39996 + 0.7;
      vec3 Lk = normalize(vec3(uLight + vec2(cos(a), sin(a)) * sqrt((float(k) + 0.5) / 3.0) * uSoft, 1.0));
      float x = abs(dot(Lk + V, T)) * D;
      sh += band(x) + 0.6 * band(x * 0.5);
    }
    sh *= (0.62 + 0.38 * inner) / 3.0;
    float lum = dot(sh, vec3(0.2126, 0.7152, 0.0722));
    sh = mix(vec3(lum), sh, uSaturation);

    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float wide = pow(ndh, 34.0);
    float tight = pow(ndh, 520.0);
    vec2 spot = uLight * 1.15;
    float pool = pow(max(1.0 - length(s - spot) * 1.65, 0.0), 2.5) * uSheen;

    // HoloMosaic 星尘微闪亮片（glitter = 0.85）
    float spark = 0.0;
    vec3 sparkColor = vec3(1.0);
    vec2 gq = g * 11.0;
    vec2 gid = floor(gq);
    float gh = h21(gid + 3.7);
    if (gh < 0.05 + 0.25 * uGlitter) {
      vec2 off = vec2(h21(gid + 1.3), h21(gid + 5.9)) - 0.5;
      float r = length(fract(gq) - 0.5 - off * 0.45);
      vec3 gn = normalize(vec3((vec2(h21(gid + 9.1), h21(gid + 2.2)) - 0.5) * 0.7 + N.xy, 1.0));
      float twinkle = 0.55 + 0.45 * sin(t * (2.0 + 5.0 * gh) + gh * 70.0);
      spark = smoothstep(0.985, 0.999, dot(gn, H)) * (1.0 - smoothstep(0.08, 0.28, r)) * twinkle * uGlitter;
      sparkColor = spectral(420.0 + 260.0 * h21(gid + 7.7));
    }

    float grainNoise = h31(vec3(floor(gl_FragCoord.xy), uFrame)) - 0.5;
    vec3 uMetal = vec3(1.0, 1.0, 1.0);

    // 判断棋盘格黑白交替（(ix + iz) % 2 == 0 为白格，== 1 为黑格）
    float checkerParity = mod(abs(id.x + id.y), 2.0);
    bool isWhiteTile = (revealed > 0.5) && (checkerParity < 0.5);

    vec3 col;
    if (revealed < 0.5) {
      // 翻面前半程（0°..90°）：展厅底色板 + 金属翻面闪光
      vec3 preBase = mix(vec3(0.84, 0.86, 0.89), vec3(0.11, 0.12, 0.15), uIsDark);
      col = preBase + uMetal * (0.06 * wide + 0.65 * turn * turn);
    } else if (isWhiteTile) {
      // 白格：HoloMosaic 亮色模式算法（珍珠白底 + 倒角立体感 + 全息微彩 + 星尘亮片 + 翻面高光）
      vec3 uWhiteColor = mix(vec3(0.97, 0.975, 0.99), vec3(0.88, 0.90, 0.94), uIsDark);
      float ink = max(max(sh.r, sh.g), sh.b) * uIntensity;
      float top = max(max(sh.r, sh.g), sh.b);
      vec3 hue = sh / max(top, 1e-3);
      float chroma = (top - min(min(sh.r, sh.g), sh.b)) / max(top, 1e-3);
      hue = clamp(mix(vec3(dot(hue, vec3(0.2126, 0.7152, 0.0722))), hue, 1.35) * 0.92, 0.0, 1.0);
      hue = mix(uMetal * 0.82, hue, smoothstep(0.08, 0.45, chroma));
      float density = 0.52 * smoothstep(0.0, 0.85, ink);
      vec3 paper = uWhiteColor * (1.0 - 0.055 * (1.0 - wide) - 0.085 * edge) + uMetal * (0.14 * tight + 0.42 * turn * turn);
      col = mix(paper, hue * mix(vec3(1.0), uWhiteColor, 0.25), density);
      col = mix(col, mix(sparkColor, vec3(1.0), 0.35), min(spark * 1.15, 0.85));
      col -= abs(grainNoise) * uGrain * 0.28 * clamp(density * 1.4 + spark + 0.3, 0.0, 1.0);
      col = mix(col, uWhiteColor, 0.12 * (1.0 - wide) * (1.0 - density) * pool);
    } else {
      // 黑格：HoloMosaic 原版暗色模式算法（#0b0b0c 曜石黑 + #ffffff 液态金属高光 + 全息衍射 + 星尘亮片 + 翻面闪光）
      vec3 uDarkColor = mix(vec3(0.085, 0.092, 0.115), vec3(0.043, 0.043, 0.047), uIsDark);
      vec3 base = uDarkColor + vec3(0.018, 0.018, 0.024);
      col = base + uMetal * (0.028 + 0.08 * wide + 1.15 * tight + 0.22 * pool + 0.55 * turn * turn) * (0.75 + 0.25 * inner);
      col += sh * (1.55 * uIntensity);
      col += mix(sparkColor, vec3(1.0), 0.45) * spark * 2.4;
      col = col * (1.0 + col / 5.0) / (1.0 + col * 0.55);
      col += grainNoise * uGrain * 0.24;
    }

    // 远端墙脚柔和大气透视衔接（z: 22.8 -> 24.4），并叠加轮播模式地板淡出系数
    float farFade = 1.0 - smoothstep(23.0, 24.42, vWorldXZ.y) * 0.22;
    float finalAlpha = alpha * farFade * uFloorOpacity;
    if (finalAlpha <= 0.004) discard;
    col = clamp(col, 0.0, 1.0);
    gl_FragColor = vec4(col, finalAlpha);
  }
`;

const MODEL_VERT = /* glsl */ `
  attribute float aCarveMask;

  uniform vec4 uCamA;
  uniform vec4 uCamB;
  uniform vec4 uViewMap;
  uniform vec4 uTransform; // cx, baseY, cz, size
  uniform vec2 uHeightCarve; // height, carveProgress
  uniform mat3 uModelRot; // 3D rigid-body rotation matrix around base pivot

  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec2 vUv;
  varying float vFreshFlash;

  vec4 projectHall(vec3 wp) {
    float right = wp.x * uCamB.y - wp.z * uCamB.x;
    float fwd = wp.x * uCamB.x + wp.z * uCamB.y;
    float depth = max(0.6, (uCamA.w - wp.y) * uCamB.z + fwd * uCamB.w);
    float sx = uCamA.x + (uCamA.z * right) / depth;
    float sy = uCamA.y - (uCamA.z * ((wp.y - uCamA.w) * uCamB.w + fwd * uCamB.z)) / depth;
    float ndcX = uViewMap.x * sx + uViewMap.y;
    float ndcY = uViewMap.z * sy + uViewMap.w;
    float ndcZ = (depth - 0.6) / 60.0 * 2.0 - 1.0;
    return vec4(ndcX * depth, ndcY * depth, ndcZ * depth, depth);
  }

  void main() {
    vUv = uv;
    vLocalPos = position;

    float carveP = uHeightCarve.y;
    vFreshFlash = smoothstep(aCarveMask - 0.01, aCarveMask + 0.035, carveP)
                * (1.0 - smoothstep(aCarveMask + 0.05, aCarveMask + 0.16, carveP));

    float sx = max(0.01, uTransform.w);
    float sy = max(0.01, uHeightCarve.x);
    vec3 localScaled = vec3(position.x * sx, position.y * sy, position.z * sx);
    vec3 rotated = uModelRot * localScaled;
    vec3 wp = vec3(
      uTransform.x + rotated.x,
      uTransform.y + rotated.y,
      uTransform.z + rotated.z
    );
    vWorldPos = wp;
    vNormal = normalize(uModelRot * vec3(normal.x / sx, normal.y / sy, normal.z / sx));
    gl_Position = projectHall(wp);
  }
`;

const MODEL_FRAG = /* glsl */ `
  uniform sampler2D uBaseColorMap;
  uniform sampler2D uNormalMap;
  uniform sampler2D uRoughnessMap;
  uniform float uHasBaseMap;
  uniform float uHasNormalMap;
  uniform float uHasRoughMap;
  uniform vec3 uBaseColorFactor;
  uniform float uRoughnessFactor;
  uniform float uMetallicFactor;
  uniform float uIsDark;
  uniform float uOpacity;
  uniform float uCrownMode;   // 0=none, 1=Queen purple-gold, 2=King crimson-orange & gold, 3=Pawn sapphire-cyan, 4=Rook emerald-gold, 5=Pope ruby-crimson, 6=Amazon rose-quartz, 7=Knight starlight cosmos, 8=Bishop citrine-amber, 9=Citadel peacock-teal recesses
  uniform float uCrownHover;  // 0..1 smooth hover wash intensity
  uniform float uCrownStartY; // normalized Y where crown/armor wash begins
  uniform float uCrownEndY;   // normalized Y where crown/armor wash ends (1.0 = to top)
  uniform float uTime;

  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec2 vUv;
  varying float vFreshFlash;

  vec3 perturbNormal(vec3 N, vec3 pos, vec2 uv, vec3 mapN) {
    vec3 dp1 = dFdx(pos);
    vec3 dp2 = dFdy(pos);
    vec2 duv1 = dFdx(uv);
    vec2 duv2 = dFdy(uv);
    vec3 dp2perp = cross(dp2, N);
    vec3 dp1perp = cross(N, dp1);
    vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
    vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
    float invMax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-8);
    mat3 TBN = mat3(T * invMax, B * invMax, N);
    return normalize(TBN * mapN);
  }

  // 轻量级 3D 流动噪声 + 域扭曲 FBM（用于水晶王冠内部水墨/流沙纹理晕染）
  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float vnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(
        mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x),
        f.y
      ),
      mix(
        mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x),
        f.y
      ),
      f.z
    );
  }

  float fbmFlow(vec3 p) {
    float v = 0.0;
    float a = 0.55;
    for (int i = 0; i < 3; i++) {
      v += a * vnoise3(p);
      p = p * 2.04 + vec3(1.7, 9.2, 4.3);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    if (uOpacity <= 0.01) discard;

    vec3 N = normalize(vNormal);
    if (uHasNormalMap > 0.5) {
      vec3 mapN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
      mapN.xy *= 0.85;
      N = perturbNormal(N, vWorldPos, vUv, normalize(mapN));
    }

    vec3 albedo = uBaseColorFactor;
    if (uHasBaseMap > 0.5) {
      vec3 texCol = texture2D(uBaseColorMap, vUv).rgb;
      albedo *= pow(max(texCol, vec3(0.0)), vec3(2.2));
    }

    float roughness = uRoughnessFactor;
    float metallic = uMetallicFactor;
    if (uHasRoughMap > 0.5) {
      vec4 mr = texture2D(uRoughnessMap, vUv);
      roughness *= mr.g;
      metallic *= mr.b;
    }
    roughness = clamp(roughness, 0.14, 0.96);
    metallic = clamp(metallic, 0.0, 0.92);

    // Studio three-point lighting harmonious with the KnowledgeHall environment
    vec3 V = normalize(vec3(0.0, 6.2, -16.0) - vWorldPos);
    vec3 keyDir  = normalize(vec3(0.58, 0.72, -0.38));
    vec3 fillDir = normalize(vec3(-0.68, 0.42, -0.60));
    vec3 rimDir  = normalize(vec3(0.75, 0.35, 0.56));

    float keyDiff  = clamp((dot(N, keyDir)  + 0.25) / 1.25, 0.0, 1.0);
    float fillDiff = clamp((dot(N, fillDir) + 0.45) / 1.45, 0.0, 1.0);
    float rim      = pow(max(0.0, 1.0 - max(0.0, dot(N, V))), 2.6) * max(0.25, dot(N, rimDir) * 0.5 + 0.5);

    vec3 HKey = normalize(keyDir + V);
    vec3 HFill = normalize(fillDir + V);
    float shininess = mix(96.0, 8.0, roughness * roughness);
    float specKey = pow(max(0.0, dot(N, HKey)), shininess) * mix(0.65, 0.08, roughness);
    float specFill = pow(max(0.0, dot(N, HFill)), shininess * 0.6) * mix(0.32, 0.05, roughness);

    // Soft hemisphere ambient & base ground contact AO
    float hemi = N.y * 0.5 + 0.5;
    vec3 skyCol = mix(vec3(0.96, 0.97, 1.0), vec3(0.74, 0.78, 0.86), uIsDark);
    vec3 gndCol = mix(vec3(0.72, 0.74, 0.77), vec3(0.36, 0.39, 0.46), uIsDark);
    vec3 ambient = mix(gndCol, skyCol, hemi) * mix(0.58, 0.44, uIsDark);

    float baseAO = mix(0.84, 1.0, smoothstep(0.0, 0.16, vLocalPos.y));
    vec3 diffWeight = albedo * (1.0 - metallic * 0.65);
    vec3 specTint = mix(vec3(1.0), albedo, metallic);

    vec3 keyLightCol = mix(vec3(1.0, 0.99, 0.97), vec3(0.92, 0.94, 1.0), uIsDark);
    vec3 fillLightCol = mix(vec3(0.86, 0.90, 0.98), vec3(0.62, 0.68, 0.80), uIsDark);

    vec3 color =
      diffWeight * (ambient + keyLightCol * keyDiff * 0.76 + fillLightCol * fillDiff * 0.34)
      + specTint * (keyLightCol * specKey * 0.85 + fillLightCol * specFill * 0.4)
      + mix(vec3(1.0), specTint, 0.35) * rim * mix(0.22, 0.34, uIsDark);

    color *= baseAO;

    // Hover 水晶通透流动纹理晕染效果（王后：紫+金；国王：亮红橘+金；士兵铠甲：冰晶蔚蓝+极光青碧；车：祖母绿+流金）
    if (uCrownMode > 0.5 && uCrownHover > 0.005) {
      float ang = atan(vLocalPos.z, vLocalPos.x);
      // 3D 域扭曲流体纹理（大理石流沙 / 水墨丝缕流动效果）
      vec3 flowP = vLocalPos * vec3(5.2, 6.4, 5.2) + vec3(uTime * 0.22, -uTime * 0.42, uTime * 0.16);
      float warpA = fbmFlow(flowP);
      float warpB = fbmFlow(flowP + vec3(warpA * 1.65, -warpA * 1.1, warpA * 1.35) + vec3(2.4, -uTime * 0.28, 5.1));
      // 丝缕状流动纹路（vein：柔和丝带纹理，mixFlow：两色主晕染分布）
      float vein = sin(vLocalPos.y * 15.0 + warpA * 5.2 + warpB * 4.4 - uTime * 1.5) * 0.5 + 0.5;
      float mixFlow = clamp(warpB * 0.72 + vein * 0.28, 0.0, 1.0);

      // 晕染交界边缘：顺着流动纹理丝丝缕缕向下/向上渗透，而非生硬直线
      float spanY = max(0.05, min(0.985, uCrownEndY) - uCrownStartY);
      float edgeScale = clamp(spanY / 0.28, 0.35, 1.0);
      float edgeOffset = ((warpB - 0.5) * 0.14 + (vein - 0.5) * 0.045) * edgeScale;
      float topLimit = min(0.985, uCrownEndY);
      float startY = mix(topLimit, uCrownStartY, smoothstep(0.0, 1.0, uCrownHover));
      float lowerMask = smoothstep(startY - 0.045 * edgeScale, startY + 0.065 * edgeScale, vLocalPos.y + edgeOffset);
      // 若指定了上界 uCrownEndY < 0.98（例如士兵仅染球形下方铠甲），在上界颈口处干脆利落收口，不污染上方球形
      float upperMask = uCrownEndY < 0.98
        ? (1.0 - smoothstep(uCrownEndY - 0.018, uCrownEndY + 0.010, vLocalPos.y + edgeOffset * 0.2))
        : 1.0;
      float crownMask = lowerMask * upperMask * smoothstep(0.0, 0.45, uCrownHover);

      // 车（Rook，mode 4）：双区域叠加 —— 最上面城垛 (ny >= 0.848) + 中间凹陷部分（颈部凹陷环带 0.682..0.782 与 塔身竖向内凹槽）
      float rookExtraBorder = 0.0;
      if (uCrownMode > 0.5 && uCrownMode < 1.5) {
        // 1) 女皇（Queen）：顶部王冠 + 中间柱身 8 道竖向凹下去的槽谷（外凸白玉棱柱保持纯白）
        float hoverEase = smoothstep(0.0, 1.0, uCrownHover);
        float radXZ = length(vLocalPos.xz);
        float y = vLocalPos.y;
        float shaftBand = smoothstep(0.15, 0.19, y) * (1.0 - smoothstep(0.54, 0.575, y));
        // 拟合女皇中段外凸肋柱包络半径（0.16->0.38, 0.22->0.34, 0.30->0.255, 0.40->0.205, 0.50->0.202, 0.56->0.26）
        float yNorm = clamp((y - 0.16) / 0.40, 0.0, 1.0);
        float ridgeR = 0.365 - 0.62 * yNorm + 0.56 * yNorm * yNorm;
        float grooveThresh = ridgeR - 0.022;
        float grooveMask = smoothstep(grooveThresh + 0.012, grooveThresh - 0.014, radXZ);
        float midMask = shaftBand * grooveMask * hoverEase;
        crownMask = clamp(max(crownMask, midMask), 0.0, 1.0);
        float grooveEdge = shaftBand * (1.0 - smoothstep(0.0, 0.012, abs(radXZ - grooveThresh)));
        rookExtraBorder = clamp(grooveEdge * 0.72, 0.0, 1.0);
      } else if (uCrownMode > 1.5 && uCrownMode < 2.5) {
        // 2) 国王（King）：顶部锯齿王冠 + 中间柱身按 16 槽螺旋纹理间隔交错晕染（隔一条亮一条）
        float hoverEase = smoothstep(0.0, 1.0, uCrownHover);
        float y = vLocalPos.y;
        float shaftBand = smoothstep(0.15, 0.19, y) * (1.0 - smoothstep(0.65, 0.685, y));
        float spiralWave = sin(8.0 * ang + y * 18.0);
        float stripeMask = smoothstep(0.08, 0.36, spiralWave);
        float midMask = shaftBand * stripeMask * hoverEase;
        crownMask = clamp(max(crownMask, midMask), 0.0, 1.0);
        float stripeEdge = shaftBand * (1.0 - smoothstep(0.0, 0.14, abs(spiralWave - 0.22)));
        rookExtraBorder = clamp(stripeEdge * 0.68, 0.0, 1.0);
      } else if (uCrownMode > 3.5 && uCrownMode < 4.5) {
        float hoverEase = smoothstep(0.0, 1.0, uCrownHover);
        // 1) 最上面城垛冠部
        float topStart = mix(0.985, 0.848, hoverEase);
        float topCrownMask = smoothstep(topStart - 0.018, topStart + 0.028, vLocalPos.y + edgeOffset * 0.35);

        // 2) 中间凹陷部分 A：城垛宽檐下方、塔身凸环上方的环形凹陷颈槽 (0.682..0.782)
        float neckBand = smoothstep(0.674, 0.692, vLocalPos.y) * (1.0 - smoothstep(0.772, 0.790, vLocalPos.y));
        // 3) 中间凹陷部分 B：塔身中段 (0.345..0.642) 内凹的竖向凹槽（r < 0.308，保留外部凸棱纯白）
        float radXZ = length(vLocalPos.xz);
        float shaftBand = smoothstep(0.335, 0.365, vLocalPos.y) * (1.0 - smoothstep(0.630, 0.652, vLocalPos.y));
        float grooveRecess = smoothstep(0.314, 0.294, radXZ);
        float recessMask = max(neckBand, shaftBand * grooveRecess) * smoothstep(0.12, 0.95, hoverEase);

        crownMask = clamp(max(topCrownMask, recessMask), 0.0, 1.0) * smoothstep(0.0, 0.45, uCrownHover);
        // 凹陷区域上下收口边缘也加一圈精致纯金镶边
        float neckEdge = (1.0 - smoothstep(0.0, 0.018, abs(vLocalPos.y - 0.688)))
                       + (1.0 - smoothstep(0.0, 0.018, abs(vLocalPos.y - 0.778)));
        float grooveEdge = shaftBand * (1.0 - smoothstep(0.0, 0.012, abs(radXZ - 0.304)));
        rookExtraBorder = clamp(max(neckEdge * 0.78, grooveEdge * 0.72), 0.0, 1.0);
      } else if (uCrownMode > 4.5 && uCrownMode < 5.5) {
        // 5) 大教皇（Pope，pillar-8）：顶部十字教皇帽 + 中间八棱柱身除正前方两面 ([-115°, -25°]) 外的其余 6 面
        float hoverEase = smoothstep(0.0, 1.0, uCrownHover);
        float y = vLocalPos.y;
        float shaftBand = smoothstep(0.145, 0.18, y) * (1.0 - smoothstep(0.535, 0.568, y));
        // 正前方两面位于 ang ∈ [-2.007, -0.436] (-115°..-25°)，保持纯白；其余 6 个侧面与背面全部晕染
        float frontTwoFaces = smoothstep(-2.04, -1.96, ang) * (1.0 - smoothstep(-0.48, -0.40, ang));
        float sideBackMask = 1.0 - frontTwoFaces;
        float midMask = shaftBand * sideBackMask * hoverEase;
        crownMask = clamp(max(crownMask, midMask), 0.0, 1.0);
        float faceBorder = shaftBand * (
          (1.0 - smoothstep(0.0, 0.075, abs(ang + 2.007))) +
          (1.0 - smoothstep(0.0, 0.075, abs(ang + 0.436)))
        );
        rookExtraBorder = clamp(faceBorder * 0.78, 0.0, 1.0);
      } else if (uCrownMode > 8.5) {
        // 最左侧罗马柱塔（mode 9）：仅染中间凹下去的部分 —— 柱身竖向内凹槽 (0.290..0.635, r < 0.304) + 颈部凹陷环槽 (0.680..0.772)
        float hoverEase = smoothstep(0.0, 1.0, uCrownHover);
        float radXZ = length(vLocalPos.xz);
        float shaftBand = smoothstep(0.282, 0.306, vLocalPos.y) * (1.0 - smoothstep(0.625, 0.646, vLocalPos.y));
        float grooveRecess = smoothstep(0.312, 0.288, radXZ);
        float neckBand = smoothstep(0.674, 0.692, vLocalPos.y) * (1.0 - smoothstep(0.764, 0.782, vLocalPos.y));
        float recessMask = max(shaftBand * grooveRecess, neckBand);
        crownMask = clamp(recessMask * hoverEase, 0.0, 1.0);
        float neckEdge = (1.0 - smoothstep(0.0, 0.018, abs(vLocalPos.y - 0.684)))
                       + (1.0 - smoothstep(0.0, 0.018, abs(vLocalPos.y - 0.772)));
        float grooveEdge = shaftBand * (1.0 - smoothstep(0.0, 0.013, abs(radXZ - 0.300)));
        rookExtraBorder = clamp(max(neckEdge * 0.78, grooveEdge * 0.75), 0.0, 1.0);
      }

      if (crownMask > 0.005) {
        float hFrac = (uCrownMode > 3.5 && uCrownMode < 4.5)
          ? clamp((vLocalPos.y - 0.35) / 0.635, 0.0, 1.0)
          : (uCrownMode > 8.5
            ? clamp((vLocalPos.y - 0.29) / 0.49, 0.0, 1.0)
            : clamp((vLocalPos.y - uCrownStartY) / spanY, 0.0, 1.0));
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        // 真实宝石水晶光学：深透体吸收 + 锐利菲涅尔折光边 + 极尖锐双层玻璃高光
        float fresnel = pow(1.0 - ndv, 3.0);
        float thickness = pow(ndv, 1.15);
        float backTrans = pow(clamp(dot(-V, keyDir) * 0.5 + 0.5, 0.0, 1.0), 2.0)
                        * clamp((dot(N, -keyDir) + 0.55) / 1.55, 0.0, 1.0);
        float crystalSpecKey = pow(max(0.0, dot(N, HKey)), 175.0) * 2.3;
        float crystalSpecFill = pow(max(0.0, dot(N, HFill)), 90.0) * 0.85;
        float facetGlint = pow(max(0.0, dot(reflect(-V, N), normalize(vec3(0.45, 0.80, -0.38)))), 40.0);
        float relief = clamp(keyDiff * 0.72 + fillDiff * 0.28, 0.08, 1.0);

        vec3 crystalCol;
        if (uCrownMode < 1.5) {
          // 1) 王后：高贵紫水晶 + 璀璨金色 流动纹理水晶晕染（紫与金丝缕交织流淌！）
          float goldVeins = smoothstep(0.32, 0.74, mixFlow * 0.74 + hFrac * 0.26);
          float fineGoldThread = pow(smoothstep(0.56, 0.92, vein), 1.75);

          vec3 deepAmethyst  = vec3(0.28, 0.04, 0.68); // 宝石级深紫水晶内透
          vec3 royalPurple   = vec3(0.58, 0.16, 0.98); // 饱和皇室亮紫主晕染
          vec3 warmGold      = vec3(1.08, 0.74, 0.12); // 璀璨暖金流沙

          vec3 bodyTint = mix(royalPurple, warmGold, goldVeins);
          bodyTint = mix(bodyTint, vec3(1.16, 0.84, 0.20), fineGoldThread * 0.55);
          vec3 innerAbs = mix(deepAmethyst, vec3(0.86, 0.46, 0.04), goldVeins * 0.8);
          vec3 rimTint  = mix(vec3(0.86, 0.52, 1.25), vec3(1.26, 0.92, 0.28), 0.48 + 0.42 * goldVeins);

          crystalCol = mix(innerAbs, bodyTint, relief * 0.76) * (0.24 + 0.62 * relief)
                     + innerAbs * thickness * 0.28
                     + mix(vec3(0.74, 0.34, 1.15), vec3(1.18, 0.82, 0.20), goldVeins) * backTrans * 0.36
                     + rimTint * fresnel * 1.40
                     + vec3(1.28, 1.12, 0.82) * (crystalSpecKey + crystalSpecFill * 0.65)
                     + mix(vec3(0.95, 0.68, 1.25), vec3(1.28, 0.94, 0.32), goldVeins) * facetGlint * (0.55 + 0.35 * vein);
        } else if (uCrownMode < 2.5) {
          // 2) 国王：亮红橘 + 璀璨金色 流动纹理水晶晕染（红橘与熔金流沙纹理丝缕交织！）
          float goldVeins = smoothstep(0.32, 0.76, mixFlow * 0.62 + hFrac * 0.42);
          float fineGoldThread = pow(smoothstep(0.58, 0.92, vein), 1.7);

          vec3 deepCrimson   = vec3(0.74, 0.06, 0.01); // 宝石级深朱红内透
          vec3 brightOrange  = vec3(1.02, 0.25, 0.02); // 饱满亮红橘主晕染
          vec3 moltenGold    = vec3(1.10, 0.72, 0.08); // 璀璨熔金流沙

          vec3 bodyTint = mix(brightOrange, moltenGold, goldVeins);
          bodyTint = mix(bodyTint, vec3(1.18, 0.84, 0.20), fineGoldThread * 0.5);
          vec3 innerAbs = mix(deepCrimson, vec3(0.95, 0.36, 0.03), 0.32 + 0.55 * goldVeins);
          vec3 rimTint  = mix(vec3(1.18, 0.30, 0.03), vec3(1.30, 0.90, 0.24), 0.42 + 0.48 * goldVeins);

          crystalCol = mix(innerAbs, bodyTint, relief * 0.76) * (0.22 + 0.64 * relief)
                     + innerAbs * thickness * 0.28
                     + mix(vec3(1.15, 0.28, 0.04), vec3(1.22, 0.78, 0.14), goldVeins) * backTrans * 0.36
                     + rimTint * fresnel * 1.45
                     + vec3(1.35, 1.06, 0.52) * (crystalSpecKey + crystalSpecFill * 0.65)
                     + vec3(1.28, 0.80, 0.22) * facetGlint * (0.55 + 0.35 * vein);
        } else if (uCrownMode < 3.5) {
          // 3) 士兵铠甲：深邃冰晶蔚蓝 + 极光青碧 流动纹理水晶晕染（与胸口炽焰形成冰火冷暖对比！）
          float cyanVeins = smoothstep(0.30, 0.74, mixFlow * 0.72 + hFrac * 0.28);
          float fineCyanThread = pow(smoothstep(0.56, 0.92, vein), 1.7);

          vec3 deepSapphire  = vec3(0.03, 0.14, 0.66); // 宝石级深钴蓝内透
          vec3 royalAzure    = vec3(0.08, 0.42, 1.04); // 饱满蔚蓝水晶主晕染
          vec3 auroraCyan    = vec3(0.14, 0.96, 1.08); // 澄澈极光青碧流沙

          vec3 bodyTint = mix(royalAzure, auroraCyan, cyanVeins);
          bodyTint = mix(bodyTint, vec3(0.52, 1.18, 1.24), fineCyanThread * 0.52);
          vec3 innerAbs = mix(deepSapphire, vec3(0.04, 0.52, 0.74), 0.28 + 0.58 * cyanVeins);
          vec3 rimTint  = mix(vec3(0.30, 0.72, 1.28), vec3(0.52, 1.22, 1.26), 0.42 + 0.48 * cyanVeins);

          crystalCol = mix(innerAbs, bodyTint, relief * 0.76) * (0.24 + 0.62 * relief)
                     + innerAbs * thickness * 0.28
                     + mix(vec3(0.14, 0.56, 1.18), vec3(0.30, 1.08, 1.16), cyanVeins) * backTrans * 0.38
                     + rimTint * fresnel * 1.42
                     + vec3(0.92, 1.22, 1.32) * (crystalSpecKey + crystalSpecFill * 0.65)
                     + mix(vec3(0.42, 0.86, 1.28), vec3(0.66, 1.26, 1.28), cyanVeins) * facetGlint * (0.55 + 0.35 * vein);
        } else if (uCrownMode < 4.5) {
          // 4) 车（城堡塔楼）：祖母绿翡翠 + 璀璨琥珀金 流动纹理水晶晕染
          float goldVeins = smoothstep(0.34, 0.76, mixFlow * 0.72 + hFrac * 0.28);
          float fineGoldThread = pow(smoothstep(0.58, 0.92, vein), 1.7);

          vec3 deepEmerald   = vec3(0.01, 0.32, 0.16); // 宝石级深祖母绿内透
          vec3 vividJade     = vec3(0.04, 0.76, 0.42); // 饱满翠绿翡翠主晕染
          vec3 amberGold     = vec3(1.06, 0.80, 0.16); // 温润琥珀流金

          vec3 bodyTint = mix(vividJade, amberGold, goldVeins);
          bodyTint = mix(bodyTint, vec3(1.18, 0.92, 0.28), fineGoldThread * 0.52);
          vec3 innerAbs = mix(deepEmerald, vec3(0.66, 0.46, 0.04), 0.24 + 0.58 * goldVeins);
          vec3 rimTint  = mix(vec3(0.24, 1.12, 0.68), vec3(1.26, 0.96, 0.32), 0.42 + 0.48 * goldVeins);

          crystalCol = mix(innerAbs, bodyTint, relief * 0.76) * (0.24 + 0.62 * relief)
                     + innerAbs * thickness * 0.28
                     + mix(vec3(0.10, 0.92, 0.52), vec3(1.18, 0.84, 0.22), goldVeins) * backTrans * 0.38
                     + rimTint * fresnel * 1.42
                     + vec3(1.18, 1.26, 0.92) * (crystalSpecKey + crystalSpecFill * 0.65)
                     + mix(vec3(0.38, 1.18, 0.74), vec3(1.28, 0.96, 0.34), goldVeins) * facetGlint * (0.55 + 0.35 * vein);
        } else if (uCrownMode < 5.5) {
          // 5) 教皇/主教帽：纯正鸽血红宝石 + 绯红玫瑰晶 流动纹理通透水晶晕染（主色调为尊贵正红！）
          float scarletVeins = smoothstep(0.32, 0.76, mixFlow * 0.72 + hFrac * 0.28);
          float fineRubyThread = pow(smoothstep(0.56, 0.92, vein), 1.7);

          vec3 deepRuby      = vec3(0.44, 0.01, 0.05); // 鸽血红宝石深邃内透
          vec3 papalRed      = vec3(0.96, 0.05, 0.11); // 纯正饱满教皇绯红主晕染
          vec3 roseCrimson   = vec3(1.14, 0.22, 0.30); // 晶透亮绯红流光丝缕

          vec3 bodyTint = mix(papalRed, roseCrimson, scarletVeins);
          bodyTint = mix(bodyTint, vec3(1.24, 0.44, 0.48), fineRubyThread * 0.52);
          vec3 innerAbs = mix(deepRuby, vec3(0.76, 0.04, 0.12), 0.28 + 0.54 * scarletVeins);
          vec3 rimTint  = mix(vec3(1.16, 0.18, 0.26), vec3(1.30, 0.46, 0.50), 0.42 + 0.46 * scarletVeins);

          crystalCol = mix(innerAbs, bodyTint, relief * 0.76) * (0.24 + 0.62 * relief)
                     + innerAbs * thickness * 0.28
                     + mix(vec3(1.06, 0.10, 0.18), vec3(1.22, 0.30, 0.36), scarletVeins) * backTrans * 0.38
                     + rimTint * fresnel * 1.44
                     + vec3(1.32, 0.96, 0.98) * (crystalSpecKey + crystalSpecFill * 0.65)
                     + mix(vec3(1.18, 0.26, 0.32), vec3(1.32, 0.54, 0.58), scarletVeins) * facetGlint * (0.55 + 0.35 * vein);
        } else if (uCrownMode < 6.5) {
          // 6) 亚马逊皇冠：玫瑰碧玺粉晶 + 鎏光香槟玫瑰金 流动纹理通透水晶晕染
          float champagneVeins = smoothstep(0.32, 0.75, mixFlow * 0.72 + hFrac * 0.28);
          float fineRoseThread = pow(smoothstep(0.56, 0.92, vein), 1.7);

          vec3 deepTourmaline = vec3(0.54, 0.05, 0.34); // 深邃玫瑰碧玺内透
          vec3 roseQuartz     = vec3(1.02, 0.26, 0.64); // 饱满星辰玫瑰粉主晕染
          vec3 champagneGold  = vec3(1.18, 0.80, 0.58); // 温润香槟玫瑰金流沙

          vec3 bodyTint = mix(roseQuartz, champagneGold, champagneVeins);
          bodyTint = mix(bodyTint, vec3(1.26, 0.94, 0.78), fineRoseThread * 0.52);
          vec3 innerAbs = mix(deepTourmaline, vec3(0.86, 0.44, 0.32), 0.28 + 0.54 * champagneVeins);
          vec3 rimTint  = mix(vec3(1.22, 0.48, 0.84), vec3(1.32, 0.94, 0.72), 0.42 + 0.46 * champagneVeins);

          crystalCol = mix(innerAbs, bodyTint, relief * 0.76) * (0.24 + 0.62 * relief)
                     + innerAbs * thickness * 0.28
                     + mix(vec3(1.12, 0.36, 0.72), vec3(1.24, 0.82, 0.62), champagneVeins) * backTrans * 0.38
                     + rimTint * fresnel * 1.44
                     + vec3(1.34, 1.12, 1.18) * (crystalSpecKey + crystalSpecFill * 0.65)
                     + mix(vec3(1.24, 0.56, 0.88), vec3(1.34, 0.98, 0.78), champagneVeins) * facetGlint * (0.55 + 0.35 * vein);
        } else if (uCrownMode < 7.5) {
          // 7) 骏马：午夜银河星空渐变（深邃宇宙靛蓝 -> 星云暮紫 -> 极光星河青 + 闪烁银河微星尘！）
          float cosmosGrad = smoothstep(0.12, 0.88, hFrac * 0.62 + mixFlow * 0.38);
          float nebulaBand = smoothstep(0.36, 0.78, vein * 0.55 + warpB * 0.45);

          vec3 midnightVoid  = vec3(0.02, 0.03, 0.18); // 宇宙深空午夜蓝内透
          vec3 nebulaViolet  = vec3(0.24, 0.08, 0.64); // 银河星云深紫
          vec3 astralBlue    = vec3(0.06, 0.46, 0.98); // 璀璨星河极光蓝

          vec3 bodyTint = mix(midnightVoid * 2.4, nebulaViolet, smoothstep(0.0, 0.58, cosmosGrad));
          bodyTint = mix(bodyTint, astralBlue, smoothstep(0.45, 1.0, cosmosGrad));
          bodyTint = mix(bodyTint, vec3(0.42, 0.78, 1.22), nebulaBand * 0.34);

          // 3D 银河闪烁星点（细碎璀璨星辰随时间呼吸闪烁）
          vec3 starCell = floor(vLocalPos * vec3(28.0, 34.0, 28.0));
          vec3 starLocal = fract(vLocalPos * vec3(28.0, 34.0, 28.0)) - 0.5;
          float starSeed = hash31(starCell + vec3(7.1, 13.7, 3.3));
          float starDot = 0.0;
          if (starSeed > 0.84) {
            float dStar = length(starLocal);
            float twinkle = 0.45 + 0.55 * sin(uTime * (2.6 + starSeed * 4.0) + starSeed * 62.8);
            starDot = smoothstep(0.28, 0.04, dStar) * twinkle * 2.2;
          }
          vec3 starCol = mix(vec3(0.85, 0.94, 1.35), vec3(1.30, 1.12, 0.78), fract(starSeed * 19.3));

          vec3 innerAbs = mix(midnightVoid, vec3(0.08, 0.04, 0.34), cosmosGrad);
          vec3 rimTint  = mix(vec3(0.36, 0.24, 1.18), vec3(0.38, 0.92, 1.32), cosmosGrad);

          crystalCol = mix(innerAbs, bodyTint, relief * 0.78) * (0.28 + 0.64 * relief)
                     + innerAbs * thickness * 0.26
                     + mix(vec3(0.24, 0.14, 0.88), vec3(0.18, 0.66, 1.24), cosmosGrad) * backTrans * 0.38
                     + rimTint * fresnel * 1.46
                     + vec3(0.96, 1.08, 1.35) * (crystalSpecKey + crystalSpecFill * 0.65)
                     + starCol * starDot
                     + vec3(0.54, 0.82, 1.32) * facetGlint * (0.48 + 0.32 * vein);
        } else if (uCrownMode < 8.5) {
          // 8) 马后方主教帽：帝王太阳黄晶 + 晨曦月白金 流动纹理通透水晶晕染（独立明黄宝石系，零重复！）
          float sunVeins = smoothstep(0.30, 0.74, mixFlow * 0.72 + hFrac * 0.28);
          float fineSunThread = pow(smoothstep(0.56, 0.92, vein), 1.7);

          vec3 deepHoney     = vec3(0.56, 0.34, 0.01); // 蜜蜡琥珀深邃内透
          vec3 solarCitrine  = vec3(1.06, 0.84, 0.06); // 明亮通透帝王太阳黄晶主晕染
          vec3 moonPlatinum  = vec3(1.22, 1.16, 0.76); // 晨曦月光白金流沙

          vec3 bodyTint = mix(solarCitrine, moonPlatinum, sunVeins);
          bodyTint = mix(bodyTint, vec3(1.32, 1.26, 0.96), fineSunThread * 0.52);
          vec3 innerAbs = mix(deepHoney, vec3(0.88, 0.66, 0.06), 0.26 + 0.54 * sunVeins);
          vec3 rimTint  = mix(vec3(1.24, 0.98, 0.18), vec3(1.36, 1.30, 0.92), 0.42 + 0.46 * sunVeins);

          crystalCol = mix(innerAbs, bodyTint, relief * 0.76) * (0.24 + 0.62 * relief)
                     + innerAbs * thickness * 0.28
                     + mix(vec3(1.16, 0.90, 0.12), vec3(1.28, 1.22, 0.82), sunVeins) * backTrans * 0.38
                     + rimTint * fresnel * 1.42
                     + vec3(1.36, 1.30, 0.98) * (crystalSpecKey + crystalSpecFill * 0.65)
                     + mix(vec3(1.28, 1.06, 0.28), vec3(1.36, 1.32, 0.96), sunVeins) * facetGlint * (0.55 + 0.35 * vein);
        } else {
          // 9) 最左侧罗马柱塔中间凹陷部分：深海孔雀松石青绿 + 霜白珍珠流光 流动纹理通透水晶晕染
          float tealVeins = smoothstep(0.30, 0.74, mixFlow * 0.72 + hFrac * 0.28);
          float finePearlThread = pow(smoothstep(0.56, 0.92, vein), 1.7);

          vec3 deepTeal      = vec3(0.01, 0.26, 0.34); // 深海孔雀青深邃内透
          vec3 seafoamTurq   = vec3(0.04, 0.74, 0.72); // 澄澈孔雀松石青绿主晕染
          vec3 pearlMint     = vec3(0.62, 1.12, 1.06); // 霜白珍珠薄荷流沙

          vec3 bodyTint = mix(seafoamTurq, pearlMint, tealVeins);
          bodyTint = mix(bodyTint, vec3(0.92, 1.26, 1.22), finePearlThread * 0.52);
          vec3 innerAbs = mix(deepTeal, vec3(0.06, 0.54, 0.58), 0.28 + 0.54 * tealVeins);
          vec3 rimTint  = mix(vec3(0.18, 1.04, 1.02), vec3(0.76, 1.28, 1.22), 0.42 + 0.46 * tealVeins);

          crystalCol = mix(innerAbs, bodyTint, relief * 0.76) * (0.24 + 0.62 * relief)
                     + innerAbs * thickness * 0.28
                     + mix(vec3(0.08, 0.88, 0.86), vec3(0.64, 1.18, 1.12), tealVeins) * backTrans * 0.38
                     + rimTint * fresnel * 1.44
                     + vec3(0.96, 1.30, 1.26) * (crystalSpecKey + crystalSpecFill * 0.65)
                     + mix(vec3(0.28, 1.12, 1.08), vec3(0.84, 1.30, 1.26), tealVeins) * facetGlint * (0.55 + 0.35 * vein);
        }

        // 纯黄金金属边框与棱角镶边质感（通过法线曲率 fwidth + 冠沿/颈环镶边 + 掠射轮廓识别所有王冠边框）
        float nCurv = length(dFdx(N)) + length(dFdy(N));
        float ridgeBorder = smoothstep(0.14, 0.44, nCurv);
        float topRimBorder = smoothstep(0.84, 0.96, hFrac) * smoothstep(0.25, 0.85, abs(N.y) + 0.35);
        float collarTrim = (1.0 - smoothstep(0.0, 0.038, abs(vLocalPos.y - (uCrownStartY + 0.035)))) * 0.85;
        float silhouetteGold = pow(1.0 - ndv, 3.8) * 0.78;
        float goldBorderMask = clamp(max(max(ridgeBorder * 0.92, topRimBorder * 0.85), max(max(collarTrim, silhouetteGold), rookExtraBorder)), 0.0, 1.0);

        // 24K 纯黄金金属 PBR 着色（深古金暗部 + 饱满纯金反射 + 锐利亮金高光）
        vec3 R = reflect(-V, N);
        float envBand = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 goldF0 = vec3(1.05, 0.76, 0.18);
        vec3 goldEnv = mix(vec3(0.42, 0.24, 0.03), vec3(1.25, 0.94, 0.36), smoothstep(0.15, 0.85, envBand));
        float goldSpec = pow(max(0.0, dot(N, HKey)), 64.0) * 1.9 + pow(max(0.0, dot(N, HFill)), 36.0) * 0.75;
        vec3 pureGoldMetal = goldF0 * (goldEnv * 0.88 + keyDiff * 0.42)
                           + vec3(1.35, 1.12, 0.52) * goldSpec
                           + vec3(1.18, 0.86, 0.24) * fresnel * 0.55;

        crystalCol = mix(crystalCol, pureGoldMetal, goldBorderMask * 0.88);

        // 平滑流动晕染混合：保留原始雕塑法线细节，呈现纯金镶边 + 通透水晶流动晕染质感
        color = mix(color, crystalCol, crownMask * 0.95);
      }
    }

    // Brief chiseling reveal sheen
    color += vec3(0.35) * vFreshFlash;

    // Gentle filmic tone mapping & linear -> sRGB
    color = color / (color + vec3(0.45)) * 1.42;
    color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
    gl_FragColor = vec4(color, uOpacity);
  }
`;

export type CrownCrystalTheme =
  | 'platinum'
  | 'crimsonGold'
  | 'sapphireCyan'
  | 'emeraldGold'
  | 'rubyCrimson'
  | 'roseQuartzGold'
  | 'starlightCosmos'
  | 'citrineAmber'
  | 'peacockTeal';

export interface PillarInitConfig {
  seed: number;
  targetHeight: number;
  /** Optional carved GLB model URL revealed once the white outer pillar is chiseled away */
  modelUrl?: string;
  /** Optional hover crystal wash theme on the chess piece crown */
  crownTheme?: CrownCrystalTheme;
  /** Normalized Y (0..1) where the crown/armor crystal wash starts */
  crownStartY?: number;
  /** Optional normalized Y (0..1) upper bound where the wash stops (defaults to 1.0) */
  crownEndY?: number;
  /** Optional floor drop trigger (finalX, finalZ, firstImpactSec) for HoloMosaic tile flip */
  dropTrigger?: { x: number; z: number; impactSec: number };
}

export interface PillarFrameState {
  cx: number;
  cz: number;
  size: number;
  baseY: number;
  height: number;
  opacity: number;
  /** 0 = solid smooth white square block; 0..1 = solid volume chipping away into glacier; 1 = carved glacier / chess piece */
  carveProgress: number;
  /** Optional 3D rigid-body Euler angles (rad) around base center */
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  /** Optional 0..1 floor impact pulse */
  impactFlash?: number;
}

function buildCarvedPillarGeometry(
  seed: number,
  targetHeight: number,
): THREE.BufferGeometry {
  const segX = 32;
  const segY = clamp(Math.round(targetHeight * 20), 36, 58);
  const segZ = 32;
  const geo = new THREE.BoxGeometry(1, 1, 1, segX, segY, segZ);
  // Shift Y from [-0.5, 0.5] -> [0, 1] so pillar base sits strictly on y = 0
  geo.translate(0, 0.5, 0);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const origNormal = (geo.attributes.normal as THREE.BufferAttribute).array.slice() as Float32Array;
  const origPos = (pos.array as Float32Array).slice();
  const count = pos.count;
  const carvePos = new Float32Array(count * 3);
  const carveDepth = new Float32Array(count);
  const carveMask = new Float32Array(count);

  const sx = seed * 13.7;
  const sy = seed * 7.9;
  const sz = seed * 19.3;

  for (let i = 0; i < count; i += 1) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const yScaled = uy * (targetHeight * 0.48);

    // 1) Domain warping (eliminates all grid/periodic regularity for 100% natural sculpted glacier rock!)
    const wx = (noise3(ux * 1.45 + sx + 2.1, yScaled * 1.15 + sy, uz * 1.45 + sz) - 0.5) * 0.85;
    const wy = (noise3(ux * 1.35 + sx, yScaled * 1.25 + sy + 7.4, uz * 1.35 + sz + 4.2) - 0.5) * 0.65;
    const wz = (noise3(ux * 1.45 + sx + 9.3, yScaled * 1.1 + sy + 1.8, uz * 1.45 + sz + 6.5) - 0.5) * 0.85;

    // 2) Organic vertical-striated ridged glacier relief + broad asymmetric fracture variation (NO periodic sine bands!)
    const ridge = glacierMacroNoise(ux * 0.85 + wx + sx, yScaled + wy + sy, uz * 0.85 + wz + sz);
    const broad = noise3(ux * 1.1 + sx + 14.2, yScaled * 0.65 + sy + 3.1, uz * 1.1 + sz + 8.9);
    const pocket = noise3(ux * 2.3 + wx * 0.6 + sx + 21.0, yScaled * 1.6 + wy * 0.5 + sy, uz * 2.3 + wz * 0.6 + sz);

    // 3) Ultra-gradual natural base-to-floor blend (0% -> 58% gentle curve + organic height variance, zero flared collar!)
    const baseVar = (broad - 0.5) * 0.14;
    const baseLock = Math.pow(smoothstep(0.0, 0.58, uy + baseVar), 1.45);
    const distXZ = Math.hypot(ux, uz) || 1;
    const cornerFactor = smoothstep(0.46, 0.72, distXZ);

    // Irregular inward carving combining soft vertical flutes, broad natural hollows, and slightly chipped corners
    const fluteCarve = Math.pow(1.0 - ridge, 1.25) * 0.11;
    const hollowCarve = smoothstep(0.32, 0.82, 1.0 - pocket) * (0.45 + broad * 0.55) * 0.05;
    const cornerChip = cornerFactor * smoothstep(0.35, 0.85, 1.0 - broad) * 0.038;
    const inward = clamp((fluteCarve + hollowCarve + cornerChip) * baseLock, 0, 0.16);

    // 4) Natural sculpted snow/ice top plateau (broad asymmetric undulation + wind-carved drifts + chipped outer lip)
    const rimFactor = smoothstep(0.2, 0.68, distXZ);
    const topDrift = noise3(ux * 1.8 + wx * 0.45 + sx + 31.4, sy + 5.2, uz * 1.8 + wz * 0.45 + sz + 12.7);
    const topFine = glacierMacroNoise(ux * 1.15 + sx + 42.1, sy + 11.3, uz * 1.15 + sz + 19.6);
    const topSlope = (noise3(ux * 0.85 + sx + 5.0, sy + 2.0, uz * 0.85 + sz + 5.0) - 0.5) * 0.07;
    const topDrop = clamp(
      (1.0 - topDrift) * 0.058 + (1.0 - topFine) * 0.036 + topSlope + (1.0 - ridge) * 0.042 * rimFactor,
      0.0,
      0.135,
    );

    const isTop = uy > 0.998;
    const isBottom = uy < 0.002;

    let cx = ux;
    let cy = uy;
    let cz = uz;

    if (!isBottom) {
      if (isTop) {
        cy = Math.max(0.08, uy - topDrop);
        const rimIn = inward * rimFactor;
        cx = ux - (ux / distXZ) * rimIn;
        cz = uz - (uz / distXZ) * rimIn;
      } else {
        cx = ux - (ux / distXZ) * inward;
        cz = uz - (uz / distXZ) * inward;
        // Blend smoothly into the uneven sculpted top rim across upper 18% (100% watertight!)
        if (uy > 0.82) {
          cy = uy - topDrop * smoothstep(0.82, 1.0, uy);
        }
      }
    }

    carvePos[i * 3] = cx;
    carvePos[i * 3 + 1] = cy;
    carvePos[i * 3 + 2] = cz;
    carveDepth[i] = clamp(inward / 0.15 + (isTop ? topDrop * 1.8 : 0), 0, 1);
    carveMask[i] = isBottom ? 0 : voronoiCellTime(ux, uy, uz, seed);

    // Temporarily write aspect-corrected carved position to compute accurate smooth vertex normals
    pos.setXYZ(i, cx, cy * (targetHeight / 1.56), cz);
  }

  geo.computeVertexNormals();
  const carveNormal = new Float32Array((geo.attributes.normal as THREE.BufferAttribute).array);

  // Restore exact smooth unit square block positions & crisp normals
  (pos.array as Float32Array).set(origPos);
  pos.needsUpdate = true;
  (geo.attributes.normal.array as Float32Array).set(origNormal);
  geo.attributes.normal.needsUpdate = true;

  geo.setAttribute('aCarvePos', new THREE.BufferAttribute(carvePos, 3));
  geo.setAttribute('aCarveNormal', new THREE.BufferAttribute(carveNormal, 3));
  geo.setAttribute('aCarveDepth', new THREE.BufferAttribute(carveDepth, 1));
  geo.setAttribute('aCarveMask', new THREE.BufferAttribute(carveMask, 1));
  return geo;
}

/**
 * Creates a thick, jagged angular 3D ice-rock chunk geometry paired with morph target
 * attributes (`aPetalPos`, `aPetalNormal`) shaped as a delicate curved blossom petal!
 */
function createJaggedChunkGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.5, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const rockPos = new Float32Array(count * 3);
  const petalPos = new Float32Array(count * 3);

  for (let i = 0; i < count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    // 1) Jagged thick 3D ice-rock chunk
    const n = 0.72 + hash3(x * 5.1, y * 5.1, z * 5.1) * 0.56;
    const rx = x * n;
    const ry = y * n * 1.12;
    const rz = z * n * 0.85;
    rockPos[i * 3] = rx;
    rockPos[i * 3 + 1] = ry;
    rockPos[i * 3 + 2] = rz;

    // 2) Graceful curved oval/teardrop blossom petal (flattened along Z, gently cupped upward, tapered tip)
    const yn = clamp(y * 2.0, -1, 1); // -1 = stem base, +1 = petal tip
    const taper = 0.42 + 0.58 * Math.sin(((yn + 1) * 0.5) * Math.PI * 0.88);
    const px = x * taper * 1.38;
    const py = y * 1.65;
    // Gentle organic cup curl along both axes + thin delicate thickness
    const cup = (px * px * 0.55 + py * py * 0.22) * 0.65;
    const pz = z * 0.1 + cup - 0.1;
    petalPos[i * 3] = px;
    petalPos[i * 3 + 1] = py;
    petalPos[i * 3 + 2] = pz;

    pos.setXYZ(i, px, py, pz);
  }

  geo.computeVertexNormals();
  const petalNormal = new Float32Array((geo.attributes.normal as THREE.BufferAttribute).array);

  // Restore rock chunk positions & compute crisp rock normals
  (pos.array as Float32Array).set(rockPos);
  pos.needsUpdate = true;
  geo.computeVertexNormals();

  geo.setAttribute('aPetalPos', new THREE.BufferAttribute(petalPos, 3));
  geo.setAttribute('aPetalNormal', new THREE.BufferAttribute(petalNormal, 3));
  return geo;
}

interface LoadedModelSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  textures: THREE.Texture[];
}

/**
 * Dedicated Three.js WebGL2 engine rendering the 6 high-detail volumetric-carving pillars
 * (with optional carved GLB sculptures revealed under the chiseling white outer block),
 * grounded soft shadows, and 1-draw-call InstancedMesh of thick 3D fractured ice-rock chunks.
 * Uses the exact same projection math as SVG `Camera3D` for 0.0px alignment with floor tiles.
 */
export class GlacierWebGLEngine {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private dummyCam: THREE.Camera;
  private pillarMeshes: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  private modelSlots: (LoadedModelSlot | null)[] = [];
  private crownConfigs: { mode: number; startY: number; endY: number }[] = [];
  private crownHoverCur: number[] = [];
  private crownHoverTarget: number[] = [];
  private hoverRafId = 0;
  private hoverLastNow = 0;
  private hoverStartAt = performance.now();
  private shadowMeshes: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  private holoFloorMesh: THREE.Mesh;
  private holoFloorMat: THREE.ShaderMaterial;
  private holoTime = 17;
  private holoClock = 0;
  private holoFrame = 0;
  private holoIntroElapsed = 0;
  private holoFloorOpacity = 1;
  private holoLight = { x: 0, y: 0, vx: 0, vy: 0 };
  private holoHover = { x: -2.4, z: 18.0, vx: 0, vz: 0, presence: 0, inside: false, targetX: -2.4, targetZ: 18.0 };
  private holoWaves: { x: number; z: number; start: number }[] = [];
  private holoWaveUniforms: THREE.Vector4[] = Array.from({ length: 6 }, () => new THREE.Vector4());
  private holoDropUniforms: THREE.Vector4[] = Array.from({ length: 9 }, () => new THREE.Vector4());
  private holoPointerMoveHandler: ((e: PointerEvent) => void) | null = null;
  private holoPointerDownHandler: ((e: PointerEvent) => void) | null = null;
  private holoPointerLeaveHandler: (() => void) | null = null;
  private holoVisibilityHandler: (() => void) | null = null;
  private debrisInstanced: THREE.InstancedMesh;
  private debrisMat: THREE.ShaderMaterial;
  private debrisStateAttr: THREE.InstancedBufferAttribute;
  private debrisStateArray: Float32Array;
  private debrisChunks: DebrisChunk[] = [];
  private sharedCamA = new THREE.Vector4();
  private sharedCamB = new THREE.Vector4();
  private sharedViewMap = new THREE.Vector4();
  private dummyObj = new THREE.Object3D();
  private tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private tempMat4 = new THREE.Matrix4();
  private tempMat3 = new THREE.Matrix3();
  private lastW = 0;
  private lastH = 0;
  private disposed = false;
  private lastRenderArgs: {
    cssW: number;
    cssH: number;
    viewW: number;
    viewH: number;
    cam: Camera3D;
    states: PillarFrameState[];
    isDark: boolean;
  } | null = null;

  constructor(canvas: HTMLCanvasElement, configs: PillarInitConfig[]) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.dummyCam = new THREE.Camera();

    const shadowGeo = new THREE.PlaneGeometry(2, 2);
    shadowGeo.rotateX(-Math.PI / 2);

    // 全视野 3D 透视 HoloMosaic 黑白全息马赛克棋盘地板（覆盖从屏幕底边外至墙脚 WALL_Z = 24.4）
    for (let i = 0; i < 9; i += 1) {
      const dt = configs[i]?.dropTrigger;
      if (dt) {
        this.holoDropUniforms[i].set(dt.x, dt.z, dt.impactSec, 1);
      } else {
        this.holoDropUniforms[i].set(0, 0, 999, 0);
      }
    }
    const floorGeo = new THREE.PlaneGeometry(76, 20.5, 48, 24);
    floorGeo.rotateX(-Math.PI / 2);
    floorGeo.translate(-2.4, 0, 14.3); // covers z ∈ [4.05, 24.55] and x ∈ [-40.4, 35.6]
    this.holoFloorMat = new THREE.ShaderMaterial({
      vertexShader: HOLO_FLOOR_VERT,
      fragmentShader: HOLO_FLOOR_FRAG,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uCamA: { value: this.sharedCamA },
        uCamB: { value: this.sharedCamB },
        uViewMap: { value: this.sharedViewMap },
        uTime: { value: this.holoTime },
        uClock: { value: 0 },
        uFrame: { value: 0 },
        uIsDark: { value: 1 },
        uIntroElapsed: { value: 0 },
        uFloorOpacity: { value: 1 },
        uLight: { value: new THREE.Vector2(0, 0) },
        uHover: { value: new THREE.Vector4(-2.4, 18.0, 3.6, 0) },
        uWaves: { value: this.holoWaveUniforms },
        uDropTriggers: { value: this.holoDropUniforms },
      },
    });
    this.holoFloorMesh = new THREE.Mesh(floorGeo, this.holoFloorMat);
    this.holoFloorMesh.frustumCulled = false;
    this.holoFloorMesh.renderOrder = -1;
    this.scene.add(this.holoFloorMesh);

    this.attachHoloFloorEvents(canvas);
    this.ensureHoverLoop();

    const gltfLoader = new GLTFLoader();
    this.modelSlots = configs.map(() => null);
    this.crownConfigs = configs.map((cfg) => ({
      mode:
        cfg.crownTheme === 'platinum'
          ? 1
          : cfg.crownTheme === 'crimsonGold'
            ? 2
            : cfg.crownTheme === 'sapphireCyan'
              ? 3
              : cfg.crownTheme === 'emeraldGold'
                ? 4
                : cfg.crownTheme === 'rubyCrimson'
                  ? 5
                  : cfg.crownTheme === 'roseQuartzGold'
                    ? 6
                    : cfg.crownTheme === 'starlightCosmos'
                      ? 7
                      : cfg.crownTheme === 'citrineAmber'
                        ? 8
                        : cfg.crownTheme === 'peacockTeal'
                          ? 9
                          : 0,
      startY: cfg.crownStartY ?? 0.66,
      endY: cfg.crownEndY ?? 1.0,
    }));
    this.crownHoverCur = configs.map(() => 0);
    this.crownHoverTarget = configs.map(() => 0);

    // Build volumetric-carving pillars + soft floor shadows + async carved GLB models
    configs.forEach((cfg, pIdx) => {
      const sMat = new THREE.ShaderMaterial({
        vertexShader: SHADOW_VERT,
        fragmentShader: SHADOW_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uCamA: { value: this.sharedCamA },
          uCamB: { value: this.sharedCamB },
          uViewMap: { value: this.sharedViewMap },
          uShadowRect: { value: new THREE.Vector4() },
          uShadowAlpha: { value: 0 },
        },
      });
      const sMesh = new THREE.Mesh(shadowGeo, sMat);
      sMesh.frustumCulled = false;
      sMesh.renderOrder = 0;
      this.scene.add(sMesh);
      this.shadowMeshes.push({ mesh: sMesh, mat: sMat });

      const geo = buildCarvedPillarGeometry(cfg.seed, cfg.targetHeight);
      // Note: projectHall uses left-handed +X right, +Y up, +Z into screen, so BoxGeometry outward faces wind CW -> BackSide!
      const mat = new THREE.ShaderMaterial({
        vertexShader: PILLAR_VERT,
        fragmentShader: PILLAR_FRAG,
        transparent: true,
        depthTest: true,
        depthWrite: true,
        side: THREE.BackSide,
        uniforms: {
          uCamA: { value: this.sharedCamA },
          uCamB: { value: this.sharedCamB },
          uViewMap: { value: this.sharedViewMap },
          uTransform: { value: new THREE.Vector4() },
          uHeightCarve: { value: new THREE.Vector2() },
          uHasModel: { value: 0 },
          uIsDark: { value: 0 },
          uOpacity: { value: 0 },
        },
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 1;
      this.scene.add(mesh);
      this.pillarMeshes.push({ mesh, mat });

      if (cfg.modelUrl) {
        this.loadCarvedModel(gltfLoader, cfg.modelUrl, pIdx, cfg.seed);
      }

      // Generate ~48 thick 3D angular carved-off chunks positioned right along this pillar's surfaces
      const CHUNKS_PER_PILLAR = 48;
      for (let c = 0; c < CHUNKS_PER_PILLAR; c += 1) {
        const h1 = hash3(cfg.seed * 3.1, c * 1.7, 1.3);
        const h2 = hash3(cfg.seed * 5.7, c * 2.3, 4.9);
        const h3 = hash3(cfg.seed * 8.3, c * 3.1, 9.2);
        const h4 = hash3(cfg.seed * 2.9, c * 4.7, 15.6);

        // Pick one of the 4 side faces (above the solid bottom base) or top rim
        const sideRoll = c % 5;
        let lx = 0;
        let ly = 0.22 + h1 * 0.76;
        let lz = 0;
        let nx = 0;
        let ny = 0;
        let nz = 0;
        if (sideRoll === 0) {
          lx = h2 - 0.5;
          lz = -0.46;
          nz = -1;
        } else if (sideRoll === 1) {
          lx = 0.46;
          lz = h2 - 0.5;
          nx = 1;
        } else if (sideRoll === 2) {
          lx = -0.46;
          lz = h2 - 0.5;
          nx = -1;
        } else if (sideRoll === 3) {
          lx = h2 - 0.5;
          lz = 0.46;
          nz = 1;
        } else {
          // Chipped top rim chunks
          lx = (h2 - 0.5) * 0.88;
          lz = (h3 - 0.5) * 0.88;
          ly = 0.96;
          ny = 1;
          nx = Math.sign(lx) * 0.45;
          nz = Math.sign(lz) * 0.45;
        }

        const detachAt = voronoiCellTime(lx, ly, lz, cfg.seed);
        const baseScale = 0.12 + h4 * 0.22; // Thick tangible 3D ice-rock chunk!
        const outSpd = 0.95 + h3 * 2.15;

        this.debrisChunks.push({
          pillarIdx: pIdx,
          lx,
          ly,
          lz,
          nx,
          ny,
          nz,
          detachAt,
          sx: baseScale * (0.75 + h1 * 0.65),
          sy: baseScale * (0.85 + h2 * 0.95),
          sz: baseScale * (0.65 + h3 * 0.6),
          vx: nx * outSpd + (h1 - 0.5) * 1.4,
          vy: ny * (1.2 + h2 * 1.3) + 0.55 + h4 * 1.15,
          vz: nz * outSpd + (h2 - 0.5) * 1.4,
          wx: (h1 - 0.5) * 12,
          wy: (h2 - 0.5) * 12,
          wz: (h3 - 0.5) * 10,
          rx0: h1 * Math.PI * 2,
          ry0: h2 * Math.PI * 2,
          rz0: h3 * Math.PI * 2,
          paletteIdx: Math.floor(h4 * 5) % 5,
          flutterPhase: h1 * Math.PI * 2,
        });
      }
    });

    // Single InstancedMesh draw call for all 3D ice-rock chunks morphing into curved blossom petals
    const chunkGeo = createJaggedChunkGeometry();
    this.debrisStateArray = new Float32Array(this.debrisChunks.length * 4);
    this.debrisStateAttr = new THREE.InstancedBufferAttribute(this.debrisStateArray, 4);
    this.debrisStateAttr.setUsage(THREE.DynamicDrawUsage);
    chunkGeo.setAttribute('aInstanceState', this.debrisStateAttr);

    this.debrisMat = new THREE.ShaderMaterial({
      vertexShader: DEBRIS_VERT,
      fragmentShader: DEBRIS_FRAG,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uCamA: { value: this.sharedCamA },
        uCamB: { value: this.sharedCamB },
        uViewMap: { value: this.sharedViewMap },
        uIsDark: { value: 0 },
      },
    });
    this.debrisInstanced = new THREE.InstancedMesh(
      chunkGeo,
      this.debrisMat,
      this.debrisChunks.length,
    );
    this.debrisInstanced.frustumCulled = false;
    this.debrisInstanced.renderOrder = 2;
    this.debrisInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Initialize hidden
    this.dummyObj.scale.set(0, 0, 0);
    this.dummyObj.updateMatrix();
    for (let i = 0; i < this.debrisChunks.length; i += 1) {
      this.debrisInstanced.setMatrixAt(i, this.dummyObj.matrix);
      this.debrisStateArray[i * 4 + 2] = this.debrisChunks[i].paletteIdx;
    }
    this.scene.add(this.debrisInstanced);
  }

  private loadCarvedModel(
    loader: GLTFLoader,
    url: string,
    pillarIdx: number,
    seed: number,
  ) {
    loader.load(
      url,
      (gltf) => {
        if (this.disposed) return;

        let srcMesh: THREE.Mesh | null = null;
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((obj) => {
          if (!srcMesh && (obj as THREE.Mesh).isMesh) {
            srcMesh = obj as THREE.Mesh;
          }
        });
        if (!srcMesh) return;

        const meshObj = srcMesh as THREE.Mesh;
        const geo = meshObj.geometry.clone();
        geo.applyMatrix4(meshObj.matrixWorld);
        geo.computeBoundingBox();
        const box = geo.boundingBox;
        if (!box) {
          geo.dispose();
          return;
        }

        const cx = (box.min.x + box.max.x) * 0.5;
        const cz = (box.min.z + box.max.z) * 0.5;
        const minY = box.min.y;
        const spanX = Math.max(1e-4, box.max.x - box.min.x);
        const spanY = Math.max(1e-4, box.max.y - box.min.y);
        const spanZ = Math.max(1e-4, box.max.z - box.min.z);
        const scaleXZ = 0.94 / Math.max(spanX, spanZ);
        const scaleY = 0.985 / spanY;

        // Normalize into unit pillar space [-0.47, 0.47] x [0, 0.985] x [-0.47, 0.47]
        const pos = geo.attributes.position as THREE.BufferAttribute;
        const carveMask = new Float32Array(pos.count);
        for (let i = 0; i < pos.count; i += 1) {
          const nx = (pos.getX(i) - cx) * scaleXZ;
          const ny = (pos.getY(i) - minY) * scaleY;
          const nz = (pos.getZ(i) - cz) * scaleXZ;
          pos.setXYZ(i, nx, ny, nz);
          carveMask[i] = ny < 0.002 ? 0 : voronoiCellTime(nx, ny, nz, seed);
        }
        pos.needsUpdate = true;
        if (!geo.attributes.normal) {
          geo.computeVertexNormals();
        }
        if (!geo.attributes.uv) {
          const dummyUv = new Float32Array(pos.count * 2);
          geo.setAttribute('uv', new THREE.BufferAttribute(dummyUv, 2));
        }
        geo.setAttribute('aCarveMask', new THREE.BufferAttribute(carveMask, 1));

        const srcMat = (
          Array.isArray(meshObj.material) ? meshObj.material[0] : meshObj.material
        ) as THREE.MeshStandardMaterial | undefined;

        const textures: THREE.Texture[] = [];
        const baseMap = srcMat?.map ?? null;
        const normalMap = srcMat?.normalMap ?? null;
        const roughMap = srcMat?.roughnessMap ?? srcMat?.metalnessMap ?? null;
        [baseMap, normalMap, roughMap].forEach((t) => {
          if (t && !textures.includes(t)) {
            t.needsUpdate = true;
            textures.push(t);
          }
        });

        const baseFactor = srcMat?.color
          ? new THREE.Vector3(srcMat.color.r, srcMat.color.g, srcMat.color.b)
          : new THREE.Vector3(1, 1, 1);

        const mat = new THREE.ShaderMaterial({
          vertexShader: MODEL_VERT,
          fragmentShader: MODEL_FRAG,
          transparent: true,
          depthTest: true,
          depthWrite: true,
          side: THREE.BackSide,
          uniforms: {
            uCamA: { value: this.sharedCamA },
            uCamB: { value: this.sharedCamB },
            uViewMap: { value: this.sharedViewMap },
            uTransform: { value: new THREE.Vector4() },
            uHeightCarve: { value: new THREE.Vector2() },
            uModelRot: { value: new THREE.Matrix3() },
            uBaseColorMap: { value: baseMap },
            uNormalMap: { value: normalMap },
            uRoughnessMap: { value: roughMap },
            uHasBaseMap: { value: baseMap ? 1 : 0 },
            uHasNormalMap: { value: normalMap ? 1 : 0 },
            uHasRoughMap: { value: roughMap ? 1 : 0 },
            uBaseColorFactor: { value: baseFactor },
            uRoughnessFactor: { value: srcMat?.roughness ?? 0.65 },
            uMetallicFactor: { value: srcMat?.metalness ?? 0.1 },
            uIsDark: { value: 0 },
            uOpacity: { value: 0 },
            uCrownMode: { value: this.crownConfigs[pillarIdx]?.mode ?? 0 },
            uCrownHover: { value: this.crownHoverCur[pillarIdx] ?? 0 },
            uCrownStartY: { value: this.crownConfigs[pillarIdx]?.startY ?? 0.66 },
            uCrownEndY: { value: this.crownConfigs[pillarIdx]?.endY ?? 1.0 },
            uTime: { value: 0 },
          },
        });

        const modelMesh = new THREE.Mesh(geo, mat);
        modelMesh.frustumCulled = false;
        modelMesh.renderOrder = 1;
        modelMesh.visible = false;
        this.scene.add(modelMesh);
        this.modelSlots[pillarIdx] = { mesh: modelMesh, mat, textures };

        // Mark outer pillar shell to chip away cleanly instead of procedural glacier deformation
        const pm = this.pillarMeshes[pillarIdx];
        if (pm) {
          pm.mat.uniforms.uHasModel.value = 1;
        }

        // Trigger immediate re-render so static rest state displays the model as soon as loaded
        if (this.lastRenderArgs) {
          const a = this.lastRenderArgs;
          this.render(a.cssW, a.cssH, a.viewW, a.viewH, a.cam, a.states, a.isDark);
        }
      },
      undefined,
      (err) => {
        console.warn('[GlacierWebGLEngine] Failed to load pillar model:', url, err);
      },
    );
  }

  public render(
    cssW: number,
    cssH: number,
    viewW: number,
    viewH: number,
    cam: Camera3D,
    states: PillarFrameState[],
    isDark: boolean,
  ) {
    if (this.disposed || cssW <= 0 || cssH <= 0) return;
    this.lastRenderArgs = { cssW, cssH, viewW, viewH, cam, states, isDark };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (pw !== this.lastW || ph !== this.lastH) {
      this.lastW = pw;
      this.lastH = ph;
      this.renderer.setSize(cssW, cssH, false);
      this.renderer.setPixelRatio(dpr);
    }

    // Exact SVG preserveAspectRatio="xMidYMid slice" mapping into WebGL NDC
    const sliceScale = Math.max(cssW / viewW, cssH / viewH);
    const offX = (cssW - viewW * sliceScale) * 0.5;
    const offY = (cssH - viewH * sliceScale) * 0.5;
    const ax = (2 * sliceScale) / cssW;
    const bx = (2 * offX) / cssW - 1;
    const ay = (-2 * sliceScale) / cssH;
    const by = 1 - (2 * offY) / cssH;

    this.sharedCamA.set(cam.originX, cam.originY, cam.focal, cam.eye);
    this.sharedCamB.set(
      Math.sin(cam.yaw),
      Math.cos(cam.yaw),
      Math.sin(cam.tilt),
      Math.cos(cam.tilt),
    );
    this.sharedViewMap.set(ax, bx, ay, by);

    const darkVal = isDark ? 1 : 0;
    this.debrisMat.uniforms.uIsDark.value = darkVal;
    this.holoFloorMat.uniforms.uIsDark.value = darkVal;
    this.holoFloorMat.uniforms.uTime.value = this.holoTime;
    this.holoFloorMat.uniforms.uClock.value = this.holoClock;
    this.holoFloorMat.uniforms.uFrame.value = this.holoFrame % 613;
    this.holoFloorMat.uniforms.uIntroElapsed.value = this.holoIntroElapsed;
    this.holoFloorMat.uniforms.uFloorOpacity.value = this.holoFloorOpacity;
    this.holoFloorMesh.visible = this.holoFloorOpacity > 0.005;
    (this.holoFloorMat.uniforms.uLight.value as THREE.Vector2).set(
      this.holoLight.x / 1.15,
      this.holoLight.y / 1.15,
    );
    (this.holoFloorMat.uniforms.uHover.value as THREE.Vector4).set(
      this.holoHover.x,
      this.holoHover.z,
      3.6,
      0.85 * this.holoHover.presence,
    );
    for (let wi = 0; wi < 6; wi += 1) {
      const w = this.holoWaves[wi];
      if (w) {
        this.holoWaveUniforms[wi].set(w.x, w.z, w.start, 1);
      } else {
        this.holoWaveUniforms[wi].set(0, 0, 0, 0);
      }
    }

    let anyDebrisActive = false;

    for (let i = 0; i < this.pillarMeshes.length; i += 1) {
      const st = states[i];
      const pm = this.pillarMeshes[i];
      const sm = this.shadowMeshes[i];
      const slot = this.modelSlots[i];
      if (!st || st.opacity <= 0.01 || st.height <= 0.02) {
        pm.mesh.visible = false;
        sm.mesh.visible = false;
        if (slot) slot.mesh.visible = false;
        continue;
      }

      const hasLoadedModel = Boolean(slot);
      // When carved GLB model is loaded, hide outer white block once fully chiseled away (or in direct drop mode)
      pm.mesh.visible = !hasLoadedModel && st.carveProgress < 0.995;
      pm.mat.uniforms.uTransform.value.set(st.cx, st.baseY, st.cz, st.size);
      pm.mat.uniforms.uHeightCarve.value.set(st.height, st.carveProgress);
      pm.mat.uniforms.uHasModel.value = hasLoadedModel ? 1 : 0;
      pm.mat.uniforms.uIsDark.value = darkVal;
      pm.mat.uniforms.uOpacity.value = st.opacity;

      if (slot) {
        // Reveal inner carved GLB sculpture once chiseling begins
        slot.mesh.visible = st.carveProgress > 0.005;
        slot.mat.uniforms.uTransform.value.set(st.cx, st.baseY, st.cz, st.size);
        slot.mat.uniforms.uHeightCarve.value.set(st.height, st.carveProgress);
        const rx = st.rotX ?? 0;
        const ry = st.rotY ?? 0;
        const rz = st.rotZ ?? 0;
        if (rx !== 0 || ry !== 0 || rz !== 0) {
          this.tempEuler.set(rx, ry, rz, 'YXZ');
          this.tempMat4.makeRotationFromEuler(this.tempEuler);
          this.tempMat3.setFromMatrix4(this.tempMat4);
          (slot.mat.uniforms.uModelRot.value as THREE.Matrix3).copy(this.tempMat3);
        } else {
          (slot.mat.uniforms.uModelRot.value as THREE.Matrix3).identity();
        }
        slot.mat.uniforms.uIsDark.value = darkVal;
        slot.mat.uniforms.uOpacity.value = st.opacity;
        slot.mat.uniforms.uCrownHover.value = this.crownHoverCur[i] ?? 0;
        slot.mat.uniforms.uTime.value = (performance.now() - this.hoverStartAt) * 0.001;
      }

      sm.mesh.visible = true;
      const liftY = Math.max(0, st.baseY);
      const airSpread = 1.0 + Math.min(1.4, liftY * 0.14);
      const airFade = 1.0 / (1.0 + liftY * 0.24);
      const impactBoost = 1.0 + (st.impactFlash ?? 0) * 0.26;
      const shw = st.size * 0.5 * (1.16 + Math.min(0.22, st.height * 0.05)) * airSpread;
      sm.mat.uniforms.uShadowRect.value.set(
        st.cx + 0.14 + liftY * 0.06,
        st.cz - 0.1 - liftY * 0.04,
        shw,
        shw,
      );
      sm.mat.uniforms.uShadowAlpha.value =
        (isDark ? 0.52 : 0.34) *
        st.opacity *
        Math.min(1, 0.35 + st.height * 0.28) *
        airFade *
        impactBoost;

      if (st.carveProgress > 0.001 && st.carveProgress < 0.999) {
        anyDebrisActive = true;
      }
    }

    // Update 3D carved-off ice-rock chunks morphing smoothly into fluttering FloorPetals
    this.debrisInstanced.visible = anyDebrisActive;
    if (anyDebrisActive) {
      for (let i = 0; i < this.debrisChunks.length; i += 1) {
        const ch = this.debrisChunks[i];
        const st = states[ch.pillarIdx];
        const o4 = i * 4;
        if (!st || st.opacity <= 0.01 || st.carveProgress <= ch.detachAt) {
          this.dummyObj.scale.set(0, 0, 0);
          this.dummyObj.updateMatrix();
          this.debrisInstanced.setMatrixAt(i, this.dummyObj.matrix);
          this.debrisStateArray[o4 + 1] = 0;
          continue;
        }

        const t = (st.carveProgress - ch.detachAt) / Math.max(0.24, 1.0 - ch.detachAt);
        if (t >= 1) {
          this.dummyObj.scale.set(0, 0, 0);
          this.dummyObj.updateMatrix();
          this.debrisInstanced.setMatrixAt(i, this.dummyObj.matrix);
          this.debrisStateArray[o4 + 1] = 0;
          continue;
        }

        // Smooth morph: 0 = heavy white rock chunk -> 1 = delicate floating blossom petal
        const morph = smoothstep(0.16, 0.66, t);
        const sec = t * 1.45;
        const startX = st.cx + ch.lx * st.size;
        const startY = st.baseY + ch.ly * st.height;
        const startZ = st.cz + ch.lz * st.size;

        // Heavy ballistic scatter early, blending into buoyant sideways breeze flutter as a petal!
        const flutterX = Math.sin(sec * 5.2 + ch.flutterPhase) * 0.42 * morph;
        const flutterZ = Math.cos(sec * 4.4 + ch.flutterPhase * 1.3) * 0.34 * morph;
        const driftDrag = 1 - morph * 0.35;
        const wx = startX + ch.vx * sec * driftDrag + flutterX;
        const wz = startZ + ch.vz * sec * driftDrag + flutterZ;

        // Gravity eases from heavy rock (9.8) to light floating petal (4.2) and settles gently flat on floor y = 0.035
        const gravity = lerp(9.8, 4.2, morph);
        const rawY = startY + ch.vy * sec - 0.5 * gravity * sec * sec;
        const settled = rawY <= 0.035;
        const wy = settled ? 0.035 : rawY;

        // Tumble fast as a rock, slow to gentle petal flutter, then lay flat on the floor
        const spinDamp = settled ? 0.15 : lerp(1.0, 0.32, morph);
        const settleFlat = settled ? smoothstep(0.55, 0.9, t) : 0;
        const rx = lerp(ch.rx0 + ch.wx * sec * spinDamp, Math.PI * 0.5, settleFlat);
        const ry = ch.ry0 + ch.wy * sec * spinDamp;
        const rz = lerp(ch.rz0 + ch.wz * sec * spinDamp, 0, settleFlat);

        // Size transitions from tangible rock chunk to graceful FloorPetal scale (~0.24..0.34)
        const rockS = 1 - morph * 0.15;
        const petalS = 0.28 + (ch.paletteIdx % 3) * 0.04;
        const sx = lerp(ch.sx * rockS, petalS, morph);
        const sy = lerp(ch.sy * rockS, petalS * 1.15, morph);
        const sz = lerp(ch.sz * rockS, petalS, morph);

        // Soft fade-out at the very end as real interactive FloorPetals seamlessly fade in
        const alpha = (1 - smoothstep(0.76, 1.0, t)) * st.opacity * lerp(1.0, 0.92, morph);

        this.dummyObj.position.set(wx, wy, wz);
        this.dummyObj.rotation.set(rx, ry, rz);
        this.dummyObj.scale.set(sx, sy, sz);
        this.dummyObj.updateMatrix();
        this.debrisInstanced.setMatrixAt(i, this.dummyObj.matrix);
        this.debrisStateArray[o4] = morph;
        this.debrisStateArray[o4 + 1] = alpha;
        this.debrisStateArray[o4 + 2] = ch.paletteIdx;
      }
      this.debrisInstanced.instanceMatrix.needsUpdate = true;
      this.debrisStateAttr.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.dummyCam);
  }

  /** 更新当前入场物理时间（秒），用于驱动全息马赛克棋盘格在棋子快落地时 3D 翻面 */
  public setIntroElapsed(elapsedSec: number) {
    this.holoIntroElapsed = elapsedSec;
  }

  /** 更新全息马赛克地板整体透明度（0..1，棋子轮播聚焦模式时柔和消失） */
  public setFloorOpacity(opacity: number) {
    this.holoFloorOpacity = clamp(opacity, 0, 1);
  }

  /** 将屏幕指针坐标反投影到 y=0 地板世界坐标 (wx, wz) */
  private screenToFloorXZ(clientX: number, clientY: number): { x: number; z: number } | null {
    const a = this.lastRenderArgs;
    if (!a) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    if (px < 0 || py < 0 || px > rect.width || py > rect.height) return null;

    const sliceScale = Math.max(rect.width / a.viewW, rect.height / a.viewH);
    const offX = (rect.width - a.viewW * sliceScale) * 0.5;
    const offY = (rect.height - a.viewH * sliceScale) * 0.5;
    const sx = (px - offX) / sliceScale;
    const sy = (py - offY) / sliceScale;

    const cam = a.cam;
    const sinYaw = Math.sin(cam.yaw);
    const cosYaw = Math.cos(cam.yaw);
    const sinTilt = Math.sin(cam.tilt);
    const cosTilt = Math.cos(cam.tilt);
    const v = (cam.originY - sy) / cam.focal;
    const denom = sinTilt - v * cosTilt;
    if (Math.abs(denom) < 1e-4) return null;
    const fwd = (cam.eye * (cosTilt + v * sinTilt)) / denom;
    if (fwd < 2.0 || fwd > 45.0) return null;
    const depth = cam.eye * sinTilt + fwd * cosTilt;
    const right = ((sx - cam.originX) * depth) / cam.focal;
    const wx = right * cosYaw + fwd * sinYaw;
    const wz = -right * sinYaw + fwd * cosYaw;
    if (wz < 4.0 || wz > 24.4) return null;
    return { x: wx, z: wz };
  }

  private attachHoloFloorEvents(canvas: HTMLCanvasElement) {
    const onMove = (e: PointerEvent) => {
      const hit = this.screenToFloorXZ(e.clientX, e.clientY);
      if (hit) {
        this.holoHover.targetX = hit.x;
        this.holoHover.targetZ = hit.z;
        this.holoHover.inside = true;
      } else {
        this.holoHover.inside = false;
      }
      this.ensureHoverLoop();
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (
        e.target instanceof Element &&
        e.target.closest('a, button, input, textarea, select, label, [role="button"], .ks-kb, .ks-overview, .ks-empty')
      ) {
        return;
      }
      const hit = this.screenToFloorXZ(e.clientX, e.clientY);
      if (!hit) return;
      this.holoWaves.push({ x: hit.x, z: hit.z, start: this.holoClock });
      while (this.holoWaves.length > 6) this.holoWaves.shift();
      this.ensureHoverLoop();
    };
    const onLeave = () => {
      this.holoHover.inside = false;
    };
    const onVis = () => {
      if (!document.hidden) {
        this.hoverLastNow = performance.now();
        this.ensureHoverLoop();
      }
    };
    this.holoPointerMoveHandler = onMove;
    this.holoPointerDownHandler = onDown;
    this.holoPointerLeaveHandler = onLeave;
    this.holoVisibilityHandler = onVis;
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown);
    document.documentElement.addEventListener('pointerleave', onLeave);
    document.addEventListener('visibilitychange', onVis);
    void canvas;
  }

  /** 更新当前鼠标悬停的柱体索引（-1 表示未悬停），自动驱动平滑水晶晕染过渡与流光动画 */
  public setHoveredIndex(hoveredIndex: number) {
    let changed = false;
    for (let i = 0; i < this.crownHoverTarget.length; i += 1) {
      const next = i === hoveredIndex && (this.crownConfigs[i]?.mode ?? 0) > 0 ? 1 : 0;
      if (this.crownHoverTarget[i] !== next) {
        this.crownHoverTarget[i] = next;
        changed = true;
      }
    }
    if (changed || hoveredIndex >= 0) {
      this.ensureHoverLoop();
    }
  }

  private ensureHoverLoop() {
    if (this.hoverRafId || this.disposed) return;
    this.hoverLastNow = performance.now();
    const tick = (now: number) => {
      if (this.disposed || document.hidden) {
        this.hoverRafId = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - this.hoverLastNow) * 0.001));
      this.hoverLastNow = now;

      // 1) 更新 HoloMosaic 全息马赛克地板时间、游走聚光灯与鼠标微倾弹簧
      this.holoFrame += 1;
      this.holoClock += dt;
      this.holoTime += dt * 0.5; // speed = 0.5
      if (this.holoWaves.length > 0) {
        this.holoWaves = this.holoWaves.filter((w) => this.holoClock - w.start < 4.0);
      }

      const homeX = 0.55 * Math.cos(this.holoTime * 0.29 + 0.4);
      const homeY = 0.36 * Math.sin(this.holoTime * 0.41 + 1.1);
      const goalX = this.holoHover.inside
        ? lerp(homeX, clamp((this.holoHover.targetX + 2.4) / 14.0, -0.7, 0.7), 0.75)
        : homeX;
      const goalY = this.holoHover.inside
        ? lerp(homeY, clamp((this.holoHover.targetZ - 17.5) / 10.5, -0.5, 0.5), 0.75)
        : homeY;
      this.holoLight.vx += (38 * (goalX - this.holoLight.x) - 11 * this.holoLight.vx) * dt;
      this.holoLight.vy += (38 * (goalY - this.holoLight.y) - 11 * this.holoLight.vy) * dt;
      this.holoLight.x += this.holoLight.vx * dt;
      this.holoLight.y += this.holoLight.vy * dt;

      if (this.holoHover.inside) {
        this.holoHover.vx += (90 * (this.holoHover.targetX - this.holoHover.x) - 18 * this.holoHover.vx) * dt;
        this.holoHover.vz += (90 * (this.holoHover.targetZ - this.holoHover.z) - 18 * this.holoHover.vz) * dt;
        this.holoHover.x += this.holoHover.vx * dt;
        this.holoHover.z += this.holoHover.vz * dt;
      }
      const hoverGoal = this.holoHover.inside ? 1 : 0;
      this.holoHover.presence +=
        (hoverGoal - this.holoHover.presence) *
        (1 - Math.exp(-dt / (hoverGoal > this.holoHover.presence ? 0.28 : 0.55)));

      // 2) 更新王冠/铠甲 Hover 水晶晕染过渡
      for (let i = 0; i < this.crownHoverCur.length; i += 1) {
        const cur = this.crownHoverCur[i];
        const tgt = this.crownHoverTarget[i];
        if (tgt > cur) {
          this.crownHoverCur[i] = Math.min(tgt, cur + dt / 0.22);
        } else if (tgt < cur) {
          this.crownHoverCur[i] = Math.max(tgt, cur - dt / 0.28);
        }
      }

      if (this.lastRenderArgs) {
        const a = this.lastRenderArgs;
        this.render(a.cssW, a.cssH, a.viewW, a.viewH, a.cam, a.states, a.isDark);
      }

      this.hoverRafId = window.requestAnimationFrame(tick);
    };
    this.hoverRafId = window.requestAnimationFrame(tick);
  }

  public dispose() {
    this.disposed = true;
    if (this.hoverRafId) {
      window.cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = 0;
    }
    if (this.holoPointerMoveHandler) {
      window.removeEventListener('pointermove', this.holoPointerMoveHandler);
    }
    if (this.holoPointerDownHandler) {
      window.removeEventListener('pointerdown', this.holoPointerDownHandler);
    }
    if (this.holoPointerLeaveHandler) {
      document.documentElement.removeEventListener('pointerleave', this.holoPointerLeaveHandler);
    }
    if (this.holoVisibilityHandler) {
      document.removeEventListener('visibilitychange', this.holoVisibilityHandler);
    }
    this.lastRenderArgs = null;
    this.holoFloorMesh.geometry.dispose();
    this.holoFloorMat.dispose();
    this.pillarMeshes.forEach((p) => {
      p.mesh.geometry.dispose();
      p.mat.dispose();
    });
    this.modelSlots.forEach((slot) => {
      if (!slot) return;
      slot.mesh.geometry.dispose();
      slot.mat.dispose();
      slot.textures.forEach((t) => t.dispose());
    });
    this.shadowMeshes.forEach((s) => {
      s.mesh.geometry.dispose();
      s.mat.dispose();
    });
    this.debrisInstanced.geometry.dispose();
    this.debrisMat.dispose();
    this.renderer.dispose();
  }
}
