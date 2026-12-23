import { cn } from '@/lib/utils';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import {
  AssignedMemoryRegion,
  MAX_BRAIN_REGIONS,
} from './brain-regions';

export interface BrainViewConfig {
  /** Yaw in radians (horizontal rotation around Y axis) */
  rotY: number;
  /** Pitch in radians (vertical tilt around X axis) */
  rotX: number;
  /** Roll in radians (in-plane rotation around Z axis) */
  rotZ: number;
  /** Camera Z distance */
  camZ: number;
  /** Pause idle sway & mouse rotation parallax while tuning */
  lockView: boolean;
}

export const DEFAULT_BRAIN_VIEW: BrainViewConfig = {
  rotY: -0.47,
  rotX: 0.03,
  rotZ: -0.05,
  camZ: 3.25,
  lockView: false,
};

interface GeometricBrainBackgroundProps {
  /** 0 = assembled 3D brain, 1 = scattered knowledge fragments */
  scatter?: number;
  viewConfig?: BrainViewConfig;
  /** 已关联到大脑模型的记忆实体皮层分区 */
  regions?: AssignedMemoryRegion[];
  /** 当前 hover 的记忆在 regions 数组中的下标（-1 或 null 表示无悬停） */
  activeRegionSlot?: number | null;
  /** 进入具体记忆时快速爆发散开 */
  bursting?: boolean;
  /** 黑色矩形卡片翻转靠近并穿透大脑中心、正对屏幕时触发窗口扩展 */
  onWindowExpandStart?: () => void;
  className?: string;
}

/** Matches FileManagerBoard's ScrollExpand starting window proportions (42% × 58%, r=24px) */
export const MEM_WINDOW_START_W_PCT = 42;
export const MEM_WINDOW_START_H_PCT = 58;
export const MEM_WINDOW_START_RADIUS_PX = 24;

/* -------------------------------------------------------------------------- */
/* Deterministic PRNG & Math Helpers                                          */
/* -------------------------------------------------------------------------- */

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Fast deterministic 3D hash -> [0, 1) for organic 3D cellular gyri pillows */
function hash3(ix: number, iy: number, iz: number, salt: number): number {
  let h =
    Math.imul(ix, 374761393) ^
    Math.imul(iy, 668265263) ^
    Math.imul(iz, 2147483647) ^
    Math.imul(salt, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function weightedBubbleOctave(
  x: number,
  y: number,
  z: number,
  freq: number,
  saltOffset: number,
): { dome: number; sulcus: number } {
  const wx = x * freq + 0.28 * Math.sin(y * freq * 0.9 + z * freq * 0.75 + saltOffset);
  const wy = y * freq + 0.28 * Math.cos(z * freq * 0.85 - x * freq * 0.8 + saltOffset * 1.3);
  const wz = z * freq + 0.25 * Math.sin(x * freq * 0.8 + y * freq * 0.78 - saltOffset * 0.7);

  const bx = Math.floor(wx);
  const by = Math.floor(wy);
  const bz = Math.floor(wz);

  let d1 = 99;
  let d2 = 99;
  let bestAmp = 1.0;

  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const ix = bx + dx;
        const iy = by + dy;
        const iz = bz + dz;
        const cx = ix + 0.14 + hash3(ix, iy, iz, 1 + saltOffset) * 0.72;
        const cy = iy + 0.14 + hash3(ix, iy, iz, 2 + saltOffset) * 0.72;
        const cz = iz + 0.14 + hash3(ix, iy, iz, 3 + saltOffset) * 0.72;
        const radiusWeight = 0.72 + hash3(ix, iy, iz, 4 + saltOffset) * 0.62;
        const cellAmp = 0.65 + hash3(ix, iy, iz, 5 + saltOffset) * 0.62;

        const dist = Math.hypot(wx - cx, wy - cy, wz - cz) / radiusWeight;
        if (dist < d1) {
          d2 = d1;
          d1 = dist;
          bestAmp = cellAmp;
        } else if (dist < d2) {
          d2 = dist;
        }
      }
    }
  }

  const edgeDist = Math.max(0, d2 - d1);
  const dome = Math.pow(smoothstep(0.0, 0.5, edgeDist), 0.76) * bestAmp;
  const sulcus = Math.pow(1.0 - smoothstep(0.0, 0.34, edgeDist), 1.35);

  return { dome: clamp(dome, 0, 1.25), sulcus };
}

/** Multi-scale organic gyri (回) & sulci (沟) field layered onto the real cerebrum */
function organicGyriField(x: number, y: number, z: number): {
  dome: number;
  sulcus: number;
} {
  const macro = weightedBubbleOctave(x, y, z, 2.85, 0);
  const detail = weightedBubbleOctave(x, y, z, 4.9, 19);
  const dome = macro.dome * 0.72 + detail.dome * 0.32;
  const sulcus = clamp(macro.sulcus * 0.78 + detail.sulcus * 0.32, 0, 1);
  return { dome, sulcus };
}

/* -------------------------------------------------------------------------- */
/* Cached Binary Cerebrum Asset Loader (/brain-cerebrum.bin)                  */
/* Extracted from the real 3D anatomical brain model (cerebrum only,          */
/* cerebellum & brainstem excluded).                                          */
/* -------------------------------------------------------------------------- */

interface CerebrumAsset {
  pointCount: number;
  latBins: number;
  lonBins: number;
  points: Float32Array; // pointCount * 7: [x, y, z, nx, ny, nz, sulcus]
  envelope: Float32Array; // latBins * lonBins spherical max radii
}

let cachedAssetPromise: Promise<CerebrumAsset> | null = null;

function loadCerebrumAsset(): Promise<CerebrumAsset> {
  if (!cachedAssetPromise) {
    cachedAssetPromise = fetch('/brain-cerebrum.bin?v=2')
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load brain-cerebrum.bin: ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buffer) => {
        const header = new Uint32Array(buffer, 0, 4);
        const pointCount = header[0];
        const latBins = header[1];
        const lonBins = header[2];
        const ptsOffset = 16;
        const ptsLen = pointCount * 7;
        const points = new Float32Array(buffer, ptsOffset, ptsLen);
        const envelope = new Float32Array(
          buffer,
          ptsOffset + ptsLen * 4,
          latBins * lonBins,
        );
        return { pointCount, latBins, lonBins, points, envelope };
      });
  }
  return cachedAssetPromise;
}

