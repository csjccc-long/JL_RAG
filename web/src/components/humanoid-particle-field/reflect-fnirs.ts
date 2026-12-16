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

/**
 * Dense golden-yellow optode nodes across the brain/cranium surface.
 * Each node fires synchronously with all of its outgoing concave arcs — flaring brightest
 * right at t = 0 when a multi-arc pulse bursts outward from that node.
 */
export const REFLECT_NODE_VERTEX_SHADER = /* glsl */ `
  attribute float aDelay;
  attribute float aFirePhase;
  attribute float aFireSpeed;
  attribute float aSeed;

  uniform float uElapsed;
  uniform float uPixelRatio;
  uniform float uPointScale;
  uniform float uReducedMotion;
  uniform float uIsDark;

  varying float vAppear;
  varying float vBurst;

  void main() {
    float localT = uReducedMotion > 0.5 ? 10.0 : max(0.0, uElapsed - aDelay);
    float appear = smoothstep(0.0, 0.34, localT);

    // Synchronized firing cycle shared with all outgoing concave arcs from this node:
    // pHead sweeps 0 -> 1.85 per cycle; node flares brightest right at launch (pHead ~ 0.08)!
    float postAppear = uReducedMotion > 0.5 ? 1.0 : smoothstep(0.18, 0.55, localT);
    float pHead = fract(uElapsed * aFireSpeed + aFirePhase) * 1.85;
    float burst = exp(-pow((pHead - 0.08) / 0.16, 2.0)) * postAppear;

    vAppear = appear;
    vBurst = burst;

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    float baseSize = (uIsDark > 0.5 ? 7.6 : 7.0) * (0.82 + 0.30 * aSeed) * (1.0 + burst * 0.72) * uPointScale;
    float distAtten = 3.85 / max(0.95, -mvPosition.z);
    gl_PointSize = clamp(baseSize * distAtten * uPixelRatio * appear, 0.0, 20.0 * uPixelRatio);
  }
`;

