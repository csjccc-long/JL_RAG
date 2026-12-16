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

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const gauss = (d: number, sigma: number) => Math.exp(-(d * d) / (2 * sigma * sigma));

const hash1 = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
};

const organicNoise = (x: number, y: number, z: number) => {
  return (
    Math.sin(x * 7.1 + y * 5.6 + z * 6.3) * 0.48 +
    Math.cos(x * 14.2 - y * 11.4 + z * 10.6) * 0.32 +
    Math.sin(x * 23.8 + y * 20.5 - z * 19.2) * 0.2
  );
};

/**
 * Evaluate a point & anatomical ambient occlusion (AO) on the sculpted head & face.
 * Emphasizes clear orbital eye-socket depressions, prominent straight nose bridge & tip,
 * clean cheekbones, tapered jawline, and sculpted short-hair crown.
 */
function sampleHeadPoint(
  v: number,
  theta: number,
  outPos: THREE.Vector3,
): { pos: THREE.Vector3; ao: number } {
  const phi = Math.PI * (1 - v);
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const absT = Math.abs(theta);

  // Lean sculpted adult proportions matching the reference silhouette
  const jawTaper = 0.58 + 0.42 * smoothstep(0.05, 0.54, v);
  const chinPoint = 1 - 0.28 * (1 - smoothstep(0.03, 0.35, v)) * smoothstep(0.0, 0.78, cosT);
  const craniumWidth = 1 + 0.085 * smoothstep(0.56, 0.85, v);
  const templeFlat =
    1 -
    0.09 *
      gauss(absT - 1.35, 0.32) *
      smoothstep(0.32, 0.72, v) *
      (1 - smoothstep(0.78, 0.94, v));
  const occiputBack = 1 + 0.14 * smoothstep(-0.15, -0.88, cosT) * smoothstep(0.36, 0.78, v);

  const rx = 0.345 * jawTaper * chinPoint * craniumWidth * templeFlat;
  const rz = 0.42 * (0.74 + 0.26 * smoothstep(0.05, 0.52, v)) * occiputBack;
  const ry = 0.495;

  let x = sinPhi * sinT * rx;
  let y = 0.58 + cosPhi * ry;
  let z = sinPhi * cosT * rz;

  const frontMask = smoothstep(-0.08, 0.48, cosT);
  let ao = 1.0;

  // 1. Forehead & crisp overhanging supraorbital brow ridge
  const foreheadFlat = -0.014 * gauss(v - 0.71, 0.075) * gauss(theta, 0.45) * frontMask;
  const browRidge = 0.038 * gauss(v - 0.605, 0.036) * smoothstep(0.92, 0.12, absT) * frontMask;
  z += foreheadFlat + browRidge;

  // 2. Deep, unmistakable sculpted eye socket (orbital) depressions
  const lEye = Math.hypot((theta - 0.33) / 0.205, (v - 0.525) / 0.064);
  const rEye = Math.hypot((theta + 0.33) / 0.205, (v - 0.525) / 0.064);
  const eyeDepth = Math.exp(-lEye * lEye) + Math.exp(-rEye * rEye);
  const eyeSocket = -0.094 * eyeDepth;
  // Subtle recessed eyelid/eyeball contour inside the orbit
  const lBall = Math.hypot((theta - 0.32) / 0.082, (v - 0.52) / 0.028);
  const rBall = Math.hypot((theta + 0.32) / 0.082, (v - 0.52) / 0.028);
  const eyeBall = 0.02 * (Math.exp(-lBall * lBall) + Math.exp(-rBall * rBall));
  z += (eyeSocket + eyeBall) * frontMask;
  ao -= clamp(eyeDepth, 0, 1) * 0.56 * frontMask;

  // 3. Prominent sculpted nose bridge, side walls, nasal tip & alar wings
  const bridgeEnv = smoothstep(0.35, 0.42, v) * (1 - smoothstep(0.56, 0.62, v));
  const noseProfile = gauss(theta, 0.072 + (0.58 - v) * 0.13);
  const noseBridge = 0.098 * bridgeEnv * noseProfile * (0.72 + 0.68 * (0.58 - v));
  const noseTip = 0.068 * gauss(v - 0.382, 0.032) * gauss(theta, 0.1);
  const noseWings =
    0.036 *
    gauss(v - 0.372, 0.025) *
    (gauss(theta - 0.135, 0.052) + gauss(theta + 0.135, 0.052));
  const subNasal = -0.034 * gauss(v - 0.332, 0.018) * gauss(theta, 0.155);
  z += (noseBridge + noseTip + noseWings + subNasal) * frontMask;

  // Crisp AO shadow along the nasal-cheek creases and right beneath the nose tip
  const nasalCrease =
    (gauss(theta - 0.16, 0.05) + gauss(theta + 0.16, 0.05)) *
    smoothstep(0.35, 0.43, v) *
    (1 - smoothstep(0.53, 0.59, v));
  const underNoseAO = gauss(v - 0.335, 0.022) * gauss(theta, 0.15);
  ao -= (nasalCrease * 0.28 + underNoseAO * 0.42) * frontMask;

  // 4. Cheekbones (infraorbital rim) & cheek hollow + crisp jaw corner
  const cheek =
    0.038 *
    gauss(v - 0.435, 0.065) *
    (gauss(theta - 0.54, 0.22) + gauss(theta + 0.54, 0.22));
  const hollow =
    -0.024 *
    gauss(v - 0.275, 0.068) *
    (gauss(theta - 0.56, 0.2) + gauss(theta + 0.56, 0.2));
  const jawCorner =
    0.022 *
    gauss(v - 0.215, 0.055) *
    (gauss(theta - 0.92, 0.18) + gauss(theta + 0.92, 0.18));
  x += Math.sign(sinT || 1) * (cheek * 0.58 + hollow * 0.72 + jawCorner);
  z += (cheek * 0.76 + hollow * 0.42) * frontMask;
  ao -= clamp(-hollow / 0.024, 0, 1) * 0.16 * frontMask;

  // 5. Lips, mouth crease & sculpted chin
  const upperLip = 0.026 * gauss(v - 0.272, 0.016) * gauss(theta, 0.19);
  const mouthLine = -0.022 * gauss(v - 0.252, 0.011) * gauss(theta, 0.2);
  const lowerLip = 0.024 * gauss(v - 0.23, 0.018) * gauss(theta, 0.175);
  const chinFold = -0.02 * gauss(v - 0.192, 0.018) * gauss(theta, 0.185);
  const chinProj = 0.038 * gauss(v - 0.125, 0.045) * gauss(theta, 0.205);
  z += (upperLip + mouthLine + lowerLip + chinFold + chinProj) * frontMask;
  ao -= (gauss(v - 0.252, 0.013) * gauss(theta, 0.2) * 0.34 + gauss(v - 0.192, 0.02) * gauss(theta, 0.19) * 0.18) * frontMask;

  // 6. Sculpted short-hair crown with natural slight top contour
  const hairTop = smoothstep(0.68, 0.84, v);
  const hairSidesBack = smoothstep(0.45, 0.72, v) * smoothstep(0.95, 1.48, absT);
  const hairMask = clamp(hairTop + 0.72 * hairSidesBack, 0, 1);
  if (hairMask > 0.001) {
    const n = organicNoise(x * 4.2, y * 4.2, z * 4.2);
    const crownWave =
      0.032 * gauss(v - 0.91, 0.085) * (0.65 + 0.5 * Math.sin(theta * 1.4 + 0.7));
    const tuft = (0.016 + 0.028 * (0.5 + 0.5 * n) + crownWave) * hairMask;
    const len = Math.hypot(x, y - 0.58, z) || 1;
    x += (x / len) * tuft * 0.88;
    y += ((y - 0.58) / len) * tuft * 1.25;
    z += (z / len) * tuft * 0.92;
  }

  return { pos: outPos.set(x, y, z), ao: clamp(ao, 0.24, 1.0) };
}

