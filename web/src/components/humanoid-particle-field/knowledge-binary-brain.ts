/*
 *  Copyright 2026 The InfiniFlow Authors. All Rights Reserved.
 *
 *  Licensed under the Apache License, Version 2.0 (the "License");
 *  you may not use this file except in compliance with the License.
 *  You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 *  Unless required by applicable law or agreed to in writing, software
 *  distributed under the License is distributed on an "AS IS" BASIS,
 *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *  See the License for the specific language governing permissions and
 *  limitations under the License.
 */

import * as THREE from 'three';

const BRAIN_MATRIX_BIN_URL = '/hindsight-brain-matrix.bin';
let cachedBrainMatrixPromise: Promise<ArrayBuffer> | null = null;

function fetchBrainMatrixBuffer(): Promise<ArrayBuffer> {
  if (!cachedBrainMatrixPromise) {
    cachedBrainMatrixPromise = fetch(BRAIN_MATRIX_BIN_URL).then((res) => {
      if (!res.ok) {
        cachedBrainMatrixPromise = null;
        throw new Error(`Failed to fetch ${BRAIN_MATRIX_BIN_URL}: ${res.status}`);
      }
      return res.arrayBuffer();
    });
  }
  return cachedBrainMatrixPromise;
}

const hash1 = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
};

/**
 * Render a crisp 2-cell ('0' | '1') high-DPI monospace glyph atlas onto an offscreen canvas.
 * Cell 0 (u in [0, 0.5]) = '0', Cell 1 (u in [0.5, 1.0]) = '1'.
 */
export function createBinaryGlyphTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 94px "JetBrains Mono", "Fira Code", Consolas, "Courier New", monospace';

    // Soft outer halo pass
    ctx.shadowColor = 'rgba(255, 255, 255, 0.65)';
    ctx.shadowBlur = 9;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('0', 64, 67);
    ctx.fillText('1', 192, 67);

    // Crisp sharp inner core pass
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('0', 64, 67);
    ctx.fillText('1', 192, 67);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Orthogonal 3D '0'/'1' binary brain matrix:
 * - Mode 0 (brain matrix cells): rush in from all 3D directions (四面八方) and snap onto an
 *   orderly orthogonal 3D matrix lattice carved strictly to the brain GLB silhouette,
 *   continuously and randomly flipping between '0' and '1' with crisp per-flip shimmer.
 * - Mode 1 (ambient inbound stream): continuous loops of '0'/'1' bits pouring in from
 *   all directions and merging cleanly into the assembled brain matrix.
 */