export const REFLECT_NODE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uNodeCore;
  uniform vec3 uNodeHalo;
  uniform float uIsDark;

  varying float vAppear;
  varying float vBurst;

  void main() {
    if (vAppear < 0.02) discard;

    vec2 uv = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(uv, uv);
    if (r2 > 1.0) discard;
    float r = sqrt(r2);

    float core = smoothstep(0.48, 0.0, r);
    float halo = exp(-r2 * 3.4) * smoothstep(1.0, 0.12, r);
    vec3 col = mix(uNodeHalo, uNodeCore, clamp(core * 1.15 + vBurst * 0.65, 0.0, 1.0));
    if (uIsDark > 0.5) {
      col += vec3(0.35, 0.28, 0.12) * vBurst * core;
    }

    float alpha = vAppear * clamp(halo * (uIsDark > 0.5 ? 0.94 : 0.9) + core * 0.85, 0.0, 1.0);
    if (alpha < 0.02) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Pure pulse-trail 3D ribbon mesh along each short inward-dipping concave arc.
 * Zero static solid line at rest — only luminous fading trails left behind by traveling pulses
 * so the complete concave trajectory is revealed cleanly while pulsing, brightest at departure.
 */
export const REFLECT_ARC_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aSideOffset;  // ribbon half-width vector perpendicular to curve & surface normal
  attribute float aAcross;     // -1 .. +1 across ribbon width
  attribute float aT;          // 0 (source node) .. 1 (neighbor node)
  attribute float aStartDelay; // when this arc begins pulsing from source node
  attribute float aFirePhase;  // shared with source node so all outgoing arcs burst together!
  attribute float aFireSpeed;

  uniform float uElapsed;
  uniform float uReducedMotion;

  varying float vIntensity;
  varying float vHeadHot;
  varying float vAcross;
  varying float vDepth;

  void main() {
    float enableMask = uReducedMotion > 0.5
      ? 1.0
      : smoothstep(0.0, 0.35, uElapsed - aStartDelay);

    // Synchronized outward pulse sweeping aT = 0 -> 1, followed by tail fade-out & quiet rest
    float cyc = uReducedMotion > 0.5
      ? fract(aFirePhase)
      : fract(uElapsed * aFireSpeed + aFirePhase);
    float pHead = cyc * 1.85;
    float lag = pHead - aT;

    // Soft bright leading front just ahead of pHead
    float front = exp(-(lag * lag) / (0.035 * 0.035)) * step(aT, pHead + 0.09);

    // Long luminous decaying trail behind pHead (spans ~0.92 of the arc to reveal full trajectory)
    float inTrail = smoothstep(-0.02, 0.02, lag) * smoothstep(0.95, 0.04, lag);
    float trailDecay = exp(-max(0.0, lag) * 2.15);
    float trail = inTrail * trailDecay;

    // Smooth launch & finish envelope (zero wrap-around pop)
    float launchEnv = smoothstep(0.0, 0.06, pHead);
    float endEnv = smoothstep(1.68, 1.15, pHead);
    float wave = max(front, trail) * launchEnv * endEnv * enableMask;

    // Brightest right when departing from the shared source node (aT -> 0), attenuating smoothly along arc
    float departBoost = 0.56 + 1.08 * exp(-aT * 2.35);
    float headHot = exp(-(lag * lag) / (0.065 * 0.065)) * launchEnv * endEnv * enableMask * step(pHead, 1.12);

    // Comet-like tapered ribbon width: bold at pulse crest, slender along fading wake
    float widthMult = 0.28 + 0.92 * clamp(wave, 0.0, 1.0) + 0.35 * headHot;
    vec3 pos = position + aSideOffset * widthMult;

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    vIntensity = wave * departBoost;
    vHeadHot = headHot * departBoost;
    vAcross = aAcross;
    vDepth = clamp((worldPos.z + 0.65) / 1.3, 0.0, 1.0);
  }
`;

export const REFLECT_ARC_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uArcBase;
  uniform vec3 uArcPulse;
  uniform vec3 uArcHot;
  uniform float uIsDark;

  varying float vIntensity;
  varying float vHeadHot;
  varying float vAcross;
  varying float vDepth;

  void main() {
    // No static solid lines — completely invisible when no pulse trail is present!
    if (vIntensity < 0.015) discard;

    // Smooth glowing filament profile across ribbon width (bright core, feathered luminous edge)
    float acrossDist = abs(vAcross);
    float coreLine = exp(-(acrossDist * acrossDist) / (0.46 * 0.46));
    float edgeMask = smoothstep(1.0, 0.15, acrossDist);

    float trailMix = clamp(vIntensity * 0.85, 0.0, 1.0);
    float hotMix = clamp(pow(clamp(vIntensity * 0.72 + vHeadHot * 0.65, 0.0, 1.0), 1.35) * coreLine, 0.0, 1.0);

    vec3 col = mix(uArcBase, uArcPulse, trailMix);
    col = mix(col, uArcHot, hotMix);
    if (uIsDark > 0.5) {
      col += vec3(0.36, 0.28, 0.10) * max(0.0, vIntensity - 0.45) * coreLine;
    }

    float depthFade = mix(0.45, 1.0, vDepth);
    float alphaBoost = uIsDark > 0.5 ? 0.95 : 1.05;
    float alpha = edgeMask * clamp(vIntensity * alphaBoost * depthFade, 0.0, 0.98);
    if (alpha < 0.018) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

/** Bright golden spark beads riding at the crest of each departing pulse wave. */
export const REFLECT_BEAD_VERTEX_SHADER = /* glsl */ `
  attribute float aT;
  attribute float aStartDelay;
  attribute float aFirePhase;
  attribute float aFireSpeed;

  uniform float uElapsed;
  uniform float uPixelRatio;
  uniform float uPointScale;
  uniform float uReducedMotion;

  varying float vPulse;
  varying float vDepart;

  void main() {
    float enableMask = uReducedMotion > 0.5
      ? 1.0
      : smoothstep(0.0, 0.35, uElapsed - aStartDelay);

    float pHead = (uReducedMotion > 0.5 ? fract(aFirePhase) : fract(uElapsed * aFireSpeed + aFirePhase)) * 1.85;
    float d = abs(aT - pHead);
    float activeHead = smoothstep(0.0, 0.05, pHead) * smoothstep(1.12, 0.96, pHead);
    float departBoost = 0.52 + 0.92 * exp(-aT * 2.4);
    float pulse = exp(-(d * d) / (0.052 * 0.052)) * activeHead * enableMask;

    vPulse = pulse;
    vDepart = departBoost;

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    float baseSize = (1.8 + 4.8 * pulse * departBoost) * uPointScale;
    float distAtten = 3.85 / max(0.95, -mvPosition.z);
    gl_PointSize = clamp(baseSize * distAtten * uPixelRatio * step(0.12, pulse), 0.0, 12.0 * uPixelRatio);
  }
`;

export const REFLECT_BEAD_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uArcPulse;
  uniform vec3 uArcHot;

  varying float vPulse;
  varying float vDepart;

  void main() {
    if (vPulse < 0.14) discard;
    vec2 uv = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(uv, uv);
    if (r2 > 1.0) discard;
    float r = sqrt(r2);
    float glow = exp(-r2 * 2.9) * smoothstep(1.0, 0.22, r);
    vec3 col = mix(uArcPulse, uArcHot, clamp(smoothstep(0.7, 0.0, r) * vDepart, 0.0, 1.0));
    gl_FragColor = vec4(col, clamp(glow * vPulse * vDepart, 0.0, 1.0));
  }
`;

export const REFLECT_DARK_COLORS = {
  nodeCore: new THREE.Color('#fffbe6'),
  nodeHalo: new THREE.Color('#ffbe3b'),
  arcBase: new THREE.Color('#c88224'),
  arcPulse: new THREE.Color('#ffd35c'),
  arcHot: new THREE.Color('#fffbe8'),
};

export const REFLECT_LIGHT_COLORS = {
  nodeCore: new THREE.Color('#fff7cc'),
  nodeHalo: new THREE.Color('#d97706'),
  arcBase: new THREE.Color('#b45309'),
  arcPulse: new THREE.Color('#f59e0b'),
  arcHot: new THREE.Color('#fef3c7'),
};

export interface ReflectFnirsAssets {
  nodesGeometry: THREE.BufferGeometry;
  arcsGeometry: THREE.BufferGeometry;
  beadsGeometry: THREE.BufferGeometry;
}

/**
 * Sample ~165 tightly spaced random yellow nodes across the brain/cranium surface of the loaded head,
 * then give every node 3-4 short local inward-curving concave pulse trajectories whose luminous trails
 * burst synchronously outward from their shared source node (no static solid lines).
 */
export function createReflectFnirsAssets(
  headPositions: Float32Array,
  headCount: number,
): ReflectFnirsAssets {
  const craniumCenter = new THREE.Vector3(0, 0.14, -0.04);

  // Collect candidate surface points across the brain/cranium dome
  const candidates: THREE.Vector3[] = [];
  const stride = Math.max(1, Math.floor(headCount / 10000));
  for (let i = 0; i < headCount; i += stride) {
    const x = headPositions[i * 3];
    const y = headPositions[i * 3 + 1];
    const z = headPositions[i * 3 + 2];
    if (y > 0.14 || (y > -0.02 && z < 0.24)) {
      candidates.push(new THREE.Vector3(x, y, z));
    }
  }

  // Tight, dense Poisson-disc random sampling (~165 yellow optode nodes across the cranium)
  const nodes: THREE.Vector3[] = [];
  const targetNodes = 165;
  const minDist = 0.084;
  const minDistSq = minDist * minDist;

  if (candidates.length > 0) {
    const total = candidates.length;
    for (let attempt = 0; attempt < 12000 && nodes.length < targetNodes; attempt += 1) {
      const idx = Math.floor(hash1(attempt * 3.91 + 7.13) * total) % total;
      const cand = candidates[idx];
      let tooClose = false;
      for (let j = 0; j < nodes.length; j += 1) {
        if (cand.distanceToSquared(nodes[j]) < minDistSq) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        const nDir = cand.clone().sub(craniumCenter).normalize();
        nodes.push(cand.clone().addScaledVector(nDir, 0.009));
      }
    }
  }

  const nodePos: number[] = [];
  const nodeDelay: number[] = [];
  const nodeFirePhase: number[] = [];
  const nodeFireSpeed: number[] = [];
  const nodeSeed: number[] = [];

  for (let i = 0; i < nodes.length; i += 1) {
    nodePos.push(nodes[i].x, nodes[i].y, nodes[i].z);
    nodeDelay.push(0.04 + hash1(i * 4.37 + 1.1) * 0.45);
    nodeFirePhase.push(hash1(i * 6.13 + 2.7));
    nodeFireSpeed.push(0.26 + hash1(i * 9.41 + 0.5) * 0.18);
    nodeSeed.push(hash1(i * 8.19 + 0.6));
  }

  const nodesGeometry = new THREE.BufferGeometry();
  nodesGeometry.setAttribute('position', new THREE.Float32BufferAttribute(nodePos, 3));
  nodesGeometry.setAttribute('aDelay', new THREE.Float32BufferAttribute(nodeDelay, 1));
  nodesGeometry.setAttribute('aFirePhase', new THREE.Float32BufferAttribute(nodeFirePhase, 1));
  nodesGeometry.setAttribute('aFireSpeed', new THREE.Float32BufferAttribute(nodeFireSpeed, 1));
  nodesGeometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(nodeSeed, 1));
  nodesGeometry.computeBoundingSphere();

  // Connect EVERY yellow node to its 3-4 closest short local neighbors so every node bursts symmetrically
  const edgeSet = new Set<string>();
  const edges: Array<[number, number]> = [];

  for (let i = 0; i < nodes.length; i += 1) {
    const dists: Array<{ j: number; d: number }> = [];
    for (let j = 0; j < nodes.length; j += 1) {
      if (i === j) continue;
      const d = nodes[i].distanceTo(nodes[j]);
      if (d >= 0.068 && d <= 0.158) {
        dists.push({ j, d });
      }
    }
    dists.sort((a, b) => a.d - b.d);
    const maxLinks = 3 + (i % 2);
    for (let k = 0; k < Math.min(maxLinks, dists.length); k += 1) {
      const target = dists[k].j;
      const key = `${i}-${target}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edges.push([i, target]);
      }
    }
  }

  // Build tapered 3D pulse-trail ribbon quads along each short concave quadratic Bezier arc
  const SEGMENTS = 12;
  const RIBBON_HALF_W = 0.0062;

  const arcPos: number[] = [];
  const arcSide: number[] = [];
  const arcAcross: number[] = [];
  const arcT: number[] = [];
  const arcDelay: number[] = [];
  const arcPhase: number[] = [];
  const arcSpeed: number[] = [];
  const arcIndices: number[] = [];

  const beadPos: number[] = [];
  const beadT: number[] = [];
  const beadDelay: number[] = [];
  const beadPhase: number[] = [];
  const beadSpeed: number[] = [];

  const mid = new THREE.Vector3();
  const outDir = new THREE.Vector3();
  const ctrl = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const side = new THREE.Vector3();
  const curvePts: THREE.Vector3[] = Array.from({ length: SEGMENTS + 1 }, () => new THREE.Vector3());

  const evalQuad = (
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    t: number,
    out: THREE.Vector3,
  ) => {
    const mt = 1 - t;
    out.set(
      mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
      mt * mt * p0.z + 2 * mt * t * p1.z + t * t * p2.z,
    );
    return out;
  };

  let vCursor = 0;

  for (let ei = 0; ei < edges.length; ei += 1) {
    const [ia, ib] = edges[ei];
    const p0 = nodes[ia];
    const p2 = nodes[ib];
    const dist = p0.distanceTo(p2);

    mid.addVectors(p0, p2).multiplyScalar(0.5);
    outDir.subVectors(mid, craniumCenter).normalize();

    // Concave dip inward into the cortex + slight downward sag ("向下凹")
    const dipInward = 0.026 + dist * 0.36;
    const dipDown = 0.010 + dist * 0.075;
    ctrl
      .copy(mid)
      .addScaledVector(outDir, -dipInward)
      .add(new THREE.Vector3(0, -dipDown, 0));

    // Inherit source node's firing phase & speed so all arcs from node ia burst synchronously!
    const startDelay = nodeDelay[ia] + 0.14;
    const firePhase = nodeFirePhase[ia];
    const fireSpeed = nodeFireSpeed[ia];

    for (let s = 0; s <= SEGMENTS; s += 1) {
      evalQuad(p0, ctrl, p2, s / SEGMENTS, curvePts[s]);
    }

    for (let s = 0; s <= SEGMENTS; s += 1) {
      const t = s / SEGMENTS;
      const pt = curvePts[s];
      const prev = curvePts[Math.max(0, s - 1)];
      const next = curvePts[Math.min(SEGMENTS, s + 1)];
      tan.subVectors(next, prev).normalize();

      // Ribbon width lies tangent to the head surface (perpendicular to both curve tangent & radial outward dir)
      side.crossVectors(tan, outDir);
      if (side.lengthSq() < 1e-6) {
        side.set(0, 1, 0);
      } else {
        side.normalize();
      }
      // Slightly thicker right near source node departure (t -> 0) for bold radiant starburst look
      const w = RIBBON_HALF_W * (1.0 + 0.35 * Math.exp(-t * 3.0));

      // Emit left (-1) and right (+1) ribbon vertices
      for (const sgn of [-1, 1] as const) {
        arcPos.push(pt.x, pt.y, pt.z);
        arcSide.push(side.x * w * sgn, side.y * w * sgn, side.z * w * sgn);
        arcAcross.push(sgn);
        arcT.push(t);
        arcDelay.push(startDelay);
        arcPhase.push(firePhase);
        arcSpeed.push(fireSpeed);
      }

      if (s < SEGMENTS) {
        const a = vCursor + s * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        arcIndices.push(a, b, c, b, d, c);

        // Pulse crest bead sample
        beadPos.push(pt.x, pt.y, pt.z);
        beadT.push(t);
        beadDelay.push(startDelay);
        beadPhase.push(firePhase);
        beadSpeed.push(fireSpeed);
      }
    }

    vCursor += (SEGMENTS + 1) * 2;
  }

  const arcsGeometry = new THREE.BufferGeometry();
  arcsGeometry.setIndex(arcIndices);
  arcsGeometry.setAttribute('position', new THREE.Float32BufferAttribute(arcPos, 3));
  arcsGeometry.setAttribute('aSideOffset', new THREE.Float32BufferAttribute(arcSide, 3));
  arcsGeometry.setAttribute('aAcross', new THREE.Float32BufferAttribute(arcAcross, 1));
  arcsGeometry.setAttribute('aT', new THREE.Float32BufferAttribute(arcT, 1));
  arcsGeometry.setAttribute('aStartDelay', new THREE.Float32BufferAttribute(arcDelay, 1));
  arcsGeometry.setAttribute('aFirePhase', new THREE.Float32BufferAttribute(arcPhase, 1));
  arcsGeometry.setAttribute('aFireSpeed', new THREE.Float32BufferAttribute(arcSpeed, 1));
  arcsGeometry.computeBoundingSphere();

  const beadsGeometry = new THREE.BufferGeometry();
  beadsGeometry.setAttribute('position', new THREE.Float32BufferAttribute(beadPos, 3));
  beadsGeometry.setAttribute('aT', new THREE.Float32BufferAttribute(beadT, 1));
  beadsGeometry.setAttribute('aStartDelay', new THREE.Float32BufferAttribute(beadDelay, 1));
  beadsGeometry.setAttribute('aFirePhase', new THREE.Float32BufferAttribute(beadPhase, 1));
  beadsGeometry.setAttribute('aFireSpeed', new THREE.Float32BufferAttribute(beadSpeed, 1));
  beadsGeometry.computeBoundingSphere();

  return { nodesGeometry, arcsGeometry, beadsGeometry };
}