/**
 * Evaluate a point on a dedicated, clearly sculpted 3D human ear (left or right).
 * u in [0, 1]: radial from head attachment (0) to outer helix rim (1).
 * v in [0, 1]: vertical from earlobe (0) to upper helix top (1).
 */
function sampleEarPoint(
  side: -1 | 1,
  u: number,
  v: number,
  faceSign: 1 | -1,
  outPos: THREE.Vector3,
): { pos: THREE.Vector3; ao: number } {
  // Ear vertical span: y from 0.36 (earlobe) to 0.65 (upper helix)
  const yCenter = 0.505;
  const halfH = 0.142;
  // Ear silhouette width profile: wider at upper-mid helix, gracefully narrower at earlobe
  const widthProfile =
    Math.sin(Math.PI * Math.pow(v, 0.88)) * (0.76 + 0.28 * smoothstep(0.25, 0.72, v));

  const y = yCenter + (v - 0.5) * 2 * halfH;
  // Base attachment sits cleanly on the side of the head around x = +-0.325
  const baseX = side * (0.318 + 0.016 * Math.sin(v * Math.PI));
  // Protrude cleanly outward so ears are clearly visible from front and 3/4 views
  const earOut = 0.088 * widthProfile * Math.pow(u, 0.82);
  // Slight natural rearward sweep of the pinna
  const zAttach = -0.025 - (v - 0.5) * 0.03;
  const zSweep = -0.068 * u * (0.65 + 0.45 * widthProfile);

  // Outer helix rim rolls slightly forward; inner concha bowl is recessed
  const helixRim = smoothstep(0.62, 0.96, u) * 0.022;
  const conchaRecess = -0.02 * gauss(u - 0.36, 0.18) * gauss(v - 0.46, 0.22);
  const thickness = 0.016 * (1 - 0.45 * u) + 0.008 * smoothstep(0.68, 1.0, u);

  const x = baseX + side * earOut;
  const z = zAttach + zSweep + faceSign * thickness + (faceSign > 0 ? helixRim + conchaRecess : 0);

  // Darken concha hollow slightly for crisp ear depth
  const ao =
    faceSign > 0
      ? clamp(1.0 - 0.42 * gauss(u - 0.36, 0.2) * gauss(v - 0.46, 0.24), 0.45, 1.0)
      : 0.78;

  return { pos: outPos.set(x, y, z), ao };
}