export const KNOWLEDGE_BINARY_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aStartPos;
  attribute vec3 aNormal;
  attribute float aDelay;
  attribute float aDuration;
  attribute float aDigit;
  attribute float aSeed;
  attribute float aMode; // 0.0 = brain matrix cell, 1.0 = continuous inbound stream digit

  uniform float uElapsed;
  uniform float uPixelRatio;
  uniform float uPointScale;
  uniform float uReducedMotion;
  uniform float uIsDark;

  varying float vDigit;
  varying float vAlpha;
  varying float vEnergy;
  varying float vFacing;
  varying float vStreaming;

  void main() {
    vec3 target = position;
    vec3 start = aStartPos;
    vec3 pos = target;

    float alpha = 1.0;
    float energy = 0.0;
    float sizeBoost = 1.0;
    float streaming = 0.0;

    // Continuous lively random 0 <-> 1 swapping across every matrix cell!
    float flipFreq = 3.2 + aSeed * 5.0;
    float flipPhase = uReducedMotion > 0.5 ? aSeed * 19.0 : (uElapsed * flipFreq + aSeed * 57.3);
    float flipTick = floor(flipPhase);
    float flipFrac = fract(flipPhase);
    float prevBit = step(0.5, fract(sin((flipTick - 1.0) * 91.7 + aSeed * 43.1) * 43758.5453));
    float currBit = step(0.5, fract(sin(flipTick * 91.7 + aSeed * 43.1) * 43758.5453));
    float digit = uReducedMotion > 0.5 ? aDigit : currBit;
    // Crisp luminous glint right at the moment a cell flips between 0 and 1
    float justFlipped = abs(currBit - prevBit);
    float flipGlint = justFlipped * exp(-flipFrac * 4.8) * (uReducedMotion > 0.5 ? 0.0 : 1.0);

    if (aMode < 0.5) {
      // === Brain-forming 0/1 matrix cells: converge from all directions into exact 3D lattice ===
      float rawT = uReducedMotion > 0.5
        ? 1.0
        : clamp((uElapsed - aDelay) / max(0.2, aDuration), 0.0, 1.0);

      float inv = 1.0 - rawT;
      float ease = 1.0 - inv * inv * inv;

      vec3 travel = target - start;
      vec3 swirlAxis = normalize(vec3(
        sin(aSeed * 19.3 + 1.2),
        cos(aSeed * 13.7 + 0.5),
        sin(aSeed * 27.1 + 2.4)
      ) + vec3(0.001, 1.0, 0.001));
      vec3 perp = cross(travel, swirlAxis);
      float swirlAmp = sin(rawT * 3.14159265) * 0.16 * (1.0 - ease * 0.65);

      pos = mix(start, target, ease) + perp * swirlAmp;

      float launchFade = uReducedMotion > 0.5 ? 1.0 : smoothstep(0.0, 0.14, rawT);
      float lockFlash = uReducedMotion > 0.5
        ? 0.0
        : exp(-pow((rawT - 0.96) / 0.08, 2.0)) * step(0.1, rawT);

      float settled = smoothstep(0.92, 1.0, rawT);
      // Subtle scanning matrix wave gliding across rows & columns
      float matrixWave = pow(max(0.0, sin(target.y * 8.5 - uElapsed * 2.4 + target.x * 3.0)), 6.0) * settled;

      streaming = 1.0 - settled;
      energy = clamp(streaming * 0.8 + lockFlash * 1.1 + flipGlint * 0.65 + matrixWave * 0.55, 0.0, 1.35);
      sizeBoost = 1.0 + streaming * 0.36 + lockFlash * 0.28 + flipGlint * 0.14;
      alpha = launchFade * (0.78 + 0.22 * clamp(energy, 0.0, 1.0));
    } else {
      // === Continuous ambient inbound 0/1 streams pouring into the brain matrix ===
      if (uReducedMotion > 0.5) {
        alpha = 0.0;
      } else {
        float tActive = max(0.0, uElapsed - aDelay);
        float cyc = fract(tActive / max(0.5, aDuration));
        float inv = 1.0 - cyc;
        float ease = 1.0 - inv * inv;

        vec3 travel = target - start;
        vec3 swirlAxis = normalize(vec3(cos(aSeed * 17.1), 0.75, sin(aSeed * 23.3)));
        vec3 perp = cross(travel, swirlAxis);
        float swirlAmp = sin(cyc * 3.14159265) * 0.14;

        pos = mix(start, target, ease) + perp * swirlAmp;

        float fadeIn = smoothstep(0.0, 0.14, cyc);
        float fadeOut = smoothstep(1.0, 0.82, cyc);
        float startGate = smoothstep(0.0, 0.4, uElapsed - aDelay);

        streaming = 1.0;
        energy = 0.72 + 0.42 * smoothstep(0.55, 0.9, cyc) + flipGlint * 0.3;
        sizeBoost = 1.08 + 0.28 * (1.0 - cyc);
        alpha = fadeIn * fadeOut * startGate * (uIsDark > 0.5 ? 0.84 : 0.78);
      }
    }

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    // Gentle front-facing weight using matrix cell normal so front rows/columns stay razor-sharp
    vec3 worldNorm = normalize(mat3(modelMatrix) * aNormal);
    vec3 viewDir = normalize(cameraPosition - worldPos.xyz);
    float facing = clamp(dot(worldNorm, viewDir) * 0.5 + 0.5, 0.0, 1.0);

    float baseSize = (uIsDark > 0.5 ? 11.8 : 11.0) * (0.9 + 0.2 * aSeed) * sizeBoost * uPointScale;
    float distAtten = 3.85 / max(0.95, -mvPosition.z);
    gl_PointSize = clamp(baseSize * distAtten * uPixelRatio * step(0.02, alpha), 0.0, 26.0 * uPixelRatio);

    vDigit = digit;
    vAlpha = alpha;
    vEnergy = energy;
    vFacing = facing;
    vStreaming = streaming;
  }
