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

const BRAIN_LINES_BIN_URL = '/hindsight-brain-lines.bin';
let cachedBrainLinesPromise: Promise<ArrayBuffer> | null = null;

export function fetchBrainLinesBuffer(): Promise<ArrayBuffer> {
  if (!cachedBrainLinesPromise) {
    cachedBrainLinesPromise = fetch(BRAIN_LINES_BIN_URL).then((res) => {
      if (!res.ok) {
        cachedBrainLinesPromise = null;
        throw new Error(`Failed to fetch ${BRAIN_LINES_BIN_URL}: ${res.status}`);
      }
      return res.arrayBuffer();
    });
  }
  return cachedBrainLinesPromise;
}

const hash1 = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
};

export const FMRI_SCAN_DURATION = 2.6;
export const FMRI_RING_GAP = 0.16;
export const FMRI_SCAN_START_Y = 0.92;
export const FMRI_SCAN_END_Y = -0.94;
export const CASCADE_COUNT = 6;
export const PULSE_TAIL_SAMPLES = 16;

export interface NeuralCascade {
  pathIdx: number;
  phase: 'wait' | 'travel' | 'bloom';
  timer: number;
  waitDur: number;
  travelDur: number;
  bloomDur: number;
  maxRadius: number;
  reverse: boolean;
  /** Current 3D pulse head (during travel) or synaptic arrival hub (during bloom). */
  pos: THREE.Vector3;
}

/**
 * Red 3D brain contour lines (`THREE.LineSegments`) extracted directly from the uploaded brain GLB.
 * Progressively drawn top-to-bottom as the dual red scan rings pass, then dynamically illuminated
 * whenever a coupled neuron pulse travels nearby or an fMRI diffusion bloom ignites at a hub.
 */
export const BRAIN_LINE_VERTEX_SHADER = /* glsl */ `
  uniform float uScanY;
  uniform float uScanDone;
  uniform vec4 uBlobs[${CASCADE_COUNT}];       // xyz = bloom hub, w = current diffusion radius
  uniform float uBlobPower[${CASCADE_COUNT}];  // 0..1 diffusion intensity
  uniform vec4 uPulseHeads[${CASCADE_COUNT}];  // xyz = active pulse head, w = active intensity (0..1)

  varying float vReveal;
  varying float vScanFlash;
  varying float vBloom;
  varying float vPulseLit;
  varying float vDepth;

  void main() {
    vec3 pos = position;

    // Progressive top-to-bottom contour reveal trailing the dual red scan rings
    float reveal = uScanDone > 0.5
      ? 1.0
      : smoothstep(uScanY - 0.04, uScanY + 0.08, pos.y);

    float scanFlash = (1.0 - uScanDone) * smoothstep(0.11, 0.0, abs(pos.y - uScanY));

    // Coupled illumination from expanding fMRI bloom clouds & traveling neuron pulse heads
    float bloom = 0.0;
    float pulseLit = 0.0;
    for (int i = 0; i < ${CASCADE_COUNT}; i++) {
      float bp = uBlobPower[i];
      if (bp > 0.005) {
        vec3 d = pos - uBlobs[i].xyz;
        float r = max(0.04, uBlobs[i].w);
        bloom += exp(-dot(d, d) / (r * r)) * bp;
      }
      float pp = uPulseHeads[i].w;
      if (pp > 0.01) {
        vec3 dp = pos - uPulseHeads[i].xyz;
        pulseLit += exp(-dot(dp, dp) / (0.085 * 0.085)) * pp;
      }
    }

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    vReveal = reveal;
    vScanFlash = scanFlash;
    vBloom = clamp(bloom, 0.0, 1.4);
    vPulseLit = clamp(pulseLit, 0.0, 1.4);
    vDepth = clamp((worldPos.z + 0.6) / 1.2, 0.0, 1.0);
  }
`;