/**
 * Evaluate a point on a uniform-thickness anatomical human neck.
 * Top and bottom have consistent realistic width (clean vertical column, NO cone flare),
 * matching the reference photo's straight sturdy neck descending from behind the jaw.
 */
function sampleNeckPoint(
  v: number,
  theta: number,
  outPos: THREE.Vector3,
): { pos: THREE.Vector3; ao: number } {
  const y = -0.28 + v * 0.52; // spans y in [-0.28, 0.24]
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);

  // Uniform cylindrical anatomical thickness top-to-bottom (very gentle 6% natural taper only)
  const rx = 0.214 + (1 - v) * 0.014;
  const rz = 0.208 + (1 - v) * 0.012;
  const zCenter = -0.052 + 0.016 * Math.sin(v * Math.PI * 0.75);

  // Subtle sternocleidomastoid ridges on front-sides & gentle throat contour
  const scm =
    0.011 *
    (gauss(theta - (0.56 - (1 - v) * 0.14), 0.18) +
      gauss(theta + (0.56 - (1 - v) * 0.14), 0.18)) *
    smoothstep(0.08, 0.35, v) *
    (1 - smoothstep(0.78, 1.0, v));
  const throatHollow = -0.012 * gauss(v - 0.1, 0.09) * gauss(theta, 0.24);

  const x = sinT * rx;
  const z = zCenter + cosT * rz + scm + throatHollow;

  // Natural shadow directly beneath the chin/jawline for crisp head-to-neck separation
  const underJawShadow = smoothstep(0.62, 0.96, v) * smoothstep(-0.1, 0.8, cosT) * 0.38;
  const ao = clamp(1.0 - underJawShadow, 0.48, 1.0);

  return { pos: outPos.set(x, y, z), ao };
}

/**
 * Evaluate a point on the bare anatomical shoulders & upper torso (NO clothing / NO collar / NO folds).
 */
