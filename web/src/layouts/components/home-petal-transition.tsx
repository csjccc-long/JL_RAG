import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import * as THREE from 'three';

import { Routes } from '@/routes';

import './home-petal-transition.css';

/* Event-based coordinator so any navigation entry point on the Home page
   can trigger the aerodynamic soft-body petal transition without unmounting
   the WebGL stage across route changes. */

type TransitionRequest = {
  targetPath: string;
  commit: () => void;
};

type TransitionListener = (req: TransitionRequest) => boolean;

let activeListener: TransitionListener | null = null;

export function requestHomePetalTransition(req: TransitionRequest): boolean {
  if (!activeListener) return false;
  return activeListener(req);
}

export function useHomeAwareNavigate() {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  return useCallback(
    (targetPath: string) => {
      if (!targetPath || targetPath === pathname) return;
      const isLeavingHome =
        (pathname === Routes.Root || pathname === Routes.Home) &&
        targetPath !== Routes.Root &&
        targetPath !== Routes.Home;

      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (isLeavingHome && !reduced) {
        const started = requestHomePetalTransition({
          targetPath,
          commit: () => navigate(targetPath),
        });
        if (started) return;
      }
      navigate(targetPath);
    },
    [navigate, pathname],
  );
}

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

const easeInOutCubic = (x: number) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3);
const easeInQuad = (x: number) => x * x;

/* Deterministic PRNG for organic botanical textures */
const mulberry32 = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * Generates high-resolution organic botanical textures (albedo + micro-velvet
 * bump + roughness) so the petal looks like genuine delicate velvety flora
 * even at extreme close-up against the camera lens — zero plastic sheen.
 */