export const BRAIN_LINE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uLineBase;
  uniform vec3 uLineHot;
  uniform vec3 uLineCore;
  uniform float uIsDark;

  varying float vReveal;
  varying float vScanFlash;
  varying float vBloom;
  varying float vPulseLit;
  varying float vDepth;

  void main() {
    if (vReveal < 0.02) discard;

    float excite = clamp(vBloom * 0.78 + vPulseLit * 0.92 + vScanFlash * 0.85, 0.0, 1.0);
    vec3 col = mix(uLineBase, uLineHot, clamp(0.18 + excite * 0.85, 0.0, 1.0));
    col = mix(col, uLineCore, clamp(vPulseLit * 0.65 + vScanFlash * 0.45, 0.0, 1.0));

    // Subtle crisp contour outline at rest, flaring luminously where neuron pulses & blooms fire
    float restAlpha = (uIsDark > 0.5 ? 0.34 : 0.46) * mix(0.52, 1.0, vDepth);
    float alpha = vReveal * clamp(restAlpha + excite * 0.62, 0.0, 0.98);
    if (alpha < 0.02) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

/** Dual fixed-spacing horizontal red particle scan rings sweeping top-to-bottom. */
export const SCAN_RING_VERTEX_SHADER = /* glsl */ `
  attribute float aRingIndex;
  attribute float aSeed;

  uniform float uScanY;
  uniform float uRingGap;
  uniform float uRingOpacity;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uPointScale;

  varying float vAlpha;
  varying float vSeed;

  void main() {
    float ringOffset = (aRingIndex - 0.5) * uRingGap;
    vec3 pos = vec3(position.x, uScanY + ringOffset + position.y, position.z);
    float pulse = 0.74 + 0.26 * sin(uTime * 8.0 + aSeed * 18.0);
    vAlpha = uRingOpacity * pulse;
    vSeed = aSeed;

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    float baseSize = mix(2.4, 4.2, aSeed) * uPointScale;
    float distAtten = 3.85 / max(0.95, -mvPosition.z);
    gl_PointSize = clamp(baseSize * distAtten * uPixelRatio * step(0.01, uRingOpacity), 0.0, 9.0 * uPixelRatio);
  }
`;

export const SCAN_RING_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uRingColor;
  uniform vec3 uRingCore;

  varying float vAlpha;
  varying float vSeed;

  void main() {
    if (vAlpha < 0.015) discard;
    vec2 uv = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(uv, uv);
    if (r2 > 1.0) discard;
    float r = sqrt(r2);
    float core = smoothstep(1.0, 0.18, r);
    vec3 col = mix(uRingColor, uRingCore, smoothstep(0.55, 0.0, r) * (0.5 + 0.5 * vSeed));
    gl_FragColor = vec4(col, core * vAlpha);
  }
`;

/** Traveling neuron pulse comets (head + tapering synaptic tail) racing along GLB brain pathways. */
export const PULSE_COMET_VERTEX_SHADER = /* glsl */ `
  attribute float aEnergy;  // 0..1 (1 at pulse head, tapering along tail)

  uniform float uPixelRatio;
  uniform float uPointScale;

  varying float vEnergy;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    vEnergy = aEnergy;
    float baseSize = (1.6 + 5.2 * pow(aEnergy, 1.15)) * uPointScale;
    float distAtten = 3.85 / max(0.95, -mvPosition.z);
    gl_PointSize = clamp(baseSize * distAtten * uPixelRatio * step(0.02, aEnergy), 0.0, 12.0 * uPixelRatio);
  }
`;

export const PULSE_COMET_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uPulseEdge;
  uniform vec3 uPulseCore;

  varying float vEnergy;

  void main() {
    if (vEnergy < 0.02) discard;
    vec2 uv = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(uv, uv);
    if (r2 > 1.0) discard;
    float r = sqrt(r2);
    float glow = exp(-r2 * 3.0) * smoothstep(1.0, 0.25, r);
    vec3 col = mix(uPulseEdge, uPulseCore, smoothstep(0.65, 0.0, r) * (0.4 + 0.6 * vEnergy));
    gl_FragColor = vec4(col, glow * vEnergy * 0.98);
  }
`;

/** Soft volumetric diffusing fMRI ink/glow clouds ignited right where each neuron pulse lands. */
export const BLOOM_CLOUD_VERTEX_SHADER = /* glsl */ `
  attribute float aRadius;
  attribute float aPower;

  uniform float uPixelRatio;
  uniform float uPointScale;

  varying float vPower;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;
    vPower = aPower;
    float distAtten = 3.85 / max(0.95, -mvPosition.z);
    gl_PointSize = clamp(aRadius * 310.0 * uPointScale * distAtten * uPixelRatio, 0.0, 235.0 * uPixelRatio);
  }
`;

