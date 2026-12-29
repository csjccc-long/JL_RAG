import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { disposeThreeObject, disposeWebGLRenderer } from '@/utils/three-dispose';

import './agent-dragonfly.css';
import { DragonflyFlightEngine } from './dragonfly-flight-engine';

const MODEL_URL = '/dragonfly.glb';
const NL = String.fromCharCode(10);

/* Wing kinematics matching home-bee.tsx:
   - High-frequency flap + dual-harmonic micro-vibration (78 Hz)
   - 3 layered phase-lagged translucent ghost afterimages */
const TUNE = {
  flapAmp: 0.175,
  flapFreq: 20.0,
  wingVib: 0.0042,
  wingVibFreq: 78.0,
  // Dragonfly ecological phase offset between forewings & hindwings
  hindPhaseLag: 0.55,
  ghostLags: [0.85, 1.75, 2.75],
  ghostAlphas: [0.14, 0.075, 0.036],
};

/* Exact symmetric 4-wing root hinges measured from dragonfly.glb:
   id 0: Left-Fore, 1: Left-Hind, 2: Right-Fore, 3: Right-Hind */
const HINGES = `  float hindLag = 0.0;
  if (idf < 0.5) { wp = vec3(-0.0590, 0.3605, -0.0641); wk = vec3(0.0, 0.0, -1.0); }
  else if (idf < 1.5) { wp = vec3(-0.0591, 0.2875, 0.0207); wk = vec3(0.0, 0.0, -1.0); hindLag = uHindLag; }
  else if (idf < 2.5) { wp = vec3(0.0590, 0.3598, -0.0638); wk = vec3(0.0, 0.0, 1.0); }
  else { wp = vec3(0.0589, 0.2867, 0.0207); wk = vec3(0.0, 0.0, 1.0); hindLag = uHindLag; }`;

const WING_VERT_HEAD = [
  'attribute vec3 _wing;',
  'uniform float uTime;',
  'uniform float uWingPhase;',
  'uniform float uFlapAmp;',
  'uniform float uDihedral;',
  'uniform float uAmp;',
  'uniform float uFreq;',
  'uniform float uHindLag;',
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
  '    float idf = floor(_wing.z * 255.0 / 80.0 + 0.5);',
  '    vec3 wp; vec3 wk;',
  HINGES,
  '    float ramp = smoothstep(0.02, 0.28, tw);',
  '    float wf = smoothstep(0.18, 0.55, wm);',
  '    float ang = (uDihedral + uFlapAmp * sin(uWingPhase - hindLag - uLag)) * ramp * wf;',
  '    if (abs(ang) > 1e-5) {',
  '      vec3 rel = position - wp;',
  '      float ca = cos(ang), sa = sin(ang);',
  '      vec3 rp = rel * ca + cross(wk, rel) * sa + wk * dot(wk, rel) * (1.0 - ca);',
  '      transformed = wp + rp;',
  '    }',
  '    // Dual-harmonic 78Hz high-frequency insect wing flutter identical to home-bee.tsx',
  '    float bell = smoothstep(0.02, 0.20, tw) * (1.0 - 0.55 * smoothstep(0.58, 1.0, tw));',
  '    float w = wm * bell;',
  '    float ph = position.x * 11.0 + position.z * 8.0;',
  '    float s1 = sin(uTime * uFreq + ph);',
  '    float s2 = sin(uTime * uFreq * 1.61 + ph * 1.7 + 1.1);',
  '    vec3 dir = normalize(vec3(0.12 * sign(position.x + 1e-5), 1.0, 0.08));',
  '    float a = uAmp * w;',
  '    transformed += dir * a * (0.72 * s1 + 0.28 * s2);',
  '    transformed += normalize(normal) * a * 0.28 * s2;',
  '  }',
  '}',
].join(NL);

/**
 * Split dragonfly.glb into 3 anatomically tuned sub-geometries:
 *  - bodyGeo: metallic emerald-gold head, eyes, thorax, legs & upper abdomen
 *  - tailCrystalGeo: faceted translucent emerald-to-aquamarine crystal tail (Z > 0.145)
 *  - wingGeo: 4 iridescent wings carrying `_wing` vertex attribute for flapping & ghost trails
 */