`;

export const KNOWLEDGE_BINARY_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uGlyphAtlas;
  uniform vec3 uDigitDim;
  uniform vec3 uDigitMid;
  uniform vec3 uDigitBright;
  uniform vec3 uDigitHot;
  uniform float uIsDark;

  varying float vDigit;
  varying float vAlpha;
  varying float vEnergy;
  varying float vFacing;
  varying float vStreaming;

  void main() {
    if (vAlpha < 0.02) discard;

    // Sample '0' (left half) or '1' (right half) upright from the CanvasTexture atlas
    float cell = step(0.5, vDigit);
    vec2 uv = vec2(gl_PointCoord.x * 0.5 + cell * 0.5, 1.0 - gl_PointCoord.y);
    float glyph = texture2D(uGlyphAtlas, uv).a;
    if (glyph < 0.06) discard;

    // Harmonious electric indigo / ice-periwinkle shading tailored to the purple humanoid bust
    vec3 baseCol = mix(uDigitDim, uDigitMid, clamp(vFacing * 0.9 + 0.1, 0.0, 1.0));
    vec3 col = mix(baseCol, uDigitBright, clamp(vEnergy * 0.72 + vStreaming * 0.22, 0.0, 1.0));
    col = mix(col, uDigitHot, clamp(max(0.0, vEnergy - 0.5) * 0.9, 0.0, 1.0));
    if (uIsDark > 0.5) {
      col += vec3(0.14, 0.18, 0.34) * max(0.0, vEnergy - 0.35);
    }

    // Keep rear-facing matrix cells softer so front-facing 01 rows/columns read cleanly as a matrix
    float faceAlpha = mix(0.24, 1.0, smoothstep(0.15, 0.72, vFacing));
    float finalAlpha = glyph * vAlpha * mix(faceAlpha, 1.0, vStreaming * 0.75);
    if (finalAlpha < 0.02) discard;

    gl_FragColor = vec4(col, clamp(finalAlpha, 0.0, 0.98));
  }
`;

// Harmonious Electric Periwinkle / Ice-Indigo palette (analogous to the purple humanoid bust)
export const KNOWLEDGE_DARK_COLORS = {
  digitDim: new THREE.Color('#4338ca'),
  digitMid: new THREE.Color('#818cf8'),
  digitBright: new THREE.Color('#c7d2fe'),
  digitHot: new THREE.Color('#f8fafc'),
};

export const KNOWLEDGE_LIGHT_COLORS = {
  digitDim: new THREE.Color('#312e81'),
  digitMid: new THREE.Color('#4338ca'),
  digitBright: new THREE.Color('#6366f1'),
  digitHot: new THREE.Color('#a5b4fc'),
};

export interface KnowledgeBinaryAssets {
  geometry: THREE.BufferGeometry;
}

/**
 * Load the orthogonal 3D brain matrix lattice from `/hindsight-brain-matrix.bin` (derived from
 * the exact same brain GLB as Governance), pairing each matrix cell with inbound 3D spherical
 * spawn coordinates from all directions + continuous ambient inbound 0/1 streams.
 */
