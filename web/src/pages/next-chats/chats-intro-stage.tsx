import { getAgentPalette } from '@/components/agent-avatar';
import { IDialog } from '@/interfaces/database/chat';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import './chats-intro-stage.css';

interface ChatsIntroStageProps {
  chats: IDialog[];
  /** Called as each real chat card's flying notification lands on its exact DOM position */
  onCardLanded: (chatId: string) => void;
  /** Called when cards start flying to their real grid positions (reveals header/footer) */
  onLandingStart: () => void;
  /** Called once all cards have landed and the intro overlay can unmount */
  onComplete: () => void;
}

type NotifVariant = 'violet' | 'berry' | 'rose' | 'orchid';
const VARIANTS: readonly NotifVariant[] = ['berry', 'violet', 'rose', 'orchid'];

interface NotifSpec {
  key: string;
  /** Real chat ID this card lands on along its single ballistic explosion trajectory */
  targetChatId: string;
  isPrimaryForChat: boolean;
  /** True for foreground overflow cards blasted straight out past the computer screen, blocking part of the monitor */
  isFlyOut: boolean;
  title: string;
  message: string;
  timeLabel: string;
  variant: NotifVariant;
  avatarGrad: string;
  /** Accelerating pop-in time inside the phone (seconds) */
  popTime: number;
  /** Rapid-fire stagger delay at blast (seconds) */
  burstDelay: number;
  /** Recency 0..1 */
  recency: number;
  /** Subtle organic offset inside the center burst cluster (or 3D world offset for fly-out cards) */
  clusterBiasX: number;
  clusterBiasY: number;
  /** Peak +Z pop-out toward computer screen (real cards: 160..410px; fly-out cards: 910..970px!) */
  zPeak: number;
  /** 3D blast bank/tilt (deg) */
  apexRotX: number;
  apexRotY: number;
  apexRotZ: number;
  /** Uneven blast torque flip angles (deg): Layer A arbitrary tumble, Layer B exact ±360° settling flat at landing */
  tumbleDegX: number;
  tumbleDegY: number;
  tumbleDrag: number;
  /** Card width during mid-air burst */
  burstW: number;
  /** Single unbroken ballistic flight duration (seconds) */
  flightDuration: number;
}

interface CardPhys {
  launched: boolean;
  /** Exact launch coordinates inside phone at EXPLODE_TIME */
  x0: number;
  y0: number;
  /** Live tracked position during Stage 2 in-phone scroll */
  x: number;
  y: number;
  rz: number;
}

const FILLER_MESSAGES = [
  { title: 'AI Assistant', msg: 'New knowledge summary is ready for review.', time: 'now' },
  { title: 'Workspace Bot', msg: 'Synced 14 documents into your vector index.', time: '1m ago' },
  { title: 'Research Agent', msg: 'When will you launch the next workflow?', time: '1m ago' },
  { title: 'Memory Sync', msg: 'Long-term context updated seamlessly.', time: '2m ago' },
  { title: 'Knowledge Hub', msg: '3 new PDF chunks indexed with citations.', time: '2m ago' },
  { title: 'Agent Team', msg: 'Parallel analysis completed in 1.8s.', time: '3m ago' },
  { title: 'Data Copilot', msg: 'Weekly metrics anomaly report generated.', time: '3m ago' },
  { title: 'RAG Engine', msg: 'Hybrid rerank precision improved +14%.', time: '4m ago' },
] as const;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smootherstep = (t: number) => {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
};
const easeOutBack = (t: number, s = 1.45) => {
  const x = clamp01(t) - 1;
  return 1 + (s + 1) * x * x * x + s * x * x;
};

/** Cubic Hermite interpolation on u in [u0, u1] with matching endpoint slopes */
function evalHermite(
  u: number,
  u0: number,
  u1: number,
  p0: number,
  v0: number,
  p1: number,
  v1: number,
): number {
  const span = u1 - u0;
  const s = clamp01((u - u0) / span);
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  return h00 * p0 + h10 * (v0 * span) + h01 * p1 + h11 * (v1 * span);
}

/**
 * C1-continuous, strictly monotonic radial progress r(u) along the straight explosion ray
 * from the phone glass to the real ChatCard:
 * - [0.00, 0.18]: fast explosive pop-out straight from phone center
 * - [0.18, 0.54]: cinematic slow-motion center-cluster hang-time (matches video f44 -> f66!)
 * - [0.54, 1.00]: smooth ballistic continuation straight down onto the real card (zero sideways slide / U-turn)
 */
function evalRadialProgress(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (u < 0.18) return evalHermite(u, 0, 0.18, 0, 2.2, 0.2, 0.34);
  if (u < 0.54) return evalHermite(u, 0.18, 0.54, 0.2, 0.34, 0.33, 0.44);
  return evalHermite(u, 0.54, 1.0, 0.33, 0.44, 1.0, 0.0);
}

/**
 * C1-continuous +Z ballistic pop-out curve toward the computer screen:
 * - [0.00, 0.18]: explosive pop straight out of the phone toward the computer screen
 * - [0.18, 0.54]: buoyant slow-mo crest hovering in 3D layers in front of the phone
 * - [0.54, 1.00]: smooth ballistic descent from +Z down to z = 0 onto the real card plane
 */
function evalZPopNorm(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  if (u < 0.18) return evalHermite(u, 0, 0.18, 0, 7.6, 0.88, 0.72);
  if (u < 0.54) return evalHermite(u, 0.18, 0.54, 0.88, 0.72, 0.96, -0.35);
  return Math.max(0, evalHermite(u, 0.54, 1.0, 0.96, -0.35, 0.0, 0.0));
}

