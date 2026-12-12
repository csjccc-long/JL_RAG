import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const LOCAL_BEE_GLB = '/melli-bee.glb';
const LOCAL_WING_TEX = '/melli-bee-wing.png';
const CARD_SELECTOR = '.ks-kb, .ks-overview, .ks-empty';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function lerpAngleDeg(a: number, b: number, t: number) {
  const d = ((b - a + 540) % 360) - 180;
  return a + d * t;
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Determine whether a triangle centroid in melli-bee.glb's native model space
 * belongs to the six chitinous legs (excluding fuzzy thorax/abdomen core and antennae).
 */
function isLegCentroid(x: number, y: number, z: number): boolean {
  // Exclude forward-extending antennae near the head (+Z, upper)
  if (z > 0.52 && y > -0.22) return false;
  // Exclude head + thorax fuzzy core ellipsoid
  const dThorax =
    (x / 0.38) ** 2 + ((y - 0.08) / 0.4) ** 2 + ((z - 0.24) / 0.5) ** 2;
  if (dThorax < 1.0) return false;
  // Exclude full abdomen + underside fuzzy belly ellipsoid
  const dAbdomen =
    (x / 0.38) ** 2 + ((y + 0.14) / 0.42) ** 2 + ((z + 0.36) / 0.54) ** 2;
  if (dAbdomen < 1.0) return false;
  // Six chitinous legs splay outward & downward outside the torso
  return y < 0.04;
}

type LegId = 0 | 1 | 2 | 3 | 4 | 5;
// 0: L1 (front-left), 1: R1 (front-right), 2: L2 (mid-left), 3: R2 (mid-right), 4: L3 (rear-left), 5: R3 (rear-right)

type LegRig = {
  id: LegId;
  side: -1 | 1; // -1 = -X, +1 = +X
  tier: 0 | 1 | 2; // 0 = front, 1 = mid, 2 = rear
  tripodGroup: 0 | 1; // Alternating tripod gait: (L1,R2,L3)=0 vs (R1,L2,R3)=1
  group: THREE.Group;
  mesh: THREE.Mesh;
  edges: THREE.LineSegments;
  pivot: THREE.Vector3;
};

type HeadUniforms = {
  uHeadYaw: { value: number };
  uHeadPitch: { value: number };
  uHeadRoll: { value: number };
  uCardClipActive: { value: number };
  uCardTopWorldY: { value: number };
};

type CardClipUniforms = {
  uCardClipActive: { value: number };
  uCardTopWorldY: { value: number };
};

/**
 * Classify a leg triangle centroid into one of the 6 anatomical legs (L1,R1,L2,R2,L3,R3).
 */
function classifyLeg(cx: number, cz: number): LegId {
  const right = cx >= 0 ? 1 : 0;
  if (cz > 0.1) return (0 + right) as LegId; // Front pair
  if (cz > -0.24) return (2 + right) as LegId; // Middle pair
  return (4 + right) as LegId; // Rear pair
}

/**
 * Split a merged bee mesh into:
 *  - bodyGeo: original fuzzy head/thorax/abdomen/antennae with smooth `aHeadWeight` for neck rotation
 *  - legGeos: 6 individual faceted crystalline leg geometries centered around their coxa pivots
 */
function splitBodyAndArticulatedLegs(sourceGeo: THREE.BufferGeometry): {
  bodyGeo: THREE.BufferGeometry;
  legParts: Array<{ id: LegId; geo: THREE.BufferGeometry; pivot: THREE.Vector3 }>;
} {
  const nonIndexed = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
  const pos = nonIndexed.getAttribute('position') as THREE.BufferAttribute;
  const norm = nonIndexed.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uv = nonIndexed.getAttribute('uv') as THREE.BufferAttribute | undefined;

  const bodyPos: number[] = [];
  const bodyNorm: number[] = [];
  const bodyUv: number[] = [];
  const bodyHeadW: number[] = [];

  const legBuckets: Array<{ pos: number[]; uv: number[] }> = Array.from({ length: 6 }, () => ({
    pos: [],
    uv: [],
  }));

  for (let i = 0; i < pos.count; i += 3) {
    const x0 = pos.getX(i), y0 = pos.getY(i), z0 = pos.getZ(i);
    const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1);
    const x2 = pos.getX(i + 2), y2 = pos.getY(i + 2), z2 = pos.getZ(i + 2);

    const cx = (x0 + x1 + x2) / 3;
    const cy = (y0 + y1 + y2) / 3;
    const cz = (z0 + z1 + z2) / 3;

    if (isLegCentroid(cx, cy, cz)) {
      const id = classifyLeg(cx, cz);
      const bucket = legBuckets[id];
      bucket.pos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
      if (uv) {
        bucket.uv.push(
          uv.getX(i), uv.getY(i),
          uv.getX(i + 1), uv.getY(i + 1),
          uv.getX(i + 2), uv.getY(i + 2),
        );
      }
    } else {
      bodyPos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
      // Smooth neck weight for vertices in front of neck hinge (z ~ 0.31..0.46)
      bodyHeadW.push(
        smoothstep(0.28, 0.45, z0),
        smoothstep(0.28, 0.45, z1),
        smoothstep(0.28, 0.45, z2),
      );
      if (norm) {
        bodyNorm.push(
          norm.getX(i), norm.getY(i), norm.getZ(i),
          norm.getX(i + 1), norm.getY(i + 1), norm.getZ(i + 1),
          norm.getX(i + 2), norm.getY(i + 2), norm.getZ(i + 2),
        );
      }
      if (uv) {
        bodyUv.push(
          uv.getX(i), uv.getY(i),
          uv.getX(i + 1), uv.getY(i + 1),
          uv.getX(i + 2), uv.getY(i + 2),
        );
      }
    }
  }

  const bodyGeo = new THREE.BufferGeometry();
  bodyGeo.setAttribute('position', new THREE.Float32BufferAttribute(bodyPos, 3));
  bodyGeo.setAttribute('aHeadWeight', new THREE.Float32BufferAttribute(bodyHeadW, 1));
  if (bodyNorm.length) {
    bodyGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bodyNorm, 3));
  } else {
    bodyGeo.computeVertexNormals();
  }
  if (bodyUv.length) {
    bodyGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bodyUv, 2));
  }

  const qStep = 0.032;
  const legParts: Array<{ id: LegId; geo: THREE.BufferGeometry; pivot: THREE.Vector3 }> = [];

  for (let id = 0 as LegId; id < 6; id = (id + 1) as LegId) {
    const b = legBuckets[id];
    if (b.pos.length === 0) continue;

    // Estimate coxa (hip) pivot near the uppermost, innermost vertices of this leg
    let maxY = -Infinity;
    let sumX = 0, sumY = 0, sumZ = 0, topCount = 0;
    for (let i = 0; i < b.pos.length; i += 3) {
      if (b.pos[i + 1] > maxY) maxY = b.pos[i + 1];
    }
    for (let i = 0; i < b.pos.length; i += 3) {
      if (b.pos[i + 1] >= maxY - 0.14) {
        sumX += b.pos[i];
        sumY += b.pos[i + 1];
        sumZ += b.pos[i + 2];
        topCount++;
      }
    }
    const pivot =
      topCount > 0
        ? new THREE.Vector3(sumX / topCount, sumY / topCount, sumZ / topCount)
        : new THREE.Vector3(0, -0.1, 0);

    // Preserve original model-space coords for consistent black-yellow crystal banding,
    // while offsetting geometry positions relative to the hip pivot for clean articulation.
    const localPos = new Float32Array(b.pos.length);
    const crystalRef = new Float32Array(b.pos.length);
    for (let i = 0; i < b.pos.length; i += 3) {
      const ox = b.pos[i];
      const oy = b.pos[i + 1];
      const oz = b.pos[i + 2];
      const qx = Math.round(ox / qStep) * qStep;
      const qy = Math.round(oy / qStep) * qStep;
      const qz = Math.round(oz / qStep) * qStep;
      const fx = ox * 0.24 + qx * 0.76;
      const fy = oy * 0.24 + qy * 0.76;
      const fz = oz * 0.24 + qz * 0.76;
      crystalRef[i] = fx;
      crystalRef[i + 1] = fy;
      crystalRef[i + 2] = fz;
      localPos[i] = fx - pivot.x;
      localPos[i + 1] = fy - pivot.y;
      localPos[i + 2] = fz - pivot.z;
    }

    const legGeo = new THREE.BufferGeometry();
    legGeo.setAttribute('position', new THREE.BufferAttribute(localPos, 3));
    legGeo.setAttribute('aCrystalRef', new THREE.BufferAttribute(crystalRef, 3));
    if (b.uv.length) {
      legGeo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    }
    legGeo.computeVertexNormals();
    legParts.push({ id, geo: legGeo, pivot });
  }

  nonIndexed.dispose();
  return { bodyGeo, legParts };
}