export const BLOOM_CLOUD_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uCloudInner;
  uniform vec3 uCloudOuter;
  uniform float uIsDark;

  varying float vPower;

  void main() {
    if (vPower < 0.008) discard;
    vec2 uv = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(uv, uv);
    if (r2 > 1.0) discard;
    // Soft radial fMRI watercolor diffusion + subtle ripple ring near outer edge
    float r = sqrt(r2);
    float body = exp(-r2 * 3.4) * smoothstep(1.0, 0.12, r);
    float ring = exp(-pow((r - 0.62) / 0.16, 2.0)) * 0.24;
    vec3 col = mix(uCloudOuter, uCloudInner, exp(-r2 * 2.2));
    float op = (uIsDark > 0.5 ? 0.58 : 0.4) * vPower * clamp(body + ring, 0.0, 1.0);
    gl_FragColor = vec4(col, op);
  }
`;

export const FMRI_DARK_COLORS = {
  lineBase: new THREE.Color('#c81e4a'),
  lineHot: new THREE.Color('#ff4785'),
  lineCore: new THREE.Color('#ffd6e4'),
  ringColor: new THREE.Color('#ff1e4d'),
  ringCore: new THREE.Color('#ff9eb5'),
  pulseEdge: new THREE.Color('#ff225c'),
  pulseCore: new THREE.Color('#fff0f5'),
  cloudInner: new THREE.Color('#ff4d8d'),
  cloudOuter: new THREE.Color('#a6144c'),
};

export const FMRI_LIGHT_COLORS = {
  lineBase: new THREE.Color('#be123c'),
  lineHot: new THREE.Color('#f43f5e'),
  lineCore: new THREE.Color('#ffe4e6'),
  ringColor: new THREE.Color('#e11d48'),
  ringCore: new THREE.Color('#fda4af'),
  pulseEdge: new THREE.Color('#e11d48'),
  pulseCore: new THREE.Color('#fff1f2'),
  cloudInner: new THREE.Color('#e11d48'),
  cloudOuter: new THREE.Color('#9f1239'),
};

export interface GovernanceFmriAssets {
  lineGeometry: THREE.BufferGeometry;
  scanRingsGeometry: THREE.BufferGeometry;
  pulseCometGeometry: THREE.BufferGeometry;
  bloomGeometry: THREE.BufferGeometry;
  /** Parsed 3D cortical pathways (each is Float32Array of ptsPerPath * 3) */
  pathways: Float32Array[];
  ptsPerPath: number;
}

function buildScanRingsGeometry(): THREE.BufferGeometry {
  const rPos: number[] = [];
  const rIdx: number[] = [];
  const rSeed: number[] = [];
  const ringRadius = 0.68;
  const ptsPerRing = 420;

  for (let ring = 0; ring < 2; ring += 1) {
    for (let i = 0; i < ptsPerRing; i += 1) {
      const theta = (i / ptsPerRing) * Math.PI * 2;
      const jitterR = (hash1(i * 3.1 + ring * 71) - 0.5) * 0.022;
      const jitterY = (hash1(i * 5.7 + ring * 37) - 0.5) * 0.012;
      const r = ringRadius + jitterR;
      rPos.push(Math.cos(theta) * r, jitterY, Math.sin(theta) * r);
      rIdx.push(ring);
      rSeed.push(hash1(i * 2.13 + ring * 19));
    }
    for (let i = 0; i < 120; i += 1) {
      const theta = (i / 120) * Math.PI * 2;
      const r = ringRadius * (0.82 + 0.14 * hash1(i * 7.3 + ring * 41));
      rPos.push(Math.cos(theta) * r, 0, Math.sin(theta) * r);
      rIdx.push(ring);
      rSeed.push(hash1(i * 4.3 + ring * 29) * 0.6);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
  geo.setAttribute('aRingIndex', new THREE.Float32BufferAttribute(rIdx, 1));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(rSeed, 1));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Load the exact GLB-derived 3D brain contour lines & cortical neuron pathways from
 * `/hindsight-brain-lines.bin` and allocate dynamic buffers for coupled pulse-to-bloom cascades.
 */
export async function loadGovernanceFmriAssets(): Promise<GovernanceFmriAssets> {
  const buf = await fetchBrainLinesBuffer();
  const dv = new DataView(buf);
  const segCount = dv.getUint32(0, true);
  const pathCount = dv.getUint32(4, true);
  const ptsPerPath = dv.getUint32(8, true);

  const segFloats = segCount * 6;
  const segPositions = new Float32Array(buf, 12, segFloats).slice();
  const pathOffset = 12 + segFloats * 4;
  const allPaths = new Float32Array(buf, pathOffset, pathCount * ptsPerPath * 3);

  const pathways: Float32Array[] = [];
  for (let p = 0; p < pathCount; p += 1) {
    const start = p * ptsPerPath * 3;
    pathways.push(allPaths.slice(start, start + ptsPerPath * 3));
  }

  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute('position', new THREE.BufferAttribute(segPositions, 3));
  lineGeometry.computeBoundingSphere();

  const scanRingsGeometry = buildScanRingsGeometry();

  // Dynamic comet-tail particles for CASCADE_COUNT simultaneous traveling neuron pulses
  const totalPulsePts = CASCADE_COUNT * PULSE_TAIL_SAMPLES;
  const pulsePos = new Float32Array(totalPulsePts * 3);
  const pulseEnergy = new Float32Array(totalPulsePts);
  const pulseCometGeometry = new THREE.BufferGeometry();
  const pPosAttr = new THREE.BufferAttribute(pulsePos, 3);
  pPosAttr.setUsage(THREE.DynamicDrawUsage);
  const pEngAttr = new THREE.BufferAttribute(pulseEnergy, 1);
  pEngAttr.setUsage(THREE.DynamicDrawUsage);
  pulseCometGeometry.setAttribute('position', pPosAttr);
  pulseCometGeometry.setAttribute('aEnergy', pEngAttr);

  // Dynamic fMRI bloom diffusion cloud sprites (1 per cascade, ignited right when its pulse lands!)
  const bloomPos = new Float32Array(CASCADE_COUNT * 3);
  const bloomRad = new Float32Array(CASCADE_COUNT);
  const bloomPow = new Float32Array(CASCADE_COUNT);
  const bloomGeometry = new THREE.BufferGeometry();
  const bPosAttr = new THREE.BufferAttribute(bloomPos, 3);
  bPosAttr.setUsage(THREE.DynamicDrawUsage);
  const bRadAttr = new THREE.BufferAttribute(bloomRad, 1);
  bRadAttr.setUsage(THREE.DynamicDrawUsage);
  const bPowAttr = new THREE.BufferAttribute(bloomPow, 1);
  bPowAttr.setUsage(THREE.DynamicDrawUsage);
  bloomGeometry.setAttribute('position', bPosAttr);
  bloomGeometry.setAttribute('aRadius', bRadAttr);
  bloomGeometry.setAttribute('aPower', bPowAttr);

  return {
    lineGeometry,
    scanRingsGeometry,
    pulseCometGeometry,
    bloomGeometry,
    pathways,
    ptsPerPath,
  };
}

/** Sample a point at normalized parameter t in [0, 1] along a cortical pathway polyline. */
export function samplePathway(
  pathway: Float32Array,
  ptsPerPath: number,
  t: number,
  reverse: boolean,
  out: THREE.Vector3,
): THREE.Vector3 {
  const u = Math.max(0, Math.min(1, reverse ? 1 - t : t));
  const f = u * (ptsPerPath - 1);
  const i0 = Math.min(ptsPerPath - 2, Math.floor(f));
  const frac = f - i0;
  const a = i0 * 3;
  const b = (i0 + 1) * 3;
  return out.set(
    pathway[a] + (pathway[b] - pathway[a]) * frac,
    pathway[a + 1] + (pathway[b + 1] - pathway[a + 1]) * frac,
    pathway[a + 2] + (pathway[b + 2] - pathway[a + 2]) * frac,
  );
}
