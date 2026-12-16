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

const hash1 = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
};

export const MEG_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aNormal;
  attribute vec3 aGridOffset;
  attribute float aDelay;
  attribute float aPatchSeed;
  attribute float aCellDist;

  uniform float uElapsed;
  uniform float uPixelRatio;
  uniform float uPointScale;
  uniform float uReducedMotion;
  uniform float uIsDark;

  varying float vEmerge;
  varying float vSplit;
  varying float vPulse;
  varying float vDepthFade;

  float easeOutCubic(float t) {
    float inv = 1.0 - clamp(t, 0.0, 1.0);
    return 1.0 - inv * inv * inv;
  }

  float easeOutBack(float t) {
    float x = clamp(t, 0.0, 1.0);
    float c1 = 1.35;
    float c3 = c1 + 1.0;
    float xm = x - 1.0;
    return 1.0 + c3 * xm * xm * xm + c1 * xm * xm;
  }

  void main() {
    float localT = uReducedMotion > 0.5 ? 10.0 : max(0.0, uElapsed - aDelay);

    // Phase 1: Scattered blue light points emerge directly on the head contour
    float emerge = smoothstep(0.0, 0.34, localT);

    // Phase 2: Fly outward along the head normal while simultaneously splitting into 5x5 square matrices
    float flyRaw = clamp((localT - 0.42) / 0.98, 0.0, 1.0);
    float flyT = easeOutCubic(flyRaw);

    float splitRaw = clamp((localT - 0.48) / 0.96, 0.0, 1.0);
    float splitT = easeOutBack(splitRaw);

    // Slight radial lift from head surface (0.016 -> 0.21) so the matrix shell wraps the head cleanly
    vec3 norm = normalize(aNormal);
    float lift = 0.016 + 0.195 * flyT;
    vec3 pos = position + norm * lift + aGridOffset * splitT;

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    // Gentle neural activity shimmer traveling across patches once orbiting
    float wave = 0.5 + 0.5 * sin(uElapsed * 2.2 + aPatchSeed * 6.2831 - aCellDist * 1.6);
    vEmerge = emerge;
    vSplit = clamp(splitRaw, 0.0, 1.0);
    vPulse = wave;

    // Subtle front-to-back depth clarity: keep front patches crisp & bright over the head
    float zNorm = clamp((worldPos.z + 0.85) / 1.7, 0.0, 1.0);
    vDepthFade = mix(0.45, 1.0, zNorm);

    // Merged blue seed orb starts larger & brighter in Phase 1, then sharpens into bold, clearly readable square-matrix dots
    float seedBoost = mix(1.8, 1.0, clamp(splitRaw * 1.4, 0.0, 1.0));
    float baseSize = (uIsDark > 0.5 ? 3.85 : 3.95) * seedBoost * uPointScale;
    float distAtten = 3.95 / max(0.95, -mvPosition.z);
    gl_PointSize = clamp(baseSize * distAtten * uPixelRatio * emerge, 0.0, 11.5 * uPixelRatio);
  }
