import {
  disposeThreeObject,
  disposeWebGLRenderer,
} from '@/utils/three-dispose';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import './search-poker-intro.css';

export interface SearchPokerIntroProps {
  /** 当前页面的真实搜索应用 ID 列表，用于将部分扑克牌精准落位到对应搜索卡片 */
  searchIds: string[];
  /** 某张绑定搜索卡片的扑克牌落位时触发 */
  onCardLanded: (searchId: string) => void;
  /** 扑克牌爆发进入落位阶段时触发（渐现标题栏与底部分页） */
  onLandingStart: () => void;
  /** 动画彻底结束、画布可卸载时触发 */
  onComplete: () => void;
}

const ATLAS_URL = '/poker-cards-atlas.webp';
const ATLAS_COLS = 7;
const ATLAS_ROWS = 2;
const CARD_FACE_COUNT = 13; // 黑桃 A..K

// 标准扑克牌比例（与 280x410 图集单元格严格一致）
const CARD_W = 1.0;
const CARD_H = 410 / 280; // ~1.4643
const CARD_THICKNESS = 0.018;
const CARD_RADIUS = 0.056;

// 时间轴（秒）
const STACK_APPEAR_END = 0.22;
const EXPLODE_TIME = 0.36;
const LANDING_REVEAL_TIME = 1.24;
const TOTAL_DURATION = 2.48;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

const smootherstep = (t: number) => {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/** C1 连续三次 Hermite 插值（借鉴聊天页入场动画的电影级慢动作滞空曲线） */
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
 * 爆发径向/纵深曲线（0 -> 1 单调递增）：
 * - [0.00, 0.22]：从中心牌叠瞬间猛烈迸发（0 -> 0.56）
 * - [0.22, 0.66]：电影子弹时间缓速悬浮（0.56 -> 0.78，精准复刻满屏炸开的高潮构图）
 * - [0.66, 1.00]：冲出镜头 / 飞离屏幕收尾（0.78 -> 1.00）
 */
function evalBurstProgress(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (u < 0.22) return evalHermite(u, 0, 0.22, 0, 4.4, 0.56, 0.52);
  if (u < 0.66) return evalHermite(u, 0.22, 0.66, 0.56, 0.52, 0.78, 0.48);
  return evalHermite(u, 0.66, 1.0, 0.78, 0.48, 1.0, 0.85);
}

/** 绑定真实搜索卡片的牌：前半段冲向镜头滞空，后半段平滑落位到真实 DOM 卡片 */
function evalLandingZPop(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  if (u < 0.22) return evalHermite(u, 0, 0.22, 0, 6.8, 0.9, 0.55);
  if (u < 0.56) return evalHermite(u, 0.22, 0.56, 0.9, 0.55, 0.96, -0.45);
  return Math.max(0, evalHermite(u, 0.56, 1.0, 0.96, -0.45, 0.0, 0.0));
}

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

/** 创建圆角矩形 Shape */
function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return shape;
}

/** 创建映射至图集第 faceIndex 格的圆角正面几何体 */
function createFaceGeometry(faceIndex: number): THREE.ShapeGeometry {
  const shape = createRoundedRectShape(CARD_W, CARD_H, CARD_RADIUS);
  const geo = new THREE.ShapeGeometry(shape, 6);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;

  const col = faceIndex % ATLAS_COLS;
  const row = Math.floor(faceIndex / ATLAS_COLS);
  const u0 = col / ATLAS_COLS;
  const u1 = (col + 1) / ATLAS_COLS;
  // Three.js flipY=true: 图片顶部对应 v=1，底部对应 v=0
  const vTop = 1 - row / ATLAS_ROWS;
  const vBot = 1 - (row + 1) / ATLAS_ROWS;

  // 轻微内缩防止相邻格边缘渗色
  const epsU = 0.0012;
  const epsV = 0.002;

  for (let i = 0; i < pos.count; i += 1) {
    const nx = (pos.getX(i) + CARD_W * 0.5) / CARD_W;
    const ny = (pos.getY(i) + CARD_H * 0.5) / CARD_H;
    uv.setXY(
      i,
      u0 + epsU + nx * (u1 - u0 - epsU * 2),
      vBot + epsV + ny * (vTop - vBot - epsV * 2),
    );
  }
  uv.needsUpdate = true;
  return geo;
}