/**
 * Inject GPU neck-hinge head rotation and card-top-edge depth occlusion into the bee's body material
 * so the head turns smoothly toward the camera while the underside behind the card top lip is cleanly occluded.
 */
function attachHeadTurnShader(mat: THREE.MeshStandardMaterial, uniforms: HeadUniforms) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHeadYaw = uniforms.uHeadYaw;
    shader.uniforms.uHeadPitch = uniforms.uHeadPitch;
    shader.uniforms.uHeadRoll = uniforms.uHeadRoll;
    shader.uniforms.uCardClipActive = uniforms.uCardClipActive;
    shader.uniforms.uCardTopWorldY = uniforms.uCardTopWorldY;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aHeadWeight;
        uniform float uHeadYaw;
        uniform float uHeadPitch;
        uniform float uHeadRoll;
        varying float vBodyWorldY;
        vec3 rotateHeadVec(vec3 v, float yaw, float pitch, float roll) {
          // Roll around Z
          float cr = cos(roll), sr = sin(roll);
          v = vec3(v.x * cr - v.y * sr, v.x * sr + v.y * cr, v.z);
          // Pitch around X
          float cp = cos(pitch), sp = sin(pitch);
          v = vec3(v.x, v.y * cp - v.z * sp, v.y * sp + v.z * cp);
          // Yaw around Y
          float cy = cos(yaw), sy = sin(yaw);
          v = vec3(v.x * cy + v.z * sy, v.y, -v.x * sy + v.z * cy);
          return v;
        }`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        if (aHeadWeight > 0.001) {
          objectNormal = normalize(rotateHeadVec(
            objectNormal,
            uHeadYaw * aHeadWeight,
            uHeadPitch * aHeadWeight,
            uHeadRoll * aHeadWeight
          ));
        }`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        if (aHeadWeight > 0.001) {
          vec3 neckPivot = vec3(0.0, 0.04, 0.33);
          vec3 rel = transformed - neckPivot;
          rel = rotateHeadVec(
            rel,
            uHeadYaw * aHeadWeight,
            uHeadPitch * aHeadWeight,
            uHeadRoll * aHeadWeight
          );
          transformed = neckPivot + rel;
        }`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vBodyWorldY = (modelMatrix * vec4(transformed, 1.0)).y;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uCardClipActive;
        uniform float uCardTopWorldY;
        varying float vBodyWorldY;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if (uCardClipActive > 0.5 && vBodyWorldY < uCardTopWorldY) discard;`,
      );
  };
  mat.customProgramCacheKey = () => 'melli-bee-body-headturn-clip-v2';
}

/**
 * Create translucent obsidian-black to amber-gold crystalline chitin material.
 * When `clipBehindCard` is true (far-side legs), fragments below the card's top border are
 * occluded behind the card; camera-facing (near-side) legs omit clipping so they grip ON TOP of the card layer.
 */
function createCrystalLegMaterial(
  baseMap: THREE.Texture | null,
  clipUniforms: CardClipUniforms,
  clipBehindCard: boolean,
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ffd34d'),
    map: baseMap,
    emissive: new THREE.Color('#2a1c02'),
    emissiveIntensity: 0.24,
    roughness: 0.08,
    metalness: 0.14,
    transmission: 0.62,
    ior: 1.66,
    thickness: 0.48,
    attenuationColor: new THREE.Color('#d99614'),
    attenuationDistance: 0.38,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    iridescence: 0.55,
    iridescenceIOR: 1.44,
    iridescenceThicknessRange: [160, 420],
    envMapIntensity: 2.0,
    flatShading: true,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCardClipActive = clipUniforms.uCardClipActive;
    shader.uniforms.uCardTopWorldY = clipUniforms.uCardTopWorldY;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 aCrystalRef;
        varying vec3 vCrystalLocalPos;
        varying float vLegWorldY;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vCrystalLocalPos = aCrystalRef;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vLegWorldY = (modelMatrix * vec4(transformed, 1.0)).y;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uCardClipActive;
        uniform float uCardTopWorldY;
        varying vec3 vCrystalLocalPos;
        varying float vLegWorldY;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        clipBehindCard
          ? `#include <clipping_planes_fragment>
        if (uCardClipActive > 0.5 && vLegWorldY < uCardTopWorldY) discard;`
          : `#include <clipping_planes_fragment>`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // High-contrast obsidian-black to vivid amber-gold crystal gradient along each leg
        float radial = clamp(length(vCrystalLocalPos.xz) * 1.15, 0.0, 1.0);
        float vertical = clamp((vCrystalLocalPos.y + 0.58) / 0.62, 0.0, 1.0);
        float bandWave = 0.5 + 0.5 * sin(vCrystalLocalPos.y * 21.0 + radial * 10.5);
        float yellowFactor = clamp(mix(1.0 - vertical * 0.85, bandWave, 0.58), 0.0, 1.0);
        vec3 obsidianBlack = vec3(0.02, 0.018, 0.026);
        vec3 deepAmber = vec3(0.68, 0.38, 0.02);
        vec3 crystalGold = vec3(1.0, 0.84, 0.14);
        vec3 gradColor = mix(
          obsidianBlack,
          mix(deepAmber, crystalGold, smoothstep(0.45, 0.90, yellowFactor)),
          smoothstep(0.28, 0.78, yellowFactor)
        );
        diffuseColor.rgb = mix(diffuseColor.rgb * 0.65, gradColor, 0.84);`,
      )
      .replace(
        '#include <dithering_fragment>',
        `// Crisp crystal Fresnel rim & translucent core modulation
        vec3 viewDirFrag = normalize(vViewPosition);
        float ndv = abs(dot(normalize(normal), viewDirFrag));
        float fresnel = pow(1.0 - clamp(ndv, 0.0, 1.0), 2.2);
        gl_FragColor.rgb += vec3(1.0, 0.86, 0.34) * fresnel * 0.65;
        gl_FragColor.a = clamp(mix(0.56, 0.95, fresnel), 0.52, 0.96);
        #include <dithering_fragment>`,
      );
  };
  mat.customProgramCacheKey = () =>
    clipBehindCard ? 'melli-bee-crystal-legs-far-v3' : 'melli-bee-crystal-legs-near-v3';

  return mat;
}

