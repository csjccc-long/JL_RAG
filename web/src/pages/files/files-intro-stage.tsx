import { useEffect, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import {
  CARD_H,
  CARD_W,
  DECK_HEIGHT_PX,
  RING_COUNT,
  evaluatePose,
} from './soft-plastic-deck';

interface FilesIntroStageProps {
  /** Reference to the real SoftPlasticDeck wrapper for pixel-exact setViewOffset landing */
  deckTargetRef: RefObject<HTMLDivElement | null>;
  /** Fired when cards start riffle-shuffling & container framing + lower dashboard rise begin */
  onRevealStart: () => void;
  /** Fired right as cards land on the carousel to trigger the rapid afterimage spin-swap */
  onSpinHandoff: () => void;
  /** Fired once the intro overlay finishes fading out inside the spin afterimage */
  onComplete: () => void;
}

const CARD_COUNT = 63; // 21 primary landing cards (every 3rd) + 42 dense filler cards
const SHUFFLE_START = 2.45; // Mobius wave completes -> riffle-shuffle + container frame begins
const SPIN_START = 3.42; // Cards land on exact carousel -> rapid spin + afterimage swap begins
const TOTAL_DURATION = 4.05;

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/** Quintic C2-continuous smootherstep: zero velocity & acceleration at both endpoints */
function smootherstep(t: number): number {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * WHOLE solid rounded-corner card matching SoftPlasticDeck's exact CARD_W × CARD_H (3.95 × 3.05).
 */
function createMatchedCardGeometry(): THREE.BufferGeometry {
  const T = 0.028;
  const geo = new THREE.BoxGeometry(CARD_W, CARD_H, T, 20, 14, 1);

  const pos = geo.attributes.position;
  const rx = CARD_W * 0.5;
  const ry = CARD_H * 0.5;
  const cornerR = 0.28;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    const z = pos.getZ(i);

    const ax = Math.abs(x);
    const ay = Math.abs(y);
    const ix = rx - cornerR;
    const iy = ry - cornerR;
    if (ax > ix && ay > iy) {
      const dx = ax - ix;
      const dy = ay - iy;
      const dist = Math.hypot(dx, dy);
      if (dist > cornerR) {
        const s = cornerR / dist;
        x = Math.sign(x) * (ix + dx * s);
        y = Math.sign(y) * (iy + dy * s);
      }
    }

    const nx = x / rx;
    const ny = y / ry;
    const camber = nx * nx * 0.14 + ny * ny * 0.05 - 0.07;
    pos.setXYZ(i, x, y, z + camber);
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function createLiquidChromeEnv(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#06080d');

  const stripGeo = new THREE.PlaneGeometry(14, 3.6);
  const bigGeo = new THREE.PlaneGeometry(16, 9);

  const addPanel = (
    geo: THREE.PlaneGeometry,
    color: string,
    pos: [number, number, number],
    intensity: number,
  ) => {
    const c = new THREE.Color(color).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...pos);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  };

  addPanel(stripGeo, '#ffffff', [-7, 8, 6], 3.4);
  addPanel(stripGeo, '#f2f7ff', [8, 6, 4], 2.8);
  addPanel(stripGeo, '#ffffff', [0, 10, -4], 2.6);

  addPanel(bigGeo, '#e86842', [-9, -2, 5], 2.2);
  addPanel(bigGeo, '#f2b880', [2, 5, 9], 1.7);
  addPanel(bigGeo, '#0f7e8c', [9, -4, 5], 2.5);
  addPanel(bigGeo, '#18a89e', [5, 2, -9], 2.1);
  addPanel(bigGeo, '#4a2658', [-6, -7, -6], 1.5);

  const rt = pmrem.fromScene(envScene, 0.025);
  pmrem.dispose();
  stripGeo.dispose();
  bigGeo.dispose();
  return rt.texture;
}

function sampleCardTint(t: number, out: THREE.Color): THREE.Color {
  const pearl = new THREE.Color('#eaf0f6');
  const copper = new THREE.Color('#e68a6a');
  const teal = new THREE.Color('#42b4be');
  const darkChrome = new THREE.Color('#6a7686');

  const p = (t * 2.0) % 1;
  if (p < 0.28) return out.copy(copper).lerp(pearl, p / 0.28);
  if (p < 0.58) return out.copy(pearl).lerp(teal, (p - 0.28) / 0.3);
  if (p < 0.82) return out.copy(teal).lerp(darkChrome, (p - 0.58) / 0.24);
  return out.copy(darkChrome).lerp(copper, (p - 0.82) / 0.18);
}

export function FilesIntroStage({
  deckTargetRef,
  onRevealStart,
  onSpinHandoff,
  onComplete,
}: FilesIntroStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onRevealRef = useRef(onRevealStart);
  const onSpinRef = useRef(onSpinHandoff);
  const onCompleteRef = useRef(onComplete);

  onRevealRef.current = onRevealStart;
  onSpinRef.current = onSpinHandoff;
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      onRevealRef.current();
      onSpinRef.current();
      onCompleteRef.current();
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    let winW = Math.max(window.innerWidth, 640);
    let winH = Math.max(window.innerHeight, 480);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, winW / DECK_HEIGHT_PX, 0.1, 100);
    camera.position.set(0, 0.18, 8.1); // Proportionally closer for monumental full-screen presence
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(winW, winH);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const envTex = createLiquidChromeEnv(renderer);
    scene.environment = envTex;

    const keyLight = new THREE.DirectionalLight('#ffffff', 2.2);
    keyLight.position.set(-4, 6, 6);
    scene.add(keyLight);

    const warmLight = new THREE.DirectionalLight('#ff9f78', 1.8);
    warmLight.position.set(-6, -3, 4);
    scene.add(warmLight);

    const tealLight = new THREE.DirectionalLight('#38dfd0', 1.8);
    tealLight.position.set(6, -2, 5);
    scene.add(tealLight);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const cardGeo = createMatchedCardGeometry();
    const cardMat = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      metalness: 0.92,
      roughness: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      iridescence: 0.95,
      iridescenceIOR: 1.42,
      iridescenceThicknessRange: [140, 480],
      envMapIntensity: 1.45,
      transparent: true,
      opacity: 1,
    });

    const instanced = new THREE.InstancedMesh(cardGeo, cardMat, CARD_COUNT);
    instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const baseColors: THREE.Color[] = [];
    const accentSolid = new THREE.Color('#00beb4');
    const frostedSilver = new THREE.Color('#d8e2ec');
    const tmpColor = new THREE.Color();

    for (let i = 0; i < CARD_COUNT; i++) {
      const t = i / (CARD_COUNT - 1);
      const c = new THREE.Color();
      sampleCardTint(t, c);
      baseColors.push(c);
      instanced.setColorAt(i, c);
    }
    if (instanced.instanceColor) {
      instanced.instanceColor.needsUpdate = true;
    }
    rootGroup.add(instanced);

    const onResize = () => {
      winW = Math.max(window.innerWidth, 320);
      winH = Math.max(window.innerHeight, 280);
      renderer.setSize(winW, winH);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    let revealFired = false;
    let spinFired = false;
    let completed = false;
    const startMs = performance.now();

    const finishNow = () => {
      if (!revealFired) {
        revealFired = true;
        onRevealRef.current();
      }
      if (!spinFired) {
        spinFired = true;
        onSpinRef.current();
      }
      if (!completed) {
        completed = true;
        onCompleteRef.current();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finishNow();
    };
    window.addEventListener('keydown', onKeyDown);

    // Scratch math objects
    const camPosStart = new THREE.Vector3(0, 0.18, 8.1); // Enlarged full-viewport showcase
    const camPosEnd = new THREE.Vector3(0, 6.4, 9.0); // Exact SoftPlasticDeck camera
    const camLookStart = new THREE.Vector3(0, 0, 0);
    const camLookEnd = new THREE.Vector3(0, -0.06, 0.15); // Exact SoftPlasticDeck lookAt
    const camPosCur = new THREE.Vector3();
    const camLookCur = new THREE.Vector3();

    const pUnified = new THREE.Vector3();
    const pCarousel = new THREE.Vector3();
    const pFinal = new THREE.Vector3();

    const qStack = new THREE.Quaternion();
    const qUnified = new THREE.Quaternion();
    const qCarousel = new THREE.Quaternion();
    const qFinal = new THREE.Quaternion();
    const qTwist = new THREE.Quaternion();

    const eTmp = new THREE.Euler(0, 0, 0, 'YXZ');
    const tangent = new THREE.Vector3();
    const radial = new THREE.Vector3();
    const binormal = new THREE.Vector3();
    const basisMat = new THREE.Matrix4();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const scaleVec = new THREE.Vector3();
    const mat4 = new THREE.Matrix4();

    const animate = (nowMs: number) => {
      if (completed) return;
      const elapsed = (nowMs - startMs) / 1000;

      if (elapsed >= SHUFFLE_START && !revealFired) {
        revealFired = true;
        onRevealRef.current();
      }

      if (elapsed >= SPIN_START && !spinFired) {
        spinFired = true;
        onSpinRef.current();
      }

      if (elapsed >= TOTAL_DURATION) {
        finishNow();
        return;
      }

      rafId = requestAnimationFrame(animate);

      // Measure real SoftPlasticDeck viewport rect for 100% pixel-exact setViewOffset landing
      const deckRect = deckTargetRef.current?.getBoundingClientRect();
      const deckW = deckRect && deckRect.width > 100 ? deckRect.width : winW - 40;
      const deckH = deckRect && deckRect.height > 100 ? deckRect.height : DECK_HEIGHT_PX;
      const deckLeft = deckRect ? deckRect.left : 20;
      const deckTop = deckRect ? deckRect.top : 120;

      const shuffleNorm = clamp01(
        (elapsed - SHUFFLE_START) / (SPIN_START - SHUFFLE_START),
      );
      const camT = smootherstep(shuffleNorm);

      // Smoothly orbit camera from enlarged full-viewport center into SoftPlasticDeck's exact frustum
      camPosCur.lerpVectors(camPosStart, camPosEnd, camT);
      camLookCur.lerpVectors(camLookStart, camLookEnd, camT);
      camera.fov = 34 + (32 - 34) * camT;
      camera.position.copy(camPosCur);
      camera.lookAt(camLookCur);

      // Full-screen centered optical axis -> exact target deck rect (deckLeft, deckTop, deckW, deckH)
      const startOffX = -(winW - deckW) * 0.5;
      const startOffY = -(winH - deckH) * 0.5;
      const curOffX = startOffX + (-deckLeft - startOffX) * camT;
      const curOffY = startOffY + (-deckTop - startOffY) * camT;
      camera.setViewOffset(deckW, deckH, curOffX, curOffY, winW, winH);
      camera.updateProjectionMatrix();

      // Gentle overall sculpture sway during stages 1-3, smoothly leveling to 0 before landing
      const swayFade = 1.0 - smootherstep(shuffleNorm * 1.15);
      rootGroup.rotation.set(
        -0.16 * swayFade,
        elapsed * 0.34 * swayFade,
        0.05 * Math.sin(elapsed * 1.1) * swayFade,
      );

      // Spin-out handoff phase (3.42s -> 4.05s):
      // Whole carousel whips rapidly sideways in lockstep with SoftPlasticDeck's afterimage spin!
      const spinNorm = clamp01(
        (elapsed - SPIN_START) / (TOTAL_DURATION - SPIN_START),
      );
      const spinShift = spinNorm * 5.2; // Rapid lateral whip matching SoftPlasticDeck's afterimage burst

      const fadeIn = clamp01(elapsed / 0.22);
      const fadeOut = 1.0 - smootherstep(spinNorm);
      cardMat.opacity = fadeIn * fadeOut;

      const ringSpin = elapsed * 0.62;

      for (let i = 0; i < CARD_COUNT; i++) {
        const t = i / (CARD_COUNT - 1);
        const centered = t - 0.5;

        // Map to the 21 exact carousel slots (-10..0..+10)
        const slotIdx = Math.min(RING_COUNT - 1, Math.floor(i / 3));
        const isPrimary = i % 3 === 1;
        const rel = slotIdx - (RING_COUNT - 1) / 2;

        // ---- UNIFIED CASCADING WAVE TRANSITIONS (Stack -> Helical Circle -> Mobius Strip) ----
        // 1. Cascading radial fan wave: cards peel off stack one-by-one along a smooth spiral
        const wFan = smootherstep((elapsed - 0.26 - t * 0.52) / 0.78);
        // 2. Cascading Mobius torsional wave: 180° twist + 3D undulation ripples smoothly around ring
        const wMobius = smootherstep((elapsed - 1.24 - t * 0.44) / 0.82);
        // 3. Riffle-shuffle wave: even/odd streams interleave smoothly onto exact carousel coordinates
        const isEven = i % 2 === 0;
        const shuffleDelay = (isEven ? 0.0 : 0.055) + Math.abs(centered) * 0.18;
        const wShuffle = smootherstep(
          (elapsed - SHUFFLE_START - shuffleDelay) / 0.78,
        );
        const arc = Math.sin(wShuffle * Math.PI);

        // Single unbroken parametric curve from Stack (wFan=0) -> Circle (wFan=1,wMobius=0) -> Mobius (wMobius=1)
        const u = t * Math.PI * 2 * wFan + ringSpin * wFan;
        const radius = (1.88 + 0.56 * wMobius) * wFan;
        const yCompress = 1.0 - 0.22 * wMobius;
        const zDepth =
          centered * 0.92 * (1 - wFan) +
          Math.sin(u * 2.0) * (0.16 * wFan + 0.58 * wMobius);
        // Subtle travelling ripple lift as each wave passes through this card
        const rippleLift =
          (Math.sin(wFan * Math.PI) * 0.24 + Math.sin(wMobius * Math.PI) * 0.18) *
          Math.cos(t * Math.PI * 2);

        pUnified.set(
          centered * 0.12 * (1 - wFan) + Math.cos(u) * radius,
          -centered * 0.05 * (1 - wFan) + Math.sin(u) * radius * yCompress + rippleLift,
          zDepth,
        );

        // Continuous analytical frame along the evolving Circle -> Mobius centerline
        eTmp.set(0.24, -0.32 + centered * 0.18, centered * 0.1, 'YXZ');
        qStack.setFromEuler(eTmp);

        tangent
          .set(
            -Math.sin(u) * Math.max(0.4, radius),
            Math.cos(u) * Math.max(0.4, radius) * yCompress,
            Math.cos(u * 2.0) * (0.32 + 1.16 * wMobius),
          )
          .normalize();
        radial.set(Math.cos(u), Math.sin(u), 0).normalize();
        binormal.crossVectors(tangent, radial).normalize();
        radial.crossVectors(binormal, tangent).normalize();

        basisMat.makeBasis(radial, binormal, tangent);
        qUnified.setFromRotationMatrix(basisMat);
        // Torsional twist smoothly ramps from circular fan (0) -> true 180° Mobius half-twist (u * 0.5)!
        qTwist.setFromAxisAngle(zAxis, 0.35 * wFan + u * 0.5 * wMobius);
        qUnified.multiply(qTwist);
        qUnified.slerp(qStack, 1.0 - wFan);

        // ---- TARGET: EXACT SoftPlasticDeck Carousel Pose (+ rapid whip-spin during afterimage handoff!) ----
        const liveRel = rel + spinShift;
        const exactPose = evaluatePose(liveRel);

        const riffleX = (isEven ? -0.44 : 0.44) * arc;
        const riffleY = (isEven ? 0.62 : -0.3) * arc;
        const riffleZ = (isEven ? 0.7 : -0.4) * arc;

        pCarousel.set(
          exactPose.x + riffleX,
          exactPose.y + riffleY,
          exactPose.z + riffleZ,
        );
        eTmp.set(
          exactPose.rotX,
          exactPose.rotY,
          (isEven ? 0.34 : -0.34) * arc,
          'YXZ',
        );
        qCarousel.setFromEuler(eTmp);

        // Blend Unified Wave -> Exact Carousel Landing
        pFinal.copy(pUnified).lerp(pCarousel, wShuffle);
        qFinal.copy(qUnified).slerp(qCarousel, wShuffle);

        // Monumental full-screen scale during Stages 1-3 -> exact 1.0 carousel scale on landing
        const sWave = 0.58 + 0.08 * wFan + 0.06 * wMobius;
        const sTarget = isPrimary ? 1.0 : 0.001;
        const sc = sWave + (sTarget - sWave) * wShuffle;

        scaleVec.set(sc, sc, 1);
        mat4.compose(pFinal, qFinal, scaleVec);
        instanced.setMatrixAt(i, mat4);

        // Color morphs smoothly on landing: center card -> #00BEB4, others -> frosted silver
        const targetCol = Math.abs(liveRel) < 0.5 ? accentSolid : frostedSilver;
        tmpColor.copy(baseColors[i]).lerp(targetCol, wShuffle * 0.88);
        instanced.setColorAt(i, tmpColor);
      }

      instanced.instanceMatrix.needsUpdate = true;
      if (instanced.instanceColor) {
        instanced.instanceColor.needsUpdate = true;
      }

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      cardGeo.dispose();
      cardMat.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [deckTargetRef]);

  return (
    <div
      className="fmb-intro-overlay"
      ref={containerRef}
      aria-hidden="true"
      data-testid="files-intro-stage"
    />
  );
}