function sampleBareTorsoPoint(
  u: number,
  v: number,
  sideSign: 1 | -1,
  outPos: THREE.Vector3,
): { pos: THREE.Vector3; ao: number } {
  const absU = Math.abs(u);
  const x = u * 1.38;

  // Smooth anatomical trapezius slope from uniform neck base (|x| ~ 0.22) out to bare deltoids
  const trapSlope = 0.18 * Math.exp(-Math.pow(Math.max(0, absU - 0.12) / 0.26, 2));
  const deltoidCurve = -0.4 * smoothstep(0.2, 1.0, absU);
  const topY = -0.25 + trapSlope + deltoidCurve;
  const bottomY = -1.04;

  const y = bottomY + v * (topY - bottomY);

  const armRound = Math.sqrt(Math.max(0.03, 1 - Math.pow(absU, 2.3)));
  const topRound = Math.sqrt(Math.max(0.03, 1 - Math.pow(Math.max(0, (v - 0.5) / 0.5), 2.0)));
  const depthBase = sideSign > 0 ? 0.31 : 0.29;
  let z = -0.048 + sideSign * depthBase * armRound * (0.48 + 0.52 * topRound);

  let ao = 1.0;
  if (sideSign > 0) {
    // Clean bare anatomical clavicle (collarbone) & suprasternal notch only — zero clothing
    const clavicle =
      0.022 *
      gauss(v - (0.87 - absU * 0.08), 0.055) *
      smoothstep(0.12, 0.24, absU) *
      (1 - smoothstep(0.58, 0.76, absU));
    const clavHollow =
      -0.016 *
      gauss(v - (0.93 - absU * 0.07), 0.045) *
      smoothstep(0.14, 0.25, absU) *
      (1 - smoothstep(0.54, 0.72, absU));
    const sternum = -0.014 * gauss(absU, 0.075) * smoothstep(0.3, 0.85, v);
    z += clavicle + clavHollow + sternum;
    ao -= clamp(-clavHollow / 0.016, 0, 1) * 0.18;
  }

  return { pos: outPos.set(x, y, z), ao: clamp(ao, 0.65, 1.0) };
}

export interface BustPointCloudData {
  geometry: THREE.BufferGeometry;
  homePositions: Float32Array;
  count: number;
}

/**
 * Generate a crisp, structured 3D dot-matrix humanoid bust point cloud (~36k particles):
 * - Pure anatomical bare sculpture (head, prominent ears, recessed eye sockets, nose bridge,
 *   uniform-thickness neck, bare shoulders — zero clothing)
 * - Stores `homePositions` for real-time per-particle elastic displacement & spring rebound (错位回弹).
 */
