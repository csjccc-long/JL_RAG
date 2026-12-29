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

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { disposeWebGLRenderer } from '@/utils/three-dispose';
import {
  BustPointCloudData,
  createHumanoidBustPointCloud,
} from './bust-geometry';
import {
  BLOOM_CLOUD_FRAGMENT_SHADER,
  BLOOM_CLOUD_VERTEX_SHADER,
  BRAIN_LINE_FRAGMENT_SHADER,
  BRAIN_LINE_VERTEX_SHADER,
  CASCADE_COUNT,
  FMRI_DARK_COLORS,
  FMRI_LIGHT_COLORS,
  FMRI_RING_GAP,
  FMRI_SCAN_DURATION,
  FMRI_SCAN_END_Y,
  FMRI_SCAN_START_Y,
  GovernanceFmriAssets,
  loadGovernanceFmriAssets,
  NeuralCascade,
  PULSE_COMET_FRAGMENT_SHADER,
  PULSE_COMET_VERTEX_SHADER,
  PULSE_TAIL_SAMPLES,
  samplePathway,
  SCAN_RING_FRAGMENT_SHADER,
  SCAN_RING_VERTEX_SHADER,
} from './fmri-brain';
import {
  createBinaryGlyphTexture,
  KNOWLEDGE_BINARY_FRAGMENT_SHADER,
  KNOWLEDGE_BINARY_VERTEX_SHADER,
  KNOWLEDGE_DARK_COLORS,
  KNOWLEDGE_LIGHT_COLORS,
  KnowledgeBinaryAssets,
  loadKnowledgeBinaryAssets,
} from './knowledge-binary-brain';
import {
  createMegMatrixGeometry,
  MEG_DARK_COLORS,
  MEG_FRAGMENT_SHADER,
  MEG_LIGHT_COLORS,
  MEG_VERTEX_SHADER,
} from './meg-matrix';
import {
  createReflectFnirsAssets,
  REFLECT_ARC_FRAGMENT_SHADER,
  REFLECT_ARC_VERTEX_SHADER,
  REFLECT_BEAD_FRAGMENT_SHADER,
  REFLECT_BEAD_VERTEX_SHADER,
  REFLECT_DARK_COLORS,
  REFLECT_LIGHT_COLORS,
  REFLECT_NODE_FRAGMENT_SHADER,
  REFLECT_NODE_VERTEX_SHADER,
  ReflectFnirsAssets,
} from './reflect-fnirs';
import './humanoid-particle-field.css';

const HEAD_BIN_URL = '/hindsight-head.bin';
let cachedHeadBufferPromise: Promise<ArrayBuffer> | null = null;

function fetchHeadBuffer(): Promise<ArrayBuffer> {
  if (!cachedHeadBufferPromise) {
    cachedHeadBufferPromise = fetch(HEAD_BIN_URL).then((res) => {
      if (!res.ok) {
        cachedHeadBufferPromise = null;
        throw new Error(`Failed to fetch ${HEAD_BIN_URL}: ${res.status}`);
      }
      return res.arrayBuffer();
    });
  }
  return cachedHeadBufferPromise;
}

/**
 * Load the exact GLB-sampled head+neck point cloud binary (cached in memory so switching
 * between Overview and Memories tabs renders the head immediately with zero reload flash).
 */