function splitDragonflyParts(sourceGeo: THREE.BufferGeometry): {
  bodyGeo: THREE.BufferGeometry;
  tailCrystalGeo: THREE.BufferGeometry;
  wingGeo: THREE.BufferGeometry;
} {
  const idx = sourceGeo.index!;
  const pos = sourceGeo.getAttribute('position') as THREE.BufferAttribute;
  const norm = sourceGeo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = sourceGeo.getAttribute('uv') as THREE.BufferAttribute;
  const wing = sourceGeo.getAttribute('_wing') as THREE.BufferAttribute | undefined;

  const bodyIdx: number[] = [];
  const wingIdx: number[] = [];

  const tailPos: number[] = [];
  const tailUv: number[] = [];

  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    const b = idx.getX(i + 1);
    const c = idx.getX(i + 2);

    const wMax = wing
      ? Math.max(wing.getX(a), wing.getX(b), wing.getX(c))
      : 0;

    if (wMax > 0.015) {
      wingIdx.push(a, b, c);
      continue;
    }

    const cx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
    const cz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;

    if (cz > 0.145 && Math.abs(cx) < 0.085) {
      tailPos.push(
        pos.getX(a), pos.getY(a), pos.getZ(a),
        pos.getX(b), pos.getY(b), pos.getZ(b),
        pos.getX(c), pos.getY(c), pos.getZ(c),
      );
      if (uv) {
        tailUv.push(
          uv.getX(a), uv.getY(a),
          uv.getX(b), uv.getY(b),
          uv.getX(c), uv.getY(c),
        );
      }
    } else {
      bodyIdx.push(a, b, c);
    }
  }

  const makeIndexedSub = (triList: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', pos.clone());
    if (norm) g.setAttribute('normal', norm.clone());
    if (uv) g.setAttribute('uv', uv.clone());
    if (wing) g.setAttribute('_wing', wing.clone());
    g.setIndex(triList);
    return g;
  };

  // Clean gemstone facet quantization on the tail crystal for broad, crisp jewel planes
  const qStep = 0.0145;
  for (let i = 0; i < tailPos.length; i += 3) {
    const x = tailPos[i];
    const y = tailPos[i + 1];
    const z = tailPos[i + 2];
    const blend = Math.min(1, Math.max(0, (z - 0.155) / 0.065)) * 0.65;
    const qx = Math.round(x / qStep) * qStep;
    const qy = Math.round(y / qStep) * qStep;
    const qz = Math.round(z / qStep) * qStep;
    tailPos[i] = x * (1 - blend) + qx * blend;
    tailPos[i + 1] = y * (1 - blend) + qy * blend;
    tailPos[i + 2] = z * (1 - blend) + qz * blend;
  }

  const tailCrystalGeo = new THREE.BufferGeometry();
  tailCrystalGeo.setAttribute('position', new THREE.Float32BufferAttribute(tailPos, 3));
  if (tailUv.length) {
    tailCrystalGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tailUv, 2));
  }
  // Crisp flat crystal facet normals
  tailCrystalGeo.computeVertexNormals();

  return {
    bodyGeo: makeIndexedSub(bodyIdx),
    tailCrystalGeo,
    wingGeo: makeIndexedSub(wingIdx),
  };
}

/**
 * Harmonized translucent emerald-to-aquamarine crystal material for the dragonfly's tail,
 * seamlessly bridging the emerald-gold thorax to a luminous faceted sapphire-ice crystal tip.
 */