export function createHumanoidBustPointCloud(): BustPointCloudData {
  const positions: number[] = [];
  const normals: number[] = [];
  const aos: number[] = [];
  const seeds: number[] = [];
  const alphas: number[] = [];

  const p = new THREE.Vector3();
  const pU = new THREE.Vector3();
  const pV = new THREE.Vector3();
  const tU = new THREE.Vector3();
  const tV = new THREE.Vector3();
  const n = new THREE.Vector3();

  let idx = 0;

  const pushPoint = (
    pos: THREE.Vector3,
    norm: THREE.Vector3,
    ao: number,
    alpha: number,
    jitterScale: number,
  ) => {
    const h0 = hash1(idx * 1.13 + 0.7);
    const h1 = hash1(idx * 2.37 + 1.9);
    const h2 = hash1(idx * 3.71 + 4.3);
    idx += 1;

    positions.push(
      pos.x + (h0 - 0.5) * jitterScale,
      pos.y + (h1 - 0.5) * jitterScale,
      pos.z + (h2 - 0.5) * jitterScale,
    );
    normals.push(norm.x, norm.y, norm.z);
    aos.push(ao);
    seeds.push(h0, h1, h2);
    alphas.push(alpha);
  };

  // --- 1. Head & Face: crisp structured grid (~18,500 particles) ---
  const headRows = 124;
  const headColsBase = 192;
  const epsV = 0.004;
  const epsT = 0.008;

  for (let iv = 2; iv <= headRows - 1; iv += 1) {
    const v = iv / headRows;
    const phi = Math.PI * (1 - v);
    const sinPhi = Math.sin(phi);
    const cols = Math.max(18, Math.round(headColsBase * Math.max(0.16, sinPhi)));

    for (let it = 0; it < cols; it += 1) {
      const theta = (it / cols) * Math.PI * 2 - Math.PI;
      const { ao } = sampleHeadPoint(v, theta, p);

      sampleHeadPoint(clamp(v + epsV, 0.005, 0.995), theta, pV);
      sampleHeadPoint(v, theta + epsT, pU);
      tV.subVectors(pV, p);
      tU.subVectors(pU, p);
      n.crossVectors(tV, tU).normalize();
      if (n.dot(p.clone().setY(p.y - 0.58)) < 0) {
        n.negate();
      }

      const isCrown = smoothstep(0.7, 0.88, v);
      const jitter = 0.0022 + isCrown * 0.0075;
      pushPoint(p, n, ao, 1.0, jitter);
    }
  }

  // --- 2. Dedicated Sculpted 3D Ears: left & right (~2,200 particles) ---
  const earRows = 28;
  const earCols = 18;
  for (const side of [-1, 1] as const) {
    for (const faceSign of [1, -1] as const) {
      for (let iv = 1; iv < earRows; iv += 1) {
        const v = iv / earRows;
        for (let iu = 1; iu <= earCols; iu += 1) {
          const u = iu / earCols;
          const { ao } = sampleEarPoint(side, u, v, faceSign, p);

          sampleEarPoint(side, clamp(u + 0.04, 0, 1), v, faceSign, pU);
          sampleEarPoint(side, u, clamp(v + 0.03, 0, 1), faceSign, pV);
          tU.subVectors(pU, p);
          tV.subVectors(pV, p);
          n.crossVectors(tU, tV).normalize();
          if (n.z * faceSign < 0) {
            n.negate();
          }
          // Slightly bias outer helix normal outward in X so ears catch studio light clearly
          n.x += side * 0.35 * u;
          n.normalize();

          pushPoint(p, n, ao, 1.0, 0.0025);
        }
      }
    }
  }

  // --- 3. Uniform-Thickness Anatomical Neck (~4,400 particles) ---
  const neckRows = 42;
  const neckCols = 104;
  for (let iv = 0; iv <= neckRows; iv += 1) {
    const v = iv / neckRows;
    for (let it = 0; it < neckCols; it += 1) {
      const theta = (it / neckCols) * Math.PI * 2 - Math.PI;
      const { ao } = sampleNeckPoint(v, theta, p);

      sampleNeckPoint(clamp(v + 0.012, 0, 1), theta, pV);
      sampleNeckPoint(v, theta + 0.016, pU);
      tV.subVectors(pV, p);
      tU.subVectors(pU, p);
      n.crossVectors(tV, tU).normalize();
      if (n.x * p.x + n.z * (p.z + 0.052) < 0) {
        n.negate();
      }

      pushPoint(p, n, ao, 1.0, 0.0025);
    }
  }

  // --- 4. Bare Anatomical Shoulders & Upper Chest (~11,500 particles) ---
  const torsoCols = 132;
  const torsoRows = 46;
  for (const sideSign of [1, -1] as const) {
    for (let iv = 0; iv <= torsoRows; iv += 1) {
      const v = iv / torsoRows;
      const bottomFade = smoothstep(0.0, 0.22, v);
      if (bottomFade <= 0.02) continue;

      for (let iu = 0; iu <= torsoCols; iu += 1) {
        const u = (iu / torsoCols) * 2 - 1;
        const absU = Math.abs(u);
        // Leave clean opening where uniform neck connects
        if (v > 0.86 && absU < 0.145) continue;

        const { ao } = sampleBareTorsoPoint(u, v, sideSign, p);
        sampleBareTorsoPoint(clamp(u + 0.008, -1, 1), v, sideSign, pU);
        sampleBareTorsoPoint(u, clamp(v + 0.008, 0, 1), sideSign, pV);
        tU.subVectors(pU, p);
        tV.subVectors(pV, p);
        n.crossVectors(tU, tV).normalize();
        if (n.z * sideSign < 0) {
          n.negate();
        }

        const edgeFade = 1 - smoothstep(0.9, 1.0, absU) * 0.35;
        pushPoint(p, n, ao, bottomFade * edgeFade, 0.003);
      }
    }
  }

  const count = positions.length / 3;
  const homePositions = new Float32Array(positions);
  const dynamicPositions = new Float32Array(positions);
  const displacements = new Float32Array(count);

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(dynamicPositions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const dispAttr = new THREE.BufferAttribute(displacements, 1);
  dispAttr.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('aNormal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('aAO', new THREE.Float32BufferAttribute(aos, 1));
  geometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 3));
  geometry.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphas, 1));
  geometry.setAttribute('aDisplace', dispAttr);
  geometry.computeBoundingSphere();

  return { geometry, homePositions, count };
}