async function loadReconstructedHeadPointCloud(): Promise<BustPointCloudData> {
  const buf = await fetchHeadBuffer();
  const count = new DataView(buf).getUint32(0, true);
  const packed = new Float32Array(buf, 4, count * 7);

  const homePositions = new Float32Array(count * 3);
  const dynamicPositions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const aos = new Float32Array(count);
  const seeds = new Float32Array(count * 3);
  const alphas = new Float32Array(count);
  const displacements = new Float32Array(count);

  const hash1 = (n: number) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  };

  for (let i = 0; i < count; i += 1) {
    const src = i * 7;
    const dst = i * 3;
    const px = packed[src];
    const py = packed[src + 1];
    const pz = packed[src + 2];

    homePositions[dst] = px;
    homePositions[dst + 1] = py;
    homePositions[dst + 2] = pz;
    dynamicPositions[dst] = px;
    dynamicPositions[dst + 1] = py;
    dynamicPositions[dst + 2] = pz;

    normals[dst] = packed[src + 3];
    normals[dst + 1] = packed[src + 4];
    normals[dst + 2] = packed[src + 5];
    aos[i] = packed[src + 6];

    seeds[dst] = hash1(i * 1.13 + 0.7);
    seeds[dst + 1] = hash1(i * 2.37 + 1.9);
    seeds[dst + 2] = hash1(i * 3.71 + 4.3);
    alphas[i] = 1.0;
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(dynamicPositions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const dispAttr = new THREE.BufferAttribute(displacements, 1);
  dispAttr.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('aNormal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aAO', new THREE.BufferAttribute(aos, 1));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
  geometry.setAttribute('aDisplace', dispAttr);
  geometry.computeBoundingSphere();

  return { geometry, homePositions, count };
}

export type HumanoidParticleFieldProps = {
  className?: string;
  isDark?: boolean;
  /** 'overview' = purple bust; 'memories' = MEG blue matrix; 'governance' = fMRI red scan/brain; 'reflect' = fNIRS golden trails; 'knowledge' = indigo 0/1 binary brain. */
  mode?: 'overview' | 'memories' | 'governance' | 'reflect' | 'knowledge';
  /** When false, plain mouse-wheel events pass through to parent scroll containers (e.g. ScrollExpand); Ctrl+wheel still zooms. */
  allowWheelZoom?: boolean;
};

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aNormal;
  attribute float aAO;
  attribute vec3 aSeed;
  attribute float aAlpha;
  attribute float aDisplace;

  uniform float uPixelRatio;
  uniform float uPointScale;
  uniform float uIsDark;
  uniform float uScanY;
  uniform float uScanActive;
  uniform float uIntroActive;
  uniform float uIntroElapsed;

  varying float vShade;
  varying float vAO;
  varying float vAlpha;
  varying float vDisplace;
  varying float vSeed;
  varying float vScanBand;
  varying float vLocalY;
  varying float vIntroFlash;

  void main() {
    vec3 localPos = position;
    float introFade = 1.0;
    float introSettle = 1.0;
    float introFlash = 0.0;
    float introSizeMult = 1.0;

    // Overview aggregation entrance (聚合式转场):
    // 49k purple spheres coalesce from a sweeping 3D vortex cloud into the sculpted humanoid bust.
    if (uIntroActive > 0.5 && uIntroElapsed < 2.35) {
      float yNorm = clamp((position.y + 0.85) / 1.65, 0.0, 1.0);
      float delay = yNorm * 0.24 + aSeed.x * 0.36;
      float dur = 1.05 + aSeed.y * 0.32;
      float rawT = clamp((uIntroElapsed - delay) / dur, 0.0, 1.0);
      float inv = 1.0 - rawT;
      float ease = 1.0 - inv * inv * inv * inv * inv;
      float remain = 1.0 - ease;

      if (remain > 0.0005) {
        float theta = aSeed.x * 6.2831853;
        float cosPhi = aSeed.y * 2.0 - 1.0;
        float sinPhi = sqrt(max(0.0, 1.0 - cosPhi * cosPhi));
        vec3 scatterDir = vec3(sinPhi * cos(theta), cosPhi * 0.82, sinPhi * sin(theta));
        vec3 radial = normalize(aNormal * 0.42 + scatterDir);
        float dist = (1.35 + aSeed.z * 1.95) * remain;
        vec3 offset = radial * dist;

        // Helical swirl around Y axis so particles sweep inward organically
        float ang = remain * remain * (1.8 + aSeed.y * 1.15);
        float ca = cos(ang);
        float sa = sin(ang);
        offset = vec3(
          offset.x * ca - offset.z * sa,
          offset.y,
          offset.x * sa + offset.z * ca
        );
        localPos += offset;
      }

      introFade = smoothstep(0.0, 0.2, rawT);
      introSettle = smoothstep(0.55, 0.96, rawT);
      introFlash = exp(-pow((rawT - 0.94) / 0.075, 2.0)) * step(0.05, rawT) * (1.0 - smoothstep(1.95, 2.3, uIntroElapsed));
      introSizeMult = mix(0.76, 1.0, ease) + introFlash * 0.28;
    }

    vec4 worldPos = modelMatrix * vec4(localPos, 1.0);
    vec3 worldNorm = normalize(mat3(modelMatrix) * normalize(aNormal));

    // Back-face culling so the assembled model is solid/opaque and NEVER see-through (非透视模式)
    vec3 viewDir = normalize(cameraPosition - worldPos.xyz);
    float facing = dot(worldNorm, viewDir);
    if (introSettle > 0.98 && facing < -0.06) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vAlpha = 0.0;
      vIntroFlash = 0.0;
      return;
    }

    // Match the studio 3/4 key light used during GLB shadow-concentration sampling
    vec3 keyLight = normalize(vec3(-0.44, 0.54, 0.72));
    vec3 fillLight = normalize(vec3(0.48, -0.1, 0.45));
    vec3 topLight = normalize(vec3(0.0, 0.92, 0.38));

    float keyDiff = max(0.0, dot(worldNorm, keyLight));
    float fillDiff = max(0.0, dot(worldNorm, fillLight));
    float topDiff = max(0.0, dot(worldNorm, topLight));

    vShade = clamp(0.16 + keyDiff * 0.7 + fillDiff * 0.14 + topDiff * 0.1, 0.0, 1.08);
    vAO = aAO;
    float facingAlpha = mix(1.0, smoothstep(-0.06, 0.12, facing), introSettle);
    vAlpha = aAlpha * facingAlpha * introFade;
    vDisplace = clamp(aDisplace, 0.0, 1.0);
    vSeed = aSeed.x;
    vLocalY = position.y;
    vIntroFlash = introFlash;

    // Red laser scan band highlight between the dual red rings during Governance entrance
    float dScan = abs(position.y - uScanY);
    vScanBand = uScanActive * smoothstep(0.12, 0.0, dScan);

    vec4 mvPosition = viewMatrix * worldPos;
    gl_Position = projectionMatrix * mvPosition;

    // Spherical particle sizing: crisp tactile micro-spheres, tightly packed & opaque
    float shadowAmt = clamp(1.0 - vShade * (0.25 + 0.75 * vAO), 0.0, 1.0);
    float sizeVar = mix(0.84, 1.18, aSeed.z);
    float shadowScale = mix(1.06, 0.9, shadowAmt);
    float dispStretch = 1.0 + vDisplace * 0.25 + vScanBand * 0.22;
    float baseSize = (uIsDark > 0.5 ? 3.25 : 3.15) * sizeVar * shadowScale * dispStretch * introSizeMult * uPointScale;
    float distAtten = 3.85 / max(0.95, -mvPosition.z);
    gl_PointSize = clamp(baseSize * distAtten * uPixelRatio * step(0.01, vAlpha), 0.0, 8.6 * uPixelRatio);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uHighlight;
  uniform vec3 uMidtone;
  uniform vec3 uShadow;
  uniform vec3 uAccent;
  uniform float uIsDark;
  uniform float uHeadDim;
  uniform float uHeadOpacity;

  varying float vShade;
  varying float vAO;
  varying float vAlpha;
  varying float vDisplace;
  varying float vSeed;
  varying float vScanBand;
  varying float vLocalY;
  varying float vIntroFlash;

  void main() {
    // True 3D spherical particle with analytic sphere normal, diffuse falloff & specular catchlight
    vec2 uv = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(uv, uv);
    if (r2 > 1.0) discard;

    float r = sqrt(r2);
    float nz = sqrt(max(0.0, 1.0 - r2));
    vec3 sphereN = vec3(uv.x, -uv.y, nz);

    // Per-sphere 3D micro-lighting so every particle reads unmistakably as a tiny 3D sphere
    vec3 sLight = normalize(vec3(-0.42, 0.54, 0.73));
    float sDiff = max(0.0, dot(sphereN, sLight));
    vec3 halfVec = normalize(sLight + vec3(0.0, 0.0, 1.0));
    float sSpec = pow(max(0.0, dot(sphereN, halfVec)), 16.0);
    float edgeAA = smoothstep(1.0, 0.76, r);

    // Combine macro bust lighting + baked 3D GLB crevice AO
    float lit = clamp(vShade * (0.24 + 0.76 * vAO) + (vSeed - 0.5) * 0.06, 0.0, 1.0);

    vec3 baseCol;
    if (lit < 0.52) {
      baseCol = mix(uShadow, uMidtone, lit / 0.52);
    } else {
      baseCol = mix(uMidtone, uHighlight, (lit - 0.52) / 0.48);
    }

    // Apply 3D sphere shading + mode-specific dim factor (boosts contrast for front MEG / inner fMRI brain)
    vec3 col = baseCol * (0.58 + 0.54 * sDiff) * uHeadDim;
    col += mix(uHighlight, vec3(1.0), 0.45) * sSpec * (uIsDark > 0.5 ? 0.34 : 0.24) * (0.35 + 0.65 * lit) * uHeadDim;

    // Vivid violet highlight during elastic shear & rebound (错位回弹)
    col = mix(col, uAccent, vDisplace * (uIsDark > 0.5 ? 0.52 : 0.4));

    // Soft lavender-white shimmer as particles snap into place during Overview aggregation
    col = mix(col, mix(uHighlight, vec3(1.0), 0.55), vIntroFlash * (uIsDark > 0.5 ? 0.65 : 0.45));

    // Red fMRI scan-band illumination as dual red rings pass over the head
    col = mix(col, vec3(1.0, 0.22, 0.42), vScanBand * 0.85);

    // In governance mode, softly veil the cranium shell so the glowing red internal brain shines clearly
    float craniumMask = smoothstep(-0.18, 0.22, vLocalY);
    float modeAlpha = mix(1.0, uHeadOpacity, craniumMask);

    float alpha = edgeAA * vAlpha * modeAlpha * (uIsDark > 0.5 ? 0.96 : 0.95);
    if (alpha < 0.04) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

const DARK_PURPLE_PALETTE = {
  highlight: new THREE.Color('#efe4ff'),
  midtone: new THREE.Color('#9c78eb'),
  shadow: new THREE.Color('#27174d'),
  accent: new THREE.Color('#d8b4ff'),
};

const LIGHT_PURPLE_PALETTE = {
  highlight: new THREE.Color('#9d7ae6'),
  midtone: new THREE.Color('#5a35ad'),
  shadow: new THREE.Color('#1c0e3a'),
  accent: new THREE.Color('#7c4dff'),
};

export const HumanoidParticleField = ({
  className = '',
  isDark = true,
  mode = 'overview',
  allowWheelZoom = false,
}: HumanoidParticleFieldProps) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const materialRef = useRef<THREE.ShaderMaterial | null>(null);
  const megMaterialRef = useRef<THREE.ShaderMaterial | null>(null);
  const fmriMaterialsRef = useRef<{
    brain: THREE.ShaderMaterial;
    rings: THREE.ShaderMaterial;
    pulses: THREE.ShaderMaterial;
    bloom: THREE.ShaderMaterial;
  } | null>(null);
  const reflectMaterialsRef = useRef<{
    nodes: THREE.ShaderMaterial;
    arcs: THREE.ShaderMaterial;
    beads: THREE.ShaderMaterial;
  } | null>(null);
  const knowledgeMaterialRef = useRef<THREE.ShaderMaterial | null>(null);
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const allowWheelZoomRef = useRef(allowWheelZoom);
  allowWheelZoomRef.current = allowWheelZoom;

  useEffect(() => {
    const mat = materialRef.current;
    if (mat) {
      const palette = isDark ? DARK_PURPLE_PALETTE : LIGHT_PURPLE_PALETTE;
      mat.uniforms.uHighlight.value.copy(palette.highlight);
      mat.uniforms.uMidtone.value.copy(palette.midtone);
      mat.uniforms.uShadow.value.copy(palette.shadow);
      mat.uniforms.uAccent.value.copy(palette.accent);
      mat.uniforms.uIsDark.value = isDark ? 1.0 : 0.0;
      mat.uniforms.uHeadDim.value =
        mode === 'memories'
          ? isDark
            ? 0.54
            : 0.72
          : mode === 'governance' || mode === 'reflect' || mode === 'knowledge'
            ? isDark
              ? 0.46
              : 0.66
            : 1.0;
    }
    const megMat = megMaterialRef.current;
    if (megMat) {
      const mc = isDark ? MEG_DARK_COLORS : MEG_LIGHT_COLORS;
      megMat.uniforms.uColorCore.value.copy(mc.core);
      megMat.uniforms.uColorBright.value.copy(mc.bright);
      megMat.uniforms.uIsDark.value = isDark ? 1.0 : 0.0;
      megMat.needsUpdate = true;
    }
    const fmri = fmriMaterialsRef.current;
    if (fmri) {
      const fc = isDark ? FMRI_DARK_COLORS : FMRI_LIGHT_COLORS;
      fmri.brain.uniforms.uLineBase.value.copy(fc.lineBase);
      fmri.brain.uniforms.uLineHot.value.copy(fc.lineHot);
      fmri.brain.uniforms.uLineCore.value.copy(fc.lineCore);
      fmri.brain.uniforms.uIsDark.value = isDark ? 1.0 : 0.0;
      fmri.rings.uniforms.uRingColor.value.copy(fc.ringColor);
      fmri.rings.uniforms.uRingCore.value.copy(fc.ringCore);
      fmri.pulses.uniforms.uPulseEdge.value.copy(fc.pulseEdge);
      fmri.pulses.uniforms.uPulseCore.value.copy(fc.pulseCore);
      fmri.bloom.uniforms.uCloudInner.value.copy(fc.cloudInner);
      fmri.bloom.uniforms.uCloudOuter.value.copy(fc.cloudOuter);
      fmri.bloom.uniforms.uIsDark.value = isDark ? 1.0 : 0.0;
      fmri.bloom.blending = isDark ? THREE.AdditiveBlending : THREE.NormalBlending;
      fmri.bloom.needsUpdate = true;
    }
    const refm = reflectMaterialsRef.current;
    if (refm) {
      const rc = isDark ? REFLECT_DARK_COLORS : REFLECT_LIGHT_COLORS;
      refm.nodes.uniforms.uNodeCore.value.copy(rc.nodeCore);
      refm.nodes.uniforms.uNodeHalo.value.copy(rc.nodeHalo);
      refm.nodes.uniforms.uIsDark.value = isDark ? 1.0 : 0.0;
      refm.nodes.blending = isDark ? THREE.AdditiveBlending : THREE.NormalBlending;
      refm.nodes.needsUpdate = true;

      refm.arcs.uniforms.uArcBase.value.copy(rc.arcBase);
      refm.arcs.uniforms.uArcPulse.value.copy(rc.arcPulse);
      refm.arcs.uniforms.uArcHot.value.copy(rc.arcHot);
      refm.arcs.uniforms.uIsDark.value = isDark ? 1.0 : 0.0;
      refm.arcs.blending = isDark ? THREE.AdditiveBlending : THREE.NormalBlending;
      refm.arcs.needsUpdate = true;

      refm.beads.uniforms.uArcPulse.value.copy(rc.arcPulse);
      refm.beads.uniforms.uArcHot.value.copy(rc.arcHot);
      refm.beads.blending = isDark ? THREE.AdditiveBlending : THREE.NormalBlending;
      refm.beads.needsUpdate = true;
    }
    const km = knowledgeMaterialRef.current;
    if (km) {
      const kc = isDark ? KNOWLEDGE_DARK_COLORS : KNOWLEDGE_LIGHT_COLORS;
      km.uniforms.uDigitDim.value.copy(kc.digitDim);
      km.uniforms.uDigitMid.value.copy(kc.digitMid);
      km.uniforms.uDigitBright.value.copy(kc.digitBright);
      km.uniforms.uDigitHot.value.copy(kc.digitHot);
      km.uniforms.uIsDark.value = isDark ? 1.0 : 0.0;
      km.needsUpdate = true;
    }
  }, [isDark, mode]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.className = 'humanoid-field__canvas';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
    const defaultCamZ = mode === 'overview' ? 3.45 : 3.8;
    camera.position.set(0, 0.02, defaultCamZ);
    camera.lookAt(0, 0.02, 0);

    const bustGroup = new THREE.Group();
    bustGroup.position.set(0, 0.0, 0);
    scene.add(bustGroup);

    // Rotating MEG square-matrix helmet shell (used in 'memories' mode)
    const megGroup = new THREE.Group();
    bustGroup.add(megGroup);

    // Governance fMRI group (red contour-line brain + dual scan rings + coupled pulse/bloom cascades)
    const fmriGroup = new THREE.Group();
    bustGroup.add(fmriGroup);

    // Reflect fNIRS group (golden yellow nodes + inward concave arcs + continuous golden pulses)
    const reflectGroup = new THREE.Group();
    bustGroup.add(reflectGroup);

    // Knowledge binary brain group (green 0/1 digits swarming in from all directions to form the brain)
    const knowledgeGroup = new THREE.Group();
    bustGroup.add(knowledgeGroup);

    const darkNow = isDarkRef.current;
    const palette = darkNow ? DARK_PURPLE_PALETTE : LIGHT_PURPLE_PALETTE;

    const headDimInit =
      mode === 'memories'
        ? darkNow
          ? 0.54
          : 0.72
        : mode === 'governance' || mode === 'reflect' || mode === 'knowledge'
          ? darkNow
            ? 0.46
            : 0.66
          : 1.0;

    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: mode !== 'governance' && mode !== 'reflect' && mode !== 'knowledge',
      depthTest: true,
      blending: THREE.NormalBlending,
      uniforms: {
        uPixelRatio: { value: pixelRatio },
        uPointScale: { value: 1.0 },
        uIsDark: { value: darkNow ? 1.0 : 0.0 },
        uHeadDim: { value: headDimInit },
        uHeadOpacity: {
          value:
            mode === 'governance' || mode === 'knowledge'
              ? 0.56
              : mode === 'reflect'
                ? 0.62
                : 1.0,
        },
        uScanY: { value: FMRI_SCAN_START_Y },
        uScanActive: { value: 0.0 },
        uIntroActive: { value: mode === 'overview' && !reducedMotion ? 1.0 : 0.0 },
        uIntroElapsed: { value: mode === 'overview' && !reducedMotion ? 0.0 : 10.0 },
        uHighlight: { value: palette.highlight.clone() },
        uMidtone: { value: palette.midtone.clone() },
        uShadow: { value: palette.shadow.clone() },
        uAccent: { value: palette.accent.clone() },
      },
    });
    materialRef.current = material;

    let megMaterial: THREE.ShaderMaterial | null = null;
    if (mode === 'memories') {
      const mc = darkNow ? MEG_DARK_COLORS : MEG_LIGHT_COLORS;
      megMaterial = new THREE.ShaderMaterial({
        vertexShader: MEG_VERTEX_SHADER,
        fragmentShader: MEG_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.NormalBlending,
        uniforms: {
          uElapsed: { value: 0 },
          uPixelRatio: { value: pixelRatio },
          uPointScale: { value: 1.0 },
          uReducedMotion: { value: reducedMotion ? 1.0 : 0.0 },
          uIsDark: { value: darkNow ? 1.0 : 0.0 },
          uColorCore: { value: mc.core.clone() },
          uColorBright: { value: mc.bright.clone() },
        },
      });
      megMaterialRef.current = megMaterial;
    }

    // Governance fMRI materials & async GLB contour-line brain + coupled neuron-pulse/bloom cascades
    let fmriAssets: GovernanceFmriAssets | null = null;
    let fmriBrainMat: THREE.ShaderMaterial | null = null;
    let fmriRingMat: THREE.ShaderMaterial | null = null;
    let fmriPulseMat: THREE.ShaderMaterial | null = null;
    let fmriBloomMat: THREE.ShaderMaterial | null = null;
    const cascades: NeuralCascade[] = [];
    const blobVec4s: THREE.Vector4[] = [];
    const blobPowers: number[] = [];
    const pulseHeadVec4s: THREE.Vector4[] = [];
    const tmpSamplePt = new THREE.Vector3();

    if (mode === 'governance') {
      const fc = darkNow ? FMRI_DARK_COLORS : FMRI_LIGHT_COLORS;

      for (let i = 0; i < CASCADE_COUNT; i += 1) {
        cascades.push({
          pathIdx: i,
          phase: 'wait',
          timer: 0,
          waitDur: 0.15 + i * 0.34,
          travelDur: 0.85 + Math.random() * 0.45,
          bloomDur: 1.75 + Math.random() * 1.15,
          maxRadius: 0.16 + Math.random() * 0.1,
          reverse: i % 2 === 1,
          pos: new THREE.Vector3(0, 0.24, 0),
        });
        blobVec4s.push(new THREE.Vector4(0, 0.24, 0, 0.04));
        blobPowers.push(0);
        pulseHeadVec4s.push(new THREE.Vector4(0, 0.24, 0, 0));
      }

      fmriBrainMat = new THREE.ShaderMaterial({
        vertexShader: BRAIN_LINE_VERTEX_SHADER,
        fragmentShader: BRAIN_LINE_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.NormalBlending,
        uniforms: {
          uScanY: { value: FMRI_SCAN_START_Y },
          uScanDone: { value: reducedMotion ? 1.0 : 0.0 },
          uIsDark: { value: darkNow ? 1.0 : 0.0 },
          uBlobs: { value: blobVec4s },
          uBlobPower: { value: blobPowers },
          uPulseHeads: { value: pulseHeadVec4s },
          uLineBase: { value: fc.lineBase.clone() },
          uLineHot: { value: fc.lineHot.clone() },
          uLineCore: { value: fc.lineCore.clone() },
        },
      });

      fmriRingMat = new THREE.ShaderMaterial({
        vertexShader: SCAN_RING_VERTEX_SHADER,
        fragmentShader: SCAN_RING_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: darkNow ? THREE.AdditiveBlending : THREE.NormalBlending,
        uniforms: {
          uScanY: { value: FMRI_SCAN_START_Y },
          uRingGap: { value: FMRI_RING_GAP },
          uRingOpacity: { value: reducedMotion ? 0.0 : 1.0 },
          uTime: { value: 0 },
          uPixelRatio: { value: pixelRatio },
          uPointScale: { value: 1.0 },
          uRingColor: { value: fc.ringColor.clone() },
          uRingCore: { value: fc.ringCore.clone() },
        },
      });

      fmriPulseMat = new THREE.ShaderMaterial({
        vertexShader: PULSE_COMET_VERTEX_SHADER,
        fragmentShader: PULSE_COMET_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: darkNow ? THREE.AdditiveBlending : THREE.NormalBlending,
        uniforms: {
          uPixelRatio: { value: pixelRatio },
          uPointScale: { value: 1.0 },
          uPulseEdge: { value: fc.pulseEdge.clone() },
          uPulseCore: { value: fc.pulseCore.clone() },
        },
      });

      fmriBloomMat = new THREE.ShaderMaterial({
        vertexShader: BLOOM_CLOUD_VERTEX_SHADER,
        fragmentShader: BLOOM_CLOUD_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: darkNow ? THREE.AdditiveBlending : THREE.NormalBlending,
        uniforms: {
          uPixelRatio: { value: pixelRatio },
          uPointScale: { value: 1.0 },
          uIsDark: { value: darkNow ? 1.0 : 0.0 },
          uCloudInner: { value: fc.cloudInner.clone() },
          uCloudOuter: { value: fc.cloudOuter.clone() },
        },
      });

      fmriMaterialsRef.current = {
        brain: fmriBrainMat,
        rings: fmriRingMat,
        pulses: fmriPulseMat,
        bloom: fmriBloomMat,
      };
    }

    // Reflect fNIRS materials (random golden nodes + inward concave arcs + continuous pulses)
    let reflectAssets: ReflectFnirsAssets | null = null;
    let reflectNodeMat: THREE.ShaderMaterial | null = null;
    let reflectArcMat: THREE.ShaderMaterial | null = null;
    let reflectBeadMat: THREE.ShaderMaterial | null = null;
    let reflectStartElapsed = -1;

    if (mode === 'reflect') {
      const rc = darkNow ? REFLECT_DARK_COLORS : REFLECT_LIGHT_COLORS;
      const blendMode = darkNow ? THREE.AdditiveBlending : THREE.NormalBlending;

      reflectNodeMat = new THREE.ShaderMaterial({
        vertexShader: REFLECT_NODE_VERTEX_SHADER,
        fragmentShader: REFLECT_NODE_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: blendMode,
        uniforms: {
          uElapsed: { value: 0 },
          uPixelRatio: { value: pixelRatio },
          uPointScale: { value: 1.0 },
          uReducedMotion: { value: reducedMotion ? 1.0 : 0.0 },
          uIsDark: { value: darkNow ? 1.0 : 0.0 },
          uNodeCore: { value: rc.nodeCore.clone() },
          uNodeHalo: { value: rc.nodeHalo.clone() },
        },
      });

      reflectArcMat = new THREE.ShaderMaterial({
        vertexShader: REFLECT_ARC_VERTEX_SHADER,
        fragmentShader: REFLECT_ARC_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
        blending: blendMode,
        uniforms: {
          uElapsed: { value: 0 },
          uReducedMotion: { value: reducedMotion ? 1.0 : 0.0 },
          uIsDark: { value: darkNow ? 1.0 : 0.0 },
          uArcBase: { value: rc.arcBase.clone() },
          uArcPulse: { value: rc.arcPulse.clone() },
          uArcHot: { value: rc.arcHot.clone() },
        },
      });

      reflectBeadMat = new THREE.ShaderMaterial({
        vertexShader: REFLECT_BEAD_VERTEX_SHADER,
        fragmentShader: REFLECT_BEAD_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: blendMode,
        uniforms: {
          uElapsed: { value: 0 },
          uPixelRatio: { value: pixelRatio },
          uPointScale: { value: 1.0 },
          uReducedMotion: { value: reducedMotion ? 1.0 : 0.0 },
          uArcPulse: { value: rc.arcPulse.clone() },
          uArcHot: { value: rc.arcHot.clone() },
        },
      });

      reflectMaterialsRef.current = {
        nodes: reflectNodeMat,
        arcs: reflectArcMat,
        beads: reflectBeadMat,
      };
    }

    // Knowledge binary brain material (green 0/1 digits swarming in from all directions)
    let knowledgeAssets: KnowledgeBinaryAssets | null = null;
    let knowledgeGlyphTex: THREE.CanvasTexture | null = null;
    let knowledgeMat: THREE.ShaderMaterial | null = null;
    let knowledgeStartElapsed = -1;

    if (mode === 'knowledge') {
      const kc = darkNow ? KNOWLEDGE_DARK_COLORS : KNOWLEDGE_LIGHT_COLORS;
      knowledgeGlyphTex = createBinaryGlyphTexture();
      knowledgeMat = new THREE.ShaderMaterial({
        vertexShader: KNOWLEDGE_BINARY_VERTEX_SHADER,
        fragmentShader: KNOWLEDGE_BINARY_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.NormalBlending,
        uniforms: {
          uElapsed: { value: 0 },
          uPixelRatio: { value: pixelRatio },
          uPointScale: { value: 1.0 },
          uReducedMotion: { value: reducedMotion ? 1.0 : 0.0 },
          uIsDark: { value: darkNow ? 1.0 : 0.0 },
          uGlyphAtlas: { value: knowledgeGlyphTex },
          uDigitDim: { value: kc.digitDim.clone() },
          uDigitMid: { value: kc.digitMid.clone() },
          uDigitBright: { value: kc.digitBright.clone() },
          uDigitHot: { value: kc.digitHot.clone() },
        },
      });
      knowledgeMaterialRef.current = knowledgeMat;
    }

    // Active point-cloud state (swapped cleanly once /hindsight-head.bin loads)
    let activeGeometry: THREE.BufferGeometry | null = null;
    let activePoints: THREE.Points | null = null;
    let megGeometry: THREE.BufferGeometry | null = null;
    let megPoints: THREE.Points | null = null;
    let megStartElapsed = -1;
    let fmriStartElapsed = -1;
    let overviewIntroStart = -1;
    let homePositions = new Float32Array(0);
    let count = 0;
    let posAttr: THREE.BufferAttribute | null = null;
    let posArray = new Float32Array(0);
    let dispAttr: THREE.BufferAttribute | null = null;
    let dispArray = new Float32Array(0);
    let seedArray = new Float32Array(0);
    let offsets = new Float32Array(0);
    let velocities = new Float32Array(0);

    const mountPointCloud = (data: BustPointCloudData) => {
      if (activePoints) {
        bustGroup.remove(activePoints);
      }
      if (activeGeometry) {
        activeGeometry.dispose();
      }
      if (megPoints) {
        megGroup.remove(megPoints);
      }
      if (megGeometry) {
        megGeometry.dispose();
      }
      activeGeometry = data.geometry;
      homePositions = data.homePositions;
      count = data.count;
      posAttr = data.geometry.getAttribute('position') as THREE.BufferAttribute;
      posArray = posAttr.array as Float32Array;
      dispAttr = data.geometry.getAttribute('aDisplace') as THREE.BufferAttribute;
      dispArray = dispAttr.array as Float32Array;
      seedArray = (data.geometry.getAttribute('aSeed') as THREE.BufferAttribute)
        .array as Float32Array;
      offsets = new Float32Array(count * 3);
      velocities = new Float32Array(count * 3);
      activePoints = new THREE.Points(data.geometry, material);
      bustGroup.add(activePoints);
      if (mode === 'overview' && !reducedMotion) {
        overviewIntroStart = -1;
        material.uniforms.uIntroElapsed.value = 0.0;
      }

      if (mode === 'memories' && megMaterial) {
        megGeometry = createMegMatrixGeometry(data.homePositions, data.count);
        megPoints = new THREE.Points(megGeometry, megMaterial);
        megGroup.add(megPoints);
        megStartElapsed = -1; // starts transition on next animation frame
      }

      if (mode === 'reflect' && reflectNodeMat && reflectArcMat && reflectBeadMat) {
        reflectGroup.clear();
        reflectAssets?.nodesGeometry.dispose();
        reflectAssets?.arcsGeometry.dispose();
        reflectAssets?.beadsGeometry.dispose();

        reflectAssets = createReflectFnirsAssets(data.homePositions, data.count);
        const arcRibbonMesh = new THREE.Mesh(reflectAssets.arcsGeometry, reflectArcMat);
        arcRibbonMesh.renderOrder = 3;
        const beadPts = new THREE.Points(reflectAssets.beadsGeometry, reflectBeadMat);
        beadPts.renderOrder = 4;
        const nodePts = new THREE.Points(reflectAssets.nodesGeometry, reflectNodeMat);
        nodePts.renderOrder = 5;
        reflectGroup.add(arcRibbonMesh, beadPts, nodePts);
        reflectStartElapsed = -1;
      }
    };

    let disposed = false;

    void loadReconstructedHeadPointCloud()
      .then((data) => {
        if (disposed) {
          data.geometry.dispose();
          return;
        }
        mountPointCloud(data);
      })
      .catch(() => {
        if (!disposed && !activeGeometry) {
          mountPointCloud(createHumanoidBustPointCloud());
        }
      });

    if (mode === 'governance' && fmriBrainMat && fmriRingMat && fmriPulseMat && fmriBloomMat) {
      void loadGovernanceFmriAssets()
        .then((assets) => {
          if (disposed) {
            assets.lineGeometry.dispose();
            assets.scanRingsGeometry.dispose();
            assets.pulseCometGeometry.dispose();
            assets.bloomGeometry.dispose();
            return;
          }
          fmriAssets = assets;
          const bloomPts = new THREE.Points(assets.bloomGeometry, fmriBloomMat!);
          bloomPts.renderOrder = 2;
          const brainLines = new THREE.LineSegments(assets.lineGeometry, fmriBrainMat!);
          brainLines.renderOrder = 3;
          const pulsePts = new THREE.Points(assets.pulseCometGeometry, fmriPulseMat!);
          pulsePts.renderOrder = 4;
          const ringPts = new THREE.Points(assets.scanRingsGeometry, fmriRingMat!);
          ringPts.renderOrder = 5;
          fmriGroup.add(bloomPts, brainLines, pulsePts, ringPts);
          fmriStartElapsed = -1;
        })
        .catch((err) => {
          console.warn('HumanoidParticleField: failed to load brain contour binary', err);
        });
    }

    if (mode === 'knowledge' && knowledgeMat) {
      void loadKnowledgeBinaryAssets()
        .then((assets) => {
          if (disposed) {
            assets.geometry.dispose();
            return;
          }
          knowledgeAssets = assets;
          const binaryPts = new THREE.Points(assets.geometry, knowledgeMat!);
          binaryPts.renderOrder = 4;
          knowledgeGroup.add(binaryPts);
          knowledgeStartElapsed = -1;
        })
        .catch((err) => {
          console.warn('HumanoidParticleField: failed to load binary brain assets', err);
        });
    }

    // Raycaster & local-space impulse helpers for cursor shear & rebound
    const raycaster = new THREE.Raycaster();
    const invMatrix = new THREE.Matrix4();
    const localRayOrigin = new THREE.Vector3();
    const localRayDir = new THREE.Vector3();
    const localMoveVec = new THREE.Vector3();

    const pointerNdc = new THREE.Vector2(0, 0);
    const prevPointerNdc = new THREE.Vector2(0, 0);
    const smoothNdc = new THREE.Vector2(0, 0);

    let pointerInside = false;
    let pointerMovedThisFrame = false;
    let dragging = false;
    let lastClientX = 0;
    let lastClientY = 0;

    let orbitYaw =
      mode === 'memories'
        ? -0.32
        : mode === 'governance'
          ? -0.95
          : mode === 'reflect'
            ? -0.82
            : mode === 'knowledge'
              ? -0.88
              : 0;
    let orbitPitch = 0;
    let targetOrbitYaw = orbitYaw;
    let targetOrbitPitch = 0;
    let camZ = defaultCamZ;
    let targetCamZ = defaultCamZ;

    const updatePointer = (clientX: number, clientY: number) => {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      pointerInside = true;
      updatePointer(e.clientX, e.clientY);
      prevPointerNdc.copy(pointerNdc);
      host.setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      const wasInside = pointerInside;
      pointerInside = true;
      updatePointer(e.clientX, e.clientY);
      if (!wasInside) {
        prevPointerNdc.copy(pointerNdc);
      }
      pointerMovedThisFrame = true;

      if (dragging) {
        const dx = e.clientX - lastClientX;
        const dy = e.clientY - lastClientY;
        lastClientX = e.clientX;
        lastClientY = e.clientY;
        targetOrbitYaw = Math.max(-1.45, Math.min(1.45, targetOrbitYaw + dx * 0.0068));
        targetOrbitPitch = Math.max(-0.55, Math.min(0.55, targetOrbitPitch + dy * 0.005));
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      dragging = false;
      host.releasePointerCapture?.(e.pointerId);
    };

    const onPointerLeave = () => {
      pointerInside = false;
      dragging = false;
    };

    const onWheel = (e: WheelEvent) => {
      if (!allowWheelZoomRef.current && !e.ctrlKey) {
        return;
      }
      e.preventDefault();
      targetCamZ = Math.max(1.75, Math.min(6.0, targetCamZ + e.deltaY * 0.0022));
    };

    host.addEventListener('pointerdown', onPointerDown);
    host.addEventListener('pointermove', onPointerMove);
    host.addEventListener('pointerup', onPointerUp);
    host.addEventListener('pointercancel', onPointerUp);
    host.addEventListener('pointerleave', onPointerLeave);
    host.addEventListener('wheel', onWheel, { passive: false });

    const syncSize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const pScale = Math.max(0.84, Math.min(1.22, Math.min(w, h) / 680));
      material.uniforms.uPointScale.value = pScale;
      if (megMaterial) {
        megMaterial.uniforms.uPointScale.value = pScale;
      }
      if (fmriRingMat && fmriPulseMat && fmriBloomMat) {
        fmriRingMat.uniforms.uPointScale.value = pScale;
        fmriPulseMat.uniforms.uPointScale.value = pScale;
        fmriBloomMat.uniforms.uPointScale.value = pScale;
      }
      if (reflectNodeMat && reflectBeadMat) {
        reflectNodeMat.uniforms.uPointScale.value = pScale;
        reflectBeadMat.uniforms.uPointScale.value = pScale;
      }
      if (knowledgeMat) {
        knowledgeMat.uniforms.uPointScale.value = pScale;
      }
    };
    syncSize();

    const resizeObserver = new ResizeObserver(syncSize);
    resizeObserver.observe(host);

    const clock = new THREE.Clock();
    let rafId = 0;

    // Underdamped harmonic spring constants (zeta ~ 0.18):
    // Produces a clearly visible strong -> medium -> gentle -> rest decaying rebound (由强到弱的衰减回弹)
    const SPRING_K = 78.0;
    const DAMPING_C = 3.2;

    const tick = () => {
      rafId = 0;
      if (disposed || document.hidden || !isInView) return;
      const dt = Math.min(clock.getDelta(), 0.033);
      const damp = 1 - Math.exp(-dt * 8.0);
      const slowDamp = 1 - Math.exp(-dt * 4.8);

      smoothNdc.lerp(pointerNdc, damp);
      orbitYaw += (targetOrbitYaw - orbitYaw) * damp;
      orbitPitch += (targetOrbitPitch - orbitPitch) * damp;
      camZ += (targetCamZ - camZ) * damp;

      camera.position.z = camZ;
      camera.lookAt(0, 0.02, 0);

      // Subtle gaze tracking + user drag orbit
      const gazeYaw = pointerInside && !dragging ? smoothNdc.x * 0.18 : 0;
      const gazePitch = pointerInside && !dragging ? -smoothNdc.y * 0.08 : 0;
      bustGroup.rotation.y += (orbitYaw + gazeYaw - bustGroup.rotation.y) * slowDamp;
      bustGroup.rotation.x += (orbitPitch + gazePitch - bustGroup.rotation.x) * slowDamp;
      bustGroup.updateMatrixWorld();

      if (!reducedMotion && count > 0 && posAttr && dispAttr) {
        // ONLY trigger particle displacement when the mouse actually moves (严格仅鼠标移动时往对应方向触发)
        let hasMoveImpulse = false;
        if (pointerInside && !dragging && pointerMovedThisFrame) {
          const ndcDx = pointerNdc.x - prevPointerNdc.x;
          const ndcDy = pointerNdc.y - prevPointerNdc.y;
          const sweepSpeed = Math.hypot(ndcDx, ndcDy);

          if (sweepSpeed > 0.0012) {
            raycaster.setFromCamera(pointerNdc, camera);
            invMatrix.copy(bustGroup.matrixWorld).invert();
            localRayOrigin.copy(raycaster.ray.origin).applyMatrix4(invMatrix);
            localRayDir.copy(raycaster.ray.direction).transformDirection(invMatrix).normalize();

            // Clamp extreme single-frame jumps while giving a generous, dramatic directional swipe kick
            const clampedSpeed = Math.min(sweepSpeed, 0.22);
            const scaleFactor = (clampedSpeed / sweepSpeed) * 38.0;
            localMoveVec
              .set(ndcDx * scaleFactor, ndcDy * scaleFactor, 0)
              .transformDirection(invMatrix);
            hasMoveImpulse = true;
          }
        }
        prevPointerNdc.copy(pointerNdc);
        pointerMovedThisFrame = false;

        const rOriginX = localRayOrigin.x;
        const rOriginY = localRayOrigin.y;
        const rOriginZ = localRayOrigin.z;
        const rDirX = localRayDir.x;
        const rDirY = localRayDir.y;
        const rDirZ = localRayDir.z;
        const mvX = localMoveVec.x;
        const mvY = localMoveVec.y;
        const mvZ = localMoveVec.z;

        const cursorRadius = 0.5;
        const cursorRadiusSq = cursorRadius * cursorRadius;

        let anyDirty = false;

        for (let i = 0; i < count; i += 1) {
          const i3 = i * 3;
          const hx = homePositions[i3];
          const hy = homePositions[i3 + 1];
          const hz = homePositions[i3 + 2];

          let ox = offsets[i3];
          let oy = offsets[i3 + 1];
          let oz = offsets[i3 + 2];
          let vx = velocities[i3];
          let vy = velocities[i3 + 1];
          let vz = velocities[i3 + 2];

          const s0 = seedArray[i3];
          const s1 = seedArray[i3 + 1];
          const s2 = seedArray[i3 + 2];

          // Directional mouse-move impulse ONLY (particles surge in the exact direction the mouse moved)
          if (hasMoveImpulse) {
            const px = hx + ox;
            const py = hy + oy;
            const pz = hz + oz;
            const tx = px - rOriginX;
            const ty = py - rOriginY;
            const tz = pz - rOriginZ;
            const proj = tx * rDirX + ty * rDirY + tz * rDirZ;
            const rx = px - (rOriginX + rDirX * proj);
            const ry = py - (rOriginY + rDirY * proj);
            const rz = pz - (rOriginZ + rDirZ * proj);
            const dSq = rx * rx + ry * ry + rz * rz;

            if (dSq < cursorRadiusSq) {
              const d = Math.sqrt(dSq);
              const f = 1 - d / cursorRadius;
              const falloff = f * f;
              // Organic per-particle amplitude spread (0.72..1.35) along the exact cursor sweep vector
              const dirGain = falloff * (0.72 + 0.63 * s0);
              vx += mvX * dirGain;
              vy += mvY * dirGain;
              // Slight Z depth carry & micro-scatter so the directional wave feels 3D
              vz += mvZ * dirGain + (s1 - 0.5) * falloff * 1.4;
            }
          }

          // Underdamped harmonic spring-damper integration (由强到弱的衰减弹性回弹)
          if (
            Math.abs(ox) > 1e-4 ||
            Math.abs(oy) > 1e-4 ||
            Math.abs(oz) > 1e-4 ||
            Math.abs(vx) > 1e-4 ||
            Math.abs(vy) > 1e-4 ||
            Math.abs(vz) > 1e-4
          ) {
            const k = SPRING_K * (0.86 + 0.28 * s2);
            const c = DAMPING_C * (0.9 + 0.2 * s1);

            vx += (-k * ox - c * vx) * dt;
            vy += (-k * oy - c * vy) * dt;
            vz += (-k * oz - c * vz) * dt;

            ox += vx * dt;
            oy += vy * dt;
            oz += vz * dt;

            // Allow generous large-amplitude displacement before soft clamp
            const magSq = ox * ox + oy * oy + oz * oz;
            if (magSq > 1.32) {
              const s = 1.15 / Math.sqrt(magSq);
              ox *= s;
              oy *= s;
              oz *= s;
            }

            offsets[i3] = ox;
            offsets[i3 + 1] = oy;
            offsets[i3 + 2] = oz;
            velocities[i3] = vx;
            velocities[i3 + 1] = vy;
            velocities[i3 + 2] = vz;

            posArray[i3] = hx + ox;
            posArray[i3 + 1] = hy + oy;
            posArray[i3 + 2] = hz + oz;
            dispArray[i] = Math.min(1.0, Math.sqrt(magSq) * 2.2);
            anyDirty = true;
          } else if (dispArray[i] > 0) {
            dispArray[i] = 0;
            anyDirty = true;
          }
        }

        if (anyDirty) {
          posAttr.needsUpdate = true;
          dispAttr.needsUpdate = true;
        }
      }

      // Update MEG head-wrapping square matrix transition & continuous orbital rotation in 'memories' mode
      if (mode === 'memories' && megMaterial && megPoints) {
        const nowElapsed = clock.elapsedTime;
        if (megStartElapsed < 0) {
          megStartElapsed = nowElapsed;
        }
        const megTime = Math.max(0, nowElapsed - megStartElapsed);
        megMaterial.uniforms.uElapsed.value = megTime;

        // Smoothly ramp into continuous rotation around the head once the square matrices unfold
        if (!reducedMotion && megTime > 1.25) {
          const spinRamp = Math.min(1, (megTime - 1.25) / 0.85);
          megGroup.rotation.y += dt * 0.36 * spinRamp * spinRamp;
        }
      }

      // Governance fMRI: dual red ring top-to-bottom scan -> GLB contour-line brain -> coupled neuron-pulse & bloom diffusion combo
      if (
        mode === 'governance' &&
        fmriAssets &&
        fmriBrainMat &&
        fmriRingMat &&
        fmriPulseMat &&
        fmriBloomMat
      ) {
        const nowElapsed = clock.elapsedTime;
        if (fmriStartElapsed < 0) {
          fmriStartElapsed = nowElapsed;
        }
        const fTime = Math.max(0, nowElapsed - fmriStartElapsed);
        const scanProgress = reducedMotion
          ? 1
          : Math.min(1, fTime / FMRI_SCAN_DURATION);
        const scanY =
          FMRI_SCAN_START_Y + (FMRI_SCAN_END_Y - FMRI_SCAN_START_Y) * scanProgress;
        const scanDone = scanProgress >= 1 ? 1.0 : 0.0;
        const ringOpacity =
          scanProgress >= 1
            ? 0
            : Math.min(1, fTime / 0.25) *
              (scanProgress > 0.88 ? Math.max(0, (1 - scanProgress) / 0.12) : 1);

        material.uniforms.uScanY.value = scanY;
        material.uniforms.uScanActive.value = ringOpacity;
        fmriBrainMat.uniforms.uScanY.value = scanY;
        fmriBrainMat.uniforms.uScanDone.value = scanDone;
        fmriRingMat.uniforms.uScanY.value = scanY;
        fmriRingMat.uniforms.uRingOpacity.value = ringOpacity;
        fmriRingMat.uniforms.uTime.value = fTime;

        const postScan = reducedMotion
          ? 1
          : Math.max(0, Math.min(1, (fTime - (FMRI_SCAN_DURATION - 0.35)) / 0.75));

        if (postScan > 0.01 && fmriAssets.pathways.length > 0) {
          const pPosAttr = fmriAssets.pulseCometGeometry.getAttribute(
            'position',
          ) as THREE.BufferAttribute;
          const pEngAttr = fmriAssets.pulseCometGeometry.getAttribute(
            'aEnergy',
          ) as THREE.BufferAttribute;
          const ppArr = pPosAttr.array as Float32Array;
          const peArr = pEngAttr.array as Float32Array;

          const bPosAttr = fmriAssets.bloomGeometry.getAttribute(
            'position',
          ) as THREE.BufferAttribute;
          const bRadAttr = fmriAssets.bloomGeometry.getAttribute(
            'aRadius',
          ) as THREE.BufferAttribute;
          const bPowAttr = fmriAssets.bloomGeometry.getAttribute(
            'aPower',
          ) as THREE.BufferAttribute;
          const bpArr = bPosAttr.array as Float32Array;
          const brArr = bRadAttr.array as Float32Array;
          const bwArr = bPowAttr.array as Float32Array;

          const pathCount = fmriAssets.pathways.length;
          const ptsPerPath = fmriAssets.ptsPerPath;

          for (let ci = 0; ci < cascades.length; ci += 1) {
            const cas = cascades[ci];
            cas.timer += dt;
            const pathway = fmriAssets.pathways[cas.pathIdx % pathCount];
            const tailBase = ci * PULSE_TAIL_SAMPLES;

            let curBloomRad = 0.04;
            let curBloomPow = 0;
            let curPulsePow = 0;

            if (cas.phase === 'wait') {
              for (let s = 0; s < PULSE_TAIL_SAMPLES; s += 1) {
                peArr[tailBase + s] = 0;
              }
              if (cas.timer >= cas.waitDur) {
                cas.phase = 'travel';
                cas.timer = 0;
              }
            } else if (cas.phase === 'travel') {
              const u = Math.min(1, cas.timer / cas.travelDur);
              // Smoothly accelerate then snap into synaptic hub
              const headT = u * u * (3 - 2 * u);
              samplePathway(pathway, ptsPerPath, headT, cas.reverse, cas.pos);
              curPulsePow = Math.sin(u * Math.PI) * 0.45 + 0.55;

              // Populate comet head + tapering luminous synaptic tail along the exact 3D cortical path
              for (let s = 0; s < PULSE_TAIL_SAMPLES; s += 1) {
                const frac = s / (PULSE_TAIL_SAMPLES - 1); // 0 = head, 1 = tail end
                const sampleT = Math.max(0, headT - frac * 0.24);
                samplePathway(pathway, ptsPerPath, sampleT, cas.reverse, tmpSamplePt);
                const k = (tailBase + s) * 3;
                ppArr[k] = tmpSamplePt.x;
                ppArr[k + 1] = tmpSamplePt.y;
                ppArr[k + 2] = tmpSamplePt.z;
                // Fade out tail cleanly if pulse just started
                const vis = headT - frac * 0.24 >= 0 ? 1 : 0;
                peArr[tailBase + s] = Math.pow(1 - frac, 1.85) * vis * postScan;
              }

              // Pre-warm a tiny synaptic spark as pulse arrives at the target hub (u > 0.85)
              if (u > 0.85) {
                const pre = (u - 0.85) / 0.15;
                curBloomRad = 0.04 + 0.04 * pre;
                curBloomPow = pre * 0.35 * postScan;
              }

              if (cas.timer >= cas.travelDur) {
                // Arrival! Snap to exact endpoint and ignite radial fMRI diffusion bloom right here
                samplePathway(pathway, ptsPerPath, 1.0, cas.reverse, cas.pos);
                cas.phase = 'bloom';
                cas.timer = 0;
              }
            } else {
              // Phase: 'bloom' — fMRI ink/glow diffuses radially outward from the exact pulse arrival hub!
              const u = Math.min(1, cas.timer / cas.bloomDur);
              const expand = 1 - Math.pow(1 - Math.min(1, u * 1.35), 2.4);
              curBloomRad = 0.05 + cas.maxRadius * expand;
              // Crisp ignition peak then smooth organic watercolor dissolve
              const env = u < 0.2 ? u / 0.2 : Math.pow(1 - (u - 0.2) / 0.8, 1.45);
              curBloomPow = Math.max(0, env) * postScan;

              // Fade out remaining comet tail rapidly after arrival
              const tailFade = Math.max(0, 1 - u * 4.5);
              for (let s = 0; s < PULSE_TAIL_SAMPLES; s += 1) {
                peArr[tailBase + s] *= tailFade;
              }

              if (cas.timer >= cas.bloomDur) {
                cas.phase = 'wait';
                cas.timer = 0;
                cas.waitDur = 0.25 + Math.random() * 0.7;
                cas.pathIdx = Math.floor(Math.random() * pathCount);
                cas.reverse = Math.random() > 0.5;
                cas.travelDur = 0.8 + Math.random() * 0.5;
                cas.bloomDur = 1.65 + Math.random() * 1.25;
                cas.maxRadius = 0.16 + Math.random() * 0.11;
              }
            }

            blobVec4s[ci].set(cas.pos.x, cas.pos.y, cas.pos.z, curBloomRad);
            blobPowers[ci] = curBloomPow;
            pulseHeadVec4s[ci].set(cas.pos.x, cas.pos.y, cas.pos.z, curPulsePow * postScan);

            bpArr[ci * 3] = cas.pos.x;
            bpArr[ci * 3 + 1] = cas.pos.y;
            bpArr[ci * 3 + 2] = cas.pos.z;
            brArr[ci] = curBloomRad;
            bwArr[ci] = curBloomPow;
          }

          pPosAttr.needsUpdate = true;
          pEngAttr.needsUpdate = true;
          bPosAttr.needsUpdate = true;
          bRadAttr.needsUpdate = true;
          bPowAttr.needsUpdate = true;
        }
      }

      // Reflect fNIRS: scattered yellow nodes emerge -> inward concave arcs connect -> continuous golden pulses
      if (
        mode === 'reflect' &&
        reflectAssets &&
        reflectNodeMat &&
        reflectArcMat &&
        reflectBeadMat
      ) {
        const nowElapsed = clock.elapsedTime;
        if (reflectStartElapsed < 0) {
          reflectStartElapsed = nowElapsed;
        }
        const rTime = Math.max(0, nowElapsed - reflectStartElapsed);
        reflectNodeMat.uniforms.uElapsed.value = rTime;
        reflectArcMat.uniforms.uElapsed.value = rTime;
        reflectBeadMat.uniforms.uElapsed.value = rTime;
      }

      // Knowledge binary brain: green 0/1 digits swarm in from all directions to assemble the brain
      if (mode === 'knowledge' && knowledgeAssets && knowledgeMat) {
        const nowElapsed = clock.elapsedTime;
        if (knowledgeStartElapsed < 0) {
          knowledgeStartElapsed = nowElapsed;
        }
        knowledgeMat.uniforms.uElapsed.value = Math.max(0, nowElapsed - knowledgeStartElapsed);
      }

      // Overview aggregation entrance (聚合式转场): advance GPU vortex convergence timer
      if (mode === 'overview' && !reducedMotion && activePoints) {
        const nowElapsed = clock.elapsedTime;
        if (overviewIntroStart < 0) {
          overviewIntroStart = nowElapsed;
        }
        const introT = Math.min(2.5, Math.max(0, nowElapsed - overviewIntroStart));
        material.uniforms.uIntroElapsed.value = introT;
      }

      renderer.render(scene, camera);
      if (!document.hidden && isInView) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    let isInView = true;
    const resume = () => {
      if (!disposed && !rafId && !document.hidden && isInView) {
        clock.getDelta();
        rafId = window.requestAnimationFrame(tick);
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        resume();
      }
    };
    const io = new IntersectionObserver(([entry]) => {
      isInView = entry.isIntersecting;
      if (isInView) {
        resume();
      } else if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    });
    io.observe(host);
    document.addEventListener('visibilitychange', onVisibilityChange);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      resizeObserver.disconnect();
      host.removeEventListener('pointerdown', onPointerDown);
      host.removeEventListener('pointermove', onPointerMove);
      host.removeEventListener('pointerup', onPointerUp);
      host.removeEventListener('pointercancel', onPointerUp);
      host.removeEventListener('pointerleave', onPointerLeave);
      host.removeEventListener('wheel', onWheel);
      materialRef.current = null;
      megMaterialRef.current = null;
      fmriMaterialsRef.current = null;
      reflectMaterialsRef.current = null;
      knowledgeMaterialRef.current = null;
      activeGeometry?.dispose();
      megGeometry?.dispose();
      fmriAssets?.lineGeometry.dispose();
      fmriAssets?.scanRingsGeometry.dispose();
      fmriAssets?.pulseCometGeometry.dispose();
      fmriAssets?.bloomGeometry.dispose();
      reflectAssets?.nodesGeometry.dispose();
      reflectAssets?.arcsGeometry.dispose();
      reflectAssets?.beadsGeometry.dispose();
      knowledgeAssets?.geometry.dispose();
      material.dispose();
      megMaterial?.dispose();
      fmriBrainMat?.dispose();
      fmriRingMat?.dispose();
      fmriPulseMat?.dispose();
      fmriBloomMat?.dispose();
      reflectNodeMat?.dispose();
      reflectArcMat?.dispose();
      reflectBeadMat?.dispose();
      knowledgeMat?.dispose();
      knowledgeGlyphTex?.dispose();
      disposeWebGLRenderer(renderer);
      renderer.domElement.remove();
    };
  }, [mode]);

  return (
    <div
      ref={hostRef}
      className={
        `humanoid-field ${isDark ? 'humanoid-field--dark' : 'humanoid-field--light'} ${className}`.trim()
      }
      aria-hidden="true"
    >
      <div className="humanoid-field__vignette" />
    </div>
  );
};

export default HumanoidParticleField;