/** Builds an exact inward-recessed black 3D occluder core from the cerebrum envelope */
function createCerebrumOccluder(asset: CerebrumAsset): THREE.Mesh {
  const { latBins, lonBins, envelope } = asset;
  const geo = new THREE.IcosahedronGeometry(1.0, 20);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i += 1) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    const len = Math.hypot(ux, uy, uz) || 1;
    const dx = ux / len;
    const dy = uy / len;
    const dz = uz / len;

    const lat = Math.acos(clamp(dy, -1, 1));
    const lon = Math.atan2(dz, dx) + Math.PI;
    const li = Math.min(latBins - 1, Math.floor((lat / Math.PI) * latBins));
    const lo = Math.min(lonBins - 1, Math.floor((lon / (Math.PI * 2)) * lonBins));
    // Recess slightly inside the real cortical surface, with extra inward recess
    // along the X = 0 longitudinal fissure so curving inner-wall tetrahedrons stay visible!
    const fissureRecess = (1.0 - smoothstep(0.0, 0.16, Math.abs(dx))) * 0.055;
    const r = Math.max(0.08, envelope[li * lonBins + lo] - 0.065 - fissureRecess);
    pos.setXYZ(i, dx * r, dy * r, dz * r);
  }
  geo.computeVertexNormals();

  const mat = new THREE.MeshBasicMaterial({
    color: 0x020205,
    transparent: true,
    opacity: 0.98,
    depthWrite: true,
  });

  return new THREE.Mesh(geo, mat);
}

/* -------------------------------------------------------------------------- */
/* True 3D Volumetric Wireframe Tetrahedron Geometry (6 3D prism struts)      */
/* -------------------------------------------------------------------------- */