function createOrganicPetalTextures() {
  const size = 1024;
  const rand = mulberry32(981723);

  // 1. Albedo map: organic anthocyanin gradient + branching veins + velvet cell grain
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;

  const baseGrad = cCtx.createLinearGradient(0, size, 0, 0);
  baseGrad.addColorStop(0.0, '#182b78'); // deep velvety indigo claw
  baseGrad.addColorStop(0.18, '#2644b4'); // rich royal cobalt
  baseGrad.addColorStop(0.54, '#446ee0'); // luminous cornflower belly
  baseGrad.addColorStop(0.84, '#6d94f2'); // airy periwinkle upper blade
  baseGrad.addColorStop(1.0, '#96b5fa'); // delicate translucent rim
  cCtx.fillStyle = baseGrad;
  cCtx.fillRect(0, 0, size, size);

  // Organic pigment mottling (subtle anthocyanin color drift across the blade)
  for (let i = 0; i < 160; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 30 + rand() * 140;
    const g = cCtx.createRadialGradient(x, y, 0, x, y, r);
    const warmTint = rand() > 0.48;
    g.addColorStop(0, warmTint ? 'rgba(92, 118, 245, 0.09)' : 'rgba(26, 48, 138, 0.08)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    cCtx.fillStyle = g;
    cCtx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Soft edge darkening & translucency contrast
  const edgeL = cCtx.createLinearGradient(0, 0, size * 0.18, 0);
  edgeL.addColorStop(0, 'rgba(130, 168, 255, 0.16)');
  edgeL.addColorStop(1, 'rgba(0,0,0,0)');
  cCtx.fillStyle = edgeL;
  cCtx.fillRect(0, 0, size * 0.18, size);

  const edgeR = cCtx.createLinearGradient(size, 0, size * 0.82, 0);
  edgeR.addColorStop(0, 'rgba(130, 168, 255, 0.16)');
  edgeR.addColorStop(1, 'rgba(0,0,0,0)');
  cCtx.fillStyle = edgeR;
  cCtx.fillRect(size * 0.82, 0, size * 0.18, size);

  // 2. Bump & roughness canvas: fine branching vascular veins + epidermal velvet papillae
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, size, size);

  // Draw organic curved primary & secondary branching veins on both albedo and bump
  const drawVein = (
    x0: number,
    y0: number,
    cx1: number,
    cy1: number,
    cx2: number,
    cy2: number,
    x1: number,
    y1: number,
    widthPx: number,
    alphaCol: number,
    alphaBump: number,
  ) => {
    cCtx.beginPath();
    cCtx.moveTo(x0, y0);
    cCtx.bezierCurveTo(cx1, cy1, cx2, cy2, x1, y1);
    cCtx.strokeStyle = `rgba(24, 46, 128, ${alphaCol})`;
    cCtx.lineWidth = widthPx;
    cCtx.lineCap = 'round';
    cCtx.stroke();

    // Soft bright capillary highlight beside vein
    cCtx.beginPath();
    cCtx.moveTo(x0 + 1.5, y0);
    cCtx.bezierCurveTo(cx1 + 1.5, cy1, cx2 + 1.5, cy2, x1 + 1.5, y1);
    cCtx.strokeStyle = `rgba(185, 212, 255, ${alphaCol * 0.45})`;
    cCtx.lineWidth = Math.max(0.8, widthPx * 0.45);
    cCtx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(x0, y0);
    bCtx.bezierCurveTo(cx1, cy1, cx2, cy2, x1, y1);
    bCtx.strokeStyle = `rgba(82, 82, 82, ${alphaBump})`;
    bCtx.lineWidth = widthPx * 1.15;
    bCtx.lineCap = 'round';
    bCtx.stroke();
  };

  for (let k = -8; k <= 8; k++) {
    const spread = k / 8;
    const wobble = (rand() - 0.5) * 34;
    const x0 = size * 0.5 + spread * 24;
    const y0 = size * 0.99;
    const cx1 = size * 0.5 + spread * 170 + wobble * 0.6;
    const cy1 = size * 0.72;
    const cx2 = size * 0.5 + spread * 340 + wobble;
    const cy2 = size * 0.36;
    const x1 = size * 0.5 + spread * 430 + wobble * 0.7;
    const y1 = size * (0.04 + Math.abs(spread) * 0.14);
    const isMid = k === 0;
    drawVein(
      x0,
      y0,
      cx1,
      cy1,
      cx2,
      cy2,
      x1,
      y1,
      isMid ? 4.2 : 1.5 + (1 - Math.abs(spread)) * 1.4,
      isMid ? 0.24 : 0.12 + (1 - Math.abs(spread)) * 0.06,
      isMid ? 0.55 : 0.32,
    );

    // Subtle secondary fork veins branching outward
    if (Math.abs(k) <= 6) {
      const fStart = 0.38 + rand() * 0.26;
      const fx = x0 + (x1 - x0) * fStart + wobble * 0.3;
      const fy = y0 + (y1 - y0) * fStart;
      const dir = spread >= 0 ? 1 : -1;
      drawVein(
        fx,
        fy,
        fx + dir * 28,
        fy - 90,
        fx + dir * 68,
        fy - 180,
        fx + dir * 95,
        Math.max(16, fy - 260),
        1.1,
        0.075,
        0.2,
      );
    }
  }

  // Micro-velvet epidermal cell grain (breaks up any plastic smoothness at close-up!)
  const bImg = bCtx.getImageData(0, 0, size, size);
  const bd = bImg.data;
  const cImg = cCtx.getImageData(0, 0, size, size);
  const cd = cImg.data;
  for (let i = 0; i < bd.length; i += 4) {
    const grain = (rand() - 0.5) * 26;
    const v = Math.max(0, Math.min(255, bd[i] + grain));
    bd[i] = v;
    bd[i + 1] = v;
    bd[i + 2] = v;

    // Subtle micro-color variation per velvet cell
    const cg = (rand() - 0.5) * 7;
    cd[i] = Math.max(0, Math.min(255, cd[i] + cg));
    cd[i + 1] = Math.max(0, Math.min(255, cd[i + 1] + cg));
    cd[i + 2] = Math.max(0, Math.min(255, cd[i + 2] + cg * 0.8));
  }
  bCtx.putImageData(bImg, 0, 0);
  cCtx.putImageData(cImg, 0, 0);

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

/**
 * Builds a soft, naturally ruffled organic petal mesh centered at (0, 0, 0)
 * with a pre-baked `aStick` vertex attribute marking the upper-left contact
 * region that adheres to the camera lens under atmospheric pressure while the
 * rest of the delicate blade peels and tugs toward the right-inward airstream.
 */
function createSoftBodyPetalGeometry(): THREE.BufferGeometry {
  const segV = 64;
  const segU = 36;
  const length = 1.08;
  const maxHalfW = 0.52;

  const widthAt = (v: number) => {
    const base = Math.pow(Math.sin(Math.PI * Math.min(0.9995, Math.max(0.0005, v))), 0.55);
    const fullness = 0.34 + 0.66 * Math.pow(v, 0.52);
    // Subtle natural organic margin wave so silhouette never looks CAD-stamped
    const wave = 1 + 0.032 * Math.sin(v * 11.4 + 0.8) * smoothstep(0.15, 0.85, v);
    return Math.min(1.04, base * fullness * wave * smoothstep(0.0, 0.16, v));
  };

  const evalMid = (v: number, u: number): [number, number, number] => {
    const w = widthAt(v);
    // Slight natural asymmetry (real petals are never mirror-identical)
    const asym = u > 0 ? 1.0 : 0.94;
    const x = u * maxHalfW * w * asym + 0.025 * Math.pow(v, 1.8);
    const y = (v - 0.5) * length;
    const absU = Math.abs(u);
    const cup = 0.075 * (1 - u * u) * w * (0.4 + 0.6 * v);
    const marginRuffle =
      0.024 * Math.pow(smoothstep(0.45, 1.0, absU), 1.8) * Math.sin(v * 10.5 + u * 2.6);
    const tipCurl = -0.045 * Math.pow(v, 3.0);
    const z = cup + marginRuffle + tipCurl;
    return [x, y, z];
  };

  const stride = segU + 1;
  const count = (segV + 1) * stride;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const stickAttr = new Float32Array(count);

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    for (let iu = 0; iu <= segU; iu++) {
      const u = -1 + (2 * iu) / segU;
      const [x, y, z] = evalMid(v, u);
      const idx = iv * stride + iu;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      const u01 = (u + 1) * 0.5;
      uvs[idx * 2] = u01;
      uvs[idx * 2 + 1] = v;

      // Atmospheric lens-suction patch: upper-left section of the petal blade
      // (~u01=0.33, v=0.66). Smooth Gaussian weight gives natural soft-body peel.
      const du = (u01 - 0.33) / 0.25;
      const dv = (v - 0.66) / 0.24;
      const d2 = du * du + dv * dv;
      stickAttr[idx] = Math.exp(-d2 * 1.15);
    }
  }

  const indices: number[] = [];
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aStick', new THREE.BufferAttribute(stickAttr, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/* Soft ambient studio environment canvas so velvet sheen & translucent shadows
   have natural depth without harsh plastic specular hotspots. */
function buildSoftEnvTexture(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 128;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0.0, '#7aa6ff');
  g.addColorStop(0.45, '#1d2d66');
  g.addColorStop(1.0, '#070b1a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 128);

  // Soft diffused overhead canopy light (no sharp specular point!)
  const rad = ctx.createRadialGradient(84, 34, 4, 84, 34, 78);
  rad.addColorStop(0, 'rgba(218, 234, 255, 0.72)');
  rad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, 256, 128);

  const eq = new THREE.CanvasTexture(cv);
  eq.mapping = THREE.EquirectangularReflectionMapping;
  eq.colorSpace = THREE.SRGBColorSpace;
  const env = pmrem.fromEquirectangular(eq).texture;
  eq.dispose();
  pmrem.dispose();
  return env;
}

/* Choreography timeline (total 1.96s):
   0.00 -> 0.86s : Aerodynamic S-curve drift + mid-air tumble/flip toward camera lens
   0.86 -> 1.04s : Soft slap/adhesion onto lens covering 80-90% viewport (route switches at 0.94s!)
   1.04 -> 1.48s : Atmospheric suction holds the upper-left patch stuck to lens while
                   the rest of the petal bends, flutters & tugs right-inward (+X, -Z)
                   with a brief dramatic tension pause
   1.48 -> 1.96s : Suction snaps free — entire petal peels off & drifts away to the right-inward */
const TOTAL_DURATION = 1.96;
const ARRIVE_AT = 0.86;
const COMMIT_AT = 0.94;
const TUG_START = 1.02;
const RELEASE_AT = 1.48;

export function HomePetalTransition() {
  const [active, setActive] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const runningRef = useRef(false);

  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    resize: () => void;
    applyAt: (sec: number) => void;
    dispose: () => void;
  } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearAlpha(0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const envTex = buildSoftEnvTexture(renderer);
    scene.environment = envTex;

    const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.05, 30);
    camera.position.set(0, 0, 5.0);
    camera.lookAt(0, 0, 0);

    // Diffused botanical lighting (soft key + backlit translucency rim + gentle ambient)
    const key = new THREE.DirectionalLight(0xf2f7ff, 1.55);
    key.position.set(-2.4, 2.2, 3.2);
    const back = new THREE.DirectionalLight(0x7caeff, 1.35);
    back.position.set(1.8, -0.6, -2.6);
    const hemi = new THREE.HemisphereLight(0xc2dcff, 0x0c1538, 0.92);
    scene.add(key, back, hemi);

    const { map, bumpMap } = createOrganicPetalTextures();
    const petalGeo = createSoftBodyPetalGeometry();

    const uniforms = {
      uTime: { value: 0 },
      uFlutter: { value: 0 }, // airborne wind flutter deformation
      uStickFlatten: { value: 0 }, // flattens stuck patch flush against lens glass
      uTugRightIn: { value: 0 }, // free portion tugging right (+X) and inward (-Z)
      uSnapBounce: { value: 0 }, // elastic snap ripple right as suction releases
      uContactVisual: { value: 0 }, // subtle wet atmospheric suction shading on lens glass
    };

    /* Authentic botanical velvet material:
       - clearcoat = 0 (eliminates artificial plastic gloss!)
       - high roughness = 0.78 + micro-velvet bump
       - strong velvet sheen + custom backlit subsurface translucency in shader */
    const petalMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map,
      bumpMap,
      bumpScale: 0.018,
      roughness: 0.78,
      metalness: 0.0,
      clearcoat: 0.0,
      specularIntensity: 0.16,
      sheen: 0.92,
      sheenRoughness: 0.48,
      sheenColor: new THREE.Color(0xcce2ff),
      envMapIntensity: 0.62,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1,
    });

    const NL = String.fromCharCode(10);
    petalMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);

      shader.vertexShader =
        [
          'attribute float aStick;',
          'uniform float uTime;',
          'uniform float uFlutter;',
          'uniform float uStickFlatten;',
          'uniform float uTugRightIn;',
          'uniform float uSnapBounce;',
          'varying float vStick;',
          'varying vec2 vPetalUv;',
        ].join(NL) +
        NL +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          [
            '#include <begin_vertex>',
            'vStick = aStick;',
            'vPetalUv = uv;',
            '{',
            '  float freeW = 1.0 - smoothstep(0.18, 0.85, aStick);',
            '  // 1. Airborne aerodynamic flutter (billowing wave across light thin petal)',
            '  float edgeM = smoothstep(0.15, 0.95, abs(uv.x - 0.5) * 2.0) + 0.35 * uv.y;',
            '  float w1 = sin(uv.y * 6.8 - uTime * 9.5 + uv.x * 3.2);',
            '  float w2 = cos(uv.x * 7.5 + uTime * 7.2 - uv.y * 4.0);',
            '  transformed.z += uFlutter * (0.055 * w1 + 0.028 * w2) * (0.35 + 0.65 * edgeM);',
            '  transformed.x += uFlutter * 0.018 * w2 * uv.y;',
            '',
            '  // 2. Atmospheric suction flattens the adhered patch flush onto the lens glass',
            '  //    (Note: petal has flipped ry ~ PI in mid-air, so local -Z faces the lens and local +Z faces inward into screen)',
            '  float stickMask = smoothstep(0.22, 0.88, aStick);',
            '  transformed.z = mix(transformed.z, -0.025, uStickFlatten * stickMask * 0.92);',
            '',
            '  // 3. Struggling peel: stuck patch holds on lens while free part tugs RIGHT (+X world -> -X local) & INWARD (-Z world -> +Z local)!',
            '  if (uTugRightIn > 0.001) {',
            '    float pullLever = pow(freeW, 1.35) * (0.42 + 0.58 * smoothstep(0.05, 0.88, 1.0 - uv.x));',
            '    float strainJit = sin(uTime * 22.0 + uv.y * 8.0) * 0.015 * uTugRightIn * freeW;',
            '    transformed.x -= uTugRightIn * (0.46 * pullLever + strainJit);',
            '    transformed.y -= uTugRightIn * (0.09 * pullLever * (1.0 - uv.y * 0.5));',
            '    // Curl sharply inward into the screen (-Z world = +Z local)!',
            '    transformed.z += uTugRightIn * (0.72 * pow(pullLever, 1.15) + abs(strainJit) * 1.4);',
            '  }',
            '',
            '  // 4. Elastic snap ripple as atmospheric suction suddenly breaks free',
            '  if (uSnapBounce > 0.001) {',
            '    float snapWave = sin(uTime * 26.0 - aStick * 5.0) * 0.05 * uSnapBounce;',
            '    transformed.z += uSnapBounce * 0.085 * stickMask + snapWave;',
            '  }',
            '}',
          ].join(NL),
        );

      shader.fragmentShader =
        [
          'uniform float uContactVisual;',
          'varying float vStick;',
          'varying vec2 vPetalUv;',
        ].join(NL) +
        NL +
        shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          [
            '#include <emissivemap_fragment>',
            '{',
            '  // Organic backlit subsurface scattering (thin edges glow gently with azure light)',
            '  float edgeThin = smoothstep(0.18, 0.96, max(abs(vPetalUv.x - 0.5) * 2.0, vPetalUv.y));',
            '  float sss = (0.12 + 0.22 * edgeThin) * (1.0 - 0.35 * vStick * uContactVisual);',
            '  totalEmissiveRadiance += diffuseColor.rgb * vec3(0.45, 0.68, 1.15) * sss;',
            '',
            '  // Atmospheric lens-suction contact patch: subtle organic damp adhesion (no artificial ring)',
            '  float patchCore = smoothstep(0.32, 0.92, vStick) * uContactVisual;',
            '  diffuseColor.rgb *= (1.0 - 0.11 * patchCore);',
            '}',
          ].join(NL),
        );
    };
    petalMat.customProgramCacheKey = () => 'home-petal-velvet-softbody-v1';

    const petalMesh = new THREE.Mesh(petalGeo, petalMat);
    const petalGroup = new THREE.Group();
    petalGroup.rotation.order = 'YXZ';
    petalGroup.add(petalMesh);
    scene.add(petalGroup);

    const resize = () => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();

    const applyAt = (sec: number) => {
      const t = Math.min(TOTAL_DURATION, Math.max(0, sec));
      uniforms.uTime.value = t;

      const halfH0 = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * camera.position.z;
      const halfW0 = halfH0 * camera.aspect;

      const lensZ = 3.52;
      const distLens = camera.position.z - lensZ;
      const halfHLens = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * distLens;
      const halfWLens = halfHLens * camera.aspect;

      // Scale so the petal spans ~85% of the viewport when pressed onto the lens
      const lensScale = Math.max(1.56, (halfHLens * 2.02) / 1.08);

      let px = 0;
      let py = 0;
      let pz = 0;
      let rx = 0;
      let ry = 0;
      let rz = 0;
      let sc = 0.62;

      if (t <= ARRIVE_AT) {
        /* Phase 1 (0..0.86s): Non-linear wind-blown S-curve drift with authentic
           mid-air tumble/flip (rotY flips ~180 deg + fluttering pitch/roll) */
        const u = t / ARRIVE_AT;
        const ue = easeInOutCubic(u);

        const startX = -0.72 * halfW0;
        const startY = 0.08 * halfH0;

        // S-curve aerodynamic drift & buoyant thermal lift (never a straight line!)
        const driftArcX = Math.sin(u * Math.PI * 1.65) * 0.42 * (1 - u * 0.45);
        const driftArcY =
          -Math.sin(u * Math.PI) * 0.24 + Math.sin(u * Math.PI * 2.15) * 0.22 * (1 - u * 0.35);

        px = THREE.MathUtils.lerp(startX, -0.02 * halfWLens, ue) + driftArcX;
        py = THREE.MathUtils.lerp(startY, 0.02 * halfHLens, ue) + driftArcY;
        pz = THREE.MathUtils.lerp(0.0, lensZ, Math.pow(ue, 0.94));

        // Authentic mid-air flip (full 180 deg turn showing both sides of the thin petal)
        const flipU = smoothstep(0.12, 0.84, u);
        ry = -0.36 + easeInOutCubic(flipU) * Math.PI + Math.sin(u * Math.PI * 2.5) * 0.22 * (1 - u);
        rx = 0.28 + Math.sin(u * Math.PI * 1.9) * 0.62 * (1 - smoothstep(0.75, 1.0, u));
        rz = -0.58 + u * 0.72 + Math.sin(u * Math.PI * 2.3) * 0.26 * (1 - u * 0.5);

        sc = THREE.MathUtils.lerp(0.58, lensScale, ue);

        uniforms.uFlutter.value = Math.sin(u * Math.PI) * 1.15;
        uniforms.uStickFlatten.value = smoothstep(0.86, 1.0, u);
        uniforms.uTugRightIn.value = 0;
        uniforms.uSnapBounce.value = 0;
        uniforms.uContactVisual.value = smoothstep(0.88, 1.0, u);
      } else if (t <= RELEASE_AT) {
        /* Phase 2 (0.86..1.48s): Adhered to lens under atmospheric pressure!
           - 0.86..1.02s: soft settle onto lens covering 80-90% viewport
           - 1.02..1.48s: upper-left patch remains stuck to lens glass while the
             rest of the petal struggles, bends & tugs toward right-inward (+X, -Z),
             pausing briefly at peak strain before breaking free! */
        const stickU = (t - ARRIVE_AT) / (RELEASE_AT - ARRIVE_AT);
        const tugRaw = smoothstep(TUG_START, RELEASE_AT - 0.1, t);
        // Dramatic struggle curve with a brief tension hold/pause right before snapping free
        const tugCurve =
          tugRaw < 0.78
            ? easeOutCubic(tugRaw / 0.78) * 0.92
            : 0.92 + 0.08 * smoothstep(0.78, 1.0, tugRaw);

        // Subtle micro-creep of the whole petal under airflow tension while stuck patch holds
        px = -0.02 * halfWLens + tugCurve * 0.06 * halfWLens;
        py = 0.02 * halfHLens - tugCurve * 0.02 * halfHLens;
        pz = lensZ;

        // Keep face aligned to lens (ry ~ PI after the 180-deg flip) with slight strain twist
        ry = Math.PI - 0.36 + tugCurve * 0.16;
        rx = 0.04 - tugCurve * 0.08;
        rz = 0.14 - tugCurve * 0.14;
        sc = lensScale;

        uniforms.uFlutter.value = 0.12 + tugCurve * 0.32;
        uniforms.uStickFlatten.value = 1.0;
        uniforms.uTugRightIn.value = tugCurve;
        uniforms.uSnapBounce.value = 0;
        uniforms.uContactVisual.value = 1.0 - 0.18 * smoothstep(0.7, 1.0, stickU);
      } else {
        /* Phase 3 (1.48..1.96s): Atmospheric suction suddenly breaks!
           The adhered patch snaps free and the entire petal sweeps away into
           the right-inward airstream (+X, -Z) and vanishes cleanly off-right. */
        const relU = (t - RELEASE_AT) / (TOTAL_DURATION - RELEASE_AT);
        const accel = easeInQuad(relU);
        const snapDecay = Math.exp(-relU * 7.5);

        // Fly right (+X) and inward (-Z, deeper into the new page!)
        px = 0.04 * halfWLens + accel * halfWLens * 3.1;
        py = 0.0 + Math.sin(relU * Math.PI * 1.2) * 0.09 - accel * 0.14 * halfHLens;
        pz = lensZ - accel * 2.15;

        // Free aerodynamic roll & tumble as it rides the wind away to the right
        ry = Math.PI - 0.2 + relU * 1.35;
        rx = -0.04 + Math.sin(relU * Math.PI) * 0.55;
        rz = 0.0 - relU * 0.82;
        sc = lensScale * (1 - relU * 0.12);

        uniforms.uFlutter.value = 0.55 + Math.sin(relU * Math.PI) * 0.85;
        uniforms.uStickFlatten.value = Math.max(0, 1 - relU * 5.5);
        // Tension releases smoothly into free-flight flutter
        uniforms.uTugRightIn.value = Math.max(0, (1 - relU * 3.2) * 0.85);
        uniforms.uSnapBounce.value = snapDecay * 0.9;
        uniforms.uContactVisual.value = Math.max(0, 1 - relU * 6.0);
      }

      petalGroup.position.set(px, py, pz);
      petalGroup.rotation.set(rx, ry, rz);
      petalGroup.scale.setScalar(sc);

      const fadeIn = smoothstep(0.0, 0.07, t);
      const fadeOut = 1 - smoothstep(RELEASE_AT + 0.22, TOTAL_DURATION, t);
      petalMat.opacity = fadeIn * fadeOut;

      const scrimEl = scrimRef.current;
      if (scrimEl) {
        const scrimIn = smoothstep(0.45, ARRIVE_AT, t);
        const scrimOut = 1 - smoothstep(RELEASE_AT - 0.18, RELEASE_AT + 0.25, t);
        scrimEl.style.opacity = (scrimIn * scrimOut).toFixed(3);
      }

      renderer.render(scene, camera);
    };

    engineRef.current = {
      renderer,
      resize,
      applyAt,
      dispose: () => {
        petalGeo.dispose();
        petalMat.dispose();
        map.dispose();
        bumpMap.dispose();
        envTex.dispose();
        renderer.dispose();
      },
    };

    window.addEventListener('resize', resize);

    let rafId = 0;
    activeListener = (req) => {
      if (runningRef.current) {
        req.commit();
        return true;
      }
      runningRef.current = true;
      setActive(true);

      const eng = engineRef.current;
      if (!eng) {
        runningRef.current = false;
        setActive(false);
        req.commit();
        return true;
      }

      eng.resize();
      const startedAt = performance.now();
      let committed = false;

      const tick = (now: number) => {
        const elapsed = (now - startedAt) / 1000;
        eng.applyAt(elapsed);

        if (!committed && elapsed >= COMMIT_AT) {
          committed = true;
          req.commit();
        }

        if (elapsed < TOTAL_DURATION) {
          rafId = window.requestAnimationFrame(tick);
        } else {
          if (!committed) {
            committed = true;
            req.commit();
          }
          runningRef.current = false;
          setActive(false);
          if (scrimRef.current) scrimRef.current.style.opacity = '0';
        }
      };

      eng.applyAt(0);
      rafId = window.requestAnimationFrame(tick);
      return true;
    };

    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__homePetalTransition = {
        previewAt: (sec: number) => {
          setActive(true);
          engineRef.current?.resize();
          engineRef.current?.applyAt(sec);
        },
        hide: () => {
          setActive(false);
          if (scrimRef.current) scrimRef.current.style.opacity = '0';
        },
      };
    }

    return () => {
      activeListener = null;
      runningRef.current = false;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  return (
    <div
      className={
        active
          ? 'home-petal-transition home-petal-transition--active'
          : 'home-petal-transition'
      }
      aria-hidden="true"
    >
      <div className="home-petal-transition__scrim" ref={scrimRef} />
      <canvas className="home-petal-transition__canvas" ref={canvasRef} />
    </div>
  );
}
