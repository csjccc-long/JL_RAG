import { fetchGLBBuffer } from '@/utils/glb-cache';
import { disposeThreeObject, disposeWebGLRenderer } from '@/utils/three-dispose';
import { useEffect, useRef } from 'react';
import type * as Three from 'three';

import './home-bee.css';

/* Full-stage 3D sapphire metallic beetle sitting above the hero typography.
   - Idle: rests in the bottom-right corner of the headline, masked by the same
     radial spotlight as the outlined title layer.
   - Hover 3s: lifts out of the spotlight mask and executes a physically
     simulated insect flight sequence:
       1. Takeoff & arc flight toward the "O" flower (always above text).
       2. Inertial coasting overshoot along the incoming velocity vector with
          high-AoA airbrake pitch-up.
       3. Hovering around the flower, looking left and right with head oriented
          roughly toward the bloom.
       4. Turning outward toward the viewer (+Z) and accelerating at the lens.
       5. Banking hard left across the camera at close range so its body wipes
          the lens and transitions cleanly into disappearance. */

const MODEL_URL = '/bee.glb';
const NL = String.fromCharCode(10);

const CAM_Z = 5.0;
const CAM_FOV = 24;
const HOVER_TRIGGER_SEC = 3.0;
const HOVER_HIT_RADIUS_PX = 128;

const TUNE = {
  droop: 0.0,
  inertia: 0.085,
  lagGain: 15.0,
  hingeR: 0.245,
  flapAmpIdle: 0.154,
  flapFreqIdle: 19.0,
  flapAmpEly: 0.024,
  wingVib: 0.0036,
  wingVibFreq: 78.0,
  elyVib: 0.0016,
  ghostLags: [0.85, 1.75, 2.75],
  ghostAlphas: [0.09, 0.05, 0.025],
};

/* Anatomical orthogonal basis of bee.glb in model space (measured from mesh
   wings, head mandibles and abdomen):
     +X = anatomical Right
     +Y = anatomical Dorsal Up
     +Z = anatomical Tail/Back  (therefore -Z points strictly along Head/Forward,
          matching Three.js Matrix4.lookAt(eye, target, up) convention). */
const ANAT_RIGHT_ARR = [-0.8992, 0.3816, -0.2143] as const;
const ANAT_UP_ARR = [0.0493, 0.5748, 0.8168] as const;
const ANAT_BACK_ARR = [0.4349, 0.7239, -0.5356] as const;

const HINGES = `  if (idf < 0.5) { wp = vec3(-0.0293, 0.4151, 0.0771); wk = vec3(0.9709, 0.0000, -0.2393); }
  else if (idf < 1.5) { wp = vec3(-0.1490, 0.3558, 0.0370); wk = vec3(0.3379, 0.0000, -0.9412); }
  else if (idf < 2.5) { wp = vec3(0.0717, 0.3159, 0.0878); wk = vec3(-0.9234, 0.0000, 0.3839); }
  else { wp = vec3(0.1471, 0.2764, 0.1039); wk = vec3(-0.1465, 0.0000, 0.9892); }`;

const WING_VERT_HEAD = [
  'attribute vec3 _wing;',
  'attribute float _wg;',
  'uniform float uTime;',
  'uniform float uWingPhase;',
  'uniform float uFlapAmp;',
  'uniform float uAmp;',
  'uniform float uFreq;',
  'uniform float uEFlapAmp;',
  'uniform float uEAmp;',
  'uniform float uLag;',
  'varying float vWm;',
  'varying float vTw;',
].join(NL);

const WING_VERT_BODY = [
  '#include <begin_vertex>',
  '{',
  '  float wm = clamp(_wing.x, 0.0, 1.0);',
  '  float tw = clamp(_wing.y, 0.0, 1.0);',
  '  vWm = wm;',
  '  vTw = tw;',
  '  if (wm > 0.002) {',
  '    float gw = clamp(_wg, 0.0, 1.0);',
  '    float ampF = mix(uFlapAmp, uEFlapAmp, gw);',
  '    float ampV = mix(uAmp, uEAmp, gw);',
  '    float idf = floor(_wing.z * 255.0 / 80.0 + 0.5);',
  '    vec3 wp; vec3 wk;',
  HINGES,
  '    float ramp = smoothstep(0.02, 0.30, tw);',
  '    float wf = smoothstep(0.25, 0.60, wm);',
  '    float ang = ampF * ramp * wf * sin(uWingPhase - uLag);',
  '    if (abs(ang) > 1e-5) {',
  '      vec3 rel = position - wp;',
  '      float ca = cos(ang), sa = sin(ang);',
  '      vec3 rp = rel * ca + cross(wk, rel) * sa + wk * dot(wk, rel) * (1.0 - ca);',
  '      transformed = wp + rp;',
  '    }',
  '    float bell = smoothstep(0.02, 0.20, tw) * (1.0 - 0.66 * smoothstep(0.55, 1.0, tw));',
  '    float w = wm * bell;',
  '    float ph = position.x * 9.0 + position.z * 7.0;',
  '    float s1 = sin(uTime * uFreq + ph);',
  '    float s2 = sin(uTime * uFreq * 1.61 + ph * 1.7 + 1.1);',
  '    vec3 dir = normalize(vec3(0.14 * sign(position.x + 1e-5), 1.0, 0.08));',
  '    float a = ampV * w;',
  '    transformed += dir * a * (0.72 * s1 + 0.28 * s2);',
  '    transformed += normalize(normal) * a * 0.30 * s2;',
  '  }',
  '}',
].join(NL);

const LIMB_VERT_HEAD = [
  'attribute vec3 _wing;',
  'attribute float _limb;',
  'uniform float uDroopAng;',
  'uniform vec3 uBodyC;',
  'uniform vec3 uAxis;',
  'uniform vec3 uUp;',
  'uniform vec3 uLimbLag;',
  'uniform float uHingeR;',
  'varying float vLimbAcc;',
].join(NL);

const LIMB_VERT_BODY = [
  '#include <begin_vertex>',
  'vLimbAcc = clamp(_limb, 0.0, 1.0);',
  '{',
  '  vec3 vv = position - uBodyC;',
  '  float aa = dot(vv, uAxis);',
  '  vec3 perp = vv - uAxis * aa;',
  '  float rr = length(perp);',
  '  float lw = 1.0 - smoothstep(0.35, 0.85, clamp(_wing.x, 0.0, 1.0));',
  '  if (rr > 0.1000 && rr < 0.3000 && lw > 0.0020) {',
  '    vec3 pu = perp / rr;',
  '    float fy = 1.0 - smoothstep(0.3800, 0.4600, position.y);',
  '    float wd = smoothstep(uHingeR - 0.0075, uHingeR + 0.0075, rr) * lw * fy;',
  '    float wl = smoothstep(uHingeR, uHingeR + 0.0500, rr) * lw * fy;',
  '    vec3 kk = normalize(cross(uUp, pu) + vec3(1e-5));',
  '    vec3 root = uBodyC + uAxis * aa + pu * uHingeR;',
  '    vec3 rel = position - root;',
  '    float ang = -wd * uDroopAng;',
  '    float cs = cos(ang), sn = sin(ang);',
  '    vec3 rot = rel * cs + cross(kk, rel) * sn + kk * dot(kk, rel) * (1.0 - cs);',
  '    transformed = root + rot + uLimbLag * wl;',
  '  }',
  '}',
].join(NL);

