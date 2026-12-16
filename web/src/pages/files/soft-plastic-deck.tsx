import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';

export interface DeckBucketItem {
  id: string;
  label: string;
  subtitle: string;
  count: number;
  kind: 'all' | 'folder' | 'linked' | 'unlinked' | 'docs' | 'sheets' | 'media';
}

interface SoftPlasticDeckProps {
  buckets: DeckBucketItem[];
  activeIndex: number;
  loading: boolean;
  /** Incrementing this triggers a rapid carousel whip-spin with strong afterimage trails (残影) */
  spinTrigger?: number;
  onSelectIndex: (index: number) => void;
  onActivateCurrent: () => void;
}

export const RING_COUNT = 21; // 21 continuous cards (-10 .. 0 .. +10), dead center (0) is ALWAYS selected
const RING_HALF = (RING_COUNT - 1) / 2; // 10
const GHOST_LAYERS = 2; // 2 trailing 3D afterimage ghost layers (残影) during movement
export const CARD_W = 3.95;
export const CARD_H = 3.05;
export const DECK_HEIGHT_PX = 356;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function positiveMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/**
 * Generates an offscreen canvas texture with clean Skeleton-style rounded pill bars
 * representing document content inside each sleeve.
 */
function createDocumentTexture(
  label: string,
  count: number,
  isActive: boolean,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 400;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new THREE.CanvasTexture(canvas);
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Clean chunky Skeleton-style rounded pill bars
  const barPrimary = isActive
    ? 'rgba(255, 255, 255, 0.78)'
    : 'rgba(20, 28, 40, 0.34)';
  const barSecondary = isActive
    ? 'rgba(255, 255, 255, 0.54)'
    : 'rgba(20, 28, 40, 0.22)';

  ctx.fillStyle = barPrimary;
  ctx.beginPath();
  ctx.roundRect(46, 74, 376, 28, 14);
  ctx.fill();

  ctx.fillStyle = barSecondary;
  ctx.beginPath();
  ctx.roundRect(46, 128, 236, 28, 14);
  ctx.fill();

  ctx.fillStyle = barSecondary;
  ctx.beginPath();
  ctx.roundRect(46, 182, 304, 20, 10);
  ctx.fill();

  // Lower-left icon emblem
  ctx.fillStyle = isActive
    ? 'rgba(255, 255, 255, 0.32)'
    : 'rgba(15, 22, 32, 0.46)';
  ctx.beginPath();
  ctx.roundRect(46, 264, 34, 34, 9);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.beginPath();
  ctx.arc(63, 281, 6, 0, Math.PI * 2);
  ctx.fill();

  // Bottom label
  ctx.fillStyle = isActive
    ? 'rgba(255, 255, 255, 0.98)'
    : 'rgba(18, 26, 38, 0.66)';
  ctx.font =
    '600 24px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const displayLabel =
    label.length > 14 ? `${label.slice(0, 13)}…` : label;
  ctx.fillText(displayLabel, 46, 348);

  ctx.font =
    '600 22px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = isActive
    ? 'rgba(235, 255, 252, 0.94)'
    : 'rgba(18, 26, 38, 0.46)';
  ctx.fillText(String(count), 420, 348);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Evaluates the continuous 3D pose of a card at relative position `rel` (-10.5 .. +10.5)
 * where `rel = 0` is the dead-center selected card.
 * The selected card keeps the SAME sleek angled perspective (not flat facing the screen),
 * distinguishing itself purely through solid theme color and subtle lift.
 */
export function evaluatePose(rel: number) {
  const absR = Math.abs(rel);
  const sign = rel < 0 ? -1 : 1;

  // Tight, even spacing with just enough center breathing room so angled cards never overlap
  const x = sign * (0.72 * absR + 0.16 * Math.tanh(absR * 2.2));

  // Active solid blend: 1.0 at dead center (pure solid color), smoothly 0.0 on neighbors
  const active = 1.0 - smoothstep(0.12, 0.72, absR);

  // Keep the selected card at the same sleek side-angled perspective (+1.18 rad),
  // smoothly interpolating across rel ∈ (0, 1) to the mirrored right wing (-1.34 rad)
  const sideAngle = Math.max(1.04, 1.36 - Math.max(0, absR - 1) * 0.032);
  let rotY: number;
  if (rel <= 0) {
    // Left wing + center selected card: stays smoothly angled (+1.18 at center -> +1.34 -> +1.04)
    const centerT = smoothstep(0.0, 0.9, absR);
    rotY = 1.18 * (1 - centerT) + sideAngle * centerT;
  } else if (rel < 1) {
    // Smooth transition from center (+1.18) to right wing (-1.34)
    const t = smoothstep(0.0, 1.0, rel);
    rotY = 1.18 * (1 - t) + -1.36 * t;
  } else {
    rotY = -sideAngle;
  }

  const rotX = -0.15;

  // Gentle outward arc toward screen + subtle elevation for the selected card
  const z = Math.pow(absR / RING_HALF, 1.6) * 0.65 - 0.16 + active * 0.24;
  const y = active * 0.12;

  // Consistent soft-plastic flex across the entire stack (including center selected card)
  const centerFlex = Math.exp(-Math.max(0, absR - 0.4) * 0.55) * 0.14;
  const bendDir = rel <= 0 ? 1 : -1;
  const bend = bendDir * (0.10 + centerFlex);
  const curl = -bendDir * (0.07 + centerFlex * 0.35);

  const edgeFade =
    active > 0.5
      ? 1.0
      : Math.max(0.0, 1.0 - Math.pow(absR / (RING_HALF + 0.3), 2.3));

  return { x, y, z, rotX, rotY, bend, curl, active, edgeFade };
}

const VERTEX_SHADER = /* glsl */ `
  uniform float uBend;
  uniform float uSway;
  uniform float uCurl;
  uniform float uTime;
  uniform float uPhase;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec3 pos = position;

    float nx = (uv.x - 0.5) * 2.0;
    float ny = (uv.y - 0.5) * 2.0;

    float breath = sin(uTime * 1.1 + uPhase + ny * 0.6) * 0.012;
    float curveX = (uBend + uSway + breath) * (nx * nx * 0.42 + nx * 0.14 * ny);
    float curveY = uCurl * sin(ny * 1.5707963) * (0.3 + 0.7 * abs(nx));
    float topFlex = max(0.0, ny) * max(0.0, ny) * (uBend * 0.18 + uSway * 0.32);

    pos.z += curveX + curveY + topFlex;
    pos.x *= 1.0 - abs(uBend + uSway) * 0.028;

    float dZdX = (uBend + uSway + breath) * (0.84 * nx + 0.14 * ny);
    float dZdY = uCurl * 1.5707963 * cos(ny * 1.5707963) * (0.3 + 0.7 * abs(nx));
    vec3 bentNormal = normalize(vec3(-dZdX * 0.42, -dZdY * 0.42, 1.0));

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * bentNormal);

    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uDocTex;
  uniform sampler2D uActiveTex;
  uniform float uActive;
  uniform float uHover;
  uniform float uOpacity;
  uniform float uEdgeFade;
  uniform float uGhost;
  uniform float uMotion;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  float roundedBoxSDF(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec4 sampleFrostedDoc(sampler2D tex, vec2 uv, float blurRadius) {
    if (blurRadius <= 0.0005) {
      return texture2D(tex, uv);
    }
    vec4 sum = texture2D(tex, uv) * 0.24;
    vec2 o1 = vec2(blurRadius, 0.0);
    vec2 o2 = vec2(0.0, blurRadius);
    vec2 o3 = vec2(blurRadius * 0.72, blurRadius * 0.72);
    vec2 o4 = vec2(blurRadius * 0.72, -blurRadius * 0.72);

    sum += texture2D(tex, uv + o1) * 0.11;
    sum += texture2D(tex, uv - o1) * 0.11;
    sum += texture2D(tex, uv + o2) * 0.11;
    sum += texture2D(tex, uv - o2) * 0.11;
    sum += texture2D(tex, uv + o3) * 0.08;
    sum += texture2D(tex, uv - o3) * 0.08;
    sum += texture2D(tex, uv + o4) * 0.08;
    sum += texture2D(tex, uv - o4) * 0.08;
    return sum;
  }

  void main() {
    vec2 centered = vUv - 0.5;
    float d = roundedBoxSDF(centered, vec2(0.492, 0.488), 0.072);
    if (d > 0.0) discard;

    float aa = smoothstep(0.0, -0.012, d);
    float rimMask = smoothstep(-0.044, -0.004, d) * aa;

    vec3 N = normalize(vNormalView);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(vViewPos);
    float NdotV = clamp(abs(dot(N, V)), 0.0, 1.0);

    float fresnel = pow(1.0 - NdotV, 2.2);

    vec3 L1 = normalize(vec3(-0.22, 0.84, 0.50));
    vec3 H1 = normalize(L1 + V);
    float spec1 = pow(max(dot(N, H1), 0.0), 22.0);

    // Ghost afterimage pass (残影): luminous cyan-white motion trail
    if (uGhost > 0.5) {
      vec3 ghostCol = mix(vec3(0.75, 0.92, 0.98), vec3(0.12, 0.92, 0.84), uActive);
      float ghostAlpha = (0.24 + fresnel * 0.42 + rimMask * 0.45) * aa * uOpacity * uEdgeFade;
      gl_FragColor = vec4(ghostCol, ghostAlpha);
      return;
    }

    float grain = (hash12(floor(vUv * 320.0)) - 0.5) * 0.045 * (1.0 - uActive);

    // Unselected cards: sheer frosted blurred translucent plastic
    float studioGlow = smoothstep(-0.15, 0.88, vUv.y) * 0.45 + 0.42;
    float centerHaze = exp(-dot((vUv - vec2(0.5, 0.54)) * vec2(1.3, 1.6), (vUv - vec2(0.5, 0.54)) * vec2(1.3, 1.6))) * 0.35;
    vec3 frostedCol = mix(vec3(0.52, 0.56, 0.62), vec3(0.92, 0.95, 0.98), clamp(studioGlow + centerHaze, 0.0, 1.0)) + grain;

    // Selected center card ONLY: pure solid theme color (#00BEB4)
    vec3 solidActiveCol = vec3(0.0, 0.745, 0.706);
    vec3 activeShaded = solidActiveCol * (0.92 + 0.14 * smoothstep(0.0, 1.0, vUv.y));

    vec3 baseCol = mix(frostedCol, activeShaded, uActive);

    // Blend blurred frosted doc texture -> crisp active doc texture smoothly as card enters center
    float motionBlur = abs(uMotion) * 0.012;
    vec4 frostedDoc = sampleFrostedDoc(uDocTex, vUv, 0.014 + motionBlur);
    vec4 activeDoc = sampleFrostedDoc(uActiveTex, vUv, motionBlur * 0.4);
    vec4 doc = mix(frostedDoc, activeDoc, uActive);
    baseCol = mix(baseCol, doc.rgb, doc.a * mix(0.68, 0.94, uActive));

    vec3 rimColor = mix(vec3(0.95, 0.98, 1.0), vec3(0.68, 1.0, 0.96), uActive);
    vec3 finalCol = baseCol
      + rimColor * (fresnel * mix(0.46, 0.16, uActive) + rimMask * mix(0.44, 0.26, uActive))
      + vec3(1.0) * (spec1 * mix(0.28, 0.12, uActive))
      + rimColor * (uHover * 0.14);

    // Unselected: frosted translucent blur; Selected: pure solid opaque color
    float frostedAlpha = clamp(0.32 + fresnel * 0.32 + rimMask * 0.30 + uHover * 0.12, 0.0, 0.82);
    float activeAlpha = 0.99;
    float alpha = mix(frostedAlpha, activeAlpha, uActive);
    alpha *= aa * uOpacity * uEdgeFade;

    gl_FragColor = vec4(finalCol, alpha);
  }
`;

interface RingCardNode {
  ringId: number;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  ghosts: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[];
  worldIndex: number;
  bucketIndex: number;
  curHover: number;
  curRel: number;
}

interface TexturePair {
  frosted: THREE.CanvasTexture;
  active: THREE.CanvasTexture;
}

export function SoftPlasticDeck({
  buckets,
  activeIndex,
  loading,
  spinTrigger = 0,
  onSelectIndex,
  onActivateCurrent,
}: SoftPlasticDeckProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const nodesRef = useRef<RingCardNode[]>([]);
  const texCacheRef = useRef<Map<string, TexturePair>>(new Map());

  // Unbounded continuous target & visual positions for whole-deck sliding
  const targetPosRef = useRef<number>(activeIndex);
  const visualPosRef = useRef<number>(activeIndex);
  const velPosRef = useRef<number>(0);

  const hoveredRingRef = useRef<number | null>(null);
  const bucketsRef = useRef(buckets);
  const onSelectRef = useRef(onSelectIndex);
  const onActivateRef = useRef(onActivateCurrent);

  const [cursorPointer, setCursorPointer] = useState(false);

  bucketsRef.current = buckets;
  onSelectRef.current = onSelectIndex;
  onActivateRef.current = onActivateCurrent;

  const safeLen = Math.max(buckets.length, 1);
  const activeBucket = buckets[positiveMod(activeIndex, safeLen)] ?? buckets[0];

  // Trigger a high-speed carousel whip-spin (with glowing 3D afterimage trails) when intro hands off
  useEffect(() => {
    if (spinTrigger <= 0) return;
    const target = Math.round(targetPosRef.current);
    visualPosRef.current = target - 4.4;
    velPosRef.current = 12.5;
  }, [spinTrigger]);

  // Sync external activeIndex changes to the shortest circular path on targetPosRef
  useEffect(() => {
    const n = Math.max(bucketsRef.current.length, 1);
    const curMod = positiveMod(Math.round(targetPosRef.current), n);
    let diff = activeIndex - curMod;
    if (diff > n / 2) diff -= n;
    if (diff < -n / 2) diff += n;
    if (diff !== 0) {
      targetPosRef.current = Math.round(targetPosRef.current) + diff;
    }
  }, [activeIndex]);

  // Helper to get or build cached textures for a bucket
  const getTexturesForBucket = useCallback((bucket: DeckBucketItem): TexturePair => {
    const key = `${bucket.id}:${bucket.label}:${bucket.count}`;
    const cached = texCacheRef.current.get(key);
    if (cached) return cached;
    const pair: TexturePair = {
      frosted: createDocumentTexture(bucket.label, bucket.count, false),
      active: createDocumentTexture(bucket.label, bucket.count, true),
    };
    texCacheRef.current.set(key, pair);
    return pair;
  }, []);

  // Refresh textures when bucket labels/counts update
  useEffect(() => {
    const nodes = nodesRef.current;
    const list = buckets;
    if (nodes.length === 0 || list.length === 0) return;

    for (const node of nodes) {
      const bIdx = positiveMod(node.worldIndex, list.length);
      node.bucketIndex = bIdx;
      const pair = getTexturesForBucket(list[bIdx]);
      node.mesh.material.uniforms.uDocTex.value = pair.frosted;
      node.mesh.material.uniforms.uActiveTex.value = pair.active;
    }
  }, [buckets, getTexturesForBucket]);

  const stepBy = useCallback(
    (delta: number) => {
      const n = Math.max(bucketsRef.current.length, 1);
      targetPosRef.current = Math.round(targetPosRef.current) + delta;
      const nextIdx = positiveMod(Math.round(targetPosRef.current), n);
      onSelectIndex(nextIdx);
    },
    [onSelectIndex],
  );

  const handlePrev = useCallback(() => stepBy(-1), [stepBy]);
  const handleNext = useCallback(() => stepBy(1), [stepBy]);

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const texCache = texCacheRef.current;

    const width = Math.max(container.clientWidth, 640);
    const height = Math.max(container.clientHeight, 300);

    const scene = new THREE.Scene();

    // Overhead top-down perspective looking down at the horizontal sliding deck
    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 100);
    camera.position.set(0, 6.4, 9.0);
    camera.lookAt(0, -0.06, 0.15);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const sharedGeo = new THREE.PlaneGeometry(CARD_W, CARD_H, 18, 18);
    const group = new THREE.Group();
    scene.add(group);

    const makeMat = (isGhost: boolean, pair: TexturePair, phase: number) =>
      new THREE.ShaderMaterial({
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uDocTex: { value: pair.frosted },
          uActiveTex: { value: pair.active },
          uBend: { value: 0 },
          uSway: { value: 0 },
          uCurl: { value: 0 },
          uTime: { value: 0 },
          uPhase: { value: phase },
          uActive: { value: 0 },
          uHover: { value: 0 },
          uOpacity: { value: isGhost ? 0 : 0.98 },
          uEdgeFade: { value: 1 },
          uGhost: { value: isGhost ? 1 : 0 },
          uMotion: { value: 0 },
        },
      });

    const nodes: RingCardNode[] = [];
    const list = bucketsRef.current;
    const fallbackBucket: DeckBucketItem = list[0] ?? {
      id: 'default',
      label: 'Files',
      subtitle: '',
      count: 0,
      kind: 'all',
    };

    for (let ringId = 0; ringId < RING_COUNT; ringId++) {
      const initRel = ringId - RING_HALF;
      const initWorld = Math.round(visualPosRef.current) + initRel;
      const bIdx = list.length > 0 ? positiveMod(initWorld, list.length) : 0;
      const pair = getTexturesForBucket(list[bIdx] ?? fallbackBucket);

      const mat = makeMat(false, pair, ringId * 0.45);
      const mesh = new THREE.Mesh(sharedGeo, mat);
      mesh.userData.ringId = ringId;
      group.add(mesh);

      // 2 lightweight trailing ghost afterimage meshes (残影) per card
      const ghosts: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[] = [];
      for (let g = 0; g < GHOST_LAYERS; g++) {
        const gMat = makeMat(true, pair, ringId * 0.45);
        const gMesh = new THREE.Mesh(sharedGeo, gMat);
        gMesh.visible = false;
        group.add(gMesh);
        ghosts.push(gMesh);
      }

      nodes.push({
        ringId,
        mesh,
        ghosts,
        worldIndex: initWorld,
        bucketIndex: bIdx,
        curHover: 0,
        curRel: initRel,
      });
    }
    nodesRef.current = nodes;

    // Raycaster: EVERY card is clickable & hoverable!
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(-99, -99);
    const meshes = nodes.map((n) => n.mesh);

    const updatePointer = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerMove = (e: PointerEvent) => {
      updatePointer(e);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length > 0) {
        const hitRingId = hits[0].object.userData.ringId as number;
        hoveredRingRef.current = hitRingId;
        setCursorPointer(true);
      } else {
        hoveredRingRef.current = null;
        setCursorPointer(false);
      }
    };

    const onPointerLeave = () => {
      hoveredRingRef.current = null;
      setCursorPointer(false);
    };

    const onClick = (e: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length === 0) return;

      const hitRingId = hits[0].object.userData.ringId as number;
      const node = nodes[hitRingId];
      if (!node) return;

      const n = Math.max(bucketsRef.current.length, 1);
      const curTarget = Math.round(targetPosRef.current);
      if (node.worldIndex === curTarget) {
        // Clicking the already-centered selected card enters file management / folder
        onActivateRef.current();
      } else {
        // Slide the entire deck smoothly so the clicked card glides into dead center!
        targetPosRef.current = node.worldIndex;
        onSelectRef.current(positiveMod(node.worldIndex, n));
      }
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('click', onClick);

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(entry.contentRect.width, 320);
      const h = Math.max(entry.contentRect.height, 240);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    let rafId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.getElapsedTime();

      // Critically damped spring for smooth whole-deck sliding
      const diff = targetPosRef.current - visualPosRef.current;
      const stiffness = 62;
      const damping = 13.5;
      const accel = diff * stiffness - velPosRef.current * damping;
      velPosRef.current += accel * dt;
      visualPosRef.current += velPosRef.current * dt;

      // Snap tiny residual jitter when nearly at rest
      if (Math.abs(diff) < 0.0008 && Math.abs(velPosRef.current) < 0.002) {
        visualPosRef.current = targetPosRef.current;
        velPosRef.current = 0;
      }

      const vPos = visualPosRef.current;
      const speed = velPosRef.current;
      const absSpeed = Math.abs(speed);
      const hovered = hoveredRingRef.current;
      const curList = bucketsRef.current;
      const curLen = curList.length;

      for (const node of nodes) {
        // Ring-buffer wrap: maps each node continuously into [-RING_HALF - 0.5, +RING_HALF + 0.5)
        const rel =
          positiveMod(node.ringId - vPos + RING_HALF + 0.5, RING_COUNT) -
          (RING_HALF + 0.5);
        const worldIdx = Math.round(vPos + rel);
        node.curRel = rel;

        // When a card wraps around at the faded far edge, bind its new bucket texture from cache
        if (worldIdx !== node.worldIndex && curLen > 0) {
          node.worldIndex = worldIdx;
          const bIdx = positiveMod(worldIdx, curLen);
          if (bIdx !== node.bucketIndex) {
            node.bucketIndex = bIdx;
            const pair = getTexturesForBucket(curList[bIdx]);
            node.mesh.material.uniforms.uDocTex.value = pair.frosted;
            node.mesh.material.uniforms.uActiveTex.value = pair.active;
          }
        }

        const isHovered = hovered === node.ringId;
        node.curHover +=
          ((isHovered ? 1 : 0) - node.curHover) * Math.min(1, dt * 11);

        const pose = evaluatePose(rel);
        const sway = THREE.MathUtils.clamp(speed * 0.14, -0.55, 0.55);
        const hoverLiftY = node.curHover * 0.2;
        const hoverLiftZ = node.curHover * 0.22;
        const hoverRot = node.curHover * (rel < 0 ? -0.1 : rel > 0 ? 0.1 : 0);

        node.mesh.position.set(pose.x, pose.y + hoverLiftY, pose.z + hoverLiftZ);
        node.mesh.rotation.set(pose.rotX, pose.rotY + hoverRot, 0, 'YXZ');
        node.mesh.renderOrder =
          pose.active > 0.5 ? 50 : Math.round(30 - Math.abs(rel));
        node.mesh.material.depthWrite = pose.active > 0.7;

        const u = node.mesh.material.uniforms;
        u.uTime.value = elapsed;
        u.uBend.value = pose.bend;
        u.uSway.value = sway;
        u.uCurl.value = pose.curl;
        u.uActive.value = pose.active;
        u.uHover.value = node.curHover;
        u.uEdgeFade.value = pose.edgeFade;
        u.uMotion.value = THREE.MathUtils.clamp(speed * 0.35, -1.5, 1.5);

        // Trailing 3D afterimage ghosts (残影) appear dynamically during deck sliding!
        const showGhosts = absSpeed > 0.08 && Math.abs(rel) < 7.5;
        for (let g = 0; g < GHOST_LAYERS; g++) {
          const gMesh = node.ghosts[g];
          if (!showGhosts) {
            gMesh.visible = false;
            continue;
          }
          gMesh.visible = true;
          const lag = (g + 1) * 0.055 * speed;
          const gPose = evaluatePose(rel + lag);
          const ghostStrength =
            Math.min(1, absSpeed * 0.42) * (g === 0 ? 0.52 : 0.26);

          gMesh.position.set(gPose.x, gPose.y, gPose.z - (g + 1) * 0.08);
          gMesh.rotation.set(gPose.rotX, gPose.rotY, 0, 'YXZ');
          gMesh.renderOrder = Math.max(1, node.mesh.renderOrder - (g + 1));

          const gu = gMesh.material.uniforms;
          gu.uTime.value = elapsed;
          gu.uBend.value = gPose.bend;
          gu.uSway.value = sway * 1.2;
          gu.uCurl.value = gPose.curl;
          gu.uActive.value = gPose.active;
          gu.uOpacity.value = ghostStrength;
          gu.uEdgeFade.value = gPose.edgeFade;
        }
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('click', onClick);

      for (const node of nodes) {
        node.mesh.material.dispose();
        for (const gMesh of node.ghosts) {
          gMesh.material.dispose();
        }
      }
      texCache.forEach((pair) => {
        pair.frosted.dispose();
        pair.active.dispose();
      });
      texCache.clear();
      sharedGeo.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      nodesRef.current = [];
    };
  }, [getTexturesForBucket]);

  const wheelLockRef = useRef<number>(0);
  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      const delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 10) return;
      const now = Date.now();
      if (now - wheelLockRef.current < 140) return;
      wheelLockRef.current = now;
      stepBy(delta > 0 ? 1 : -1);
    },
    [stepBy],
  );

  const knobPos = useMemo(() => {
    const ratio =
      buckets.length <= 1
        ? 0.5
        : positiveMod(activeIndex, buckets.length) / (buckets.length - 1);
    const angleDeg = 148 - ratio * 116;
    const rad = (angleDeg * Math.PI) / 180;
    return {
      cx: 150 + 116 * Math.cos(rad),
      cy: 114 - 92 * Math.sin(rad),
    };
  }, [activeIndex, buckets.length]);

  return (
    <div className="fmb-deck-section" onWheel={handleWheel}>
      <div className="fmb-orbit-wrap" aria-hidden="true">
        <svg className="fmb-orbit-svg" viewBox="0 0 300 118">
          <path
            className="fmb-orbit-arc"
            d="M 34 114 A 116 92 0 0 1 266 114"
          />
          <circle
            className="fmb-orbit-knob-ring"
            cx={knobPos.cx}
            cy={knobPos.cy}
            r={10}
          />
          <circle
            className="fmb-orbit-knob-core"
            cx={knobPos.cx}
            cy={knobPos.cy}
            r={3.5}
          />
        </svg>
      </div>

      <div
        ref={containerRef}
        className="fmb-webgl-stage"
        style={{ cursor: cursorPointer ? 'pointer' : 'default' }}
      />

      {/* Translucent glass badge anchored gracefully over the left edge of the centered selected card */}
      {activeBucket && (
        <div
          className="fmb-active-pill"
          style={{
            transform: 'translate(calc(-50% - 76px), calc(-50% + 16px))',
          }}
          role="button"
          tabIndex={0}
          onClick={onActivateCurrent}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onActivateCurrent();
            }
          }}
          title={activeBucket.label}
        >
          <div className="fmb-pill-title">{activeBucket.label}</div>
          <div className="fmb-pill-sub">{activeBucket.subtitle}</div>
          <div className="fmb-pill-bottom">
            <span className="fmb-pill-count">
              {loading ? '—' : activeBucket.count}
            </span>
            <span className="fmb-pill-dot" />
          </div>
        </div>
      )}

      <button
        type="button"
        className="fmb-nav-btn fmb-nav-btn--prev"
        onClick={handlePrev}
        aria-label="Previous collection"
      >
        <ChevronLeft className="size-4" />
      </button>

      <button
        type="button"
        className="fmb-nav-btn fmb-nav-btn--next"
        onClick={handleNext}
        aria-label="Next collection"
      >
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}