function createHarmonizedTailCrystalMaterial(
  baseMap: THREE.Texture | null,
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#1499b5'),
    map: baseMap,
    emissive: new THREE.Color('#042836'),
    emissiveIntensity: 0.22,
    roughness: 0.05,
    metalness: 0.16,
    transmission: 0.66,
    ior: 1.7,
    thickness: 0.65,
    attenuationColor: new THREE.Color('#06546b'),
    attenuationDistance: 0.32,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    iridescence: 0.85,
    iridescenceIOR: 1.48,
    iridescenceThicknessRange: [160, 480],
    envMapIntensity: 1.55,
    flatShading: true,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTailPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTailPos = position;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTailPos;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Rich jewel gradient: deep emerald-teal at abdomen joint -> sapphire-aqua -> luminous ice-teal tip
        float tLen = clamp((vTailPos.z - 0.145) / 0.265, 0.0, 1.0);
        vec3 emeraldJoint = vec3(0.05, 0.44, 0.36);
        vec3 sapphireAqua = vec3(0.04, 0.38, 0.62);
        vec3 crystalCyan = vec3(0.16, 0.72, 0.86);
        vec3 gemColor = mix(
          emeraldJoint,
          mix(sapphireAqua, crystalCyan, smoothstep(0.35, 0.96, tLen)),
          smoothstep(0.05, 0.62, tLen)
        );
        diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.72, 0.92, 1.02), gemColor, 0.82);`,
      )
      .replace(
        '#include <dithering_fragment>',
        `// Crisp aquamarine crystal Fresnel rim without washing out facet contrast
        vec3 vd = normalize(vViewPosition);
        float ndv = abs(dot(normalize(normal), vd));
        float fresnel = pow(1.0 - clamp(ndv, 0.0, 1.0), 2.4);
        float tGlow = clamp((vTailPos.z - 0.16) / 0.24, 0.0, 1.0);
        gl_FragColor.rgb += mix(vec3(0.18, 0.88, 0.78), vec3(0.42, 0.88, 1.0), tGlow) * fresnel * 0.56;
        gl_FragColor.a = clamp(mix(0.72, 0.97, fresnel), 0.66, 0.97);
        #include <dithering_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => 'dragonfly-tail-crystal-v2';
  return mat;
}