export async function loadKnowledgeBinaryAssets(): Promise<KnowledgeBinaryAssets> {
  const buf = await fetchBrainMatrixBuffer();
  const dv = new DataView(buf);
  const cellCount = dv.getUint32(0, true);
  const cellData = new Float32Array(buf, 4, cellCount * 6);

  const craniumCenter = new THREE.Vector3(0, 0.24, -0.05);
  const ambientCount = Math.min(360, Math.max(180, Math.floor(cellCount * 0.16)));
  const totalCount = cellCount + ambientCount;

  const positions = new Float32Array(totalCount * 3);
  const startPositions = new Float32Array(totalCount * 3);
  const normals = new Float32Array(totalCount * 3);
  const delays = new Float32Array(totalCount);
  const durations = new Float32Array(totalCount);
  const digits = new Float32Array(totalCount);
  const seeds = new Float32Array(totalCount);
  const modes = new Float32Array(totalCount);

  const pickOuterPoint = (seedIdx: number, minR: number, maxR: number): [number, number, number] => {
    const u = hash1(seedIdx * 3.71 + 1.13);
    const v = hash1(seedIdx * 7.19 + 4.37);
    const w = hash1(seedIdx * 11.43 + 2.81);
    const cosPhi = 2.0 * u - 1.0;
    const sinPhi = Math.sqrt(Math.max(0, 1.0 - cosPhi * cosPhi));
    const theta = v * Math.PI * 2.0;
    const r = minR + w * (maxR - minR);
    return [
      craniumCenter.x + sinPhi * Math.cos(theta) * r,
      craniumCenter.y + cosPhi * r * 0.92,
      craniumCenter.z + sinPhi * Math.sin(theta) * r * 0.85,
    ];
  };

  // 1) Orthogonal 3D brain matrix cells converging from all directions
  for (let i = 0; i < cellCount; i += 1) {
    const src = i * 6;
    const tx = cellData[src];
    const ty = cellData[src + 1];
    const tz = cellData[src + 2];
    const nx = cellData[src + 3];
    const ny = cellData[src + 4];
    const nz = cellData[src + 5];

    const [sx, sy, sz] = pickOuterPoint(i + 1, 2.0, 3.7);
    const i3 = i * 3;
    positions[i3] = tx;
    positions[i3 + 1] = ty;
    positions[i3 + 2] = tz;
    startPositions[i3] = sx;
    startPositions[i3 + 1] = sy;
    startPositions[i3 + 2] = sz;
    normals[i3] = nx;
    normals[i3 + 1] = ny;
    normals[i3 + 2] = nz;

    delays[i] = hash1(i * 5.13 + 0.9) * 1.05;
    durations[i] = 1.35 + hash1(i * 8.27 + 2.3) * 0.65;
    digits[i] = hash1(i * 13.7 + 0.4) > 0.5 ? 1.0 : 0.0;
    seeds[i] = hash1(i * 6.41 + 3.1);
    modes[i] = 0.0;
  }

  // 2) Continuous ambient inbound 0/1 streams pouring into the brain matrix from all directions
  for (let k = 0; k < ambientCount; k += 1) {
    const idx = cellCount + k;
    const targetIdx = Math.floor(hash1(k * 9.73 + 5.1) * cellCount) % cellCount;
    const src = targetIdx * 6;
    const tx = cellData[src];
    const ty = cellData[src + 1];
    const tz = cellData[src + 2];
    const nx = cellData[src + 3];
    const ny = cellData[src + 4];
    const nz = cellData[src + 5];

    const [sx, sy, sz] = pickOuterPoint(idx + 5003, 2.2, 3.8);
    const i3 = idx * 3;
    positions[i3] = tx;
    positions[i3 + 1] = ty;
    positions[i3 + 2] = tz;
    startPositions[i3] = sx;
    startPositions[i3 + 1] = sy;
    startPositions[i3 + 2] = sz;
    normals[i3] = nx;
    normals[i3 + 1] = ny;
    normals[i3 + 2] = nz;

    delays[idx] = 0.5 + hash1(k * 4.91 + 1.7) * 2.4;
    durations[idx] = 1.85 + hash1(k * 7.63 + 0.8) * 1.35;
    digits[idx] = hash1(k * 15.1 + 1.2) > 0.5 ? 1.0 : 0.0;
    seeds[idx] = hash1(k * 3.89 + 2.9);
    modes[idx] = 1.0;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aStartPos', new THREE.BufferAttribute(startPositions, 3));
  geometry.setAttribute('aNormal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aDelay', new THREE.BufferAttribute(delays, 1));
  geometry.setAttribute('aDuration', new THREE.BufferAttribute(durations, 1));
  geometry.setAttribute('aDigit', new THREE.BufferAttribute(digits, 1));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute('aMode', new THREE.BufferAttribute(modes, 1));
  geometry.computeBoundingSphere();

  return { geometry };
}