type ThreeModule = typeof import('three');

type FlightPhase =
  | 'idle'
  | 'fly_to_flower'
  | 'inertia_glide'
  | 'inspect_flower'
  | 'turn_outward'
  | 'wipe_left_vanish'
  | 'vanished';

type SceneCallbacks = {
  onPhaseChange: (phase: FlightPhase) => void;
  onFadeChange: (opacity: number) => void;
};

function buildScene(THREE: ThreeModule, canvas: HTMLCanvasElement, host: HTMLDivElement, callbacks: SceneCallbacks) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearAlpha(0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.88;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAM_FOV, 1, 0.02, 30);
  camera.position.set(0, 0, CAM_Z);
  camera.lookAt(0, 0, 0);

  /* Compute the exact rest orientation and matching camera-relative lighting
     so the idle beetle renders identically to the original tuned showcase. */
  const oldCamPos = new THREE.Vector3(1.742, 1.515, 3.016);
  const oldCamTarget = new THREE.Vector3(0, 0.33, 0);
  const oldCamMat = new THREE.Matrix4().lookAt(oldCamPos, oldCamTarget, new THREE.Vector3(0, 1, 0));
  const oldCamQuatInv = new THREE.Quaternion().setFromRotationMatrix(oldCamMat).invert();

  const anatRight = new THREE.Vector3(...ANAT_RIGHT_ARR).normalize();
  const anatUp = new THREE.Vector3(...ANAT_UP_ARR).normalize();
  const anatBack = new THREE.Vector3(...ANAT_BACK_ARR).normalize();
  const anatBasis = new THREE.Matrix4().makeBasis(anatRight, anatUp, anatBack);
  const alignQuat = new THREE.Quaternion().setFromRotationMatrix(anatBasis).invert();
  const restQuat = oldCamQuatInv.clone().multiply(alignQuat.clone().invert());

  const placeLight = (dir: Three.Vector3) => dir.clone().applyQuaternion(oldCamQuatInv).multiplyScalar(3.0);

  const key = new THREE.DirectionalLight(0xf5faff, 0.92);
  key.position.copy(placeLight(new THREE.Vector3(1.2, 2.2, 1.6)));
  const rim = new THREE.DirectionalLight(0x88ccff, 0.85);
  rim.position.copy(placeLight(new THREE.Vector3(-1.6, 1.1, -1.2)));
  const fill = new THREE.DirectionalLight(0x3a90ff, 0.28);
  fill.position.copy(placeLight(new THREE.Vector3(0.3, -1.2, 1.0)));
  scene.add(key, rim, fill, new THREE.HemisphereLight(0x9ed0ff, 0x030816, 0.24));

  const uni = {
    uTime: { value: 0.6 },
    uWingPhase: { value: 0.6 * TUNE.flapFreqIdle },
    uFlapAmp: { value: TUNE.flapAmpIdle },
    uAmp: { value: TUNE.wingVib },
    uFreq: { value: TUNE.wingVibFreq },
    uEFlapAmp: { value: TUNE.flapAmpEly },
    uEAmp: { value: TUNE.elyVib },
    uDroopAng: { value: TUNE.droop },
    uLimbLag: { value: new THREE.Vector3() },
    uSelfLitBody: { value: 0.34 },
    uSelfLitWing: { value: 0.36 },
    uColorGammaBody: { value: 1.24 },
    uColorGammaWing: { value: 1.16 },
    uHingeR: { value: TUNE.hingeR },
    uBodyC: { value: new THREE.Vector3(-0.036, 0.351, 0.047) },
    uAxis: { value: new THREE.Vector3(-0.93, 0.0, -0.36).normalize() },
    uUp: { value: new THREE.Vector3(0, 1, 0) },
  };

  const wingMat = (
    mat: Three.Material,
    lag: { value: number },
    ghost: boolean,
    selfLit = uni.uSelfLitWing,
    colorGamma = uni.uColorGammaWing,
  ) => {
    const m = mat as Three.MeshPhysicalMaterial;
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uni.uTime;
      shader.uniforms.uWingPhase = uni.uWingPhase;
      shader.uniforms.uFlapAmp = uni.uFlapAmp;
      shader.uniforms.uAmp = uni.uAmp;
      shader.uniforms.uFreq = uni.uFreq;
      shader.uniforms.uEFlapAmp = uni.uEFlapAmp;
      shader.uniforms.uEAmp = uni.uEAmp;
      shader.uniforms.uLag = lag;
      shader.uniforms.uSelfLit = selfLit;
      shader.uniforms.uColorGamma = colorGamma;
      shader.vertexShader =
        WING_VERT_HEAD + NL + shader.vertexShader.replace('#include <begin_vertex>', WING_VERT_BODY);
      if (ghost) {
        shader.fragmentShader =
          ['varying float vWm;', 'varying float vTw;', ''].join(NL) +
          shader.fragmentShader
            .replace(
              '#include <clipping_planes_fragment>',
              ['#include <clipping_planes_fragment>', '  if (vWm < 0.45 || vTw < 0.06) discard;'].join(NL),
            )
            .replace(
              '#include <dithering_fragment>',
              ['#include <dithering_fragment>', '  gl_FragColor.a *= smoothstep(0.06, 0.55, vTw);'].join(NL),
            );
      } else {
        shader.fragmentShader =
          ['uniform float uSelfLit;', 'uniform float uColorGamma;', ''].join(NL) +
          shader.fragmentShader
            .replace(
              '#include <color_fragment>',
              [
                '#include <color_fragment>',
                '  diffuseColor.rgb = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(uColorGamma));',
              ].join(NL),
            )
            .replace(
              '#include <emissivemap_fragment>',
              ['#include <emissivemap_fragment>', '  totalEmissiveRadiance += diffuseColor.rgb * uSelfLit;'].join(NL),
            );
      }
    };
    m.customProgramCacheKey = () =>
      ghost ? 'bee-wing-ghost-v4' : selfLit === uni.uSelfLitBody ? 'bee-elytra-v4' : 'bee-wing-v4';
    m.needsUpdate = true;
    return m;
  };

  const limbMat = (mat: Three.Material) => {
    const m = mat as Three.MeshPhysicalMaterial;
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uDroopAng = uni.uDroopAng;
      shader.uniforms.uLimbLag = uni.uLimbLag;
      shader.uniforms.uSelfLit = uni.uSelfLitBody;
      shader.uniforms.uColorGamma = uni.uColorGammaBody;
      shader.uniforms.uHingeR = uni.uHingeR;
      shader.uniforms.uBodyC = uni.uBodyC;
      shader.uniforms.uAxis = uni.uAxis;
      shader.uniforms.uUp = uni.uUp;
      shader.vertexShader = LIMB_VERT_HEAD + NL + shader.vertexShader.replace('#include <begin_vertex>', LIMB_VERT_BODY);
      shader.fragmentShader =
        ['uniform float uSelfLit;', 'uniform float uColorGamma;', ''].join(NL) +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            [
              '#include <color_fragment>',
              '  diffuseColor.rgb = pow(max(diffuseColor.rgb, vec3(0.0)), vec3(uColorGamma));',
            ].join(NL),
          )
          .replace(
            '#include <emissivemap_fragment>',
            ['#include <emissivemap_fragment>', '  totalEmissiveRadiance += diffuseColor.rgb * uSelfLit;'].join(NL),
          );
    };
    m.customProgramCacheKey = () => 'bee-limb-v4';
    m.needsUpdate = true;
    return m;
  };

  const ghostMats: Three.MeshPhysicalMaterial[] = [];

  const prepare = (root: Three.Object3D) => {
    const meshes: Three.Mesh[] = [];
    root.traverse((obj) => {
      const m = obj as Three.Mesh;
      if (m.isMesh && m.geometry?.index) meshes.push(m);
    });
    const mesh = meshes.sort((a, b) => (b.geometry.index?.count ?? 0) - (a.geometry.index?.count ?? 0))[0];
    if (!mesh) return;
    meshes.slice(1).forEach((o) => o.parent?.remove(o));
    const geo = mesh.geometry as Three.BufferGeometry;
    const wingAttr = geo.attributes._wing as Three.BufferAttribute;
    const index = geo.index;
    if (!index) return;

    const n = wingAttr.count;
    const wingW = new Float32Array(n);
    const wingGrp = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const w = wingAttr.getX(i);
      const id = Math.floor((wingAttr.getZ(i) * 255) / 80 + 0.5);
      wingW[i] = w;
      wingGrp[i] = w > 0.5 && id === 2 ? 1 : 0;
    }
    geo.setAttribute('_wg', new THREE.BufferAttribute(wingGrp, 1));

    const src = index.array as ArrayLike<number>;
    const bodyIdx: number[] = [];
    const wingIdx: number[] = [];
    const elyIdx: number[] = [];
    for (let i = 0; i < src.length; i += 3) {
      const a = src[i];
      const b = src[i + 1];
      const c = src[i + 2];
      const mx = Math.max(wingW[a], wingW[b], wingW[c]);
      if (mx < 0.35) {
        bodyIdx.push(a, b, c);
        continue;
      }
      const g = wingW[a] >= mx ? wingGrp[a] : wingW[b] >= mx ? wingGrp[b] : wingGrp[c];
      (g > 0.5 ? elyIdx : wingIdx).push(a, b, c);
    }

    const baseMat = mesh.material as Three.MeshPhysicalMaterial;
    baseMat.envMapIntensity = 0.45;
    baseMat.metalness = 0.18;
    baseMat.roughness = 0.24;
    baseMat.clearcoat = 0.65;
    baseMat.clearcoatRoughness = 0.14;
    limbMat(baseMat);
    mesh.geometry.setIndex(bodyIdx);

    const subset = (ids: number[]) => {
      const g = new THREE.BufferGeometry();
      for (const name of Object.keys(geo.attributes)) g.setAttribute(name, geo.attributes[name]);
      g.setIndex(ids);
      return g;
    };

    if (wingIdx.length) {
      const wm = baseMat.clone();
      wm.transparent = true;
      wm.depthWrite = false;
      wm.side = THREE.DoubleSide;
      wm.opacity = 0.88;
      wm.envMapIntensity = 0.30;
      wm.metalness = 0.02;
      wm.roughness = 0.28;
      wm.clearcoat = 0.22;
      wm.clearcoatRoughness = 0.25;
      wm.emissive.setRGB(0.0, 0.0, 0.0);
      wm.emissiveIntensity = 1.0;
      wingMat(wm, { value: 0 }, false, uni.uSelfLitWing, uni.uColorGammaWing);
      const wings = new THREE.Mesh(subset(wingIdx), wm);
      wings.frustumCulled = false;
      wings.renderOrder = 2;
      mesh.add(wings);
    }

    if (elyIdx.length) {
      const em = wingMat(baseMat.clone(), { value: 0 }, false, uni.uSelfLitBody, uni.uColorGammaBody);
      const ely = new THREE.Mesh(subset(elyIdx), em);
      ely.frustumCulled = false;
      ely.renderOrder = 1;
      mesh.add(ely);
    }

    const ghostIdx: number[] = [];
    for (let i = 0; i < src.length; i += 3) {
      const a = src[i];
      const b = src[i + 1];
      const c = src[i + 2];
      if (wingW[a] > 0.35 && wingW[b] > 0.35 && wingW[c] > 0.35) ghostIdx.push(a, b, c);
    }
    if (ghostIdx.length >= 3) {
      const gg = subset(ghostIdx);
      TUNE.ghostLags.forEach((lag, i) => {
        const gm = baseMat.clone();
        gm.transparent = true;
        gm.depthWrite = false;
        gm.side = THREE.DoubleSide;
        gm.opacity = TUNE.ghostAlphas[i];
        gm.emissive.setRGB(0.08, 0.24, 0.52);
        gm.emissiveIntensity = 0.55;
        wingMat(gm, { value: lag }, true);
        const layer = new THREE.Mesh(gg, gm);
        layer.frustumCulled = false;
        layer.renderOrder = 3;
        mesh.add(layer);
        ghostMats.push(gm);
      });
    }
  };

  /* Scene hierarchy:
       flightGroup (world position, orientation & responsive scale)
         └─ alignGroup (fixed anatomical alignment so -Z = head, +Y = dorsal)
              └─ innerPivot (offsets mesh center to origin)
                   └─ gltf.scene */
  const flightGroup = new THREE.Group();
  const alignGroup = new THREE.Group();
  alignGroup.quaternion.copy(alignQuat);
  flightGroup.add(alignGroup);
  scene.add(flightGroup);

  let viewW = 1440;
  let viewH = 900;
  let baseScale = 0.72;
  const restWorld = new THREE.Vector3(1.15, -0.35, 0);
  const flowerWorld = new THREE.Vector3(-0.45, 0.08, 0.52);
  let restScreenX = 1260;
  let restScreenY = 615;

  const worldAtScreen = (sx: number, sy: number, z: number, out: Three.Vector3) => {
    const dist = Math.max(0.05, camera.position.z - z);
    const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * dist;
    const halfW = halfH * camera.aspect;
    const nx = (sx / Math.max(1, viewW)) * 2 - 1;
    const ny = 1 - (sy / Math.max(1, viewH)) * 2;
    return out.set(nx * halfW, ny * halfH, z);
  };

  const screenOfWorld = (p: Three.Vector3) => {
    const projected = p.clone().project(camera);
    return {
      x: (projected.x * 0.5 + 0.5) * viewW,
      y: (-projected.y * 0.5 + 0.5) * viewH,
    };
  };

  const measureAnchors = () => {
    const hostRect = host.getBoundingClientRect();
    viewW = Math.max(1, hostRect.width);
    viewH = Math.max(1, hostRect.height);

    const oldBox = Math.min(450, Math.max(300, viewW * 0.3));
    const worldHAtZero = 2 * CAM_Z * Math.tan(THREE.MathUtils.degToRad(CAM_FOV * 0.5));
    /* Old 22 deg camera at distance ~3.679m gave world height 1.430m inside oldBox. */
    baseScale = (oldBox / viewH) * (worldHAtZero / 1.43);

    const nameEl = document.querySelector('.home-hero__name') as HTMLElement | null;
    if (nameEl) {
      const nr = nameEl.getBoundingClientRect();
      restScreenX = nr.right - hostRect.left + oldBox * 0.093;
      restScreenY = nr.bottom - hostRect.top + oldBox * 0.16;
    } else {
      restScreenX = viewW * 0.87;
      restScreenY = viewH * 0.68;
    }
    worldAtScreen(restScreenX, restScreenY, 0.0, restWorld);

    const flowerEl = document.querySelector('.home-hero__letter--o') as HTMLElement | null;
    if (flowerEl) {
      const fr = flowerEl.getBoundingClientRect();
      const fx = fr.left + fr.width * 0.5 - hostRect.left;
      const fy = fr.top + fr.height * 0.5 - hostRect.top;
      /* Keep z = 0.52 so the flying beetle always clears the text & bloom plane. */
      worldAtScreen(fx, fy, 0.52, flowerWorld);
    } else {
      worldAtScreen(viewW * 0.36, viewH * 0.45, 0.52, flowerWorld);
    }
  };

  /* Idle gentle hover loop (same character as before, scaled to world space). */
  const IDLE_FLY = {
    w0: 0.62,
    A: 0.92,
    w1: 0.78,
    ampX: 0.036,
    ampY: 0.020,
    ampZ: 0.028,
  };
  const Y0 = Math.sin(0.7);
  const idleOffsetAt = (time: number, out: Three.Vector3) => {
    const u = IDLE_FLY.w0 * (time + (IDLE_FLY.A / IDLE_FLY.w1) * Math.sin(IDLE_FLY.w1 * time));
    out.set(
      Math.sin(u) * IDLE_FLY.ampX,
      (Math.sin(u * 2 + 0.7) - Y0) * IDLE_FLY.ampY,
      (Math.cos(u * 1.3) - 1) * IDLE_FLY.ampZ,
    );
  };

  /* 6-DoF insect flight physics state */
  let alive = true;
  let phase: FlightPhase = 'idle';
  let phaseT = 0;
  let totalFlightT = 0;
  let t = 0.6;
  let idleT = 0;
  let wingPhase = 0.6 * TUNE.flapFreqIdle;
  let curFlapFreq = TUNE.flapFreqIdle;
  let curFlapAmp = TUNE.flapAmpIdle;
  let hoverAlert = 0; /* 0..1 as pointer lingers 1s..3s */
  let lastFade = 1;

  const pos = new THREE.Vector3();
  const vel = new THREE.Vector3();
  const acc = new THREE.Vector3();
  const quat = restQuat.clone();

  /* Phase-specific anchors */
  const takeoffOrigin = new THREE.Vector3();
  const glideDir = new THREE.Vector3(-1, 0.3, 0).normalize();
  const glideBrakeTarget = new THREE.Vector3();
  const outwardTarget = new THREE.Vector3();
  const wipeStart = new THREE.Vector3();

  /* Reusable scratch math objects (zero per-frame GC churn) */
  const clock = new THREE.Clock();
  const fp0 = new THREE.Vector3();
  const fp1 = new THREE.Vector3();
  const fp2 = new THREE.Vector3();
  const targetPos = new THREE.Vector3();
  const desiredForce = new THREE.Vector3();
  const dragForce = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const dorsalUp = new THREE.Vector3();
  const lookMat = new THREE.Matrix4();
  const targetQuat = new THREE.Quaternion();
  const bankQuat = new THREE.Quaternion();
  const pitchQuat = new THREE.Quaternion();
  const totalModelQuat = new THREE.Quaternion();
  const invTotalQuat = new THREE.Quaternion();
  const accLocal = new THREE.Vector3();
  const upLocal = new THREE.Vector3();
  const lag = new THREE.Vector3();
  const lagV = new THREE.Vector3();
  const rightVec = new THREE.Vector3();
  const fwdVec = new THREE.Vector3();
  const tmpV = new THREE.Vector3();

  const setPhase = (next: FlightPhase) => {
    if (phase === next) return;
    phase = next;
    phaseT = 0;
    callbacks.onPhaseChange(next);
  };

  const setFade = (op: number) => {
    const clamped = THREE.MathUtils.clamp(op, 0, 1);
    if (Math.abs(clamped - lastFade) > 0.004) {
      lastFade = clamped;
      callbacks.onFadeChange(clamped);
    }
  };

  const triggerFlight = () => {
    if (phase !== 'idle') return;
    measureAnchors();
    takeoffOrigin.copy(pos);
    vel.set(0, -0.06, 0.14); /* physiological micro-dip & forward push at liftoff */
    acc.set(0, 0, 0);
    totalFlightT = 0;
    setFade(1);
    setPhase('fly_to_flower');
  };

  const resetToIdle = () => {
    measureAnchors();
    phase = 'idle';
    phaseT = 0;
    totalFlightT = 0;
    idleT = 0;
    hoverAlert = 0;
    pos.copy(restWorld);
    vel.set(0, 0, 0);
    acc.set(0, 0, 0);
    quat.copy(restQuat);
    lag.set(0, 0, 0);
    lagV.set(0, 0, 0);
    curFlapFreq = TUNE.flapFreqIdle;
    curFlapAmp = TUNE.flapAmpIdle;
    setFade(1);
    callbacks.onPhaseChange('idle');
    flightGroup.position.copy(pos);
    flightGroup.quaternion.copy(quat);
    flightGroup.scale.setScalar(baseScale);
  };

  const driveLag = (dt: number) => {
    totalModelQuat.copy(flightGroup.quaternion).multiply(alignQuat);
    invTotalQuat.copy(totalModelQuat).invert();
    accLocal.copy(acc).applyQuaternion(invTotalQuat);
    const K = 78.0;
    const C = 6.2;
    const S = TUNE.lagGain * TUNE.inertia;
    const sub = 2;
    const h = dt / sub;
    for (let s = 0; s < sub; s++) {
      lagV.x += (-K * lag.x - C * lagV.x - accLocal.x * S) * h;
      lagV.y += (-K * lag.y - C * lagV.y - accLocal.y * S) * h;
      lagV.z += (-K * lag.z - C * lagV.z - accLocal.z * S) * h;
      lag.addScaledVector(lagV, h);
    }
    if (lag.length() > 0.022) lag.setLength(0.022);
    uni.uLimbLag.value.copy(lag);

    upLocal.set(0, 1, 0).applyQuaternion(invTotalQuat);
    uni.uUp.value.copy(upLocal);
  };

  /* Compute target quaternion so head (-Z) looks toward `lookAtPt`, dorsal (+Y)
     leans toward `upHint`, with optional physiological roll (bank) & pitch (flare). */
  const aimBody = (
    fromPt: Three.Vector3,
    lookAtPt: Three.Vector3,
    upHint: Three.Vector3,
    rollRad: number,
    pitchRad: number,
    outQuat: Three.Quaternion,
  ) => {
    tmpV.subVectors(lookAtPt, fromPt);
    if (tmpV.lengthSq() < 1e-6) {
      outQuat.copy(quat);
      return;
    }
    lookMat.lookAt(fromPt, lookAtPt, upHint);
    outQuat.setFromRotationMatrix(lookMat);
    if (Math.abs(pitchRad) > 1e-4) {
      pitchQuat.setFromAxisAngle(tmpV.set(1, 0, 0), pitchRad);
      outQuat.multiply(pitchQuat);
    }
    if (Math.abs(rollRad) > 1e-4) {
      bankQuat.setFromAxisAngle(tmpV.set(0, 0, 1), rollRad);
      outQuat.multiply(bankQuat);
    }
  };

  /* Semi-implicit Euler 6-DoF physics step for airborne phases */
  const stepFlightPhysics = (dt: number) => {
    phaseT += dt;
    totalFlightT += dt;

    /* Physiological wingbeat micro-turbulence (subtle buoyant bobbing) */
    const bobX = Math.sin(totalFlightT * 5.7 + 0.4) * 0.08;
    const bobY = Math.sin(totalFlightT * 11.4) * 0.14 + Math.cos(totalFlightT * 4.1) * 0.07;
    const bobZ = Math.cos(totalFlightT * 6.3) * 0.05;

    let kp = 16.0;
    let kd = 5.2;
    let maxThrust = 14.0;
    let linDrag = 1.1;
    let quadDrag = 0.25;
    let angStiff = 8.5;
    let targetFreq = 31.0;
    let targetAmp = 0.24;
    let ghostBoost = 1.25;
    let extraRoll = 0;
    let extraPitch = 0;

    if (phase === 'fly_to_flower') {
      /* Phase 1: Physiological takeoff dip (0..0.22s) then energetic arc cruise
         toward the "O" flower, staying well above the text plane (z ~ 0.55). */
      const u = THREE.MathUtils.clamp(phaseT / 1.22, 0, 1);
      const liftArc = Math.sin(u * Math.PI) * 0.26;
      const depthArc = Math.sin(u * Math.PI) * 0.34;
      const takeoffDip = phaseT < 0.22 ? -Math.sin((phaseT / 0.22) * Math.PI) * 0.08 : 0;

      targetPos.lerpVectors(takeoffOrigin, flowerWorld, Math.min(1, u * 1.06));
      targetPos.y += liftArc + takeoffDip;
      targetPos.z = THREE.MathUtils.lerp(0.05, flowerWorld.z, u) + depthArc;

      kp = phaseT < 0.22 ? 12.0 : 21.0;
      kd = 3.2; /* low damping so insect arrives at flower with genuine momentum */
      maxThrust = 16.5;
      linDrag = 0.55;
      quadDrag = 0.16;
      angStiff = 7.2;
      targetFreq = 36.0;
      targetAmp = 0.285;
      ghostBoost = 1.65;

      /* Aim head strictly along velocity once moving, blended smoothly from rest */
      const speed = vel.length();
      if (speed > 0.18) {
        lookTarget.copy(pos).addScaledVector(vel, 0.8);
      } else {
        lookTarget.copy(flowerWorld);
      }
      dorsalUp.set(0.12, 0.62, 0.78).normalize();

      /* Coordinated bank into turn + slight nose-down sprint pitch */
      fwdVec.subVectors(lookTarget, pos).normalize();
      rightVec.crossVectors(fwdVec, dorsalUp).normalize();
      const latAcc = acc.dot(rightVec);
      extraRoll = THREE.MathUtils.clamp(-latAcc * 0.085, -0.48, 0.48);
      extraPitch = THREE.MathUtils.clamp(-speed * 0.08, -0.22, 0.12);

      const distToFlower = pos.distanceTo(flowerWorld);
      if ((phaseT > 0.55 && distToFlower < 0.22) || phaseT >= 1.28) {
        /* Capture incoming flight momentum for authentic inertial overshoot */
        if (vel.lengthSq() > 0.04) {
          glideDir.copy(vel).normalize();
        } else {
          glideDir.subVectors(flowerWorld, takeoffOrigin).normalize();
        }
        /* Ensure noticeable momentum along original incoming vector */
        const entrySpeed = Math.max(vel.length(), 1.55);
        vel.copy(glideDir).multiplyScalar(entrySpeed);
        /* Target overshoot point ~0.42m beyond the flower along incoming direction */
        glideBrakeTarget.copy(pos).addScaledVector(glideDir, 0.42);
        glideBrakeTarget.z = THREE.MathUtils.clamp(glideBrakeTarget.z, 0.44, 0.78);
        setPhase('inertia_glide');
      }
    } else if (phase === 'inertia_glide') {
      /* Phase 2: Pure inertial coasting past the flower along original direction,
         followed by high-AoA airbrake pitch-up flare to bleed off speed. */
      const glideU = THREE.MathUtils.clamp(phaseT / 0.92, 0, 1);
      targetPos.copy(glideBrakeTarget);

      /* First 0.38s: almost zero pull — pure momentum + air drag so it visibly
         glides past the flower; then progressive reverse airbraking thrust. */
      kp = glideU < 0.38 ? 0.6 : THREE.MathUtils.lerp(1.5, 9.5, (glideU - 0.38) / 0.62);
      kd = THREE.MathUtils.lerp(1.6, 5.8, glideU);
      maxThrust = 13.0;
      linDrag = 1.35;
      quadDrag = 0.55;
      angStiff = 8.0;
      /* Rapid wingbeat burst during aerodynamic braking */
      targetFreq = 38.0 - glideU * 8.0;
      targetAmp = 0.31 - glideU * 0.07;
      ghostBoost = 1.5;

      /* Continue looking forward during initial glide, then start curling gaze back toward flower */
      const lookBackBlend = THREE.MathUtils.smoothstep(glideU, 0.52, 1.0);
      tmpV.copy(pos).addScaledVector(glideDir, 0.85);
      lookTarget.lerpVectors(tmpV, flowerWorld, lookBackBlend);
      dorsalUp.set(0.08, 0.58, 0.81).normalize();

      /* Distinct high-AoA flare (nose-up airbrake) peaking mid-glide */
      const flare = Math.sin(glideU * Math.PI);
      extraPitch = flare * 0.46;
      extraRoll = -flare * 0.14;

      if (phaseT >= 0.92) {
        setPhase('inspect_flower');
      }
    } else if (phase === 'inspect_flower') {
      /* Phase 3: Hover gracefully around the "O" flower, peering left and right
         with head oriented roughly toward the bloom. */
      const u = THREE.MathUtils.clamp(phaseT / 2.85, 0, 1);

      /* Smooth wandering orbit in front-perimeter of the flower (never hides the whole bloom) */
      let ox = 0;
      let oy = 0;
      let oz = 0.14;
      let peekYawOffset = 0;
      let headTiltRoll = 0;

      if (u < 0.34) {
        /* Glide back to lower-left of flower and inspect left petals */
        const k = THREE.MathUtils.smoothstep(u, 0, 0.34);
        ox = THREE.MathUtils.lerp(-0.34, -0.25, k);
        oy = THREE.MathUtils.lerp(0.14, -0.14, k);
        oz = 0.14 + Math.sin(k * Math.PI) * 0.06;
        peekYawOffset = -0.14 * Math.sin(k * Math.PI); /* look left */
        headTiltRoll = 0.18 * Math.sin(k * Math.PI);
      } else if (u < 0.72) {
        /* Arc underneath toward lower-right of flower and inspect right petals */
        const k = THREE.MathUtils.smoothstep(u, 0.34, 0.72);
        ox = THREE.MathUtils.lerp(-0.25, 0.27, k);
        oy = -0.16 - Math.sin(k * Math.PI) * 0.08;
        oz = 0.16 + Math.sin(k * Math.PI) * 0.08;
        peekYawOffset = 0.16 * Math.sin(k * Math.PI); /* look right */
        headTiltRoll = -0.22 * Math.sin(k * Math.PI);
      } else {
        /* Peek back slightly left-center toward the heart of the bloom before departing */
        const k = THREE.MathUtils.smoothstep(u, 0.72, 1.0);
        ox = THREE.MathUtils.lerp(0.27, 0.08, k);
        oy = THREE.MathUtils.lerp(-0.16, -0.05, k);
        oz = THREE.MathUtils.lerp(0.16, 0.24, k);
        peekYawOffset = -0.11 * Math.sin(k * Math.PI);
        headTiltRoll = 0.14 * Math.sin(k * Math.PI);
      }

      targetPos.set(flowerWorld.x + ox, flowerWorld.y + oy, flowerWorld.z + oz);

      kp = 13.5;
      kd = 5.6;
      maxThrust = 9.5;
      linDrag = 1.5;
      quadDrag = 0.3;
      angStiff = 7.0;
      targetFreq = 26.5 + Math.sin(phaseT * 4.5) * 1.8;
      targetAmp = 0.215;
      ghostBoost = 1.0;

      /* Head aims roughly at the flower center, with lively left-right peeking offsets */
      lookTarget.set(
        flowerWorld.x + peekYawOffset,
        flowerWorld.y + Math.sin(phaseT * 3.1) * 0.045,
        flowerWorld.z - 0.10,
      );
      /* Beetle hovering posture: dorsal back angled slightly upward & toward viewer */
      dorsalUp.set(0.0, 0.52, 0.85).normalize();
      extraRoll = headTiltRoll + Math.sin(phaseT * 2.8) * 0.06;
      extraPitch = 0.14 + Math.sin(phaseT * 3.4) * 0.05;

      if (phaseT >= 2.85) {
        /* Set outward rush target: near camera (+Z) and slightly right (+X)
           to set up the dramatic leftward lens-wipe pass. */
        outwardTarget.set(0.48, -0.03, CAM_Z - 0.54);
        setPhase('turn_outward');
      }
    } else if (phase === 'turn_outward') {
      /* Phase 4: Turn outward toward the screen (+Z) and accelerate toward the lens */
      const u = THREE.MathUtils.clamp(phaseT / 1.05, 0, 1);
      const ease = u * u * (3 - 2 * u);
      targetPos.lerpVectors(flowerWorld, outwardTarget, ease);
      targetPos.x += Math.sin(u * Math.PI) * 0.28;
      targetPos.y += Math.sin(u * Math.PI) * 0.14;

      kp = 18.0 + ease * 10.0;
      kd = 4.2;
      maxThrust = 24.0;
      linDrag = 0.65;
      quadDrag = 0.15;
      angStiff = 8.5;
      targetFreq = 35.0;
      targetAmp = 0.28;
      ghostBoost = 1.55;

      /* Turn head toward camera-outward trajectory */
      lookTarget.copy(pos).addScaledVector(vel.lengthSq() > 0.08 ? vel : tmpV.subVectors(outwardTarget, pos), 1.0);
      dorsalUp.set(0.0, 0.92, 0.39).normalize();

      fwdVec.subVectors(lookTarget, pos).normalize();
      rightVec.crossVectors(fwdVec, dorsalUp).normalize();
      extraRoll = THREE.MathUtils.clamp(-acc.dot(rightVec) * 0.06, -0.52, 0.52);
      extraPitch = -0.10;

      if (phaseT >= 1.05 || pos.z >= CAM_Z - 0.72) {
        wipeStart.copy(pos);
        setPhase('wipe_left_vanish');
      }
    } else if (phase === 'wipe_left_vanish') {
      /* Phase 5: Hard bank left (-X) right across the camera lens (z ~ 4.72)
         so the insect's sapphire body fills & occludes the viewport, then exits
         left and fades out cleanly. */
      const u = THREE.MathUtils.clamp(phaseT / 1.08, 0, 1);
      const ease = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;

      /* Sweep from right-in-front-of-lens -> dead-center touching lens -> far left exit */
      const sweepX = THREE.MathUtils.lerp(Math.max(wipeStart.x, 0.36), -1.75, ease);
      const sweepY = THREE.MathUtils.lerp(wipeStart.y, -0.05, Math.min(1, u * 1.8));
      /* Closest to camera right as it crosses x = 0 so its body completely blankets the lens */
      const closePulse = Math.sin(THREE.MathUtils.clamp(u / 0.72, 0, 1) * Math.PI);
      const sweepZ = THREE.MathUtils.lerp(wipeStart.z, CAM_Z - 0.32, Math.min(1, u * 1.6)) + closePulse * 0.14;

      targetPos.set(sweepX, sweepY, Math.min(sweepZ, CAM_Z - 0.18));

      kp = 38.0;
      kd = 6.2;
      maxThrust = 45.0;
      linDrag = 0.5;
      quadDrag = 0.1;
      angStiff = 12.0;
      targetFreq = 40.0;
      targetAmp = 0.30;
      ghostBoost = 1.9;

      /* Head points left (-X), dorsal shell presented toward camera (+Z) to maximize body occlusion */
      lookTarget.set(pos.x - 1.2, pos.y - 0.05, pos.z - 0.08);
      dorsalUp.set(0.0, 0.25, 0.97).normalize();
      extraRoll = -0.18;
      extraPitch = 0.05;

      /* Smooth disappearance fade starting right after body wipes across lens center */
      if (u > 0.62) {
        const fadeOut = 1 - THREE.MathUtils.smoothstep(u, 0.62, 0.98);
        setFade(fadeOut);
      }

      if (phaseT >= 1.08) {
        setFade(0);
        setPhase('vanished');
      }
    }

    /* Integrate linear dynamics in 3 substeps for stability */
    const sub = 3;
    const h = dt / sub;
    for (let s = 0; s < sub; s++) {
      desiredForce
        .subVectors(targetPos, pos)
        .multiplyScalar(kp)
        .addScaledVector(vel, -kd);
      if (desiredForce.length() > maxThrust) {
        desiredForce.setLength(maxThrust);
      }
      const spd = vel.length();
      dragForce.copy(vel).multiplyScalar(-(linDrag + quadDrag * spd));

      acc.copy(desiredForce).add(dragForce);
      acc.x += bobX;
      acc.y += bobY;
      acc.z += bobZ;

      vel.addScaledVector(acc, h);
      pos.addScaledVector(vel, h);
    }

    /* Integrate orientation with rotational inertia damping */
    aimBody(pos, lookTarget, dorsalUp, extraRoll, extraPitch, targetQuat);
    const rotAlpha = 1 - Math.exp(-angStiff * dt);
    quat.slerp(targetQuat, rotAlpha);

    /* Physiological wingbeat frequency/amplitude response to thrust & flight phase */
    const thrustLoad = THREE.MathUtils.clamp(acc.length() / 12.0, 0, 1);
    const desiredFreq = targetFreq + thrustLoad * 4.5;
    const desiredAmp = targetAmp + thrustLoad * 0.04;
    const wingLerp = 1 - Math.exp(-7.0 * dt);
    curFlapFreq += (desiredFreq - curFlapFreq) * wingLerp;
    curFlapAmp += (desiredAmp - curFlapAmp) * wingLerp;
    uni.uFlapAmp.value = curFlapAmp;
    wingPhase += curFlapFreq * dt;
    uni.uWingPhase.value = wingPhase;

    ghostMats.forEach((gm, i) => {
      gm.opacity = TUNE.ghostAlphas[i] * ghostBoost;
    });

    flightGroup.position.copy(pos);
    flightGroup.quaternion.copy(quat);
    flightGroup.scale.setScalar(baseScale);
  };

  const stepIdle = (dt: number) => {
    idleT += dt;
    const hh = 0.008;
    idleOffsetAt(idleT - hh, fp0);
    idleOffsetAt(idleT, fp1);
    idleOffsetAt(idleT + hh, fp2);
    acc.copy(fp2).add(fp0).addScaledVector(fp1, -2).multiplyScalar(1 / (hh * hh));

    /* Subtle physiological alertness quiver as hover approaches 3s */
    const alertTremor = hoverAlert * 0.005 * Math.sin(t * 28.0);
    pos.copy(restWorld).add(fp1);
    pos.y += hoverAlert * 0.012 + alertTremor;

    const idleFreq = TUNE.flapFreqIdle + hoverAlert * 9.0;
    const idleAmp = TUNE.flapAmpIdle + hoverAlert * 0.055;
    curFlapFreq += (idleFreq - curFlapFreq) * Math.min(1, dt * 6);
    curFlapAmp += (idleAmp - curFlapAmp) * Math.min(1, dt * 6);
    uni.uFlapAmp.value = curFlapAmp;
    wingPhase += curFlapFreq * dt;
    uni.uWingPhase.value = wingPhase;

    ghostMats.forEach((gm, i) => {
      gm.opacity = TUNE.ghostAlphas[i] * (1 + hoverAlert * 0.35);
    });

    /* Subtle idle banking */
    const bankQ = bankQuat.setFromAxisAngle(tmpV.set(0, 0, 1), THREE.MathUtils.clamp(-acc.x * 0.35, -0.14, 0.14));
    const pitchQ = pitchQuat.setFromAxisAngle(
      tmpV.set(1, 0, 0),
      THREE.MathUtils.clamp(acc.y * 0.25 + hoverAlert * 0.08, -0.14, 0.18),
    );
    quat.copy(restQuat).multiply(bankQ).multiply(pitchQ);

    flightGroup.position.copy(pos);
    flightGroup.quaternion.copy(quat);
    flightGroup.scale.setScalar(baseScale);
  };

  const stepOne = (dt: number) => {
    t += dt;
    uni.uTime.value = t;
    if (phase === 'idle') {
      stepIdle(dt);
    } else if (phase !== 'vanished') {
      stepFlightPhysics(dt);
    }
    driveLag(dt);
  };

  return {
    renderer,
    scene,
    camera,
    group: flightGroup,
    prepare,
    attach(model: Three.Object3D) {
      const box = new THREE.Box3().setFromObject(model);
      const c = box.getCenter(new THREE.Vector3());
      const innerPivot = new THREE.Group();
      innerPivot.position.copy(c).multiplyScalar(-1);
      innerPivot.add(model);
      alignGroup.add(innerPivot);
      measureAnchors();
      pos.copy(restWorld);
      quat.copy(restQuat);
      flightGroup.position.copy(pos);
      flightGroup.quaternion.copy(quat);
      flightGroup.scale.setScalar(baseScale);
    },
    setSize(width: number, height: number) {
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
      measureAnchors();
      if (phase === 'idle') {
        pos.copy(restWorld);
        flightGroup.position.copy(pos);
        flightGroup.scale.setScalar(baseScale);
      }
    },
    setHoverProgress(ratio: number) {
      hoverAlert = THREE.MathUtils.clamp((ratio - 0.35) / 0.65, 0, 1);
    },
    getBeeScreenPos() {
      return screenOfWorld(pos);
    },
    getPhase() {
      return phase;
    },
    triggerFlight,
    reset: resetToIdle,
    seek(time: number) {
      idleT = time;
      stepIdle(0.001);
      driveLag(0.016);
      renderer.render(scene, camera);
    },
    seekFlight(targetSec: number) {
      resetToIdle();
      triggerFlight();
      const step = 1 / 60;
      const steps = Math.max(0, Math.round(targetSec / step));
      for (let i = 0; i < steps; i++) {
        stepOne(step);
      }
      renderer.render(scene, camera);
      return {
        phase,
        phaseT: Number(phaseT.toFixed(3)),
        totalFlightT: Number(totalFlightT.toFixed(3)),
        pos: pos.toArray().map((v) => Number(v.toFixed(3))),
        vel: vel.toArray().map((v) => Number(v.toFixed(3))),
        screen: screenOfWorld(pos),
        fade: Number(lastFade.toFixed(3)),
      };
    },
    getState() {
      return {
        phase,
        phaseT: Number(phaseT.toFixed(3)),
        totalFlightT: Number(totalFlightT.toFixed(3)),
        pos: pos.toArray().map((v) => Number(v.toFixed(3))),
        vel: vel.toArray().map((v) => Number(v.toFixed(3))),
        screen: screenOfWorld(pos),
        restScreen: { x: Math.round(restScreenX), y: Math.round(restScreenY) },
        flowerWorld: flowerWorld.toArray().map((v) => Number(v.toFixed(3))),
        fade: Number(lastFade.toFixed(3)),
      };
    },
    frame(step: boolean) {
      if (!alive) return;
      const dt = Math.min(clock.getDelta(), 0.05);
      if (step) {
        stepOne(dt);
      } else {
        driveLag(0.016);
      }
      renderer.render(scene, camera);
    },
    dispose() {
      alive = false;
      ghostMats.length = 0;
      disposeThreeObject(scene);
      disposeWebGLRenderer(renderer);
    },
  };
}