/** 创建牌背圆角几何体（标准 0..1 UV） */
function createBackGeometry(): THREE.ShapeGeometry {
  const shape = createRoundedRectShape(CARD_W, CARD_H, CARD_RADIUS);
  const geo = new THREE.ShapeGeometry(shape, 6);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i += 1) {
    const nx = (pos.getX(i) + CARD_W * 0.5) / CARD_W;
    const ny = (pos.getY(i) + CARD_H * 0.5) / CARD_H;
    uv.setXY(i, nx, ny);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * 程序化绘制与第二张图同源的「象牙白圆角边 + 深藏蓝织纹 + 巴洛克对称烫金雕花」高清牌背纹理
 */
function createPokerBackTexture(): THREE.CanvasTexture {
  const W = 420;
  const H = 615;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // 象牙白圆角卡纸底
  ctx.fillStyle = '#f6f3ea';
  ctx.beginPath();
  ctx.roundRect(0, 0, W, H, 24);
  ctx.fill();
  ctx.strokeStyle = '#d4ccba';
  ctx.lineWidth = 3;
  ctx.stroke();

  // 深藏蓝织纹内底
  const pad = 22;
  const iw = W - pad * 2;
  const ih = H - pad * 2;
  const bgGrad = ctx.createLinearGradient(pad, pad, W - pad, H - pad);
  bgGrad.addColorStop(0, '#142240');
  bgGrad.addColorStop(0.5, '#1a2d54');
  bgGrad.addColorStop(1, '#101b34');
  ctx.fillStyle = bgGrad;
  ctx.beginPath();
  ctx.roundRect(pad, pad, iw, ih, 10);
  ctx.fill();

  // 细微斜纹织布暗纹
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(pad, pad, iw, ih, 10);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.lineWidth = 1;
  for (let x = -H; x < W + H; x += 8) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + H, H);
    ctx.stroke();
  }
  ctx.restore();

  // 巴洛克烫金渐变
  const gold = ctx.createLinearGradient(pad, pad, W - pad, H - pad);
  gold.addColorStop(0, '#e8ca7a');
  gold.addColorStop(0.35, '#c69944');
  gold.addColorStop(0.55, '#f5de9a');
  gold.addColorStop(0.8, '#b88835');
  gold.addColorStop(1, '#e4c270');

  // 外双层金框
  ctx.strokeStyle = gold;
  ctx.lineWidth = 4;
  ctx.strokeRect(pad + 8, pad + 8, iw - 16, ih - 16);
  ctx.lineWidth = 1.6;
  ctx.strokeRect(pad + 18, pad + 18, iw - 36, ih - 36);

  // 四角巴洛克卷草菱花
  const corners = [
    [pad + 34, pad + 34],
    [W - pad - 34, pad + 34],
    [pad + 34, H - pad - 34],
    [W - pad - 34, H - pad - 34],
  ];
  ctx.fillStyle = gold;
  for (const [cx, cy] of corners) {
    ctx.save();
    ctx.translate(cx, cy);
    for (let k = 0; k < 4; k += 1) {
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      ctx.ellipse(9, 0, 7, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 上下对称巴洛克太阳花纹章（呼应第一张图经典烫金牌背）
  const drawMedallion = (cy: number) => {
    ctx.save();
    ctx.translate(W * 0.5, cy);
    ctx.strokeStyle = gold;
    ctx.fillStyle = gold;

    // 外花瓣环
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, 76, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, 64, 0, Math.PI * 2);
    ctx.stroke();

    // 16 道巴洛克放射卷瓣
    for (let i = 0; i < 16; i += 1) {
      ctx.save();
      ctx.rotate((i * Math.PI * 2) / 16);
      ctx.beginPath();
      ctx.moveTo(24, 0);
      ctx.quadraticCurveTo(44, -9, 60, 0);
      ctx.quadraticCurveTo(44, 9, 24, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(70, 0, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 中心徽章
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fillStyle = '#142240';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.stroke();

    ctx.fillStyle = gold;
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(10, 0);
    ctx.lineTo(0, 13);
    ctx.lineTo(-10, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  drawMedallion(H * 0.34);
  drawMedallion(H * 0.66);

  // 中央连接腰带纹饰
  ctx.strokeStyle = gold;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(pad + 34, H * 0.5);
  ctx.lineTo(W - pad - 34, H * 0.5);
  ctx.stroke();
  ctx.fillStyle = '#142240';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.5, 42, 16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.arc(W * 0.5, H * 0.5, 6, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 创建第一张图同款「深藏蓝×烫金」3D 筹码贴图 */
function createChipTexture(): THREE.CanvasTexture {
  const S = 192;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const c = S * 0.5;

  ctx.fillStyle = '#162444';
  ctx.beginPath();
  ctx.arc(c, c, c - 2, 0, Math.PI * 2);
  ctx.fill();

  // 8 段边缘金色条纹
  ctx.strokeStyle = '#e2be6e';
  ctx.lineWidth = 14;
  for (let i = 0; i < 8; i += 1) {
    const a = (i * Math.PI * 2) / 8;
    ctx.beginPath();
    ctx.arc(c, c, c - 12, a - 0.14, a + 0.14);
    ctx.stroke();
  }

  // 内金环与黑桃中心
  ctx.strokeStyle = '#d4ae58';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.62, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#e7c678';
  ctx.beginPath();
  ctx.arc(c, c, c * 0.16, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface CardSpec {
  id: number;
  faceIndex: number;
  /** 绑定真实搜索卡片 ID（为空表示漫天冲向镜头的前/中/远景溢出牌） */
  targetSearchId: string | null;
  layer: 'hero' | 'mid' | 'far' | 'landing';
  /** 牌叠初始堆叠高度偏移 */
  stackIndex: number;
  /** 爆炸延迟（秒），错落有致 */
  burstDelay: number;
  /** 飞行总时长（秒） */
  flightDur: number;
  /** 爆发目标世界坐标（hero 牌冲到镜头近处超大透视） */
  endX: number;
  endY: number;
  endZ: number;
  /** 初始角度与爆发翻转角速度/总角位移 */
  initRotY: number;
  rotX0: number;
  rotY0: number;
  rotZ0: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  /** 牌体缩放（微调层次感） */
  scale: number;
}

interface ChipSpec {
  burstDelay: number;
  flightDur: number;
  endX: number;
  endY: number;
  endZ: number;
  spinX: number;
  spinY: number;
  spinZ: number;
}

export default function SearchPokerIntro({
  searchIds,
  onCardLanded,
  onLandingStart,
  onComplete,
}: SearchPokerIntroProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);

  const onCardLandedRef = useRef(onCardLanded);
  const onLandingStartRef = useRef(onLandingStart);
  const onCompleteRef = useRef(onComplete);
  onCardLandedRef.current = onCardLanded;
  onLandingStartRef.current = onLandingStart;
  onCompleteRef.current = onComplete;

  const searchIdsKey = searchIds.join(',');

  useEffect(() => {
    const ids = searchIdsKey ? searchIdsKey.split(',') : [];

    // 尊重系统减弱动态效果偏好
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      onLandingStartRef.current();
      ids.forEach((id) => onCardLandedRef.current(id));
      onCompleteRef.current();
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      onLandingStartRef.current();
      ids.forEach((id) => onCardLandedRef.current(id));
      onCompleteRef.current();
      return;
    }

    let winW = Math.max(window.innerWidth, 320);
    let winH = Math.max(window.innerHeight, 320);

    // 1. 初始化 Three.js 场景与透视相机（强广角 FOV 54 带来第一张图般炸裂的近大远小纵深感）
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      onLandingStartRef.current();
      ids.forEach((id) => onCardLandedRef.current(id));
      onCompleteRef.current();
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(winW, winH, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(54, winW / winH, 0.1, 80);
    camera.position.set(0, 0, 11.5);
    camera.lookAt(0, 0, 0);

    // 2. 暖金×冷蓝工作室三点布光（让巴洛克烫金花纹在翻滚时闪耀真实高光）
    const ambient = new THREE.AmbientLight(0xf6f2e8, 1.35);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xfff1d2, 1.9);
    keyLight.position.set(5, 7, 10);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x88b4ff, 0.95);
    rimLight.position.set(-7, -4, 6);
    scene.add(rimLight);

    const fillLight = new THREE.PointLight(0xffd98a, 1.4, 24);
    fillLight.position.set(0, 0, 6);
    scene.add(fillLight);

    // 3. 共享几何体与材质（高复用、低显存）
    const atlasTexture = new THREE.TextureLoader().load(ATLAS_URL);
    atlasTexture.colorSpace = THREE.SRGBColorSpace;
    atlasTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());

    const backTexture = createPokerBackTexture();
    const chipTexture = createChipTexture();

    const frontMat = new THREE.MeshStandardMaterial({
      map: atlasTexture,
      roughness: 0.36,
      metalness: 0.24,
      transparent: true,
      alphaTest: 0.08,
    });

    const backMat = new THREE.MeshStandardMaterial({
      map: backTexture,
      roughness: 0.38,
      metalness: 0.28,
      transparent: true,
      alphaTest: 0.08,
    });

    const edgeShape = createRoundedRectShape(
      CARD_W - 0.008,
      CARD_H - 0.008,
      CARD_RADIUS,
    );
    const edgeGeo = new THREE.ExtrudeGeometry(edgeShape, {
      depth: CARD_THICKNESS,
      bevelEnabled: false,
      curveSegments: 6,
    });
    edgeGeo.translate(0, 0, -CARD_THICKNESS * 0.5);

    const edgeMat = new THREE.MeshStandardMaterial({
      color: 0xeae3d1,
      roughness: 0.55,
      metalness: 0.12,
    });

    const faceGeos: THREE.ShapeGeometry[] = Array.from(
      { length: CARD_FACE_COUNT },
      (_, idx) => createFaceGeometry(idx),
    );
    const backGeo = createBackGeometry();

    // 4. 生成 56 张扑克牌布局（精准复刻第一张图的前景巨幅黑桃 A/K/Q/J + 中景密集 + 远景深邃层次）
    const rng = makeRng(20261229);
    const specs: CardSpec[] = [];
    const landingCount = Math.min(ids.length, 12);

    // (A) 绑定真实搜索卡片的落位牌（优先使用王牌 A/K/Q/J/10 等高颜值牌面）
    const royalOrder = [0, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
    for (let i = 0; i < landingCount; i += 1) {
      const angle = (i / Math.max(1, landingCount)) * Math.PI * 2 + rng() * 0.4;
      specs.push({
        id: specs.length,
        faceIndex: royalOrder[i % royalOrder.length],
        targetSearchId: ids[i],
        layer: 'landing',
        stackIndex: i,
        burstDelay: i * 0.014,
        flightDur: 1.52 + rng() * 0.2,
        endX: Math.cos(angle) * (2.6 + rng() * 1.4),
        endY: Math.sin(angle) * (1.8 + rng() * 1.1),
        endZ: 4.8 + rng() * 1.4,
        initRotY: 0,
        rotX0: (rng() - 0.5) * 0.3,
        rotY0: (rng() - 0.5) * 0.3,
        rotZ0: (rng() - 0.5) * 0.2,
        spinX: (rng() > 0.5 ? 1 : -1) * Math.PI * 2,
        spinY: (rng() > 0.5 ? 1 : -1) * Math.PI * 2,
        spinZ: (rng() - 0.5) * 1.6,
        scale: 1.0,
      });
    }

    // (B) 前景英雄牌（14 张，直接朝镜头扑面冲出，还原第一张图四角超大黑桃 A/K/Q/J 与巴洛克牌背）
    const heroPresets: Array<{
      x: number;
      y: number;
      z: number;
      face: number;
      showBack?: boolean;
      rz: number;
    }> = [
      { x: -6.8, y: -4.2, z: 9.6, face: 0, rz: -0.58 }, // 左下巨幅黑桃 A
      { x: 6.4, y: 3.9, z: 9.4, face: 0, rz: 0.42 }, // 右上巨幅黑桃 A
      { x: 2.3, y: -4.1, z: 9.2, face: 12, rz: 0.36 }, // 右下黑桃 K
      { x: -2.4, y: 3.8, z: 8.8, face: 10, rz: -0.45 }, // 左上黑桃 J
      { x: 1.4, y: 2.2, z: 8.5, face: 11, rz: 0.16 }, // 中上偏右黑桃 Q
      { x: -4.5, y: -2.2, z: 8.4, face: 12, rz: -0.35 }, // 左下偏中黑桃 K
      { x: 7.4, y: -3.7, z: 9.1, face: 9, showBack: true, rz: -0.82 }, // 右下横飞烫金牌背
      { x: -5.8, y: 3.4, z: 8.9, face: 8, showBack: true, rz: 0.62 }, // 左上烫金牌背
      { x: 6.9, y: 0.6, z: 8.7, face: 7, showBack: true, rz: -1.48 }, // 右中横飞牌背
      { x: -1.9, y: -2.5, z: 8.3, face: 4, rz: 0.48 }, // 中下黑桃 5
      { x: 4.1, y: -2.6, z: 8.2, face: 1, rz: -0.52 }, // 右下黑桃 2
      { x: -8.1, y: 3.3, z: 8.1, face: 4, rz: 0.45 }, // 左上角黑桃 5
      { x: 4.5, y: 1.8, z: 8.0, face: 5, rz: 0.58 }, // 右中上黑桃 6
      { x: 0.1, y: 1.0, z: 9.0, face: 11, showBack: true, rz: -0.78 }, // 中央迎面飞来牌背
    ];

    heroPresets.forEach((p, idx) => {
      specs.push({
        id: specs.length,
        faceIndex: p.face,
        targetSearchId: null,
        layer: 'hero',
        stackIndex: landingCount + idx,
        burstDelay: idx * 0.011,
        flightDur: 1.82 + rng() * 0.28,
        endX: p.x * (0.94 + rng() * 0.12),
        endY: p.y * (0.94 + rng() * 0.12),
        endZ: p.z + rng() * 1.4,
        initRotY: p.showBack ? Math.PI : 0,
        rotX0: (rng() - 0.5) * 0.4,
        rotY0: (rng() - 0.5) * 0.4,
        rotZ0: p.rz,
        spinX: (rng() - 0.5) * 3.4,
        spinY: (rng() > 0.5 ? 1 : -1) * (2.2 + rng() * 2.4),
        spinZ: (rng() - 0.5) * 2.2,
        scale: 1.08 + rng() * 0.14,
      });
    });

    // (C) 中景密集漫天层（24 张，环绕黄金角螺旋分布，无盲区铺满画面）
    const GOLDEN_ANGLE = 2.399963229728653;
    for (let i = 0; i < 24; i += 1) {
      const a = i * GOLDEN_ANGLE + rng() * 0.28;
      const r = 2.2 + Math.sqrt((i + 0.5) / 24) * 6.8;
      specs.push({
        id: specs.length,
        faceIndex: i % CARD_FACE_COUNT,
        targetSearchId: null,
        layer: 'mid',
        stackIndex: landingCount + heroPresets.length + i,
        burstDelay: 0.02 + rng() * 0.11,
        flightDur: 1.72 + rng() * 0.34,
        endX: Math.cos(a) * r * 1.38,
        endY: Math.sin(a) * r * 0.86,
        endZ: 4.2 + rng() * 3.8,
        initRotY: rng() > 0.45 ? Math.PI : 0,
        rotX0: (rng() - 0.5) * 0.8,
        rotY0: (rng() - 0.5) * 0.8,
        rotZ0: (rng() - 0.5) * Math.PI,
        spinX: (rng() - 0.5) * 5.8,
        spinY: (rng() - 0.5) * 6.2,
        spinZ: (rng() - 0.5) * 3.8,
        scale: 0.88 + rng() * 0.22,
      });
    }

    // (D) 远景深邃层（16 张，较小纵深散布在爆炸后方拉出空间感）
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2 + rng() * 0.5;
      const r = 1.6 + rng() * 6.2;
      specs.push({
        id: specs.length,
        faceIndex: (i * 5 + 3) % CARD_FACE_COUNT,
        targetSearchId: null,
        layer: 'far',
        stackIndex: specs.length,
        burstDelay: 0.05 + rng() * 0.14,
        flightDur: 1.65 + rng() * 0.35,
        endX: Math.cos(a) * r * 1.35,
        endY: Math.sin(a) * r * 0.88,
        endZ: -1.8 + rng() * 4.5,
        initRotY: rng() > 0.5 ? Math.PI : 0,
        rotX0: (rng() - 0.5) * 1.2,
        rotY0: (rng() - 0.5) * 1.2,
        rotZ0: (rng() - 0.5) * Math.PI,
        spinX: (rng() - 0.5) * 7.2,
        spinY: (rng() - 0.5) * 7.2,
        spinZ: (rng() - 0.5) * 4.6,
        scale: 0.62 + rng() * 0.24,
      });
    }

    // 5. 构建全部 3D 扑克牌 Mesh Group
    const cardGroups: THREE.Group[] = specs.map((spec) => {
      const group = new THREE.Group();

      const frontMesh = new THREE.Mesh(faceGeos[spec.faceIndex], frontMat);
      frontMesh.position.z = CARD_THICKNESS * 0.5 + 0.0015;
      group.add(frontMesh);

      const backMesh = new THREE.Mesh(backGeo, backMat);
      backMesh.position.z = -(CARD_THICKNESS * 0.5 + 0.0015);
      backMesh.rotation.y = Math.PI;
      group.add(backMesh);

      const edgeMesh = new THREE.Mesh(edgeGeo, edgeMat);
      group.add(edgeMesh);

      // 初始收拢在画面中央深处形成一叠立体牌堆
      const stackZ = -3.8 + (spec.stackIndex / specs.length) * 0.65;
      group.position.set(0, 0, stackZ);
      group.rotation.set(0.14, spec.initRotY, -0.06);
      group.scale.setScalar(spec.scale * 0.01);
      scene.add(group);
      return group;
    });

    // 6. 构建 8 枚 3D 蓝金筹码点缀（还原第一张图中的蓝金筹码细节）
    const chipGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.075, 24);
    const chipSideMat = new THREE.MeshStandardMaterial({
      color: 0xd9b562,
      roughness: 0.32,
      metalness: 0.55,
    });
    const chipCapMat = new THREE.MeshStandardMaterial({
      map: chipTexture,
      roughness: 0.35,
      metalness: 0.35,
    });
    const chipMaterials = [chipSideMat, chipCapMat, chipCapMat];

    const chipSpecs: ChipSpec[] = Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2 + 0.4 + rng() * 0.3;
      const r = 3.2 + rng() * 4.8;
      return {
        burstDelay: 0.02 + rng() * 0.09,
        flightDur: 1.7 + rng() * 0.35,
        endX: Math.cos(a) * r * 1.35,
        endY: Math.sin(a) * r * 0.85,
        endZ: 4.5 + rng() * 4.5,
        spinX: (rng() - 0.5) * 11,
        spinY: (rng() - 0.5) * 11,
        spinZ: (rng() - 0.5) * 9,
      };
    });

    const chipMeshes: THREE.Mesh[] = chipSpecs.map(() => {
      const m = new THREE.Mesh(chipGeo, chipMaterials);
      m.position.set(0, 0, -3.6);
      m.visible = false;
      scene.add(m);
      return m;
    });

    // 7. 将屏幕 DOM 坐标转换为 z=0 平面的 Three.js 世界坐标
    const screenToWorldZ0 = (sx: number, sy: number) => {
      const ndcX = (sx / winW) * 2 - 1;
      const ndcY = -(sy / winH) * 2 + 1;
      const visH =
        2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
      const visW = visH * camera.aspect;
      return {
        x: ndcX * visW * 0.5,
        y: ndcY * visH * 0.5,
        pxPerUnit: winH / visH,
      };
    };

    const getSearchCardTarget = (searchId: string) => {
      const el = document.querySelector<HTMLElement>(
        `[data-search-card-id="${CSS.escape(searchId)}"]`,
      );
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const world = screenToWorldZ0(cx, cy);
      return {
        x: world.x,
        y: world.y,
        scale: Math.max(0.75, Math.min(2.2, (r.height / world.pxPerUnit) / CARD_H)),
      };
    };

    const landedSet = new Set<string>();
    let landingFired = false;
    let finished = false;
    let rafId = 0;

    const finishNow = () => {
      if (finished) return;
      finished = true;
      window.cancelAnimationFrame(rafId);
      if (!landingFired) {
        landingFired = true;
        onLandingStartRef.current();
      }
      ids.forEach((id) => {
        if (!landedSet.has(id)) {
          landedSet.add(id);
          onCardLandedRef.current(id);
        }
      });
      onCompleteRef.current();
    };

    const onResize = () => {
      winW = Math.max(window.innerWidth, 320);
      winH = Math.max(window.innerHeight, 320);
      camera.aspect = winW / winH;
      camera.updateProjectionMatrix();
      renderer.setSize(winW, winH, false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finishNow();
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);

    const startMs = performance.now();

    const tick = (nowMs: number) => {
      if (finished) return;
      const elapsed = (nowMs - startMs) / 1000;

      if (elapsed >= TOTAL_DURATION) {
        finishNow();
        return;
      }

      if (document.hidden) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      if (elapsed >= LANDING_REVEAL_TIME && !landingFired) {
        landingFired = true;
        onLandingStartRef.current();
      }

      // 中央金色聚能/闪爆光晕
      if (flashRef.current) {
        if (elapsed < EXPLODE_TIME) {
          const charge = smootherstep(elapsed / EXPLODE_TIME);
          flashRef.current.style.opacity = `${(charge * 0.55).toFixed(3)}`;
          flashRef.current.style.transform = `translate(-50%, -50%) scale(${(0.22 + charge * 0.36).toFixed(3)})`;
        } else {
          const burstT = clamp01((elapsed - EXPLODE_TIME) / 0.52);
          const flashAlpha = (1 - smootherstep(burstT)) * 0.85;
          const flashScale = 0.58 + smootherstep(burstT) * 1.45;
          flashRef.current.style.opacity = `${flashAlpha.toFixed(3)}`;
          flashRef.current.style.transform = `translate(-50%, -50%) scale(${flashScale.toFixed(3)})`;
        }
      }

      // 整体尾段淡出
      const globalFade =
        elapsed > TOTAL_DURATION - 0.38
          ? 1 - smootherstep((elapsed - (TOTAL_DURATION - 0.38)) / 0.38)
          : 1;
      if (rootRef.current) {
        rootRef.current.style.opacity = `${globalFade.toFixed(3)}`;
      }

      // 更新每一张扑克牌的 3D 位姿
      for (let i = 0; i < specs.length; i += 1) {
        const spec = specs[i];
        const group = cardGroups[i];
        const stackBaseZ = -3.8 + (spec.stackIndex / specs.length) * 0.65;

        if (elapsed < EXPLODE_TIME + spec.burstDelay) {
          // Stage 1: 牌叠快速浮现 + 蓄力高压微颤
          const appear = smootherstep(elapsed / STACK_APPEAR_END);
          const charge = clamp01((elapsed - 0.14) / (EXPLODE_TIME - 0.14));
          const vib = charge * charge * 0.085;
          const sx = Math.sin(elapsed * 86 + i * 0.7) * vib;
          const sy = Math.cos(elapsed * 98 + i * 1.1) * vib;
          const s = spec.scale * (0.35 + 0.65 * appear);

          group.visible = true;
          group.position.set(sx, sy, stackBaseZ + appear * 0.6);
          group.rotation.set(
            0.16 + Math.sin(elapsed * 55 + i) * charge * 0.05,
            spec.initRotY + Math.cos(elapsed * 48) * charge * 0.08,
            -0.06 + (i - specs.length * 0.5) * 0.002,
          );
          group.scale.setScalar(s);
          continue;
        }

        const flightElapsed = elapsed - (EXPLODE_TIME + spec.burstDelay);
        const u = clamp01(flightElapsed / spec.flightDur);

        if (spec.targetSearchId) {
          // 绑定真实搜索卡片的牌：前半段冲向镜头，后半段精准落位至真实 DOM 卡片位置
          const target = getSearchCardTarget(spec.targetSearchId);
          if (u >= 0.96 && !landedSet.has(spec.targetSearchId)) {
            landedSet.add(spec.targetSearchId);
            onCardLandedRef.current(spec.targetSearchId);
          }

          if (target) {
            const pXY = evalBurstProgress(u);
            const zPop = evalLandingZPop(u);
            const settle = smootherstep((u - 0.52) / 0.46);

            const midX = spec.endX * (1 - settle) + target.x * settle;
            const midY = spec.endY * (1 - settle) + target.y * settle;
            group.position.set(
              midX * pXY,
              midY * pXY,
              stackBaseZ * (1 - pXY) + spec.endZ * zPop,
            );

            // 飞行中翻滚，落位时精准归正放平
            const rotEase = smootherstep(u);
            group.rotation.set(
              spec.rotX0 * (1 - settle) + spec.spinX * rotEase * (1 - settle),
              spec.rotY0 * (1 - settle) + spec.spinY * rotEase * (1 - settle),
              spec.rotZ0 * (1 - settle) + spec.spinZ * rotEase * (1 - settle),
            );

            const curScale =
              spec.scale * (1 - settle) + target.scale * settle;
            const vanish = u > 0.88 ? 1 - smootherstep((u - 0.88) / 0.12) : 1;
            group.scale.setScalar(Math.max(0.001, curScale * vanish));
            group.visible = vanish > 0.02;
            continue;
          }
        }

        // 漫天迸发溢出牌（hero / mid / far）：猛烈朝镜头冲出 -> 慢动作铺满屏幕 -> 呼啸飞出画面
        const p = evalBurstProgress(u);
        const overshoot = u > 0.66 ? smootherstep((u - 0.66) / 0.34) : 0;

        // 末段冲过相机平面向外四散
        const x = spec.endX * (p + overshoot * 0.62);
        const y = spec.endY * (p + overshoot * 0.52);
        const z =
          stackBaseZ +
          (spec.endZ - stackBaseZ) * p +
          overshoot * (spec.layer === 'hero' ? 4.4 : 2.6);

        group.position.set(x, y, z);

        // 慢动作阶段保持微速立体翻滚，保留极强视觉可读性
        const spinT = p * 0.82 + u * 0.18;
        group.rotation.set(
          spec.rotX0 + spec.spinX * spinT,
          spec.initRotY + spec.rotY0 + spec.spinY * spinT,
          spec.rotZ0 + spec.spinZ * spinT,
        );

        // 冲过镜头近裁剪面后自然消失
        const nearFade =
          z > camera.position.z - 0.75
            ? 0
            : u > 0.82
              ? 1 - smootherstep((u - 0.82) / 0.18)
              : 1;
        group.scale.setScalar(Math.max(0.001, spec.scale * nearFade));
        group.visible = nearFade > 0.02;
      }

      // 更新 8 枚 3D 蓝金筹码
      for (let i = 0; i < chipSpecs.length; i += 1) {
        const c = chipSpecs[i];
        const m = chipMeshes[i];
        if (elapsed < EXPLODE_TIME + c.burstDelay) {
          m.visible = false;
          continue;
        }
        const u = clamp01(
          (elapsed - (EXPLODE_TIME + c.burstDelay)) / c.flightDur,
        );
        const p = evalBurstProgress(u);
        const overshoot = u > 0.66 ? smootherstep((u - 0.66) / 0.34) : 0;
        const z = -3.6 + (c.endZ + 3.6) * p + overshoot * 3.8;
        const fade =
          z > camera.position.z - 0.75
            ? 0
            : u > 0.8
              ? 1 - smootherstep((u - 0.8) / 0.2)
              : 1;

        m.visible = fade > 0.02;
        m.position.set(
          c.endX * (p + overshoot * 0.65),
          c.endY * (p + overshoot * 0.55),
          z,
        );
        m.rotation.set(c.spinX * u, c.spinY * u, c.spinZ * u);
        m.scale.setScalar(Math.max(0.001, fade));
      }

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      finished = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);

      disposeThreeObject(scene);
      atlasTexture.dispose();
      backTexture.dispose();
      chipTexture.dispose();
      disposeWebGLRenderer(renderer);
    };
  }, [searchIdsKey]);

  return (
    <div
      ref={rootRef}
      className="search-poker-intro"
      data-testid="search-poker-intro"
      aria-hidden="true"
    >
      <div ref={flashRef} className="search-poker-intro__flash" />
      <canvas
        ref={canvasRef}
        className="search-poker-intro__canvas"
        data-testid="search-poker-intro-canvas"
      />
    </div>
  );
}