function createWireframeTetrahedronGeometry(
  radius = 1.0,
  tubeRadius = 0.115,
): THREE.BufferGeometry {
  const invSqrt3 = 1 / Math.sqrt(3);
  const verts = [
    new THREE.Vector3(1, 1, 1).multiplyScalar(invSqrt3 * radius),
    new THREE.Vector3(1, -1, -1).multiplyScalar(invSqrt3 * radius),
    new THREE.Vector3(-1, 1, -1).multiplyScalar(invSqrt3 * radius),
    new THREE.Vector3(-1, -1, 1).multiplyScalar(invSqrt3 * radius),
  ];

  const edges: [number, number][] = [
    [0, 1],
    [0, 2],
    [0, 3],
    [1, 2],
    [1, 3],
    [2, 3],
  ];

  const positions: number[] = [];
  const normals: number[] = [];

  const dir = new THREE.Vector3();
  const up = new THREE.Vector3();
  const sideA = new THREE.Vector3();
  const sideB = new THREE.Vector3();
  const ringA: THREE.Vector3[] = [];
  const ringB: THREE.Vector3[] = [];
  const edgeNormal = new THREE.Vector3();
  const SIDES = 3;

  for (const [ia, ib] of edges) {
    const a = verts[ia];
    const b = verts[ib];
    dir.subVectors(b, a).normalize();

    up.set(0, 1, 0);
    if (Math.abs(dir.dot(up)) > 0.9) up.set(1, 0, 0);
    sideA.crossVectors(dir, up).normalize();
    sideB.crossVectors(dir, sideA).normalize();

    const aExt = a.clone().addScaledVector(dir, -tubeRadius * 0.65);
    const bExt = b.clone().addScaledVector(dir, tubeRadius * 0.65);

    ringA.length = 0;
    ringB.length = 0;
    for (let s = 0; s < SIDES; s += 1) {
      const ang = (s / SIDES) * Math.PI * 2;
      const offset = sideA
        .clone()
        .multiplyScalar(Math.cos(ang) * tubeRadius)
        .addScaledVector(sideB, Math.sin(ang) * tubeRadius);
      ringA.push(aExt.clone().add(offset));
      ringB.push(bExt.clone().add(offset));
    }

    for (let s = 0; s < SIDES; s += 1) {
      const sn = (s + 1) % SIDES;
      const p0 = ringA[s];
      const p1 = ringA[sn];
      const p2 = ringB[sn];
      const p3 = ringB[s];

      edgeNormal
        .subVectors(p1, p0)
        .cross(new THREE.Vector3().subVectors(p3, p0))
        .normalize();

      positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
      positions.push(p0.x, p0.y, p0.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);

      for (let k = 0; k < 6; k += 1) {
        normals.push(edgeNormal.x, edgeNormal.y, edgeNormal.z);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

/* -------------------------------------------------------------------------- */
/* Build Instance Attributes from Real Cerebrum Surface Points + Ambient Void */
/* -------------------------------------------------------------------------- */

interface BrainCloudData {
  count: number;
  homePos: Float32Array;
  scatterPos: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  scales: Float32Array;
  rotAxes: Float32Array;
  phases: Float32Array;
  ambientFlags: Float32Array;
  sulcusFlags: Float32Array;
}

function buildBrainCloud(asset: CerebrumAsset): BrainCloudData {
  const rng = makeRng(20261210);
  const { pointCount, points } = asset;

  // Filter & prepare surface vertices (preserve real anatomical gyri/sulci & X = 0 midline)
  const kept: {
    hx: number;
    hy: number;
    hz: number;
    nx: number;
    ny: number;
    nz: number;
    sulcus: number;
    hemiSeam: number;
    ridgeLip: number;
  }[] = [];

  for (let i = 0; i < pointCount; i += 1) {
    const off = i * 7;
    const rawX = points[off];
    const rawY = points[off + 1];
    const rawZ = points[off + 2];
    const nx = points[off + 3];
    const ny = points[off + 4];
    const nz = points[off + 5];
    const meshSulcus = points[off + 6];

    // Real X = 0 longitudinal interhemispheric fissure:
    // Instead of hard-deleting into a flat black gap, curve particles INWARD
    // into the cleft so both hemisphere walls visibly roll down into a real 3D valley!
    const absX = Math.abs(rawX);
    const fissureSpan = smoothstep(-0.55, -0.25, rawY);
    const seamMask = (1.0 - smoothstep(0.014, 0.072, absX)) * fissureSpan;
    // Keep only the very razor-thin center line (< 0.014) clear; let walls curve inward!
    if (absX < 0.014 && fissureSpan > 0.5) continue;

    // Layer natural organic gyri (回) & sulci (沟) onto the real cerebrum surface
    const gyri = organicGyriField(rawX, rawY, rawZ);
    const sulcus = clamp(Math.max(gyri.sulcus, meshSulcus * 0.85), 0, 1);

    // Gentle, silky density gradient in sulci valleys (用梯度渐渐减少, max ~30% drop)
    // so the brain always reads as lush, cohesive, and solidly formed!
    const isInterior = Math.abs(nx) > 0.22 || Math.abs(nz) > 0.22;
    if (isInterior && seamMask < 0.15) {
      const sulDrop = Math.pow(sulcus, 2.2) * 0.3;
      if (sulDrop > 0.02 && rng() < sulDrop) continue;
    }

    // Gentle normal displacement for tactile rounded gyri pillows (回) & inward-rolling
    // longitudinal fissure walls (向里面分布形成真实 3D 凹陷纵深)
    const seamFlatten = 1.0 - seamMask * 0.85;
    const fissureDip = seamMask * 0.068;
    const disp = (gyri.dome - 0.4) * 0.045 * seamFlatten - fissureDip;
    const hx = rawX + nx * disp;
    const hy = rawY + ny * disp;
    const hz = rawZ + nz * disp;

    const rightLip = Math.exp(-Math.pow(rawX - 0.085, 2) * 95.0) * fissureSpan;
    const leftLip = Math.exp(-Math.pow(rawX + 0.085, 2) * 95.0) * fissureSpan;
    const ridgeLip = clamp((rightLip + leftLip) * 0.72, 0, 1);

    kept.push({
      hx,
      hy,
      hz,
      nx,
      ny,
      nz,
      sulcus,
      hemiSeam: seamMask,
      ridgeLip,
    });

    // Along both lips of the X = 0 dividing fissure (0.028 < |x| < 0.095), wrap
    // extra 3D tetrahedrons smoothly INWARD down the curving medial walls into
    // the cleft, gradually receding & dimming for true 3D volumetric depth!
    if (fissureSpan > 0.35 && absX >= 0.028 && absX <= 0.095 && rng() < 0.72) {
      const sideSign = rawX >= 0 ? 1 : -1;
      const steps = rng() < 0.55 ? 2 : 1;
      for (let s = 1; s <= steps; s += 1) {
        const tIn = s * 0.5; // 0.5 (mid-wall) -> 1.0 (deep wall)
        // Pull gently toward X = 0 and push inward along -normal into the 3D cleft
        const wx = hx - sideSign * (0.018 * tIn + rng() * 0.008);
        const inward = 0.032 * tIn + rng() * 0.012;
        const wy = hy - ny * inward;
        const wz = hz - nz * inward;
        // Tilt normal inward toward the fissure plane so grazing walls catch golden rim light
        let wnx = nx * (1 - 0.55 * tIn) - sideSign * (0.65 * tIn);
        let wny = ny * (1 - 0.35 * tIn);
        let wnz = nz * (1 - 0.35 * tIn);
        const wnLen = Math.hypot(wnx, wny, wnz) || 1;
        wnx /= wnLen;
        wny /= wnLen;
        wnz /= wnLen;

        kept.push({
          hx: wx,
          hy: wy,
          hz: wz,
          nx: wnx,
          ny: wny,
          nz: wnz,
          sulcus: 0.35 + 0.45 * tIn,
          hemiSeam: 0.32 + 0.48 * tIn,
          ridgeLip: (1 - tIn) * 0.5,
        });
      }
    }

    // Richer clustering on convex gyri crowns (凸起处多分布一点)
    if (seamMask < 0.22 && gyri.dome > 0.5) {
      const crest = smoothstep(0.5, 0.94, gyri.dome);
      const extra =
        crest > 0.62 && rng() < 0.52 ? 2 : rng() < crest * 0.85 ? 1 : 0;
      if (extra > 0) {
        const upX = Math.abs(ny) < 0.9 ? 0 : 1;
        const upY = Math.abs(ny) < 0.9 ? 1 : 0;
        const upZ = 0;
        let tx = upY * nz - upZ * ny;
        let ty = upZ * nx - upX * nz;
        let tz = upX * ny - upY * nx;
        const tLen = Math.hypot(tx, ty, tz) || 1;
        tx /= tLen;
        ty /= tLen;
        tz /= tLen;
        const btx = ny * tz - nz * ty;
        const bty = nz * tx - nx * tz;
        const btz = nx * ty - ny * tx;

        for (let k = 0; k < extra; k += 1) {
          const ang = rng() * Math.PI * 2;
          const rad = 0.011 + rng() * 0.016;
          kept.push({
            hx: hx + (tx * Math.cos(ang) + btx * Math.sin(ang)) * rad,
            hy: hy + (ty * Math.cos(ang) + bty * Math.sin(ang)) * rad,
            hz: hz + (tz * Math.cos(ang) + btz * Math.sin(ang)) * rad,
            nx,
            ny,
            nz,
            sulcus: sulcus * 0.4,
            hemiSeam: seamMask,
            ridgeLip,
          });
        }
      }
    }
  }

  const AMBIENT_COUNT = 160;
  const count = kept.length + AMBIENT_COUNT;

  const homePos = new Float32Array(count * 3);
  const scatterPos = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const rotAxes = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const ambientFlags = new Float32Array(count);
  const sulcusFlags = new Float32Array(count);

  const cGold = new THREE.Color('#ffd836');
  const cAmber = new THREE.Color('#f59e0b');
  const cViolet = new THREE.Color('#8b5cf6');
  const cLavender = new THREE.Color('#c084fc');
  const cMagenta = new THREE.Color('#e879f9');
  const cCyan = new THREE.Color('#38bdf8');
  const cTeal = new THREE.Color('#2dd4bf');
  const cWhite = new THREE.Color('#f1f5f9');
  const tmpColor = new THREE.Color();

  for (let i = 0; i < kept.length; i += 1) {
    const v = kept[i];
    homePos[i * 3] = v.hx;
    homePos[i * 3 + 1] = v.hy;
    homePos[i * 3 + 2] = v.hz;

    normals[i * 3] = v.nx;
    normals[i * 3 + 1] = v.ny;
    normals[i * 3 + 2] = v.nz;

    const bandWave = Math.sin(v.hx * 3.2 + v.hy * 2.5 - v.hz * 2.4);
    const pick = rng();

    if (v.hy < -0.28 && pick > 0.24) {
      tmpColor.copy(cGold).lerp(pick > 0.78 ? cLavender : cAmber, rng() * 0.42);
    } else if (v.hx < -0.45 && v.hy > 0.1 && pick > 0.35) {
      tmpColor.copy(cViolet).lerp(pick > 0.65 ? cCyan : cLavender, rng() * 0.55);
    } else if (bandWave > 0.32 && pick > 0.28) {
      tmpColor.copy(cViolet).lerp(cLavender, rng() * 0.6);
      if (pick > 0.78) tmpColor.lerp(cCyan, 0.55);
      else if (pick > 0.65) tmpColor.lerp(cMagenta, 0.42);
    } else if (bandWave < -0.35 && pick > 0.38) {
      tmpColor.copy(cGold).lerp(cAmber, rng() * 0.45);
      if (pick > 0.82) tmpColor.lerp(cTeal, 0.55);
    } else {
      tmpColor.copy(cWhite).lerp(pick > 0.62 ? cTeal : cLavender, rng() * 0.35);
    }

    if (v.ridgeLip > 0.08) {
      tmpColor.lerp(cGold, v.ridgeLip * 0.58);
    }

    const grooveFade = Math.max(v.hemiSeam * 0.82, Math.pow(v.sulcus, 1.8) * 0.48);
    const shade = 1.0 - grooveFade * 0.52;
    tmpColor.multiplyScalar(shade);

    colors[i * 3] = Math.min(1, tmpColor.r);
    colors[i * 3 + 1] = Math.min(1, tmpColor.g);
    colors[i * 3 + 2] = Math.min(1, tmpColor.b);

    scales[i] = (0.86 + rng() * 0.24) * (1.0 - grooveFade * 0.38);
    phases[i] = rng() * Math.PI * 2;
    ambientFlags[i] = 0;
    sulcusFlags[i] = grooveFade;

    const ax = rng() * 2 - 1;
    const ay = rng() * 2 - 1;
    const az = rng() * 2 - 1;
    const alen = Math.hypot(ax, ay, az) || 1;
    rotAxes[i * 3] = ax / alen;
    rotAxes[i * 3 + 1] = ay / alen;
    rotAxes[i * 3 + 2] = az / alen;

    const dlen = Math.hypot(v.hx, v.hy, v.hz) || 1;
    const rx = v.hx / dlen + (rng() - 0.5) * 1.9;
    const ry = v.hy / dlen + (rng() - 0.5) * 1.45;
    const rz = v.hz / dlen + (rng() - 0.5) * 1.75;
    scatterPos[i * 3] = rx * (1.15 + rng() * 3.8);
    scatterPos[i * 3 + 1] = ry * (0.9 + rng() * 2.45);
    scatterPos[i * 3 + 2] = rz * (0.85 + rng() * 3.1) - 0.15;
  }

  // Ambient floating 3D tetrahedrons drifting in surrounding black void
  for (let j = 0; j < AMBIENT_COUNT; j += 1) {
    const idx = kept.length + j;
    const angle = rng() * Math.PI * 2;
    const dist = 1.38 + rng() * 2.75;
    const hx = Math.cos(angle) * dist * 1.48;
    const hy = Math.sin(angle) * dist * 0.92;
    const hz = (rng() - 0.45) * 3.0;

    homePos[idx * 3] = hx;
    homePos[idx * 3 + 1] = hy;
    homePos[idx * 3 + 2] = hz;

    normals[idx * 3] = 0;
    normals[idx * 3 + 1] = 0;
    normals[idx * 3 + 2] = 1;

    const p = rng();
    if (p < 0.48) tmpColor.copy(cGold).lerp(cAmber, rng() * 0.5);
    else if (p < 0.78) tmpColor.copy(cViolet).lerp(cMagenta, rng() * 0.5);
    else tmpColor.copy(cWhite).lerp(cCyan, rng() * 0.4);

    colors[idx * 3] = tmpColor.r;
    colors[idx * 3 + 1] = tmpColor.g;
    colors[idx * 3 + 2] = tmpColor.b;

    scales[idx] = rng() > 0.88 ? 2.1 + rng() * 1.5 : 0.55 + rng() * 0.8;
    phases[idx] = rng() * Math.PI * 2;
    ambientFlags[idx] = 1;
    sulcusFlags[idx] = 0;

    const ax = rng() * 2 - 1;
    const ay = rng() * 2 - 1;
    const az = rng() * 2 - 1;
    const alen = Math.hypot(ax, ay, az) || 1;
    rotAxes[idx * 3] = ax / alen;
    rotAxes[idx * 3 + 1] = ay / alen;
    rotAxes[idx * 3 + 2] = az / alen;

    scatterPos[idx * 3] = hx * 1.35;
    scatterPos[idx * 3 + 1] = hy * 1.35;
    scatterPos[idx * 3 + 2] = hz * 1.25;
  }

  return {
    count,
    homePos,
    scatterPos,
    normals,
    colors,
    scales,
    rotAxes,
    phases,
    ambientFlags,
    sulcusFlags,
  };
}

/* -------------------------------------------------------------------------- */
/* Custom WebGL Shader: True 3D Volumetric Wireframe Tetrahedrons +           */
/* Real Anatomical Normal-Driven Fresnel Rim Illumination                     */
/* -------------------------------------------------------------------------- */

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aHomePos;
  attribute vec3 aScatterPos;
  attribute vec3 aSurfNormal;
  attribute vec3 aColor;
  attribute float aScale;
  attribute vec3 aRotAxis;
  attribute float aPhase;
  attribute float aAmbient;
  attribute float aSulcus;

  uniform float uTime;
  uniform float uScatter;
  uniform float uEntrance;
  uniform vec2 uMouseNdc;
  uniform float uMouseActive;
  uniform float uAspect;
  uniform vec3 uRegionCenters[${MAX_BRAIN_REGIONS}];
  uniform vec3 uRegionColors[${MAX_BRAIN_REGIONS}];
  uniform float uRegionRadii[${MAX_BRAIN_REGIONS}];
  uniform int uRegionCount;
  uniform int uActiveRegion;
  uniform float uActiveMix;

  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vAlpha;
  varying float vHover;

  vec3 rotateAxis(vec3 v, vec3 axis, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
  }

  mat3 surfaceBasis(vec3 n) {
    vec3 up = abs(n.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t = normalize(cross(up, n));
    vec3 b = cross(n, t);
    return mat3(t, b, n);
  }

  void main() {
    float scatterAmt = clamp(uScatter + (1.0 - uEntrance) * 0.85, 0.0, 1.0);
    float stagger = clamp((scatterAmt * 1.28) - (fract(aPhase * 0.3183) * 0.28), 0.0, 1.0);
    float ease = stagger * stagger * (3.0 - 2.0 * stagger);

    vec3 center = mix(aHomePos, aScatterPos, ease);

    float drift = mix(0.003, 0.14, ease) + aAmbient * 0.075;
    center.x += sin(uTime * 0.68 + aPhase) * drift;
    center.y += cos(uTime * 0.59 + aPhase * 1.37) * drift;
    center.z += sin(uTime * 0.49 + aPhase * 0.83) * drift * 0.85;

    // Screen-space cursor spotlight
    vec4 mvCenter = modelViewMatrix * vec4(center, 1.0);
    vec4 clipCenter = projectionMatrix * mvCenter;
    vec2 ndcCenter = clipCenter.xy / max(clipCenter.w, 0.0001);

    vec2 diff = (ndcCenter - uMouseNdc) * vec2(uAspect, 1.0);
    float screenDist = length(diff);

    float hoverRadius = 0.28;
    float hover = uMouseActive * (1.0 - smoothstep(0.0, hoverRadius, screenDist));
    vec3 viewSurfNorm = normalize(normalMatrix * aSurfNormal);
    float frontMask = smoothstep(-0.2, 0.45, viewSurfNorm.z);
    hover *= mix(frontMask, 1.0, max(ease, aAmbient));
    // 记忆实体对应的皮层分区权重（常态柔和区分，悬停时高亮对应区域并压暗其余区域）
    float anyRegionWeight = 0.0;
    vec3 regionTint = vec3(0.0);
    float activeRegionWeight = 0.0;
    vec3 activeRegionColor = vec3(1.0);

    if (aAmbient < 0.5 && uRegionCount > 0) {
      for (int i = 0; i < ${MAX_BRAIN_REGIONS}; i++) {
        if (i >= uRegionCount) break;
        float d = distance(aHomePos, uRegionCenters[i]);
        float w = 1.0 - smoothstep(uRegionRadii[i] * 0.42, uRegionRadii[i], d);
        if (w > anyRegionWeight) {
          anyRegionWeight = w;
          regionTint = uRegionColors[i];
        }
        if (i == uActiveRegion) {
          activeRegionWeight = w;
          activeRegionColor = uRegionColors[i];
        }
      }
    }

    float regionFocus = activeRegionWeight * uActiveMix * (1.0 - ease * 0.85);
    float combinedHover = max(hover, regionFocus);
    vHover = combinedHover;

    // Gently push hovered / active-region 3D tetrahedrons outward along the cortical normal
    center += aSurfNormal * ((hover * 0.075 + regionFocus * 0.105) * (1.0 - aAmbient));

    // True 3D orientation: flush to sculpted cortical surface when assembled,
    // tumbling volumetrically in 3D on hover / scatter / ambient
    float spinRate = 0.18 + aAmbient * 0.35 + ease * 0.65 + combinedHover * 0.85;
    float spinAngle = aPhase + uTime * spinRate;

    vec3 alignedPos = surfaceBasis(normalize(aSurfNormal)) * rotateAxis(position, vec3(0.0, 0.0, 1.0), aPhase * 0.35 + uTime * 0.08);
    vec3 alignedNorm = surfaceBasis(normalize(aSurfNormal)) * rotateAxis(normal, vec3(0.0, 0.0, 1.0), aPhase * 0.35 + uTime * 0.08);

    vec3 tumbledPos = rotateAxis(position, aRotAxis, spinAngle);
    vec3 tumbledNorm = rotateAxis(normal, aRotAxis, spinAngle);

    float tumbleMix = clamp(ease * 1.2 + aAmbient + hover * 0.7 + regionFocus * 0.45, 0.0, 1.0);
    vec3 shapedPos = mix(alignedPos, tumbledPos, tumbleMix);
    vec3 shapedNorm = normalize(mix(alignedNorm, tumbledNorm, tumbleMix));

    float pulse = sin(uTime * 1.35 + aHomePos.x * 2.8 + aHomePos.y * 2.3 + aPhase * 0.35);
    float baseSize = 0.0108 * aScale;
    float scatterGrow = mix(1.0, 2.45, ease);
    float hoverGrow = 1.0 + hover * 3.65 + regionFocus * 1.35;
    float finalScale = baseSize * scatterGrow * hoverGrow * (1.0 + pulse * 0.03);

    vec3 worldPos = center + shapedPos * finalScale;
    vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    vNormal = normalize(normalMatrix * shapedNorm);
    vViewDir = normalize(-mvPos.xyz);

    // Normal-driven Fresnel rim lighting on real anatomical gyri walls & outer silhouette
    float ndotv = abs(dot(viewSurfNorm, vViewDir));
    float fresnel = pow(1.0 - ndotv, 1.55);
    vec3 rimGold = vec3(1.0, 0.84, 0.22);

    float rimMix = fresnel * 0.78 * (1.0 - aAmbient) * (1.0 - ease * 0.75);
    vec3 col = mix(aColor, rimGold, rimMix);

    float reliefLight = (0.86 + fresnel * 0.56) * (1.0 - aSulcus * 0.52 * (1.0 - ease));
    col *= mix(reliefLight, 1.0, max(ease, aAmbient));

    // 常态下用柔和专属色区分每个记忆实体对应的皮层区域
    float restTintMix = anyRegionWeight * 0.54 * (1.0 - ease * 0.65) * (1.0 - uActiveMix * 0.7);
    col = mix(col, regionTint * (1.12 + pulse * 0.08), restTintMix);

    // 悬停某记忆容器时：对应大脑皮层区域强烈点亮，其余区域退暗形成聚焦反差
    if (uActiveMix > 0.001) {
      float dimFactor = mix(1.0, 0.24, uActiveMix * (1.0 - activeRegionWeight) * (1.0 - ease));
      col *= dimFactor;
      vec3 brightRegion = mix(activeRegionColor * 1.45, vec3(1.0, 1.0, 1.0), 0.26 + fresnel * 0.25);
      col = mix(col, brightRegion, clamp(regionFocus * 0.94, 0.0, 1.0));
    }

    // Hover spotlight turns 3D tetrahedrons crisp luminous white
    col = mix(col, vec3(1.0, 1.0, 1.0), clamp(hover * 0.94, 0.0, 1.0));
    vColor = col;

    float depthFade = smoothstep(-2.4, 0.85, mvPos.z + 3.2);
    float baseAlpha = aAmbient > 0.5 ? (0.36 + 0.44 * depthFade) : (0.64 + 0.36 * depthFade);
    float sulcusFade = aSulcus * 0.46 * (1.0 - ease) * (1.0 - combinedHover * 0.72);
    float dimAlpha = mix(1.0, 0.34, uActiveMix * (1.0 - activeRegionWeight) * (1.0 - aAmbient) * (1.0 - ease));
    vAlpha = clamp((baseAlpha + fresnel * 0.22 + combinedHover * 0.45 - sulcusFade) * dimAlpha, 0.12, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vAlpha;
  varying float vHover;

  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vViewDir);
    vec3 l1 = normalize(vec3(0.45, 0.72, 0.65));
    vec3 l2 = normalize(vec3(-0.65, -0.35, 0.55));

    float diff1 = abs(dot(n, l1));
    float diff2 = abs(dot(n, l2));
    vec3 halfVec = normalize(l1 + v);
    float spec = pow(max(abs(dot(n, halfVec)), 0.0), 24.0);

    float light = 0.70 + diff1 * 0.36 + diff2 * 0.16;
    vec3 litColor = vColor * light + vec3(1.0) * spec * (0.28 + vHover * 0.38);

    gl_FragColor = vec4(litColor, vAlpha);
  }
`;

/* -------------------------------------------------------------------------- */
/* 3D Obsidian Rectangular Card Shader (flies from right, flips & penetrates) */
/* -------------------------------------------------------------------------- */

const INTRO_CARD_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const INTRO_CARD_FRAGMENT_SHADER = /* glsl */ `
  uniform vec2 uCardSizePx;
  uniform float uCornerRadiusPx;
  uniform float uOpacity;
  uniform float uFlash;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }

  void main() {
    vec2 halfSize = max(uCardSizePx * 0.5, vec2(4.0));
    float r = min(uCornerRadiusPx, min(halfSize.x, halfSize.y));
    vec2 p = (vUv - 0.5) * uCardSizePx;
    float d = sdRoundedBox(p, halfSize, r);

    float shapeAlpha = 1.0 - smoothstep(-0.75, 0.75, d);
    if (shapeAlpha < 0.005) discard;

    // Subtle 3D obsidian surface sheen so the card flip reads crisply in both light & dark modes
    vec3 n = normalize(gl_FrontFacing ? vNormalView : -vNormalView);
    vec3 v = normalize(vViewDir);
    vec3 keyDir = normalize(vec3(0.42, 0.58, 0.72));
    vec3 halfVec = normalize(keyDir + v);
    float spec = pow(max(dot(n, halfVec), 0.0), 18.0);
    float fresnel = pow(1.0 - max(dot(n, v), 0.0), 2.4);

    // Subtle radial violet depth inside the pitch-black obsidian slab matching the expanded window
    float radial = 1.0 - smoothstep(0.0, 0.76, length((vUv - 0.5) * vec2(1.15, 1.0)));
    vec3 baseCol = vec3(0.012, 0.013, 0.024) + vec3(0.036, 0.024, 0.068) * radial;
    baseCol += vec3(0.26, 0.24, 0.38) * spec * 0.42;
    baseCol += vec3(0.32, 0.28, 0.52) * fresnel * 0.34;

    // Crisp hairline border along the rounded perimeter, shimmering briefly during center penetration
    float borderMask = 1.0 - smoothstep(0.0, 1.65, abs(d + 0.85));
    vec3 borderCol = mix(vec3(0.55, 0.53, 0.72), vec3(0.86, 0.80, 1.0), uFlash);
    float borderStrength = mix(0.34, 0.82, uFlash) + fresnel * 0.24;
    vec3 col = mix(baseCol, borderCol, clamp(borderMask * borderStrength, 0.0, 1.0));

    gl_FragColor = vec4(col, shapeAlpha * uOpacity);
  }
`;

/* -------------------------------------------------------------------------- */
/* React Component                                                            */
/* -------------------------------------------------------------------------- */

export function GeometricBrainBackground({
  scatter = 0,
  viewConfig = DEFAULT_BRAIN_VIEW,
  regions = [],
  activeRegionSlot = null,
  bursting = false,
  onWindowExpandStart,
  className,
}: GeometricBrainBackgroundProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const scatterTargetRef = useRef(scatter);
  scatterTargetRef.current = scatter;
  const viewConfigRef = useRef<BrainViewConfig>(viewConfig);
  viewConfigRef.current = viewConfig;
  const regionsRef = useRef<AssignedMemoryRegion[]>(regions);
  regionsRef.current = regions;
  const activeSlotRef = useRef<number>(
    typeof activeRegionSlot === 'number' ? activeRegionSlot : -1,
  );
  activeSlotRef.current =
    typeof activeRegionSlot === 'number' ? activeRegionSlot : -1;
  const burstingRef = useRef(bursting);
  burstingRef.current = bursting;
  const onWindowExpandStartRef = useRef(onWindowExpandStart);
  onWindowExpandStartRef.current = onWindowExpandStart;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 30);
    camera.position.set(0, 0.02, viewConfigRef.current.camZ);

    const brainGroup = new THREE.Group();
    brainGroup.rotation.set(
      viewConfigRef.current.rotX,
      viewConfigRef.current.rotY,
      viewConfigRef.current.rotZ,
    );
    scene.add(brainGroup);

    // 3D obsidian rectangular card that enters from the right while the brain assembles,
    // flips toward the model, penetrates through the brain center, aligns facing the screen,
    // and hands off seamlessly to the ScrollExpand window backdrop.
    const introCardGeo = new THREE.PlaneGeometry(1, 1);
    const introCardUniforms = {
      uCardSizePx: { value: new THREE.Vector2(500, 420) },
      uCornerRadiusPx: { value: MEM_WINDOW_START_RADIUS_PX },
      uOpacity: { value: 0 },
      uFlash: { value: 0 },
    };
    const introCardMat = new THREE.ShaderMaterial({
      vertexShader: INTRO_CARD_VERTEX_SHADER,
      fragmentShader: INTRO_CARD_FRAGMENT_SHADER,
      uniforms: introCardUniforms,
      transparent: true,
      depthTest: true,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    const introCardMesh = new THREE.Mesh(introCardGeo, introCardMat);
    introCardMesh.visible = false;
    introCardMesh.frustumCulled = false;
    scene.add(introCardMesh);

    let stageWidthPx = 1200;
    let stageHeightPx = 760;
    let windowExpandFired = false;
    if (reducedMotion) {
      windowExpandFired = true;
      onWindowExpandStartRef.current?.();
    }

    const regionCentersArr = Array.from(
      { length: MAX_BRAIN_REGIONS },
      () => new THREE.Vector3(),
    );
    const regionColorsArr = Array.from(
      { length: MAX_BRAIN_REGIONS },
      () => new THREE.Color(),
    );
    const regionRadiiArr = new Array<number>(MAX_BRAIN_REGIONS).fill(0.42);

    const uniforms = {
      uTime: { value: 0 },
      uScatter: { value: scatterTargetRef.current },
      uEntrance: { value: reducedMotion ? 1 : 0 },
      uMouseNdc: { value: new THREE.Vector2(99, 99) },
      uMouseActive: { value: 0 },
      uAspect: { value: 1 },
      uRegionCenters: { value: regionCentersArr },
      uRegionColors: { value: regionColorsArr },
      uRegionRadii: { value: regionRadiiArr },
      uRegionCount: { value: 0 },
      uActiveRegion: { value: -1 },
      uActiveMix: { value: 0 },
    };

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      stageWidthPx = w;
      stageHeightPx = h;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      uniforms.uAspect.value = w / h;
      introCardUniforms.uCardSizePx.value.set(
        w * (MEM_WINDOW_START_W_PCT / 100),
        h * (MEM_WINDOW_START_H_PCT / 100),
      );
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    const mouseTarget = new THREE.Vector2(0, 0);
    const mouseSmooth = new THREE.Vector2(0, 0);
    let mouseActiveTarget = 0;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      if (nx >= -1.05 && nx <= 1.05 && ny >= -1.05 && ny <= 1.05) {
        mouseTarget.set(nx, ny);
        mouseActiveTarget = 1;
      } else {
        mouseActiveTarget = 0;
      }
    };

    const handlePointerLeave = () => {
      mouseActiveTarget = 0;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerleave', handlePointerLeave, { passive: true });

    let disposed = false;
    let occluderMesh: THREE.Mesh | null = null;
    let tetraGeo: THREE.BufferGeometry | null = null;
    let instGeo: THREE.InstancedBufferGeometry | null = null;
    let material: THREE.ShaderMaterial | null = null;

    loadCerebrumAsset()
      .then((asset) => {
        if (disposed) return;

        occluderMesh = createCerebrumOccluder(asset);
        brainGroup.add(occluderMesh);

        const cloud = buildBrainCloud(asset);
        tetraGeo = createWireframeTetrahedronGeometry(1.0, 0.115);
        instGeo = new THREE.InstancedBufferGeometry();
        instGeo.attributes.position = tetraGeo.attributes.position;
        instGeo.attributes.normal = tetraGeo.attributes.normal;
        instGeo.instanceCount = cloud.count;

        instGeo.setAttribute(
          'aHomePos',
          new THREE.InstancedBufferAttribute(cloud.homePos, 3),
        );
        instGeo.setAttribute(
          'aScatterPos',
          new THREE.InstancedBufferAttribute(cloud.scatterPos, 3),
        );
        instGeo.setAttribute(
          'aSurfNormal',
          new THREE.InstancedBufferAttribute(cloud.normals, 3),
        );
        instGeo.setAttribute(
          'aColor',
          new THREE.InstancedBufferAttribute(cloud.colors, 3),
        );
        instGeo.setAttribute(
          'aScale',
          new THREE.InstancedBufferAttribute(cloud.scales, 1),
        );
        instGeo.setAttribute(
          'aRotAxis',
          new THREE.InstancedBufferAttribute(cloud.rotAxes, 3),
        );
        instGeo.setAttribute(
          'aPhase',
          new THREE.InstancedBufferAttribute(cloud.phases, 1),
        );
        instGeo.setAttribute(
          'aAmbient',
          new THREE.InstancedBufferAttribute(cloud.ambientFlags, 1),
        );
        instGeo.setAttribute(
          'aSulcus',
          new THREE.InstancedBufferAttribute(cloud.sulcusFlags, 1),
        );

        material = new THREE.ShaderMaterial({
          vertexShader: VERTEX_SHADER,
          fragmentShader: FRAGMENT_SHADER,
          uniforms,
          transparent: true,
          depthTest: true,
          depthWrite: true,
        });

        const mesh = new THREE.Mesh(instGeo, material);
        mesh.frustumCulled = false;
        brainGroup.add(mesh);
      })
      .catch(() => {
        // Silently ignore if aborted or unavailable
      });

    let raf = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let currentScatter = scatterTargetRef.current;
    let entrance = reducedMotion ? 1 : 0;

    const animate = (now: number) => {
      raf = requestAnimationFrame(animate);
      if (document.hidden) {
        lastTime = now;
        return;
      }

      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (!reducedMotion && instGeo) {
        elapsed += dt;
        entrance = Math.min(1, entrance + dt * 0.78);
      }

      const targetScatter = scatterTargetRef.current;
      const scatterSpeed = burstingRef.current ? 7.8 : 4.5;
      currentScatter +=
        (targetScatter - currentScatter) * Math.min(1, dt * scatterSpeed);

      // 同步已关联记忆实体的皮层区域 uniform
      const activeRegions = regionsRef.current;
      const count = Math.min(activeRegions.length, MAX_BRAIN_REGIONS);
      uniforms.uRegionCount.value = count;
      for (let i = 0; i < count; i += 1) {
        const spec = activeRegions[i].region;
        regionCentersArr[i].set(spec.center[0], spec.center[1], spec.center[2]);
        regionColorsArr[i].set(spec.color);
        regionRadiiArr[i] = spec.radius;
      }

      const slot = activeSlotRef.current;
      const hasActive = slot >= 0 && slot < count && !burstingRef.current;
      if (hasActive) {
        uniforms.uActiveRegion.value = slot;
      }
      const targetMix = hasActive ? 1 : 0;
      uniforms.uActiveMix.value +=
        (targetMix - uniforms.uActiveMix.value) * Math.min(1, dt * 8.0);
      if (uniforms.uActiveMix.value < 0.01 && !hasActive) {
        uniforms.uActiveRegion.value = -1;
      }

      mouseSmooth.lerp(mouseTarget, Math.min(1, dt * 8.5));
      uniforms.uMouseActive.value +=
        (mouseActiveTarget - uniforms.uMouseActive.value) * Math.min(1, dt * 6.0);

      const easeEntrance = entrance * entrance * (3 - 2 * entrance);
      uniforms.uTime.value = elapsed;
      uniforms.uScatter.value = currentScatter;
      uniforms.uEntrance.value = easeEntrance;
      uniforms.uMouseNdc.value.copy(mouseSmooth);

      if (occluderMesh) {
        // Keep the dark internal occluder hidden while geometric fragments are still assembling
        // (and before the obsidian window expands behind the brain) so no solid black brain silhouette appears.
        const assembledGate = smoothstep(0.92, 1.0, easeEntrance);
        const backdropGate = reducedMotion
          ? 1
          : windowExpandFired
            ? smoothstep(1.24, 1.6, elapsed)
            : 0;
        const corePresence = Math.max(
          0,
          (1 - currentScatter * 2.2) * assembledGate * backdropGate,
        );
        occluderMesh.visible = corePresence > 0.02;
        occluderMesh.scale.setScalar(0.86 + corePresence * 0.14);
        (occluderMesh.material as THREE.MeshBasicMaterial).opacity =
          corePresence * 0.98;
      }

      const vc = viewConfigRef.current;
      const focusSpec = hasActive ? activeRegions[slot]?.region : null;
      const focusBiasY = focusSpec ? focusSpec.focusRotY * uniforms.uActiveMix.value : 0;
      const focusBiasX = focusSpec ? focusSpec.focusRotX * uniforms.uActiveMix.value : 0;
      const swayY = vc.lockView
        ? 0
        : Math.sin(elapsed * 0.2) * 0.1 +
          mouseSmooth.x * 0.18 * uniforms.uMouseActive.value * (1 - uniforms.uActiveMix.value * 0.65);
      const swayX = vc.lockView
        ? 0
        : Math.cos(elapsed * 0.17) * 0.05 -
          mouseSmooth.y * 0.12 * uniforms.uMouseActive.value * (1 - uniforms.uActiveMix.value * 0.65);

      const targetRotY = vc.rotY + swayY + focusBiasY;
      const targetRotX = vc.rotX + swayX + focusBiasX;
      const targetRotZ = vc.rotZ;

      const damp = vc.lockView ? Math.min(1, dt * 14) : Math.min(1, dt * 3.5);
      brainGroup.rotation.y += (targetRotY - brainGroup.rotation.y) * damp;
      brainGroup.rotation.x += (targetRotX - brainGroup.rotation.x) * damp;
      brainGroup.rotation.z += (targetRotZ - brainGroup.rotation.z) * damp;
      camera.position.z += (vc.camZ - camera.position.z) * Math.min(1, dt * 10);

      // Animate 3D black rectangular card simultaneously with brain assembly:
      // enters from right -> flips & approaches -> penetrates brain center -> aligns facing screen -> hands off to ScrollExpand window
      if (!reducedMotion && instGeo) {
        const CARD_START = 0.05;
        const CARD_PENETRATE = 1.24;
        const CARD_HANDOFF_END = 1.44;

        if (elapsed >= CARD_START && elapsed < CARD_HANDOFF_END) {
          const distToCenter = Math.max(0.5, camera.position.z);
          const visH =
            2 * distToCenter * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
          const visW = visH * camera.aspect;
          const targetW = visW * (MEM_WINDOW_START_W_PCT / 100);
          const targetH = visH * (MEM_WINDOW_START_H_PCT / 100);

          if (elapsed < CARD_PENETRATE) {
            const p = clamp(
              (elapsed - CARD_START) / (CARD_PENETRATE - CARD_START),
              0,
              1,
            );
            const posEase = 1 - Math.pow(1 - p, 2.8);
            const flipRem = Math.pow(1 - p, 2.5);
            const scaleEase = 1 - Math.pow(1 - p, 2.2);

            const x = visW * 0.62 * (1 - posEase);
            const y =
              camera.position.y +
              visH * 0.08 * Math.pow(1 - p, 2.2) +
              Math.sin(p * Math.PI) * visH * 0.032;
            const z = 0.92 * Math.pow(1 - p, 2.15);

            const rotY = -Math.PI * 1.38 * flipRem;
            const rotX = 0.36 * Math.sin(p * Math.PI) * (1 - p * 0.35);
            const rotZ = -0.22 * Math.pow(1 - p, 2.0);

            const s = 0.44 + 0.56 * scaleEase;
            const fadeIn = smoothstep(0.0, 0.14, p);
            const flash = Math.sin(clamp((p - 0.66) / 0.34, 0, 1) * Math.PI);

            introCardMesh.visible = true;
            introCardMesh.position.set(x, y, z);
            introCardMesh.rotation.set(rotX, rotY, rotZ, 'YXZ');
            introCardMesh.scale.set(targetW * s, targetH * s, 1);
            introCardUniforms.uCardSizePx.value.set(
              stageWidthPx * (MEM_WINDOW_START_W_PCT / 100) * s,
              stageHeightPx * (MEM_WINDOW_START_H_PCT / 100) * s,
            );
            introCardUniforms.uOpacity.value = fadeIn;
            introCardUniforms.uFlash.value = flash;
            introCardMat.depthWrite = fadeIn > 0.85;
          } else {
            if (!windowExpandFired) {
              windowExpandFired = true;
              onWindowExpandStartRef.current?.();
            }
            const h = clamp(
              (elapsed - CARD_PENETRATE) / (CARD_HANDOFF_END - CARD_PENETRATE),
              0,
              1,
            );
            const fadeOut = 1 - smoothstep(0, 1, h);
            introCardMesh.visible = fadeOut > 0.005;
            introCardMesh.position.set(0, camera.position.y, 0);
            introCardMesh.rotation.set(0, 0, 0, 'YXZ');
            introCardMesh.scale.set(targetW, targetH, 1);
            introCardUniforms.uCardSizePx.value.set(
              stageWidthPx * (MEM_WINDOW_START_W_PCT / 100),
              stageHeightPx * (MEM_WINDOW_START_H_PCT / 100),
            );
            introCardUniforms.uOpacity.value = fadeOut;
            introCardUniforms.uFlash.value = (1 - h) * 0.45;
            introCardMat.depthWrite = false;
          }
        } else if (elapsed >= CARD_HANDOFF_END) {
          if (!windowExpandFired) {
            windowExpandFired = true;
            onWindowExpandStartRef.current?.();
          }
          introCardMesh.visible = false;
        }
      }

      renderer.render(scene, camera);
    };

    raf = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerleave', handlePointerLeave);
      tetraGeo?.dispose();
      instGeo?.dispose();
      material?.dispose();
      introCardGeo.dispose();
      introCardMat.dispose();
      if (occluderMesh) {
        occluderMesh.geometry.dispose();
        (occluderMesh.material as THREE.Material).dispose();
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden',
        className,
      )}
    />
  );
}