`;

export const MEG_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColorCore;
  uniform vec3 uColorBright;
  uniform float uIsDark;

  varying float vEmerge;
  varying float vSplit;
  varying float vPulse;
  varying float vDepthFade;

  void main() {
    if (vEmerge < 0.02) discard;

    // Crisp luminous rounded-square dot so front-of-head matrices stand out with high clarity
    vec2 uv = (gl_PointCoord - 0.5) * 2.0;
    float dCircle = length(uv);
    float dSquare = max(abs(uv.x), abs(uv.y));
    float d = mix(dCircle, dSquare, 0.42);
    if (d > 1.0) discard;

    float nz = sqrt(max(0.0, 1.0 - min(1.0, dCircle * dCircle)));
    float edgeAA = smoothstep(1.0, 0.58, d);

    // Vivid electric cyan-blue with crisp center core so it pops clearly in front of the purple head
    float flash = (1.0 - vSplit) * 0.55;
    vec3 col = mix(uColorCore, uColorBright, clamp(0.38 + 0.48 * vPulse + flash, 0.0, 1.0));
    col *= (0.78 + 0.3 * nz);
    if (uIsDark > 0.5) {
      col += vec3(0.12, 0.28, 0.34) * smoothstep(0.6, 0.0, dCircle);
    }

    float baseAlpha = uIsDark > 0.5 ? 0.98 : 0.95;
    float alpha = edgeAA * vEmerge * vDepthFade * baseAlpha;
    if (alpha < 0.03) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

export const MEG_DARK_COLORS = {
  core: new THREE.Color('#00d4ff'),
  bright: new THREE.Color('#b8fbff'),
};

export const MEG_LIGHT_COLORS = {
  core: new THREE.Color('#0066cc'),
  bright: new THREE.Color('#0ea5e9'),
};

/**
 * Build the head-wrapping MEG square particle matrix geometry directly from the loaded head surface.
 * Each of ~52 anchor sites on the cranium dome splits from 1 blue light point into a tangent 5x5
 * square particle matrix (25 particles/patch, ~1,300 particles total) hugging the 3D head contour.
 */
export function createMegMatrixGeometry(
  headPositions: Float32Array,
  headCount: number,
): THREE.BufferGeometry {
  // Cranium dome center on the normalized GLB head (y in [-0.77, +0.77])
  const cx = 0;
  const cy = 0.14;
  const cz = -0.02;

  // Concentric latitude rings wrapping the head like an MEG neuroimaging sensor array
  const rings: Array<{ phiDeg: number; count: number; phaseOffset: number }> = [
    { phiDeg: 2, count: 1, phaseOffset: 0 },
    { phiDeg: 24, count: 6, phaseOffset: 0.25 },
    { phiDeg: 46, count: 12, phaseOffset: 0.12 },
    { phiDeg: 68, count: 16, phaseOffset: 0.08 },
    { phiDeg: 88, count: 18, phaseOffset: 0.0 },
  ];

  // Subsample head surface indices for fast nearest-direction lookup
  const stride = Math.max(1, Math.floor(headCount / 6000));
  const candIndices: number[] = [];
  for (let i = 0; i < headCount; i += stride) {
    if (headPositions[i * 3 + 1] > -0.14) {
      candIndices.push(i);
    }
  }

  const anchors: Array<{
    pos: THREE.Vector3;
    norm: THREE.Vector3;
    delay: number;
    seed: number;
  }> = [];

  let patchIdx = 0;
  for (const ring of rings) {
    const phi = THREE.MathUtils.degToRad(ring.phiDeg);
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let k = 0; k < ring.count; k += 1) {
      const theta = ((k + ring.phaseOffset) / ring.count) * Math.PI * 2;
      // Leave a clean viewing window right over the lower nose/mouth on the lowest ring (phi=88)
      // while keeping forehead, temples, sides, and back wrapped just like the MEG reference!
      if (ring.phiDeg >= 85 && Math.cos(theta) > 0.72) {
        continue;
      }

      const dx = sinPhi * Math.sin(theta);
      const dy = cosPhi;
      const dz = sinPhi * Math.cos(theta);

      // Find exact surface point on the loaded head model along direction (dx, dy, dz) from cranium center
      let bestDot = -2;
      let bestX = cx + dx * 0.54;
      let bestY = cy + dy * 0.6;
      let bestZ = cz + dz * 0.56;

      for (let ci = 0; ci < candIndices.length; ci += 1) {
        const i3 = candIndices[ci] * 3;
        const px = headPositions[i3] - cx;
        const py = headPositions[i3 + 1] - cy;
        const pz = headPositions[i3 + 2] - cz;
        const len = Math.hypot(px, py, pz) || 1;
        const dot = (px * dx + py * dy + pz * dz) / len;
        if (dot > bestDot) {
          bestDot = dot;
          bestX = headPositions[i3];
          bestY = headPositions[i3 + 1];
          bestZ = headPositions[i3 + 2];
        }
      }

      const pos = new THREE.Vector3(bestX, bestY, bestZ);
      const norm = new THREE.Vector3(bestX - cx, bestY - cy, bestZ - cz).normalize();

      // Dispersed/scattered emergence delay in [0.04s .. 0.62s]
      const h = hash1(patchIdx * 3.17 + 1.4);
      const delay = 0.04 + h * 0.58;
      const seed = hash1(patchIdx * 7.91 + 0.3);
      anchors.push({ pos, norm, delay, seed });
      patchIdx += 1;
    }
  }

  // Each anchor splits into a crisp 5x5 square particle matrix tangent to the head surface
  const gridHalf = 2; // -2, -1, 0, 1, 2 => 5x5 = 25 particles per square matrix
  const cellStep = 0.025;

  const positions: number[] = [];
  const normals: number[] = [];
  const gridOffsets: number[] = [];
  const delays: number[] = [];
  const patchSeeds: number[] = [];
  const cellDists: number[] = [];

  const upRef = new THREE.Vector3(0, 1, 0);
  const altRef = new THREE.Vector3(1, 0, 0);
  const tanU = new THREE.Vector3();
  const tanV = new THREE.Vector3();

  for (const a of anchors) {
    const ref = Math.abs(a.norm.dot(upRef)) > 0.92 ? altRef : upRef;
    tanU.crossVectors(ref, a.norm).normalize();
    tanV.crossVectors(a.norm, tanU).normalize();

    for (let gy = -gridHalf; gy <= gridHalf; gy += 1) {
      for (let gx = -gridHalf; gx <= gridHalf; gx += 1) {
        positions.push(a.pos.x, a.pos.y, a.pos.z);
        normals.push(a.norm.x, a.norm.y, a.norm.z);

        const ox = (tanU.x * gx + tanV.x * gy) * cellStep;
        const oy = (tanU.y * gx + tanV.y * gy) * cellStep;
        const oz = (tanU.z * gx + tanV.z * gy) * cellStep;
        gridOffsets.push(ox, oy, oz);

        delays.push(a.delay);
        patchSeeds.push(a.seed);
        cellDists.push(Math.hypot(gx, gy) / Math.SQRT2);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aNormal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aGridOffset', new THREE.Float32BufferAttribute(gridOffsets, 3));
  geo.setAttribute('aDelay', new THREE.Float32BufferAttribute(delays, 1));
  geo.setAttribute('aPatchSeed', new THREE.Float32BufferAttribute(patchSeeds, 1));
  geo.setAttribute('aCellDist', new THREE.Float32BufferAttribute(cellDists, 1));
  geo.computeBoundingSphere();
  return geo;
}