export function HomeBee() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return undefined;
    if (!window.matchMedia('(hover: hover) and (pointer: fine) and (min-width: 1024px)').matches) {
      return undefined;
    }
    const el = host;
    const cv = canvas;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let disposed = false;
    let booted = false;
    let scene: ReturnType<typeof buildScene> | null = null;
    let pointerInside = false;
    let pointerX = -9999;
    let pointerY = -9999;
    let hoverSeconds = 0;
    let lastTickMs = performance.now();
    let frameHandle = 0;
    let bootHandle = 0;
    let observer: ResizeObserver | null = null;

    const applyPhaseClasses = (next: FlightPhase) => {
      el.classList.toggle('home-bee--masked', next === 'idle');
      el.classList.toggle('home-bee--vanished', next === 'vanished');
      if (next === 'idle') {
        el.style.opacity = '';
      }
    };

    let cachedRect = el.getBoundingClientRect();
    let envTarget: { dispose: () => void } | null = null;
    let roomEnv: { dispose: () => void } | null = null;

    const resize = () => {
      cachedRect = el.getBoundingClientRect();
      if (!cachedRect.width || !scene) return;
      scene.setSize(cachedRect.width, cachedRect.height);
      scene.frame(false);
    };

    const wakeTick = () => {
      if (disposed || !scene || frameHandle || document.hidden) return;
      if (scene.getPhase() === 'vanished') return;
      lastTickMs = performance.now();
      frameHandle = window.requestAnimationFrame(tick);
    };

    const tick = (now: number) => {
      frameHandle = 0;
      if (disposed || !scene || document.hidden) return;

      const dt = Math.min(Math.max((now - lastTickMs) / 1000, 0), 0.05);
      lastTickMs = now;

      const phase = scene.getPhase();
      if (phase === 'vanished') return;

      if (phase === 'idle') {
        const beePt = scene.getBeeScreenPos();
        const relX = pointerX - cachedRect.left;
        const relY = pointerY - cachedRect.top;
        const dist = pointerInside ? Math.hypot(relX - beePt.x, relY - beePt.y) : 9999;

        if (!reduced && dist <= HOVER_HIT_RADIUS_PX) {
          hoverSeconds += dt;
          scene.setHoverProgress(hoverSeconds / HOVER_TRIGGER_SEC);
          if (hoverSeconds >= HOVER_TRIGGER_SEC) {
            hoverSeconds = 0;
            scene.setHoverProgress(0);
            scene.triggerFlight();
          }
        } else if (hoverSeconds > 0) {
          hoverSeconds = Math.max(0, hoverSeconds - dt * 2.5);
          scene.setHoverProgress(hoverSeconds / HOVER_TRIGGER_SEC);
        }

        // 鼠标远离且聚光灯能量归零时自动休眠 RAF，由 pointermove 再次靠近时唤醒
        if (dist > 260 && hoverSeconds <= 0) {
          return;
        }
      }

      scene.frame(!reduced);
      frameHandle = window.requestAnimationFrame(tick);
    };

    function onPointerMove(event: PointerEvent) {
      pointerInside = true;
      pointerX = event.clientX;
      pointerY = event.clientY;

      if (!booted) {
        const approxX = cachedRect.right - 180;
        const approxY = cachedRect.bottom - 260;
        if (Math.hypot(pointerX - approxX, pointerY - approxY) < 380) {
          boot();
        }
      } else {
        wakeTick();
      }
    }

    const onPointerLeave = () => {
      pointerInside = false;
      hoverSeconds = 0;
      scene?.setHoverProgress(0);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (frameHandle) {
          window.cancelAnimationFrame(frameHandle);
          frameHandle = 0;
        }
      } else {
        cachedRect = el.getBoundingClientRect();
        wakeTick();
      }
    };

    function boot() {
      if (booted || disposed) return;
      booted = true;
      window.clearTimeout(bootHandle);
      void (async () => {
        const THREE = await import('three');
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        const { RoomEnvironment } = await import('three/examples/jsm/environments/RoomEnvironment.js');
        if (disposed) return;

        const built = buildScene(THREE, cv, el, {
          onPhaseChange: applyPhaseClasses,
          onFadeChange: (op) => {
            el.style.opacity = op >= 0.995 ? '' : String(op);
          },
        });
        scene = built;
        const pmrem = new THREE.PMREMGenerator(built.renderer);
        const re = new RoomEnvironment();
        roomEnv = re;
        const et = pmrem.fromScene(re, 0.04);
        envTarget = et;
        built.scene.environment = et.texture;
        pmrem.dispose();
        resize();

        const loader = new GLTFLoader();
        const buf = await fetchGLBBuffer(MODEL_URL);
        if (disposed) return;
        const gltf = await new Promise<{ scene: Three.Group }>((resolve, reject) => {
          loader.parse(buf.slice(0), '', resolve, reject);
        });
        if (disposed) {
          disposeThreeObject(gltf.scene);
          return;
        }
        built.prepare(gltf.scene);
        built.attach(gltf.scene);
        built.frame(false);
        if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__homeBee = built;

        observer = new ResizeObserver(resize);
        observer.observe(el);
        cv.dataset.ready = 'true';
        wakeTick();
      })().catch((err: unknown) => {
        if (import.meta.env.DEV) console.error('home-bee boot failed', err);
      });
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('resize', resize);
    bootHandle = window.setTimeout(boot, 3500);

    return () => {
      disposed = true;
      window.clearTimeout(bootHandle);
      window.cancelAnimationFrame(frameHandle);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', resize);
      observer?.disconnect();
      envTarget?.dispose();
      roomEnv?.dispose();
      scene?.dispose();
      scene = null;
    };
  }, []);

  return (
    <div className="home-bee home-bee--masked" ref={hostRef} aria-hidden="true">
      <canvas className="home-bee__canvas" ref={canvasRef} />
    </div>
  );
}

export default HomeBee;