/**
 * Blast-out-of-computer-screen curve for foreground overflow cards (0 -> 1 monotonically):
 * - [0.00, 0.26]: explosive blast impulse straight toward the computer monitor (0 -> 0.74)
 * - [0.26, 0.70]: dramatic air-drag loom right up against the monitor glass (0.74 -> 0.88 -> 2.8x-4.7x scale,
 *   visibly blocking parts of the computer screen!)
 * - [0.70, 1.00]: surges past the camera plane off the computer screen (0.88 -> 1.00)
 */
function evalFlyOutZNorm(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (u < 0.26) return evalHermite(u, 0, 0.26, 0, 4.6, 0.74, 0.42);
  if (u < 0.7) return evalHermite(u, 0.26, 0.7, 0.74, 0.42, 0.87, 0.34);
  return evalHermite(u, 0.7, 1.0, 0.87, 0.34, 1.0, 0.55);
}

/** Deterministic PRNG for organic, non-uniform spatial distribution */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a high-DPI CanvasTexture replicating the exact rose-coral
 * lock-screen phone face from the reference image.
 */
function createPhoneScreenTexture(): THREE.CanvasTexture {
  const W = 512;
  const H = 1048;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, W * 0.25, H);
  bg.addColorStop(0, '#d8929b');
  bg.addColorStop(0.28, '#cf7d87');
  bg.addColorStop(0.54, '#c2696c');
  bg.addColorStop(0.74, '#9a432a');
  bg.addColorStop(1, '#582012');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const sunGlow = ctx.createRadialGradient(
    W * 0.22,
    H * 0.36,
    20,
    W * 0.26,
    H * 0.42,
    W * 0.85,
  );
  sunGlow.addColorStop(0, 'rgba(255, 226, 214, 0.55)');
  sunGlow.addColorStop(0.45, 'rgba(242, 162, 152, 0.22)');
  sunGlow.addColorStop(1, 'rgba(242, 162, 152, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, H * 0.68);
  ctx.lineTo(W, H * 0.58);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  const deskGrad = ctx.createLinearGradient(0, H * 0.58, W, H);
  deskGrad.addColorStop(0, 'rgba(182, 84, 48, 0.72)');
  deskGrad.addColorStop(0.55, 'rgba(134, 48, 22, 0.84)');
  deskGrad.addColorStop(1, 'rgba(72, 22, 12, 0.94)');
  ctx.fillStyle = deskGrad;
  ctx.fillRect(0, H * 0.58, W, H * 0.42);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = 'rgba(255, 202, 166, 0.18)';
  ctx.beginPath();
  ctx.moveTo(W * 0.08, H * 0.64);
  ctx.lineTo(W * 0.72, H * 0.6);
  ctx.lineTo(W * 0.46, H);
  ctx.lineTo(-W * 0.1, H);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Dynamic Island
  const diW = 148;
  const diH = 40;
  const diX = (W - diW) / 2;
  const diY = 30;
  ctx.fillStyle = '#0c0c10';
  ctx.beginPath();
  ctx.roundRect(diX, diY, diW, diH, 20);
  ctx.fill();
  ctx.fillStyle = '#1f293b';
  ctx.beginPath();
  ctx.arc(diX + diW - 24, diY + diH / 2, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(99, 152, 255, 0.45)';
  ctx.beginPath();
  ctx.arc(diX + diW - 26, diY + diH / 2 - 2, 2.5, 0, Math.PI * 2);
  ctx.fill();

  // Status bar
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  for (let i = 0; i < 4; i += 1) {
    const bh = 6 + i * 3;
    ctx.beginPath();
    ctx.roundRect(54 + i * 7, 54 - bh, 4, bh, 1.5);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(W - 88, 42, 28, 13, 3.5);
  ctx.stroke();
  ctx.fillRect(W - 85, 45, 20, 7);

  // Date & 9:41 clock
  const now = new Date();
  const dateLabel = now.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255, 245, 242, 0.86)';
  ctx.font = '600 26px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(dateLabel, W / 2, 168);

  ctx.fillStyle = 'rgba(255, 248, 246, 0.78)';
  ctx.font = '700 132px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('9:41', W / 2, 294);

  // Flashlight & camera quick buttons
  const drawQuickBtn = (cx: number, cy: number, icon: 'torch' | 'cam') => {
    ctx.fillStyle = 'rgba(255, 240, 236, 0.24)';
    ctx.beginPath();
    ctx.arc(cx, cy, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    if (icon === 'torch') {
      ctx.beginPath();
      ctx.roundRect(cx - 5, cy - 11, 10, 22, 3);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(cx - 8, cy - 15, 16, 6, 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.roundRect(cx - 13, cy - 9, 26, 18, 4);
      ctx.fill();
      ctx.fillStyle = 'rgba(130, 50, 32, 0.85)';
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  drawQuickBtn(96, H - 102, 'torch');
  drawQuickBtn(W - 96, H - 102, 'cam');

  ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
  ctx.beginPath();
  ctx.roundRect(W / 2 - 86, H - 30, 172, 7, 3.5);
  ctx.fill();

  const sheen = ctx.createLinearGradient(0, 0, W, H * 0.7);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
  sheen.addColorStop(0.35, 'rgba(255, 255, 255, 0.02)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, W, H);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const hw = w / 2;
  const hh = h / 2;
  const cr = Math.min(r, hw, hh);
  const s = new THREE.Shape();
  s.moveTo(-hw + cr, -hh);
  s.lineTo(hw - cr, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  s.lineTo(hw, hh - cr);
  s.quadraticCurveTo(hw, hh, hw - cr, hh);
  s.lineTo(-hw + cr, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  s.lineTo(-hw, -hh + cr);
  s.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  return s;
}

const PHONE_W = 2.02;
const PHONE_H = 4.14;

function buildPhoneGroup(screenTex: THREE.CanvasTexture): {
  group: THREE.Group;
  dispose: () => void;
} {
  const group = new THREE.Group();
  const W = PHONE_W;
  const H = PHONE_H;
  const R = 0.34;
  const D = 0.16;

  const bodyShape = createRoundedRectShape(W, H, R);
  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: D,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.04,
    bevelSegments: 5,
    curveSegments: 24,
  });
  bodyGeo.center();

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: '#d8b4b8',
    metalness: 0.72,
    roughness: 0.22,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
  });
  group.add(new THREE.Mesh(bodyGeo, bodyMat));

  const bezelShape = createRoundedRectShape(W - 0.03, H - 0.03, R - 0.02);
  const bezelGeo = new THREE.ShapeGeometry(bezelShape, 24);
  const bezelMat = new THREE.MeshStandardMaterial({
    color: '#1b1619',
    roughness: 0.3,
    metalness: 0.2,
  });
  const bezelMesh = new THREE.Mesh(bezelGeo, bezelMat);
  bezelMesh.position.z = D / 2 + 0.047;
  group.add(bezelMesh);

  const sw = W - 0.12;
  const sh = H - 0.12;
  const screenShape = createRoundedRectShape(sw, sh, R - 0.06);
  const screenGeo = new THREE.ShapeGeometry(screenShape, 24);
  const posAttr = screenGeo.attributes.position;
  const uvs = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i += 1) {
    uvs[i * 2] = (posAttr.getX(i) + sw / 2) / sw;
    uvs[i * 2 + 1] = (posAttr.getY(i) + sh / 2) / sh;
  }
  screenGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  const screenMat = new THREE.MeshPhysicalMaterial({
    map: screenTex,
    roughness: 0.12,
    metalness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    transparent: true,
    opacity: 1,
  });
  const screenMesh = new THREE.Mesh(screenGeo, screenMat);
  screenMesh.position.z = D / 2 + 0.051;
  group.add(screenMesh);

  const camIslandGeo = new THREE.BoxGeometry(0.74, 0.74, 0.04);
  const camIslandMat = new THREE.MeshPhysicalMaterial({
    color: '#c9a0a6',
    metalness: 0.6,
    roughness: 0.25,
    clearcoat: 0.8,
  });
  const camIsland = new THREE.Mesh(camIslandGeo, camIslandMat);
  camIsland.position.set(0.42, 1.32, -(D / 2 + 0.05));
  group.add(camIsland);

  const lensGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.05, 20);
  lensGeo.rotateX(Math.PI / 2);
  const lensMat = new THREE.MeshStandardMaterial({
    color: '#12131a',
    metalness: 0.85,
    roughness: 0.12,
  });
  for (const [lx, ly] of [
    [0.24, 1.48],
    [0.24, 1.14],
    [0.58, 1.31],
  ] as [number, number][]) {
    const lens = new THREE.Mesh(lensGeo, lensMat);
    lens.position.set(lx, ly, -(D / 2 + 0.075));
    group.add(lens);
  }

  const btnGeo = new THREE.BoxGeometry(0.035, 0.42, 0.055);
  const powerBtn = new THREE.Mesh(btnGeo, bodyMat);
  powerBtn.position.set(W / 2 + 0.045, 0.55, 0);
  group.add(powerBtn);

  const volUp = new THREE.Mesh(btnGeo, bodyMat);
  volUp.scale.y = 0.72;
  volUp.position.set(-(W / 2 + 0.045), 0.76, 0);
  group.add(volUp);

  const volDown = new THREE.Mesh(btnGeo, bodyMat);
  volDown.scale.y = 0.72;
  volDown.position.set(-(W / 2 + 0.045), 0.28, 0);
  group.add(volDown);

  return {
    group,
    dispose: () => {
      bodyGeo.dispose();
      bodyMat.dispose();
      bezelGeo.dispose();
      bezelMat.dispose();
      screenGeo.dispose();
      screenMat.dispose();
      camIslandGeo.dispose();
      camIslandMat.dispose();
      lensGeo.dispose();
      lensMat.dispose();
      btnGeo.dispose();
    },
  };
}

export function ChatsIntroStage({
  chats,
  onCardLanded,
  onLandingStart,
  onComplete,
}: ChatsIntroStageProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const cardsLayerRef = useRef<HTMLDivElement | null>(null);
  const cardElRefs = useRef<(HTMLDivElement | null)[]>([]);
  const onCardLandedRef = useRef(onCardLanded);
  const onLandingStartRef = useRef(onLandingStart);
  const onCompleteRef = useRef(onComplete);
  onCardLandedRef.current = onCardLanded;
  onLandingStartRef.current = onLandingStart;
  onCompleteRef.current = onComplete;

  // Build notification specs:
  // 1) All real visible chats -> blasted out into the center 3D cluster, landing along a single ballistic arc onto their real DOM cards
  // 2) 5 foreground overflow cards (newest top-of-stack) -> blasted STRAIGHT OUT PAST THE COMPUTER SCREEN (+Z -> 910..970px),
  //    looming huge right in front of the monitor glass to visibly block parts of the computer screen before flying past the camera!
  const notifSpecs = useMemo<NotifSpec[]>(() => {
    const rng = makeRng(20261217 + chats.length * 97);
    const visibleChats = chats.slice(0, 12);
    const FLY_OUT_COUNT = 5;
    const totalCount = visibleChats.length + FLY_OUT_COUNT;

    // Accelerating pop-in times inside the phone:
    // starts calm (Δ ~250ms), accelerates rapidly down to Δ ~40ms to create scroll-overload pressure!
    const popTimes: number[] = [];
    let accT = 0.82;
    for (let i = 0; i < totalCount; i += 1) {
      popTimes.push(accT);
      const frac = i / Math.max(1, totalCount - 1);
      const step = 0.24 * Math.pow(1 - frac * 0.84, 1.6) + 0.038;
      accT += step;
    }

    const items: NotifSpec[] = [];

    // 1) Real chat cards (blasted out in center 3D cluster -> uneven-torque 3D tumble -> ballistic arc landing)
    for (let i = 0; i < visibleChats.length; i += 1) {
      const targetChat = visibleChats[i];
      const pal = getAgentPalette(targetChat.id);
      const recency =
        visibleChats.length <= 1 ? 0.5 : i / (visibleChats.length - 1);
      const side = i % 2 === 0 ? -1 : 1;
      // Uneven blast torque per card: pitch-dominant, yaw-dominant, or diagonal corkscrew (±360° so it lands flat!)
      const torqueMode = i % 3;
      const signX = rng() > 0.5 ? 1 : -1;
      const signY = rng() > 0.5 ? 1 : -1;
      const tumbleDegX = torqueMode === 1 ? 0 : signX * 360;
      const tumbleDegY = torqueMode === 0 ? 0 : signY * 360;

      items.push({
        key: `real-${targetChat.id}`,
        targetChatId: targetChat.id,
        isPrimaryForChat: true,
        isFlyOut: false,
        title: targetChat.name || 'Chat Assistant',
        message:
          targetChat.description || `${targetChat.name} · 点击进入智能对话`,
        timeLabel: `${Math.min(5, Math.max(1, visibleChats.length - i))}m ago`,
        variant: VARIANTS[i % VARIANTS.length],
        avatarGrad: `linear-gradient(135deg, ${pal[0]} 0%, ${pal[1]} 55%, ${pal[2]} 100%)`,
        popTime: popTimes[i],
        burstDelay: recency * 0.12,
        recency,
        clusterBiasX: side * (16 + rng() * 52),
        clusterBiasY: -10 + (rng() - 0.45) * 56,
        zPeak: 160 + recency * 250 + (rng() - 0.5) * 28,
        apexRotX: (rng() - 0.5) * 24,
        apexRotY: side * (-12 - rng() * 14),
        apexRotZ: side * (-8 - rng() * 12),
        tumbleDegX,
        tumbleDegY,
        tumbleDrag: 3.4 + rng() * 1.4,
        burstW: 218 + Math.round(recency * 30),
        flightDuration: 1.44 + recency * 0.14 + rng() * 0.05,
      });
    }

    // 2) 5 foreground "blast past the computer screen" overflow cards (newest notifications on top of stack!)
    // Each receives uneven off-center blast torque -> realistic damped 3D tumbling while looming huge across the monitor!
    const flyOutSlots = [
      { x: 76, y: 42, z: 935, rx: 14, ry: -19, rz: -22, tx: 235, ty: -145, drag: 3.1, delay: 0.02, dur: 1.26 },
      { x: -86, y: -44, z: 945, rx: -12, ry: 18, rz: 26, tx: -275, ty: 170, drag: 3.5, delay: 0.05, dur: 1.2 },
      { x: 26, y: -18, z: 970, rx: -15, ry: -11, rz: 16, tx: 345, ty: -105, drag: 2.9, delay: 0.09, dur: 1.34 },
      { x: -72, y: 52, z: 920, rx: 16, ry: 21, rz: -28, tx: 195, ty: 225, drag: 3.6, delay: 0.12, dur: 1.24 },
      { x: 92, y: -52, z: 930, rx: -13, ry: -17, rz: 20, tx: -310, ty: -165, drag: 3.2, delay: 0.15, dur: 1.18 },
    ] as const;

    for (let f = 0; f < FLY_OUT_COUNT; f += 1) {
      const idx = visibleChats.length + f;
      const slot = flyOutSlots[f];
      const filler = FILLER_MESSAGES[f % FILLER_MESSAGES.length];
      const refChat = visibleChats[f % Math.max(1, visibleChats.length)];
      const pal = getAgentPalette(`flyout-${f}-${refChat?.id ?? 'bot'}`);

      items.push({
        key: `flyout-${f}`,
        targetChatId: '',
        isPrimaryForChat: false,
        isFlyOut: true,
        title: refChat?.name || filler.title,
        message: refChat?.description || filler.msg,
        timeLabel: 'now',
        variant: VARIANTS[(idx + 1) % VARIANTS.length],
        avatarGrad: `linear-gradient(135deg, ${pal[0]} 0%, ${pal[1]} 55%, ${pal[2]} 100%)`,
        popTime: popTimes[idx],
        burstDelay: slot.delay,
        recency: 1,
        clusterBiasX: slot.x,
        clusterBiasY: slot.y,
        zPeak: slot.z,
        apexRotX: slot.rx,
        apexRotY: slot.ry,
        apexRotZ: slot.rz,
        tumbleDegX: slot.tx,
        tumbleDegY: slot.ty,
        tumbleDrag: slot.drag,
        burstW: 244,
        flightDuration: slot.dur,
      });
    }

    return items;
  }, [chats]);

  const specsRef = useRef(notifSpecs);
  specsRef.current = notifSpecs;

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      specsRef.current.forEach((s) => {
        if (s.isPrimaryForChat && s.targetChatId) {
          onCardLandedRef.current(s.targetChatId);
        }
      });
      onLandingStartRef.current();
      onCompleteRef.current();
      return;
    }

    const host = canvasHostRef.current;
    if (!host) return;

    let winW = Math.max(window.innerWidth, 360);
    let winH = Math.max(window.innerHeight, 360);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, winW / winH, 0.1, 80);
    camera.position.set(0, 0, 10.2);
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
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    host.appendChild(renderer.domElement);

    const ambient = new THREE.AmbientLight('#fff6f8', 1.45);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight('#ffffff', 2.1);
    keyLight.position.set(-4.5, 6.5, 9.0);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#e9b5ff', 1.6);
    rimLight.position.set(6.5, -2.0, 5.5);
    scene.add(rimLight);

    const warmFill = new THREE.DirectionalLight('#ffb899', 1.1);
    warmFill.position.set(-5.0, -5.5, 4.0);
    scene.add(warmFill);

    const screenTex = createPhoneScreenTexture();
    const phone = buildPhoneGroup(screenTex);
    scene.add(phone.group);

    // ==================== STAGE TIMELINE ====================
    const specs = specsRef.current;
    const lastPopTime = specs.length > 0 ? specs[specs.length - 1].popTime : 1.7;
    const EXPLODE_TIME = lastPopTime + 0.14; // Overload climax -> rapid-fire pop-out burst!
    const PHONE_EXIT_TIME = EXPLODE_TIME + 0.86; // Phone holds behind center cluster during slow-mo hang-time, then recedes
    const CROSSFADE_DURATION = 0.24;
    const maxFlight = specs.reduce(
      (m, s) => Math.max(m, s.burstDelay + s.flightDuration),
      1.68,
    );
    const TOTAL_END = EXPLODE_TIME + maxFlight + CROSSFADE_DURATION + 0.14;

    // ==================== PHONE RIGID-BODY PHYSICS ====================
    const phys = {
      x: 1.55,
      y: -1.85,
      z: -14.2,
      vx: -3.2,
      vy: 9.2,
      vz: 31.5,
      rx: -2.6,
      ry: Math.PI * 2.15,
      rz: -0.78,
      wx: 4.8,
      wy: -7.2,
      wz: 2.4,
    };

    const cardPhys: CardPhys[] = specs.map(() => ({
      launched: false,
      x0: 0,
      y0: 0,
      x: 0,
      y: 0,
      rz: 0,
    }));

    const triggeredPops = new Set<number>();
    const landedIds = new Set<string>();
    let blastFired = false;
    let landingFired = false;
    let finished = false;

    const finishNow = () => {
      if (finished) return;
      finished = true;
      if (!landingFired) {
        landingFired = true;
        onLandingStartRef.current();
      }
      specs.forEach((s) => {
        if (s.isPrimaryForChat && s.targetChatId && !landedIds.has(s.targetChatId)) {
          landedIds.add(s.targetChatId);
          onCardLandedRef.current(s.targetChatId);
        }
      });
      onCompleteRef.current();
    };

    const onResize = () => {
      winW = Math.max(window.innerWidth, 320);
      winH = Math.max(window.innerHeight, 320);
      camera.aspect = winW / winH;
      camera.updateProjectionMatrix();
      renderer.setSize(winW, winH);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finishNow();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);

    // Exact projected screen pixel dimensions of the 3D phone at z = 0
    const getPhoneScreenPx = () => {
      const visH = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
      const pxPerUnit = winH / visH;
      const w = (PHONE_W - 0.14) * pxPerUnit;
      const h = (PHONE_H - 0.14) * pxPerUnit;
      return {
        cx: winW * 0.5,
        cy: winH * 0.5,
        w,
        h,
        left: winW * 0.5 - w * 0.5,
        top: winH * 0.5 - h * 0.5,
        radius: Math.max(18, 0.28 * pxPerUnit),
      };
    };

    const getTargetCardRect = (chatId: string): DOMRect | null => {
      const bubble =
        document.querySelector<HTMLElement>(
          `[data-chat-bubble="${CSS.escape(chatId)}"]`,
        ) ??
        document.querySelector<HTMLElement>(
          `[data-chat-card-id="${CSS.escape(chatId)}"]`,
        );
      if (!bubble) return null;
      const r = bubble.getBoundingClientRect();
      const rootRect = rootRef.current?.getBoundingClientRect();
      const ox = rootRect ? rootRect.left : 0;
      const oy = rootRect ? rootRect.top : 0;
      return new DOMRect(r.left - ox, r.top - oy, r.width, r.height);
    };

    const startMs = performance.now();
    let prevMs = startMs;
    let rafId = 0;

    const stepPhonePhysics = (dt: number, elapsed: number) => {
      const substeps = 3;
      const h = dt / substeps;

      for (let s = 0; s < substeps; s += 1) {
        if (elapsed < 0.36) {
          // Ballistic throw-in from behind
          phys.vy += -15.5 * h;
          phys.vx *= Math.exp(-0.9 * h);
          phys.vz *= Math.exp(-1.15 * h);
          phys.wx *= Math.exp(-1.4 * h);
          phys.wy *= Math.exp(-1.4 * h);
          phys.wz *= Math.exp(-1.4 * h);
        } else if (elapsed < PHONE_EXIT_TIME) {
          // Damped spring arrest facing straight at screen
          const floatY = Math.sin(elapsed * 2.4) * 0.04;
          const kPos = 44;
          const dPos = 10.4;
          phys.vx += ((0 - phys.x) * kPos - phys.vx * dPos) * h;
          phys.vy += ((floatY - phys.y) * kPos - phys.vy * dPos) * h;
          phys.vz += ((0 - phys.z) * (kPos * 0.88) - phys.vz * (dPos * 0.92)) * h;

          const kRot = 46;
          const dRot = 10.8;
          phys.wx += ((0 - phys.rx) * kRot - phys.wx * dRot) * h;
          phys.wy += ((0 - phys.ry) * kRot - phys.wy * dRot) * h;
          phys.wz += ((0 - phys.rz) * kRot - phys.wz * dRot) * h;
        } else {
          // Graceful backward exit as ballistic cards complete their landing arcs
          const exitT = clamp01((elapsed - PHONE_EXIT_TIME) / 0.55);
          phys.vz += -24 * exitT * h;
          phys.vy += -6.5 * exitT * h;
          phys.wx += -1.8 * h;
          phys.wy += 2.2 * h;
        }

        phys.x += phys.vx * h;
        phys.y += phys.vy * h;
        phys.z += phys.vz * h;
        phys.rx += phys.wx * h;
        phys.ry += phys.wy * h;
        phys.rz += phys.wz * h;
      }
    };

    const animate = (nowMs: number) => {
      if (finished) return;
      const elapsed = (nowMs - startMs) / 1000;
      const dt = Math.min(0.04, (nowMs - prevMs) / 1000);
      prevMs = nowMs;

      if (elapsed >= TOTAL_END) {
        finishNow();
        return;
      }

      if (elapsed >= PHONE_EXIT_TIME && !landingFired) {
        landingFired = true;
        onLandingStartRef.current();
      }

      const phonePx = getPhoneScreenPx();

      // Subtle tactile phone tap recoil as notifications pop in normally inside the phone
      specs.forEach((spec, idx) => {
        if (elapsed >= spec.popTime && !triggeredPops.has(idx)) {
          triggeredPops.add(idx);
          phys.vz -= 0.42;
          phys.wx += -0.22;
        }
      });

      // Overload vibration right before the explosion (last 0.45s of scroll overload)
      let shakeX = 0;
      let shakeY = 0;
      let shakeRz = 0;
      if (elapsed > EXPLODE_TIME - 0.52 && elapsed < EXPLODE_TIME) {
        const pressure = clamp01((elapsed - (EXPLODE_TIME - 0.52)) / 0.52);
        const amp = pressure * pressure * 0.095;
        shakeX = Math.sin(elapsed * 78) * amp;
        shakeY = Math.cos(elapsed * 94) * amp * 0.7;
        shakeRz = Math.sin(elapsed * 66) * pressure * 0.045;
      }

      // BOOM! Trigger physical explosion recoil on the phone & radial inverse-distance blast on all cards!
      if (elapsed >= EXPLODE_TIME && !blastFired) {
        blastFired = true;
        phys.vz -= 5.4;
        phys.wx -= 2.6;
        phys.wy += 1.4;
      }

      stepPhonePhysics(dt, elapsed);

      // Update 3D phone mesh
      phone.group.position.set(phys.x + shakeX, phys.y + shakeY, phys.z);
      phone.group.rotation.set(phys.rx, phys.ry, phys.rz + shakeRz, 'YXZ');
      const phoneFade =
        elapsed < PHONE_EXIT_TIME
          ? clamp01(elapsed / 0.18)
          : 1 - smootherstep((elapsed - PHONE_EXIT_TIME) / 0.45);
      phone.group.visible = phoneFade > 0.01;
      renderer.domElement.style.opacity = `${phoneFade.toFixed(3)}`;
      renderer.render(scene, camera);

      // Clip cards cleanly inside the phone glass screen during Stage 2; release on explosion!
      const cardsLayer = cardsLayerRef.current;
      if (cardsLayer) {
        if (elapsed < EXPLODE_TIME) {
          const topInset = Math.max(0, phonePx.top);
          const rightInset = Math.max(0, winW - (phonePx.left + phonePx.w));
          const bottomInset = Math.max(0, winH - (phonePx.top + phonePx.h));
          const leftInset = Math.max(0, phonePx.left);
          cardsLayer.style.clipPath = `inset(${topInset.toFixed(1)}px ${rightInset.toFixed(1)}px ${bottomInset.toFixed(1)}px ${leftInset.toFixed(1)}px round ${phonePx.radius.toFixed(1)}px)`;
        } else {
          cardsLayer.style.clipPath = 'none';
        }
      }

      // Count how many notifications have popped in so far for Stage 2 scrolling stack
      let poppedCount = 0;
      for (let i = 0; i < specs.length; i += 1) {
        if (elapsed >= specs[i].popTime) poppedCount = i + 1;
      }

      const inPhoneW = Math.max(150, phonePx.w * 0.88);
      const inPhoneH = 54;
      const inPhoneGap = 7;
      const stackTopY = phonePx.top + phonePx.h * 0.34;
      const scaleFactor = Math.min(1.08, Math.max(0.75, winW / 1280));

      specs.forEach((spec, idx) => {
        const el = cardElRefs.current[idx];
        const cp = cardPhys[idx];
        if (!el) return;

        if (elapsed < spec.popTime) {
          el.style.opacity = '0';
          return;
        }

        // ==================== STAGE 2: NORMAL IN-PHONE POP-IN & ACCELERATING SCROLL ====================
        const cardBurstTime = EXPLODE_TIME + spec.burstDelay;
        if (elapsed < cardBurstTime) {
          const age = elapsed - spec.popTime;
          const popP = clamp01(age / 0.24);
          const popScale = easeOutBack(popP, 1.35);

          // Newest notification arrives at top of stack; older ones rapidly scroll downward!
          const slotFromTop = poppedCount - 1 - idx;
          // Rapid scroll acceleration adds extra downward rush as overload builds
          const overloadFrac = clamp01((elapsed - (EXPLODE_TIME - 0.65)) / 0.65);
          const scrollRush = overloadFrac * overloadFrac * 68;
          const jitterX =
            overloadFrac > 0.25
              ? Math.sin(elapsed * 62 + idx * 2.1) * overloadFrac * 4.5
              : 0;

          const targetX = phonePx.cx + jitterX;
          const targetY =
            stackTopY +
            slotFromTop * (inPhoneH + inPhoneGap) +
            scrollRush * (0.35 + slotFromTop * 0.14);

          if (age < 0.03) {
            cp.x = targetX;
            cp.y = targetY - 14;
          } else {
            const follow = 1 - Math.exp(-18 * dt);
            cp.x += (targetX - cp.x) * follow;
            cp.y += (targetY - cp.y) * follow;
          }
          cp.rz = jitterX * 0.35;

          const fadeIn = clamp01(popP * 3.5);
          el.style.filter = 'none';
          el.style.zIndex = `${20 + idx}`;
          el.style.opacity = `${fadeIn.toFixed(3)}`;
          el.style.width = `${inPhoneW.toFixed(1)}px`;
          el.style.height = `${inPhoneH}px`;
          el.style.transform = `translate3d(${(cp.x - inPhoneW / 2).toFixed(1)}px, ${(cp.y - inPhoneH / 2).toFixed(1)}px, 0px) rotateZ(${cp.rz.toFixed(1)}deg) scale(${(0.75 + 0.25 * clamp01(popScale)).toFixed(3)})`;
          return;
        }

        // ==================== STAGE 3: VIDEO-MATCHED +Z POP-OUT & SINGLE BALLISTIC LANDING ====================
        // Matches reference video f42 -> f66:
        // 1) Explosive staggered pop-out straight toward the computer screen (+Z), tightly clustered over the phone
        // 2) Cinematic slow-mo hang-time in layered 3D depth (newest card closest to computer screen with subtle DoF)
        // 3) Smooth monotonic ballistic descent from +Z down to z = 0 along each card's own straight radial ray
        //    directly onto its real ChatCard (zero sideways slide, zero U-turn!)
        if (!cp.launched) {
          cp.launched = true;
          cp.x0 = cp.x;
          cp.y0 = cp.y;
        }

        const flightElapsed = elapsed - cardBurstTime;
        const u = clamp01(flightElapsed / spec.flightDuration);

        // ---- LAYER A: Foreground overflow cards blasted STRAIGHT OUT PAST THE COMPUTER SCREEN ----
        // Explicit 3D pinhole camera projection (immune to Chromium preserve-3d / clip-path / backdrop-filter flattening!):
        // Rockets out of the phone toward the viewer's monitor (+Z -> 920..970px in 1050px focal length),
        // scaling up to 3.0x-5.2x right across the computer screen to visibly block parts of the monitor,
        // then flying past the camera plane and fading out!
        const FOCAL_PX = 1050;
        if (spec.isFlyOut) {
          const zProg = evalFlyOutZNorm(u);
          const xyProg = clamp01(zProg * 1.06);
          const worldX = cp.x0 + spec.clusterBiasX * scaleFactor * xyProg;
          const worldY = cp.y0 + spec.clusterBiasY * scaleFactor * xyProg;
          const curZ = spec.zPeak * zProg;

          // True 3D perspective projection from viewport center (winW/2, winH/2)
          const perspScale = FOCAL_PX / Math.max(185, FOCAL_PX - curZ);
          const projX = winW * 0.5 + (worldX - winW * 0.5) * perspScale;
          const projY = winH * 0.5 + (worldY - winH * 0.5) * perspScale;

          // Physical uneven-torque angular momentum with aerodynamic rotational drag:
          // fast whip-flip on blast launch, decelerating naturally under air resistance!
          const dragNorm =
            (1 - Math.exp(-spec.tumbleDrag * u)) /
            (1 - Math.exp(-spec.tumbleDrag));
          const curRx = spec.tumbleDegX * dragNorm + spec.apexRotX * xyProg;
          const curRy = spec.tumbleDegY * dragNorm + spec.apexRotY * xyProg;
          const curRz = spec.apexRotZ * dragNorm;

          const curW = inPhoneW + (spec.burstW - inPhoneW) * clamp01(u * 6.0);
          const curH = inPhoneH + (66 - inPhoneH) * clamp01(u * 6.0);

          const dofBlur = curZ > 460 ? ((curZ - 460) / 440) * 3.4 : 0;
          el.style.filter =
            dofBlur > 0.08 ? `blur(${dofBlur.toFixed(2)}px)` : 'none';
          el.style.zIndex = `${Math.round(400 + curZ)}`;

          const fadeOut = u < 0.72 ? 1 : 1 - smootherstep((u - 0.72) / 0.28);
          el.style.opacity = `${fadeOut.toFixed(3)}`;
          el.style.width = `${curW.toFixed(1)}px`;
          el.style.height = `${curH.toFixed(1)}px`;
          el.style.transform = `translate3d(${(projX - curW / 2).toFixed(1)}px, ${(projY - curH / 2).toFixed(1)}px, 0px) perspective(1050px) scale(${perspScale.toFixed(3)}) rotateX(${curRx.toFixed(1)}deg) rotateY(${curRy.toFixed(1)}deg) rotateZ(${curRz.toFixed(1)}deg)`;
          return;
        }

        // ---- LAYER B: Real chat cards blasted into center 3D cluster -> single ballistic landing ----
        const r = evalRadialProgress(u);
        const zNorm = evalZPopNorm(u);

        const targetRect =
          spec.isPrimaryForChat && spec.targetChatId
            ? getTargetCardRect(spec.targetChatId)
            : null;

        const tx = targetRect
          ? targetRect.left + targetRect.width * 0.5
          : phonePx.cx + spec.clusterBiasX * 2.6 * scaleFactor;
        const ty = targetRect
          ? targetRect.top + targetRect.height * 0.5
          : phonePx.cy + spec.clusterBiasY * 2.2 * scaleFactor;
        const tw = targetRect ? targetRect.width : spec.burstW;
        const th = targetRect ? targetRect.height : 62;

        // Straight radial explosion ray + subtle center-cluster organic layering that vanishes smoothly to 0 at landing
        const clusterFade = zNorm * (1 - r);
        const worldX =
          cp.x0 + (tx - cp.x0) * r + spec.clusterBiasX * scaleFactor * clusterFade;
        const worldY =
          cp.y0 + (ty - cp.y0) * r + spec.clusterBiasY * scaleFactor * clusterFade;
        const curZ = spec.zPeak * zNorm;

        // True 3D perspective projection (at u = 1.0, curZ = 0 -> perspScale = 1.000 -> exact 0.0px landing!)
        const perspScale = FOCAL_PX / Math.max(220, FOCAL_PX - curZ);
        const projX = winW * 0.5 + (worldX - winW * 0.5) * perspScale;
        const projY = winH * 0.5 + (worldY - winH * 0.5) * perspScale;

        // Physical uneven-torque 3D tumble (±360° damped by air drag, completing smoothly by u = 0.88 so it lands flat!)
        const spinU = clamp01(u / 0.88);
        const spinNorm =
          (1 - Math.exp(-spec.tumbleDrag * spinU)) /
          (1 - Math.exp(-spec.tumbleDrag));
        const floatBreath =
          Math.sin(flightElapsed * 3.8 + idx * 1.3) * 1.4 * zNorm;
        const curRx = spec.tumbleDegX * spinNorm + spec.apexRotX * zNorm;
        const curRy = spec.tumbleDegY * spinNorm + spec.apexRotY * zNorm;
        const curRz = spec.apexRotZ * zNorm + floatBreath;

        // Smooth card size morph: in-phone pill -> crisp burst pill -> exact real ChatCard bubble size
        const wBurst = inPhoneW + (spec.burstW - inPhoneW) * clamp01(u * 5.2);
        const hBurst = inPhoneH + (62 - inPhoneH) * clamp01(u * 5.2);
        const landMorph = smootherstep(clamp01((u - 0.54) / 0.46));
        const curW = wBurst + (tw - wBurst) * landMorph;
        const curH = hBurst + (th - hBurst) * landMorph;

        // Subtle camera depth-of-field blur ONLY on the closest foreground card
        const dofBlur = curZ > 320 ? ((curZ - 320) / 140) * 1.2 : 0;
        el.style.filter = dofBlur > 0.08 ? `blur(${dofBlur.toFixed(2)}px)` : 'none';
        el.style.zIndex = `${Math.round(100 + curZ)}`;

        // At u === 1.0, the card drops straight down from +Z onto z = 0 with 0.0px error onto the real ChatCard!
        if (
          spec.isPrimaryForChat &&
          spec.targetChatId &&
          u >= 0.995 &&
          !landedIds.has(spec.targetChatId)
        ) {
          landedIds.add(spec.targetChatId);
          onCardLandedRef.current(spec.targetChatId);
        }

        const fadeP = spec.isPrimaryForChat
          ? clamp01((flightElapsed - spec.flightDuration) / CROSSFADE_DURATION)
          : clamp01((u - 0.56) / 0.34);
        const opacity =
          spec.isPrimaryForChat && u < 1 ? 1 : 1 - smootherstep(fadeP);

        el.style.opacity = `${opacity.toFixed(3)}`;
        el.style.width = `${curW.toFixed(1)}px`;
        el.style.height = `${curH.toFixed(1)}px`;
        el.style.transform = `translate3d(${(projX - curW / 2).toFixed(1)}px, ${(projY - curH / 2).toFixed(1)}px, 0px) perspective(1050px) scale(${perspScale.toFixed(3)}) rotateX(${curRx.toFixed(1)}deg) rotateY(${curRy.toFixed(1)}deg) rotateZ(${curRz.toFixed(1)}deg)`;
      });

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      phone.dispose();
      screenTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className="chats-intro-root"
      aria-hidden="true"
      data-testid="chats-intro-stage"
    >
      <div ref={canvasHostRef} className="chats-intro-canvas" />

      <div ref={cardsLayerRef} className="chats-intro-cards">
        {notifSpecs.map((spec, idx) => (
          <div
            key={spec.key}
            ref={(node) => {
              cardElRefs.current[idx] = node;
            }}
            className={`chats-intro-notif chats-intro-notif--${spec.variant}`}
          >
            <div
              className="chats-intro-notif__avatar"
              style={{ background: spec.avatarGrad }}
            >
              <div className="chats-intro-notif__avatar-eyes">
                <span className="chats-intro-notif__avatar-eye" />
                <span className="chats-intro-notif__avatar-eye" />
              </div>
            </div>
            <div className="chats-intro-notif__body">
              <div className="chats-intro-notif__top">
                <span className="chats-intro-notif__title">{spec.title}</span>
                <span className="chats-intro-notif__time">
                  {spec.timeLabel}
                </span>
              </div>
              <div className="chats-intro-notif__msg">{spec.message}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