export function AgentDragonfly() {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    let disposed = false;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.84;
    renderer.domElement.className = 'agent-dragonfly__canvas';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      28,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.05,
      60,
    );
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();

    const key = new THREE.DirectionalLight(0xf6fbff, 1.28);
    key.position.set(2.4, 3.6, 3.2);
    const rim = new THREE.DirectionalLight(0x7be8ff, 1.12);
    rim.position.set(-2.6, 1.8, -2.0);
    const tailAccent = new THREE.DirectionalLight(0x3ce8cc, 0.65);
    tailAccent.position.set(1.8, -2.2, 2.4);
    const hemi = new THREE.HemisphereLight(0xd8f0ff, 0x0b1c2c, 0.42);
    scene.add(key, rim, tailAccent, hemi);

    const rig = new THREE.Group();
    const holder = new THREE.Group();
    rig.add(holder);
    scene.add(rig);

    const wingUniforms = {
      uTime: { value: 0 },
      uWingPhase: { value: 0 },
      uFlapAmp: { value: TUNE.flapAmp },
      uDihedral: { value: 0 },
      uAmp: { value: TUNE.wingVib },
      uFreq: { value: TUNE.wingVibFreq },
      uHindLag: { value: TUNE.hindPhaseLag },
    };

    const applyWingShader = (
      mat: THREE.MeshPhysicalMaterial,
      lagValue: number,
      isGhost: boolean,
    ) => {
      const lagUni = { value: lagValue };
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = wingUniforms.uTime;
        shader.uniforms.uWingPhase = wingUniforms.uWingPhase;
        shader.uniforms.uFlapAmp = wingUniforms.uFlapAmp;
        shader.uniforms.uDihedral = wingUniforms.uDihedral;
        shader.uniforms.uAmp = wingUniforms.uAmp;
        shader.uniforms.uFreq = wingUniforms.uFreq;
        shader.uniforms.uHindLag = wingUniforms.uHindLag;
        shader.uniforms.uLag = lagUni;
        shader.vertexShader =
          WING_VERT_HEAD +
          NL +
          shader.vertexShader.replace('#include <begin_vertex>', WING_VERT_BODY);
        if (isGhost) {
          shader.fragmentShader =
            ['varying float vWm;', 'varying float vTw;', ''].join(NL) +
            shader.fragmentShader
              .replace(
                '#include <clipping_planes_fragment>',
                [
                  '#include <clipping_planes_fragment>',
                  '  if (vWm < 0.35 || vTw < 0.05) discard;',
                ].join(NL),
              )
              .replace(
                '#include <dithering_fragment>',
                [
                  '#include <dithering_fragment>',
                  '  gl_FragColor.a *= smoothstep(0.05, 0.55, vTw);',
                ].join(NL),
              );
        } else {
          shader.fragmentShader =
            ['varying float vWm;', 'varying float vTw;', ''].join(NL) +
            shader.fragmentShader
              .replace(
                '#include <map_fragment>',
                [
                  '#include <map_fragment>',
                  '  // Now diffuseColor holds the sampled linear-space wing texture (veins + emerald stigma).',
                  '  float wLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));',
                  '  float isPterostigma = smoothstep(0.02, 0.12, min(diffuseColor.g - diffuseColor.r, diffuseColor.b - diffuseColor.r));',
                  '  // Enhance original texture hues while preserving crisp dark wing vein lines',
                  '  vec3 boosted = max(vec3(0.0), mix(vec3(wLuma), diffuseColor.rgb, 1.85));',
                  '  // Reference-matched linear-space 3-band wing gradient along vTw (root -> tip):',
                  '  //   root (0..0.38): warm amber-gold -> mid (0.20..0.66): pastel rose-pink & lavender -> outer (0.62..1.0): pearl white',
                  '  vec3 rootGold = vec3(0.88, 0.64, 0.14);',
                  '  vec3 midPink = vec3(0.92, 0.32, 0.62);',
                  '  vec3 midLavender = vec3(0.54, 0.32, 0.90);',
                  '  vec3 tipPearl = vec3(0.82, 0.87, 0.92);',
                  '  float goldW = 1.0 - smoothstep(0.14, 0.44, vTw);',
                  '  float pinkW = smoothstep(0.16, 0.38, vTw) * (1.0 - smoothstep(0.46, 0.70, vTw));',
                  '  float lavW = smoothstep(0.32, 0.52, vTw) * (1.0 - smoothstep(0.56, 0.76, vTw));',
                  '  vec3 refGrad = tipPearl;',
                  '  refGrad = mix(refGrad, midLavender, lavW * 0.72);',
                  '  refGrad = mix(refGrad, midPink, pinkW * 0.78);',
                  '  refGrad = mix(refGrad, rootGold, goldW * 0.88);',
                  '  // Preserve fine dark vein network from the texture',
                  '  float veinShade = mix(0.38, 1.02, smoothstep(0.18, 0.75, wLuma));',
                  '  vec3 membraneCol = mix(boosted, refGrad * veinShade, 0.74);',
                  '  vec3 stigmaCol = vec3(0.015, 0.42, 0.34);',
                  '  diffuseColor.rgb = mix(membraneCol, mix(boosted, stigmaCol, 0.65), isPterostigma);',
                ].join(NL),
              )
              .replace(
                '#include <emissivemap_fragment>',
                [
                  '#include <emissivemap_fragment>',
                  '  totalEmissiveRadiance += diffuseColor.rgb * 0.12;',
                ].join(NL),
              );
        }
      };
      mat.customProgramCacheKey = () =>
        isGhost ? `dragonfly-wing-ghost-v4-${lagValue}` : 'dragonfly-wing-main-v4';
      mat.needsUpdate = true;
      return mat;
    };

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const disposables: Array<{ dispose: () => void }> = [];
    const ghostMats: THREE.MeshPhysicalMaterial[] = [];
    let loaded = false;

    const loader = new GLTFLoader();
    loader.load(
      MODEL_URL,
      (gltf) => {
        if (disposed) return;

        let mainMesh: THREE.Mesh | null = null;
        gltf.scene.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.isMesh && m.geometry?.index && !mainMesh) {
            mainMesh = m;
          }
        });
        if (!mainMesh) return;

        const mesh = mainMesh as THREE.Mesh;
        const origMat = (
          Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
        ) as THREE.MeshStandardMaterial;

        const { bodyGeo, tailCrystalGeo, wingGeo } = splitDragonflyParts(mesh.geometry);
        disposables.push(bodyGeo, tailCrystalGeo, wingGeo);

        // 1) Emerald-gold metallic body (rich saturation matching reference emerald-gold thorax)
        const bodyMat = new THREE.MeshPhysicalMaterial({
          map: origMat.map ?? null,
          normalMap: origMat.normalMap ?? null,
          roughnessMap: origMat.roughnessMap ?? null,
          metalnessMap: origMat.metalnessMap ?? null,
          metalness: 0.42,
          roughness: 0.36,
          clearcoat: 0.38,
          clearcoatRoughness: 0.26,
          envMapIntensity: 0.72,
        });
        bodyMat.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <map_fragment>',
            [
              '#include <map_fragment>',
              '  float bLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));',
              '  diffuseColor.rgb = max(vec3(0.0), mix(vec3(bLuma), diffuseColor.rgb, 1.42));',
              '  diffuseColor.rgb = pow(diffuseColor.rgb, vec3(1.12));',
            ].join(NL),
          );
        };
        bodyMat.customProgramCacheKey = () => 'dragonfly-body-emerald-v3';
        disposables.push(bodyMat);
        const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
        bodyMesh.frustumCulled = false;

        // 2) Harmonized translucent emerald-to-aquamarine crystal tail (pure gemstone facets)
        const tailMat = createHarmonizedTailCrystalMaterial(origMat.map ?? null);
        disposables.push(tailMat);
        const tailMesh = new THREE.Mesh(tailCrystalGeo, tailMat);
        tailMesh.frustumCulled = false;
        tailMesh.renderOrder = 2;

        // 3) Main iridescent wings + 3 phase-lagged ghost afterimage layers (matching home-bee.tsx)
        const wingMainMat = applyWingShader(
          new THREE.MeshPhysicalMaterial({
            map: origMat.map ?? null,
            normalMap: origMat.normalMap ?? null,
            metalness: 0.04,
            roughness: 0.32,
            iridescence: 0.38,
            iridescenceIOR: 1.36,
            clearcoat: 0.2,
            clearcoatRoughness: 0.28,
            transparent: true,
            opacity: 0.9,
            side: THREE.DoubleSide,
            envMapIntensity: 0.48,
          }),
          0,
          false,
        );
        disposables.push(wingMainMat);
        const wingMainMesh = new THREE.Mesh(wingGeo, wingMainMat);
        wingMainMesh.frustumCulled = false;
        wingMainMesh.renderOrder = 4;

        const assembly = new THREE.Group();
        assembly.add(bodyMesh, tailMesh, wingMainMesh);

        TUNE.ghostLags.forEach((lag, idx) => {
          const gMat = applyWingShader(
            new THREE.MeshPhysicalMaterial({
              map: origMat.map ?? null,
              color: new THREE.Color('#d8f4ff'),
              emissive: new THREE.Color('#7cd8ff'),
              emissiveIntensity: 0.32,
              roughness: 0.25,
              metalness: 0.05,
              transparent: true,
              opacity: TUNE.ghostAlphas[idx],
              depthWrite: false,
              side: THREE.DoubleSide,
              blending: THREE.NormalBlending,
            }),
            lag,
            true,
          );
          disposables.push(gMat);
          ghostMats.push(gMat);
          const gMesh = new THREE.Mesh(wingGeo, gMat);
          gMesh.frustumCulled = false;
          gMesh.renderOrder = 5 + idx;
          assembly.add(gMesh);
        });

        // Normalize & center dragonfly cleanly (unit span ~ 1.0)
        const box = new THREE.Box3().setFromObject(assembly);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        assembly.position.sub(center);
        const normScale = 1.0 / Math.max(size.x, size.y, size.z, 0.001);
        holder.scale.setScalar(normScale);
        holder.add(assembly);

        // Start hidden offscreen top-left until water reaches 90% full
        rig.visible = reduced;
        rig.rotation.set(0.56, 0.68, -0.18);

        mesh.geometry.dispose();
        origMat.dispose();
        loaded = true;
        if (reduced) host.classList.add('is-ready');
      },
      undefined,
      (err) => {
        console.warn('AgentDragonfly: failed to load GLB', err);
      },
    );

    const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
    const onPointerMove = (e: PointerEvent) => {
      mouse.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      mouse.y = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const resize = () => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    window.addEventListener('resize', resize);

    const screenToWorld = (sx: number, sy: number) => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
      const halfW = halfH * (w / h);
      return {
        x: ((sx / w) * 2 - 1) * halfW,
        y: -((sy / h) * 2 - 1) * halfH,
        halfH,
      };
    };

    const getRestScreenPos = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const boxW = Math.min(380, Math.max(250, w * 0.24));
      const boxH = Math.min(320, Math.max(210, w * 0.21));
      const padR = w <= 768 ? 8 : 18;
      const padB = w <= 768 ? 8 : 14;
      return {
        x: w - padR - boxW * 0.5,
        y: h - padB - boxH * 0.5,
      };
    };

    const clock = new THREE.Clock();
    const flightEngine = new DragonflyFlightEngine(reduced);
    let rafId = 0;
    let shown = reduced;

    const tick = () => {
      rafId = 0;
      if (disposed || document.hidden) return;
      rafId = window.requestAnimationFrame(tick);
      if (!loaded) return;

      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);

      const k = 1 - Math.exp(-dt * 2.8);
      mouse.sx += (mouse.x - mouse.sx) * k;
      mouse.sy += (mouse.y - mouse.sy) * k;

      const bridge = window.__agentWaterBridge;
      const restPos = getRestScreenPos();

      const flight = flightEngine.step({
        dt,
        elapsed: t,
        viewportW: w,
        viewportH: h,
        restX: restPos.x,
        restY: restPos.y,
        mouseNormX: mouse.sx,
        mouseNormY: mouse.sy,
        reducedMotion: reduced,
        waterFillRatio: bridge ? bridge.fillRatio : 0.9,
        waterPeakReached: bridge ? bridge.peakReached : false,
        getWaterSurfaceY: (screenX) => (bridge ? bridge.getSurfaceY(screenX) : h * 0.9),
      });

      if (!flight.visible) {
        if (rig.visible) {
          rig.visible = false;
          renderer.render(scene, camera);
        }
        return;
      }

      if (!shown) {
        shown = true;
        rig.visible = true;
        host.classList.add('is-ready');
      }

      // Drive wing shader kinematics directly from aerodynamic engine telemetry
      if (!reduced) {
        wingUniforms.uTime.value = t;
        wingUniforms.uWingPhase.value += dt * flight.wing.flapFreq;
        wingUniforms.uFlapAmp.value = flight.wing.flapAmp;
        wingUniforms.uDihedral.value = flight.wing.dihedral;
        wingUniforms.uHindLag.value = flight.wing.hindPhaseLag;
        wingUniforms.uAmp.value = flight.wing.wingVib;

        for (let i = 0; i < ghostMats.length; i++) {
          ghostMats[i].opacity = TUNE.ghostAlphas[i] * flight.wing.ghostScale;
        }
      }

      // Feed real aerodynamic downwash & tail-dip ("蜻蜓点水") events to the water surface
      if (bridge && !reduced) {
        bridge.disturbFromDragonfly(
          flight.x,
          flight.y,
          flight.vx,
          flight.vy,
          flight.downwash,
          flight.tailDipEvent,
        );
      }

      const worldPos = screenToWorld(flight.x, flight.y);
      // Match the visual size of the original showcase (~280px span) with subtle depth perspective
      const visualScale = worldPos.halfH * 2 * (w <= 768 ? 0.23 : 0.255);
      rig.scale.setScalar(visualScale);

      const hoverBlend = flight.mode === 'hover_perch' ? 0.65 : 0.12;
      const bobY = reduced ? 0 : (Math.sin(t * 2.2) * 0.025 + Math.sin(t * 3.9) * 0.008) * hoverBlend;
      const bobX = reduced ? 0 : Math.cos(t * 1.4) * 0.014 * hoverBlend;

      rig.position.set(worldPos.x + bobX, worldPos.y + bobY, flight.z);
      rig.quaternion.copy(flight.quaternion);

      renderer.render(scene, camera);
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!disposed && !rafId) {
        clock.getDelta();
        rafId = window.requestAnimationFrame(tick);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', resize);
      disposeThreeObject(scene);
      disposables.forEach((d) => d.dispose());
      envTarget.dispose();
      pmrem.dispose();
      disposeWebGLRenderer(renderer);
      renderer.domElement.remove();
    };
  }, []);

  return <div className="agent-dragonfly" ref={hostRef} aria-hidden="true" />;
}