/** Soft elliptical contact shadow placed directly under the perched bee's feet on the card top edge. */
function createContactShadowMesh(): {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  tex: THREE.CanvasTexture;
  geo: THREE.PlaneGeometry;
} {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 32, 4, 64, 32, 60);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
  grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.28)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 64);
  const tex = new THREE.CanvasTexture(c);
  const geo = new THREE.PlaneGeometry(0.95, 0.24);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 0;
  return { mesh, mat, tex, geo };
}

export function DatasetMelliBee() {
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
    renderer.toneMappingExposure = 1.18;
    renderer.domElement.className = 'ks-melli-bee__canvas';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      30,
      window.innerWidth / window.innerHeight,
      0.1,
      100,
    );
    camera.position.set(0, 0, 10);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();

    scene.add(new THREE.HemisphereLight(0xf2eeff, 0x7a62c9, 1.35));
    const dl1 = new THREE.DirectionalLight(0xfff1d6, 2.8);
    dl1.position.set(3, 5, 6);
    scene.add(dl1);
    const dl2 = new THREE.DirectionalLight(0xc8b8ff, 2.2);
    dl2.position.set(-5, 2, -4);
    scene.add(dl2);
    const crystalRim = new THREE.DirectionalLight(0xffe28a, 1.65);
    crystalRim.position.set(2, -4, 4);
    scene.add(crystalRim);

    const flight = new THREE.Group();
    const beeRoot = new THREE.Group();
    const holder = new THREE.Group();
    flight.add(beeRoot);
    beeRoot.add(holder);
    scene.add(flight);

    const shadow = createContactShadowMesh();
    scene.add(shadow.mesh);

    const cardClipUniforms: CardClipUniforms = {
      uCardClipActive: { value: 0 },
      uCardTopWorldY: { value: -999 },
    };

    const headUniforms: HeadUniforms = {
      uHeadYaw: { value: 0 },
      uHeadPitch: { value: 0 },
      uHeadRoll: { value: 0 },
      uCardClipActive: cardClipUniforms.uCardClipActive,
      uCardTopWorldY: cardClipUniforms.uCardTopWorldY,
    };

    const wingFlaps: THREE.Group[] = [];
    const legRigs: LegRig[] = [];
    let nearLegMatRef: THREE.MeshPhysicalMaterial | null = null;
    let farLegMatRef: THREE.MeshPhysicalMaterial | null = null;
    const disposables: Array<{ dispose: () => void }> = [
      shadow.geo,
      shadow.mat,
      shadow.tex,
    ];
    let loaded = false;
    // Normalized distance from bee center down to the lowest foot tip (in bee-unit space)
    let footBottomOffset = -0.34;

    const createWings = (anchor: THREE.Vector3) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (disposed) return;
        const c = document.createElement('canvas');
        c.width = 1024;
        c.height = 576;
        const x = c.getContext('2d');
        if (!x) return;
        x.drawImage(img, 0, 0, 1024, 576);
        const d = x.getImageData(0, 0, 1024, 576);
        const p = d.data;
        for (let i = 0; i < p.length; i += 4) {
          const l = (p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11) / 255;
          p[i + 3] = clamp((l - 0.035) * 4.2, 0, 1) * 255;
          p[i] = Math.min(255, p[i] * 1.5 + 30);
          p[i + 1] = Math.min(255, p[i + 1] * 1.5 + 30);
          p[i + 2] = Math.min(255, p[i + 2] * 1.5 + 40);
        }
        x.putImageData(d, 0, 0);

        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        disposables.push(tex);

        const makeMat = (op: number) => {
          const m = new THREE.MeshBasicMaterial({
            map: tex,
            transparent: true,
            opacity: op,
            side: THREE.DoubleSide,
            depthWrite: false,
            color: 0xffffff,
          });
          disposables.push(m);
          return m;
        };

        const wingPairs: Array<[number, number, number, number]> = [
          [0.72, -0.42, 0, 0.02],
          [0.52, -0.95, -0.5, -0.01],
        ];
        const ghostLayers: Array<[number, number]> = [
          [0, 0.95],
          [0.55, 0.28],
          [-0.55, 0.28],
        ];

        wingPairs.forEach(([span, sweep, phase, lift]) => {
          for (const side of [1, -1]) {
            const sg = new THREE.Group();
            sg.position.copy(anchor);
            sg.scale.z = side;
            const sweepG = new THREE.Group();
            sweepG.rotation.y = sweep;
            sweepG.position.y = lift;
            sg.add(sweepG);

            ghostLayers.forEach(([off, op], layerIdx) => {
              const flap = new THREE.Group();
              flap.userData.phase = phase + off;
              flap.userData.isGhost = layerIdx > 0;
              flap.userData.baseOpacity = op;
              const geo = new THREE.PlaneGeometry(span, (span * 9) / 16);
              geo.translate(span / 2 - span * 0.03, 0, 0);
              geo.rotateX(-Math.PI / 2);
              geo.rotateY(-Math.PI / 2);
              disposables.push(geo);
              const mesh = new THREE.Mesh(geo, makeMat(op));
              flap.userData.mesh = mesh;
              flap.add(mesh);
              sweepG.add(flap);
              wingFlaps.push(flap);
            });
            beeRoot.add(sg);
          }
        });
      };
      img.src = LOCAL_WING_TEX;
    };

    const loader = new GLTFLoader();
    loader.load(
      LOCAL_BEE_GLB,
      (gltf) => {
        if (disposed) return;
        const model = gltf.scene;
        const meshesToSplit: THREE.Mesh[] = [];
        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.frustumCulled = false;
            meshesToSplit.push(mesh);
          }
        });

        for (const origMesh of meshesToSplit) {
          const origMat = (
            Array.isArray(origMesh.material) ? origMesh.material[0] : origMesh.material
          ) as THREE.MeshStandardMaterial;
          if (origMat && 'envMapIntensity' in origMat) {
            origMat.envMapIntensity = 0.72;
            attachHeadTurnShader(origMat, headUniforms);
          }

          const { bodyGeo, legParts } = splitBodyAndArticulatedLegs(origMesh.geometry);
          disposables.push(bodyGeo);

          origMesh.geometry.dispose();
          origMesh.geometry = bodyGeo;

          const nearLegMat = createCrystalLegMaterial(
            origMat?.map ?? null,
            cardClipUniforms,
            false,
          );
          const farLegMat = createCrystalLegMaterial(
            origMat?.map ?? null,
            cardClipUniforms,
            true,
          );
          nearLegMatRef = nearLegMat;
          farLegMatRef = farLegMat;
          const edgeMat = new THREE.LineBasicMaterial({
            color: 0xffe48a,
            transparent: true,
            opacity: 0.34,
          });
          disposables.push(nearLegMat, farLegMat, edgeMat);

          for (const part of legParts) {
            disposables.push(part.geo);
            const legGroup = new THREE.Group();
            legGroup.position.copy(part.pivot);

            const legMesh = new THREE.Mesh(part.geo, nearLegMat);
            legMesh.frustumCulled = false;
            legMesh.renderOrder = 4;

            const edgeGeo = new THREE.EdgesGeometry(part.geo, 24);
            disposables.push(edgeGeo);
            const legEdges = new THREE.LineSegments(edgeGeo, edgeMat);
            legEdges.frustumCulled = false;
            legEdges.renderOrder = 5;

            legGroup.add(legMesh, legEdges);
            origMesh.add(legGroup);

            const side: -1 | 1 = part.id % 2 === 0 ? -1 : 1;
            const tier = Math.floor(part.id / 2) as 0 | 1 | 2;
            // Alternating tripod gait:
            // Group 0: L1(0), R2(3), L3(4)
            // Group 1: R1(1), L2(2), R3(5)
            const tripodGroup: 0 | 1 =
              part.id === 0 || part.id === 3 || part.id === 4 ? 0 : 1;

            legRigs.push({
              id: part.id,
              side,
              tier,
              tripodGroup,
              group: legGroup,
              mesh: legMesh,
              edges: legEdges,
              pivot: part.pivot.clone(),
            });
          }
        }

        model.rotation.set(0, Math.PI / 2, 0);
        holder.add(model);

        const box = new THREE.Box3().setFromObject(holder);
        const size = box.getSize(new THREE.Vector3());
        model.scale.setScalar(1 / Math.max(size.x, size.y, size.z, 0.001));
        box.setFromObject(holder);
        model.position.sub(box.getCenter(new THREE.Vector3()));
        box.setFromObject(holder);

        // Exact normalized distance from bee center to bottom of feet
        footBottomOffset = box.min.y;

        const anchor = new THREE.Vector3(
          box.min.x + (box.max.x - box.min.x) * 0.66,
          box.max.y * 0.86,
          (box.max.z - box.min.z) * 0.05,
        );
        createWings(anchor);
        loaded = true;
        host.classList.add('is-ready');
      },
      undefined,
      (err) => {
        console.warn('DatasetMelliBee: failed to load GLB', err);
      },
    );

    const screenToWorld = (clientX: number, clientY: number) => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
      const halfW = halfH * (w / h);
      const ndcX = (clientX / w) * 2 - 1;
      const ndcY = -((clientY / h) * 2 - 1);
      return { x: ndcX * halfW, y: ndcY * halfH, halfW, halfH };
    };

    const getHomeScreenPos = () => {
      const btn = document.querySelector('.ks-actions__create');
      if (btn) {
        const rect = btn.getBoundingClientRect();
        return {
          x: rect.left + rect.width * 0.44,
          y: rect.bottom + 114,
        };
      }
      return {
        x: window.innerWidth - 110,
        y: 244,
      };
    };

    const findCardUnderPoint = (clientX: number, clientY: number): HTMLElement | null => {
      const cards = document.querySelectorAll<HTMLElement>(CARD_SELECTOR);
      for (let i = 0; i < cards.length; i++) {
        const r = cards[i].getBoundingClientRect();
        if (
          r.width > 0 &&
          r.height > 0 &&
          clientX >= r.left &&
          clientX <= r.right &&
          clientY >= r.top &&
          clientY <= r.bottom
        ) {
          return cards[i];
        }
      }
      return null;
    };

    const initialHome = getHomeScreenPos();
    const startWorld = screenToWorld(initialHome.x, initialHome.y);

    // Unified flight + card-perching + tripod-crawling + curious-head-turn state
    const state = {
      x: startWorld.x,
      y: startWorld.y,
      vx: 0,
      vy: 0,
      targetScreenX: initialHome.x,
      targetScreenY: initialHome.y,
      hasPointer: false,
      yaw: 142,
      pitch: 6,
      roll: -4,
      mouseNx: 0,
      mouseNy: 0,

      // Card perching state
      hoveredCard: null as HTMLElement | null,
      /** Horizontal anchor ratio (0..1) along the hovered card's top edge. */
      perchRatio: 0.5,
      /** 0 = airborne, 1 = feet firmly gripping card top edge. */
      perchBlend: 0,
      /** Landing impact shock-absorption compression (decays to 0). */
      landSquash: 0,
      /** Total time spent perched on the current card (seconds). */
      perchDwell: 0,
      /** Current facing direction while perched: -1 (left, ~156°) or +1 (right, ~24°). */
      perchFacing: -1 as -1 | 1,

      // Ecological tripod-gait crawling along card top edge (short, calm, finite strolls)
      crawling: false,
      crawlTargetRatio: 0.5,
      crawlSpeedPx: 0,
      gaitPhase: 0,
      nextCrawlAt: 2.6,
      crawlCount: 0,
      maxCrawlsPerCard: 1,

      // Random curious head-turn toward camera (out of screen) then reset
      lookPhase: 'idle' as 'idle' | 'turn_in' | 'hold' | 'turn_out',
      lookTimer: 0,
      lookHoldDur: 1.0,
      nextLookAt: 1.5,
      headYaw: 0,
      headPitch: 0,
      headRoll: 0,
      lookRollSign: 1,
    };

    const scheduleNextLook = (nowDwell: number) => {
      state.nextLookAt = nowDwell + 2.4 + Math.random() * 3.0;
    };

    const scheduleNextCrawl = (nowDwell: number) => {
      // Calm pacing: first short crawl after ~2.2..3.6s; if allowed a rare 2nd, much later
      state.nextCrawlAt = nowDwell + (state.crawlCount === 0 ? 2.2 + Math.random() * 1.4 : 10 + Math.random() * 6);
    };

    const onPointerMove = (e: PointerEvent) => {
      state.hasPointer = true;
      state.mouseNx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      state.mouseNy = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);

      const card = findCardUnderPoint(e.clientX, e.clientY);
      if (card !== state.hoveredCard) {
        const wasPerched = state.perchBlend > 0.35;
        state.hoveredCard = card;
        state.crawling = false;
        state.perchDwell = 0;
        state.crawlCount = 0;
        state.maxCrawlsPerCard = 1;
        state.lookPhase = 'idle';
        state.lookTimer = 0;

        if (card) {
          const rect = card.getBoundingClientRect();
          const pad = Math.min(48, rect.width * 0.22);
          const clampedX = clamp(e.clientX, rect.left + pad, rect.right - pad);
          state.perchRatio = clamp((clampedX - rect.left) / Math.max(1, rect.width), 0.14, 0.86);
          state.perchFacing = clampedX >= rect.left + rect.width * 0.5 ? -1 : 1;
          scheduleNextLook(0);
          scheduleNextCrawl(0);
        } else if (wasPerched) {
          // Crisp biological takeoff hop impulse upward when leaving the card
          state.vy += 1.45;
        }
      }

      if (!card) {
        state.targetScreenX = clamp(e.clientX + 42, 72, window.innerWidth - 72);
        state.targetScreenY = clamp(e.clientY + 34, 72, window.innerHeight - 72);
      }
    };

    const onPointerLeave = () => {
      state.hasPointer = false;
      state.hoveredCard = null;
      state.crawling = false;
      state.lookPhase = 'idle';
      const home = getHomeScreenPos();
      state.targetScreenX = home.x;
      state.targetScreenY = home.y;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave);

    const resize = () => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (!state.hasPointer && !state.hoveredCard) {
        const home = getHomeScreenPos();
        state.targetScreenX = home.x;
        state.targetScreenY = home.y;
      }
    };
    resize();
    window.addEventListener('resize', resize);

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 随机相位种子，让每次进入知识库时蜜蜂在第三人称镜头内的游走轨迹自然不重复
    const chaseSeeds = {
      p1: Math.random() * Math.PI * 2,
      p2: Math.random() * Math.PI * 2,
      p3: Math.random() * Math.PI * 2,
      p4: Math.random() * Math.PI * 2,
      p5: Math.random() * Math.PI * 2,
    };
    const clock = new THREE.Clock();
    let rafId = 0;

    const tick = () => {
      rafId = window.requestAnimationFrame(tick);
      if (!loaded) return;

      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;

      const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
      const beeWorldScale = halfH * 2 * 0.145;
      // Foot bottom offset in world units so torso rests on top edge while near-side legs clasp over card face
      const footOffsetWorld = -footBottomOffset * beeWorldScale * 0.82;

      // --- 入场第三人称镜头跟随模式：蜜蜂背对镜头朝展厅俯冲飞行，并在镜头内有机随机游走 ---
      const introBridge = window.__ksIntroBridge;
      if (!reduced && introBridge?.active) {
        const p = clamp(introBridge.progress, 0, 1);
        const handoff = smoothstep(0.76, 1.0, p);
        const wanderEnv = Math.sin(p * Math.PI) * (1 - handoff * 0.75);

        // 在镜头内的随机多频游走，营造第三人称跟拍弹性感
        const wanderX =
          (Math.sin(t * 3.1 + chaseSeeds.p1) * 0.24 +
            Math.cos(t * 5.7 + chaseSeeds.p2) * 0.11) *
          wanderEnv;
        const wanderY =
          (Math.cos(t * 2.7 + chaseSeeds.p3) * 0.16 +
            Math.sin(t * 5.1 + chaseSeeds.p4) * 0.075) *
          wanderEnv;
        const wanderZ =
          (Math.sin(t * 3.6 + chaseSeeds.p5) * 0.52 +
            Math.cos(t * 6.1 + chaseSeeds.p1) * 0.18) *
          wanderEnv;

        const weaveVx =
          (Math.cos(t * 3.1 + chaseSeeds.p1) * 0.74 -
            Math.sin(t * 5.7 + chaseSeeds.p2) * 0.62) *
          wanderEnv;
        const weaveVy =
          (-Math.sin(t * 2.7 + chaseSeeds.p3) * 0.43 +
            Math.cos(t * 5.1 + chaseSeeds.p4) * 0.38) *
          wanderEnv;

        // 第三人称机位：位于画面偏中下方，随镜头围绕靠近逐渐平滑归位至常驻落点
        const chaseScreenX =
          window.innerWidth * (0.48 + wanderX * 0.55);
        const chaseScreenY =
          window.innerHeight * (0.58 - p * 0.08 + wanderY * 0.55);
        const chaseWorld = screenToWorld(chaseScreenX, chaseScreenY);
        const homePos = getHomeScreenPos();
        const homeWorld = screenToWorld(homePos.x, homePos.y);

        const bx = THREE.MathUtils.lerp(chaseWorld.x, homeWorld.x, handoff);
        const by = THREE.MathUtils.lerp(chaseWorld.y, homeWorld.y, handoff);
        const bz = (1 - handoff) * (0.65 + wanderZ);

        state.x = bx;
        state.y = by;
        state.vx = weaveVx * 2.0;
        state.vy = weaveVy * 2.0;
        state.perchBlend = 0;

        // 缩放随俯冲距离微幅呼吸，强化第三视角紧跟质感
        const chaseScale =
          beeWorldScale * THREE.MathUtils.lerp(1.38 + wanderZ * 0.18, 1.0, handoff);
        flight.position.set(bx, by, bz);
        flight.scale.setScalar(chaseScale);

        // yaw = -90° 时头部正对 -Z（背对观众飞入场景），叠加镜头围绕偏航与侧向游走转向
        const orbitYawDeg = THREE.MathUtils.radToDeg(introBridge.yawDelta) * 0.55;
        const chaseYaw = -90 + orbitYawDeg + weaveVx * 22;
        const desiredIntroYaw = lerpAngleDeg(chaseYaw, 142, handoff);
        state.yaw = lerpAngleDeg(state.yaw, desiredIntroYaw, 1 - Math.exp(-dt * 9.5));
        flight.rotation.set(0, -THREE.MathUtils.degToRad(state.yaw), 0);

        // 俯冲前倾 + 绕弯压翼滚转
        const chasePitch = -18 * (1 - p * 0.65) - weaveVy * 14;
        const chaseRoll = clamp(-orbitYawDeg * 0.65 - weaveVx * 28, -34, 34);
        state.pitch = THREE.MathUtils.lerp(chasePitch, 6, handoff);
        state.roll = THREE.MathUtils.lerp(chaseRoll, -4, handoff);
        beeRoot.rotation.set(
          THREE.MathUtils.degToRad(state.roll),
          0,
          THREE.MathUtils.degToRad(state.pitch),
          'YZX',
        );

        // 高速俯冲振翅
        const freq = 2 * Math.PI * (22 + introBridge.diveSpeed * 6);
        for (const flap of wingFlaps) {
          const phase = flap.userData.phase as number;
          const a = Math.sin(t * freq + phase);
          flap.rotation.x = -0.22 + a * 1.02;
          flap.rotation.y = a * 0.2;
          const mesh = flap.userData.mesh as THREE.Mesh | undefined;
          if (mesh) {
            const mat = mesh.material as THREE.MeshBasicMaterial;
            mat.opacity = flap.userData.baseOpacity as number;
          }
        }

        // 飞行姿态收腿
        for (const leg of legRigs) {
          leg.group.rotation.set(0.24, 0, leg.side * 0.12);
          leg.group.position.copy(leg.pivot);
        }

        shadow.mat.opacity = 0;
        shadow.mesh.visible = false;
        cardClipUniforms.uCardClipActive.value = 0;
        renderer.render(scene, camera);
        return;
      }

      // Clear card reference if it was unmounted from DOM
      if (state.hoveredCard && !document.body.contains(state.hoveredCard)) {
        state.hoveredCard = null;
        state.crawling = false;
      }

      if (state.hoveredCard) {
        const rect = state.hoveredCard.getBoundingClientRect();
        const padPx = Math.min(48, rect.width * 0.2);
        const minRatio = clamp(padPx / Math.max(1, rect.width), 0.1, 0.45);
        const maxRatio = 1 - minRatio;
        state.perchRatio = clamp(state.perchRatio, minRatio, maxRatio);

        const perchScreenX = rect.left + rect.width * state.perchRatio;
        const perchScreenY = rect.top;
        const cardEdgeWorld = screenToWorld(perchScreenX, perchScreenY);
        const targetX = cardEdgeWorld.x;
        const targetY = cardEdgeWorld.y + footOffsetWorld;

        const distToEdge = Math.hypot(targetX - state.x, targetY - state.y);

        if (state.perchBlend < 0.92 && distToEdge > 0.09) {
          // Approach & landing flare onto the card's top edge
          const stiffness = 13.5;
          const damping = 6.2;
          const ax = (targetX - state.x) * stiffness - state.vx * damping;
          const ay = (targetY - state.y) * stiffness - state.vy * damping;
          state.vx += ax * dt;
          state.vy += ay * dt;
          state.x += state.vx * dt;
          state.y += state.vy * dt;

          const nearFactor = clamp(1 - distToEdge / 0.55, 0, 1);
          state.perchBlend += (nearFactor - state.perchBlend) * Math.min(1, dt * 8);
        } else {
          // Touchdown & firm perch gripping on the card top edge
          if (state.perchBlend < 0.85) {
            state.landSquash = 1.0;
          }
          state.perchBlend = Math.min(1, state.perchBlend + dt * 7.5);
          state.perchDwell += dt;

          // --- Ecological tripod-gait crawling along the card top edge (short, calm stroll) ---
          if (
            !reduced &&
            !state.crawling &&
            state.lookPhase === 'idle' &&
            state.crawlCount < state.maxCrawlsPerCard &&
            state.perchDwell >= state.nextCrawlAt
          ) {
            const span = maxRatio - minRatio;
            if (span > 0.14) {
              const deltaDir =
                state.perchRatio > 0.62
                  ? -1
                  : state.perchRatio < 0.38
                    ? 1
                    : Math.random() > 0.5
                      ? 1
                      : -1;
              // Short, measured foraging stroll (~12%..20% of card width, ~55..95px)
              const stepSpan = (0.12 + Math.random() * 0.08) * deltaDir;
              state.crawlTargetRatio = clamp(state.perchRatio + stepSpan, minRatio, maxRatio);
              if (Math.abs(state.crawlTargetRatio - state.perchRatio) > 0.05) {
                state.crawling = true;
                state.crawlCount += 1;
                state.perchFacing = state.crawlTargetRatio >= state.perchRatio ? 1 : -1;
              } else {
                state.crawlCount = state.maxCrawlsPerCard;
              }
            } else {
              state.crawlCount = state.maxCrawlsPerCard;
            }
          }

          if (state.crawling) {
            const diffPx = (state.crawlTargetRatio - state.perchRatio) * rect.width;
            const absDiffPx = Math.abs(diffPx);
            const dir = diffPx >= 0 ? 1 : -1;
            state.perchFacing = dir;

            if (absDiffPx < 2.5) {
              state.crawling = false;
              state.crawlSpeedPx = 0;
              scheduleNextCrawl(state.perchDwell);
            } else {
              // Calm ecological bee walking speed (~13..22 px/sec) with distinct tripod step rhythm
              const desiredBaseSpeed = clamp(absDiffPx * 0.55, 13, 22);
              state.crawlSpeedPx += (desiredBaseSpeed - state.crawlSpeedPx) * Math.min(1, dt * 4.5);
              const stepFreq = 2 * Math.PI * (1.9 + (state.crawlSpeedPx / 22) * 0.6);
              state.gaitPhase += stepFreq * dt;
              // Pulsed forward stride thrust synced to front-pull + rear-push stance phase
              const stridePulse = 0.45 + 0.55 * Math.pow(Math.abs(Math.sin(state.gaitPhase)), 1.3);
              const movePx = dir * state.crawlSpeedPx * stridePulse * dt;
              state.perchRatio = clamp(
                state.perchRatio + movePx / Math.max(1, rect.width),
                minRatio,
                maxRatio,
              );
            }
          } else {
            state.crawlSpeedPx *= Math.exp(-dt * 8);
          }

          // Recompute exact world contact point after crawl step
          const liveWorld = screenToWorld(rect.left + rect.width * state.perchRatio, rect.top);
          const liveTargetY = liveWorld.y + footOffsetWorld;
          // Crisp adhesion to card edge (no floating drift while perched)
          const kLock = 1 - Math.exp(-dt * 20);
          state.vx = (liveWorld.x - state.x) / Math.max(dt, 0.008);
          state.vy = (liveTargetY - state.y) / Math.max(dt, 0.008);
          state.x += (liveWorld.x - state.x) * kLock;
          state.y += (liveTargetY - state.y) * kLock;

          // --- Random curious head-turn toward camera (out of screen) then reset ---
          if (!reduced && state.lookPhase === 'idle' && !state.crawling && state.perchDwell >= state.nextLookAt) {
            state.lookPhase = 'turn_in';
            state.lookTimer = 0;
            state.lookHoldDur = 0.85 + Math.random() * 0.75;
            state.lookRollSign = Math.random() > 0.5 ? 1 : -1;
          }
        }
      } else {
        // Airborne delayed mouse-following flight mode
        state.perchBlend = Math.max(0, state.perchBlend - dt * 6.5);
        state.perchDwell = 0;
        state.crawling = false;
        state.crawlSpeedPx = 0;
        state.lookPhase = 'idle';

        if (!state.hasPointer) {
          const home = getHomeScreenPos();
          state.targetScreenX = home.x;
          state.targetScreenY = home.y;
        }
        const targetW = screenToWorld(state.targetScreenX, state.targetScreenY);

        // Second-order damped spring for deliberate delayed mouse following
        const stiffness = reduced ? 18 : 7.5;
        const damping = reduced ? 8.5 : 4.2;
        const ax = (targetW.x - state.x) * stiffness - state.vx * damping;
        const ay = (targetW.y - state.y) * stiffness - state.vy * damping;
        state.vx += ax * dt;
        state.vy += ay * dt;
        state.x += state.vx * dt;
        state.y += state.vy * dt;
      }

      // Decay landing impact squash smoothly
      state.landSquash *= Math.exp(-dt * 11);

      // Update curious head-turn state machine (neck turns to face camera, holds, then resets)
      let targetHeadYaw = 0;
      let targetHeadPitch = 0;
      let targetHeadRoll = 0;
      if (state.lookPhase !== 'idle') {
        state.lookTimer += dt;
        // Exact yaw delta required in model space for head (+Z) to face camera (+Z world)
        const desiredCameraYaw = clamp(THREE.MathUtils.degToRad(state.yaw - 90), -0.95, 0.95);
        if (state.lookPhase === 'turn_in') {
          const p = clamp(state.lookTimer / 0.34, 0, 1);
          const e = 1 - Math.pow(1 - p, 3);
          targetHeadYaw = desiredCameraYaw * e;
          targetHeadPitch = -0.14 * e; // Slight curious chin lift toward viewer
          targetHeadRoll = 0.16 * state.lookRollSign * e;
          if (p >= 1) {
            state.lookPhase = 'hold';
            state.lookTimer = 0;
          }
        } else if (state.lookPhase === 'hold') {
          targetHeadYaw = desiredCameraYaw + Math.sin(state.lookTimer * 3.2) * 0.04;
          targetHeadPitch = -0.14 + Math.sin(state.lookTimer * 2.4) * 0.03;
          targetHeadRoll = 0.16 * state.lookRollSign + Math.cos(state.lookTimer * 2.8) * 0.04;
          if (state.lookTimer >= state.lookHoldDur) {
            state.lookPhase = 'turn_out';
            state.lookTimer = 0;
          }
        } else if (state.lookPhase === 'turn_out') {
          const p = clamp(state.lookTimer / 0.38, 0, 1);
          const e = 1 - p * p * (3 - 2 * p);
          targetHeadYaw = desiredCameraYaw * e;
          targetHeadPitch = -0.14 * e;
          targetHeadRoll = 0.16 * state.lookRollSign * e;
          if (p >= 1) {
            state.lookPhase = 'idle';
            state.lookTimer = 0;
            scheduleNextLook(state.perchDwell);
          }
        }
      }

      const airBlend = 1 - state.perchBlend;
      const speed = Math.hypot(state.vx, state.vy);
      const movingFactor = clamp(speed / 3.2, 0, 1);
      const crawlIntensity = clamp(state.crawlSpeedPx / 18, 0, 1) * state.perchBlend;

      // Ecological foraging head dip & gentle antennal scanning while crawling slowly
      if (state.lookPhase === 'idle' && crawlIntensity > 0.05) {
        targetHeadPitch = 0.14 * crawlIntensity + Math.sin(state.gaitPhase * 2) * 0.03 * crawlIntensity;
        targetHeadYaw = Math.sin(state.gaitPhase) * 0.09 * crawlIntensity;
        targetHeadRoll = Math.cos(state.gaitPhase) * 0.04 * crawlIntensity;
      }

      const kHead = 1 - Math.exp(-dt * 12);
      state.headYaw += (targetHeadYaw - state.headYaw) * kHead;
      state.headPitch += (targetHeadPitch - state.headPitch) * kHead;
      state.headRoll += (targetHeadRoll - state.headRoll) * kHead;
      headUniforms.uHeadYaw.value = state.headYaw;
      headUniforms.uHeadPitch.value = state.headPitch;
      headUniforms.uHeadRoll.value = state.headRoll;

      // Hover bobbing vanishes smoothly as feet lock onto the card edge
      const hoverY = reduced ? 0 : (Math.sin(t * 2.1) * 0.055 + Math.sin(t * 3.7) * 0.018) * airBlend;
      const hoverX = reduced ? 0 : Math.sin(t * 1.3) * 0.032 * airBlend;
      const hoverZ = reduced ? 0 : Math.sin(t * 0.9) * 0.12 * airBlend;

      // Subtle vertical body bob & landing compression while gripping / crawling on the card
      const crawlBobY =
        Math.abs(Math.sin(state.gaitPhase)) * 0.014 * crawlIntensity -
        state.landSquash * 0.035 * state.perchBlend;
      const perchSettleY = -0.025 * state.perchBlend;

      flight.position.set(
        state.x + hoverX,
        state.y + hoverY + perchSettleY + crawlBobY,
        hoverZ + 0.08 * state.perchBlend,
      );
      flight.scale.setScalar(beeWorldScale);

      // Heading (yaw):
      // - Perched: align body mostly along the card top edge (left ~156° or right ~24°),
      //   with a subtle 10° shoulder assist when glancing at the camera.
      // - Airborne: steer smoothly toward velocity vector.
      let desiredYaw = 142 + state.mouseNx * 14;
      if (state.perchBlend > 0.45) {
        const basePerchYaw = state.perchFacing < 0 ? 156 : 24;
        const lookAssist =
          state.lookPhase === 'turn_in' || state.lookPhase === 'hold'
            ? (90 - basePerchYaw) * 0.18
            : 0;
        const crawlWaddle = Math.sin(state.gaitPhase) * 3.2 * crawlIntensity;
        desiredYaw = basePerchYaw + lookAssist + crawlWaddle;
      } else if (speed > 0.35) {
        desiredYaw = state.vx >= 0 ? 32 : 148;
      }
      const kYaw = 1 - Math.exp(-dt * (state.perchBlend > 0.45 ? 5.5 : 3.0));
      state.yaw = lerpAngleDeg(state.yaw, desiredYaw, kYaw);
      flight.rotation.set(0, -THREE.MathUtils.degToRad(state.yaw), 0);

      // Body attitude (pitch & roll):
      // - Perched: level gripping posture tilted slightly forward onto the card edge,
      //   with subtle abdominal breathing and side-to-side tripod walking sway.
      // - Airborne: dynamic aerodynamic banking into turns.
      const airPitch = clamp(6 - state.vy * 5.2 + state.mouseNy * 5, -24, 24);
      const airRoll = clamp(-4 + state.vx * 6.5, -26, 26);
      const perchPitch =
        -5 + Math.sin(t * 2.6) * 1.4 - state.landSquash * 5.5 + Math.cos(state.gaitPhase * 2) * 1.8 * crawlIntensity;
      const perchRoll =
        6 * state.perchFacing + Math.sin(state.gaitPhase) * 4.5 * crawlIntensity;

      const desiredPitch = THREE.MathUtils.lerp(airPitch, perchPitch, state.perchBlend);
      const desiredRoll = THREE.MathUtils.lerp(airRoll, perchRoll, state.perchBlend);
      const kAtt = 1 - Math.exp(-dt * 5.2);
      state.pitch += (desiredPitch - state.pitch) * kAtt;
      state.roll += (desiredRoll - state.roll) * kAtt;

      beeRoot.rotation.set(
        THREE.MathUtils.degToRad(
          state.roll + (reduced ? 0 : Math.sin(t * 1.7) * 3.5 * airBlend),
        ),
        0,
        THREE.MathUtils.degToRad(
          state.pitch + (reduced ? 0 : Math.sin(t * 2.1 + 1) * 2.5 * airBlend),
        ),
        'YZX',
      );

      // --- Update card-edge depth occlusion so camera-facing (near-side) legs grip ON TOP of the card layer,
      //     while the far-side legs & lower torso sit naturally behind the card's top lip ---
      const nearSide: -1 | 1 =
        Math.sin(Math.PI / 2 - THREE.MathUtils.degToRad(state.yaw)) <= 0 ? 1 : -1;

      if (state.hoveredCard && state.perchBlend > 0.55) {
        const rect = state.hoveredCard.getBoundingClientRect();
        const cardEdgeW = screenToWorld(rect.left + rect.width * state.perchRatio, rect.top);
        cardClipUniforms.uCardClipActive.value = 1;
        cardClipUniforms.uCardTopWorldY.value = cardEdgeW.y;
      } else {
        cardClipUniforms.uCardClipActive.value = 0;
        cardClipUniforms.uCardTopWorldY.value = -999;
      }

      // --- Ecologically differentiated 6-leg physics:
      //     Front legs (tier 0): forward-reaching pulling & edge gripping
      //     Middle legs (tier 1): lateral stabilizing strut with subtle pivot assist (no forward bend)
      //     Rear legs (tier 2): backward-angled bracing & pushing thrust assist (never bent forward) ---
      for (const leg of legRigs) {
        const isNearSide = leg.side === nearSide;

        // Assign foreground (unclipped, over card) vs background (card-occluded) leg material
        if (nearLegMatRef && farLegMatRef) {
          const desiredMat =
            state.perchBlend > 0.55 && !isNearSide ? farLegMatRef : nearLegMatRef;
          if (leg.mesh.material !== desiredMat) {
            leg.mesh.material = desiredMat;
          }
          leg.mesh.renderOrder = isNearSide ? 6 : 2;
          leg.edges.renderOrder = isNearSide ? 7 : 3;
          // Hide far-side wireframe edges when perched so they never bleed over the card face
          leg.edges.visible = state.perchBlend <= 0.55 || isNearSide;
        }

        // 1) Airborne tuck posture (streamlined trailing downward-back)
        const airRotX = -0.18 * (leg.tier === 0 ? 0.6 : 1.1);
        const airRotZ = leg.side * 0.12;

        // 2) Perched gripping posture with clear anatomical specialization
        //    Near-side legs reach slightly lower to clasp over the front face of the card top edge!
        const nearClaspDrop = isNearSide ? -0.055 * state.perchBlend : 0.015 * state.perchBlend;
        const nearClaspFlare = isNearSide ? -0.08 * state.perchBlend : 0.06 * state.perchBlend;

        let gripRotX: number;
        let gripRotZ: number;
        if (leg.tier === 0) {
          // Front leg: reaches forward & downward to hook onto the card lip (kept as requested)
          gripRotX = 0.26 + state.landSquash * 0.14;
          gripRotZ = leg.side * (-0.10 + nearClaspFlare - state.landSquash * 0.12);
        } else if (leg.tier === 1) {
          // Middle leg: neutral-slightly-aft lateral strut for stability & pivot support
          gripRotX = -0.04 - state.landSquash * 0.04;
          gripRotZ = leg.side * (-0.18 + nearClaspFlare - state.landSquash * 0.14);
        } else {
          // Rear leg: angled backward as a braced pushing anchor (never bent forward)
          gripRotX = -0.28 - state.landSquash * 0.10;
          gripRotZ = leg.side * (-0.14 + nearClaspFlare - state.landSquash * 0.12);
        }

        // 3) Alternating tripod gait with biologically accurate tier roles
        const phase = state.gaitPhase + (leg.tripodGroup === 1 ? Math.PI : 0);
        const swingLift = Math.max(0, Math.sin(phase)); // 0 during ground stance, >0 during swing
        const stride = -Math.cos(phase); // +1 forward reach, -1 backward push

        let crawlRotX = 0;
        let crawlRotZ = 0;
        let crawlLiftY = 0;
        let crawlStepZ = 0;

        if (leg.tier === 0) {
          // Front leg: primary forward puller — reaches forward, hooks, pulls body along
          crawlRotX = stride * 0.26 * crawlIntensity;
          crawlRotZ = leg.side * (-swingLift * 0.22) * crawlIntensity;
          crawlLiftY = swingLift * 0.042 * crawlIntensity;
          crawlStepZ = stride * 0.048 * crawlIntensity;
        } else if (leg.tier === 1) {
          // Middle leg: subtle stabilizing pivot — small controlled stride, stays under center of mass
          crawlRotX = (-0.02 + stride * 0.11) * crawlIntensity;
          crawlRotZ = leg.side * (-swingLift * 0.14) * crawlIntensity;
          crawlLiftY = swingLift * 0.024 * crawlIntensity;
          crawlStepZ = stride * 0.020 * crawlIntensity;
        } else {
          // Rear leg: auxiliary pusher — pushes backward during stance, modest recovery without crossing forward
          crawlRotX = (-0.10 + stride * 0.13) * crawlIntensity;
          crawlRotZ = leg.side * (-swingLift * 0.15) * crawlIntensity;
          crawlLiftY = swingLift * 0.026 * crawlIntensity;
          crawlStepZ = (-0.016 + stride * 0.024) * crawlIntensity;
        }

        leg.group.rotation.set(
          THREE.MathUtils.lerp(airRotX, gripRotX, state.perchBlend) + crawlRotX,
          0,
          THREE.MathUtils.lerp(airRotZ, gripRotZ, state.perchBlend) + crawlRotZ,
        );
        leg.group.position.set(
          leg.pivot.x,
          leg.pivot.y + nearClaspDrop + crawlLiftY - state.landSquash * 0.022 * state.perchBlend,
          leg.pivot.z + crawlStepZ,
        );
      }

      // --- Wing physics: high-speed 17..24 Hz flapping in flight -> folded resting wings on card ---
      if (!reduced) {
        const freq = 2 * Math.PI * (17 + movingFactor * 7);
        const restTwitch = Math.sin(t * 3.4) * 0.025;
        for (const flap of wingFlaps) {
          const phase = flap.userData.phase as number;
          const a = Math.sin(t * freq + phase);
          const airX = -0.25 + a * 0.95;
          const airY = a * 0.18;
          // Folded back cleanly over thorax/abdomen when perched on a card
          const restX = 0.12 + restTwitch;
          const restY = -0.42;
          flap.rotation.x = THREE.MathUtils.lerp(airX, restX, state.perchBlend);
          flap.rotation.y = THREE.MathUtils.lerp(airY, restY, state.perchBlend);

          // Fade out motion-blur ghost wings when perched so resting wings look crisp & still
          const mesh = flap.userData.mesh as THREE.Mesh | undefined;
          if (mesh) {
            const mat = mesh.material as THREE.MeshBasicMaterial;
            const baseOp = flap.userData.baseOpacity as number;
            mat.opacity = flap.userData.isGhost
              ? baseOp * (1 - state.perchBlend * 0.92)
              : baseOp * (1 - state.perchBlend * 0.18);
          }
        }
      }

      // --- Ground contact shadow directly on the card's top border ---
      if (state.hoveredCard && state.perchBlend > 0.05) {
        const rect = state.hoveredCard.getBoundingClientRect();
        const edgeW = screenToWorld(rect.left + rect.width * state.perchRatio, rect.top);
        shadow.mesh.position.set(edgeW.x, edgeW.y + 0.015, 0.02);
        shadow.mesh.scale.setScalar(beeWorldScale * (0.85 + 0.2 * state.perchBlend));
        shadow.mat.opacity = 0.55 * state.perchBlend;
        shadow.mesh.visible = true;
      } else {
        shadow.mat.opacity = 0;
        shadow.mesh.visible = false;
      }

      renderer.render(scene, camera);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('resize', resize);
      disposables.forEach((d) => d.dispose());
      holder.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry?.dispose();
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mat) => mat?.dispose());
        }
      });
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div className="ks-melli-bee" ref={hostRef} aria-hidden="true" />;
}
