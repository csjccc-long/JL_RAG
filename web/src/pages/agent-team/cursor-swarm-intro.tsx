import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { disposeThreeObject, disposeWebGLRenderer } from '@/utils/three-dispose';
import './cursor-swarm-intro.css';

interface CursorSwarmIntroProps {
  onComplete: () => void;
}

interface PopupSpec {
  id: number;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  zIndex: number;
  appearAt: number;
  title: string;
  code: string;
}

/** 15 个错落铺满全屏的黑色极客弹窗（#0 为第一个被关闭的弹窗，其余 #1~#14 全部发射束缚线！） */
const POPUP_SPECS: PopupSpec[] = [
  // #0 首要目标窗口（位于中上偏右，大 3D 鼠标飞入后第一个点击关闭）
  {
    id: 0,
    xPct: 37,
    yPct: 25,
    wPct: 28,
    hPct: 28,
    zIndex: 25,
    appearAt: 0.28,
    title: 'AGENT_DISPATCH // LOCK_00',
    code: 'STATUS: AWAITING_OVERRIDE',
  },
  {
    id: 1,
    xPct: 2,
    yPct: 3,
    wPct: 30,
    hPct: 32,
    zIndex: 12,
    appearAt: 0.05,
    title: 'NODE_MESH // 01',
    code: 'TETHER_READY: TRUE',
  },
  {
    id: 2,
    xPct: 34,
    yPct: 1,
    wPct: 32,
    hPct: 28,
    zIndex: 11,
    appearAt: 0.09,
    title: 'ROUTER_CORE // 02',
    code: 'SIGNAL_LOCKED [0x2A]',
  },
  {
    id: 3,
    xPct: 67,
    yPct: 3,
    wPct: 31,
    hPct: 32,
    zIndex: 13,
    appearAt: 0.12,
    title: 'SWARM_GUARD // 03',
    code: 'CONTAINMENT_ACTIVE',
  },
  {
    id: 4,
    xPct: 1,
    yPct: 34,
    wPct: 31,
    hPct: 34,
    zIndex: 14,
    appearAt: 0.16,
    title: 'MEMORY_BUS // 04',
    code: 'SYNC_BLOCKED: 409',
  },
  {
    id: 5,
    xPct: 68,
    yPct: 35,
    wPct: 31,
    hPct: 33,
    zIndex: 15,
    appearAt: 0.19,
    title: 'EXEC_PIPELINE // 05',
    code: 'TENSION_HOLD: 100%',
  },
  {
    id: 6,
    xPct: 2,
    yPct: 66,
    wPct: 32,
    hPct: 32,
    zIndex: 16,
    appearAt: 0.22,
    title: 'QUEUE_DAEMON // 06',
    code: 'THREAD_POOL: FULL',
  },
  {
    id: 7,
    xPct: 35,
    yPct: 68,
    wPct: 31,
    hPct: 30,
    zIndex: 17,
    appearAt: 0.25,
    title: 'CONSENSUS_GATE // 07',
    code: 'VOTES_PENDING: 14/14',
  },
  {
    id: 8,
    xPct: 66,
    yPct: 66,
    wPct: 32,
    hPct: 32,
    zIndex: 18,
    appearAt: 0.3,
    title: 'SCHEDULER_SYS // 08',
    code: 'LOCK_ESCALATION',
  },
  {
    id: 9,
    xPct: 16,
    yPct: 14,
    wPct: 29,
    hPct: 30,
    zIndex: 19,
    appearAt: 0.34,
    title: 'CONTEXT_SHARD // 09',
    code: 'MEM_PRESSURE: HIGH',
  },
  {
    id: 10,
    xPct: 54,
    yPct: 13,
    wPct: 29,
    hPct: 29,
    zIndex: 20,
    appearAt: 0.38,
    title: 'PROMPT_SANDBOX // 10',
    code: 'ISOLATION_MODE: ON',
  },
  {
    id: 11,
    xPct: 15,
    yPct: 50,
    wPct: 28,
    hPct: 30,
    zIndex: 21,
    appearAt: 0.42,
    title: 'TOOL_BRIDGE // 11',
    code: 'WAITING_CALLBACK',
  },
  {
    id: 12,
    xPct: 56,
    yPct: 49,
    wPct: 29,
    hPct: 30,
    zIndex: 22,
    appearAt: 0.46,
    title: 'DEBATE_ARENA // 12',
    code: 'ROUND_FREEZE: #3',
  },
  {
    id: 13,
    xPct: 26,
    yPct: 38,
    wPct: 27,
    hPct: 28,
    zIndex: 23,
    appearAt: 0.5,
    title: 'TASK_ORCHESTRATOR // 13',
    code: 'QUEUE_DEPTH: 14',
  },
  {
    id: 14,
    xPct: 46,
    yPct: 36,
    wPct: 27,
    hPct: 28,
    zIndex: 24,
    appearAt: 0.54,
    title: 'SWARM_KERNEL // 14',
    code: 'READY_FOR_BREACH',
  },
];

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeInOutCubic = (t: number) => {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

/**
 * 5 道真正缠绕在 3D 鼠标表面的倾斜束缚平面（由法向量 n 与截距 d 定义：n·p = d）
 * 既用于生成贴合机身的 3D 螺旋缠绕缆绳，也用于实时计算鼠标表面的受压勒痕下凹变形！
 */
interface BindBand {
  /** 束缚平面法向量（归一化，决定缠绕倾斜角） */
  nx: number;
  ny: number;
  /** 沿法向的偏移量（决定缠绕在鼠标的上中下哪个位置） */
  offset: number;
  /** 束缚环横截面基准半径（rx 沿切向, rz 沿厚度 Z 向） */
  rx: number;
  rz: number;
  /** 勒痕凹槽宽度 */
  sigma: number;
}

const BIND_BANDS: BindBand[] = [
  { nx: 0.28, ny: 0.96, offset: 0.36, rx: 0.44, rz: 0.26, sigma: 0.085 },
  { nx: -0.32, ny: 0.947, offset: 0.14, rx: 0.56, rz: 0.27, sigma: 0.095 },
  { nx: 0.18, ny: 0.984, offset: -0.06, rx: 0.65, rz: 0.27, sigma: 0.095 },
  { nx: -0.24, ny: 0.971, offset: -0.26, rx: 0.72, rz: 0.26, sigma: 0.09 },
  { nx: 0.76, ny: 0.65, offset: -0.04, rx: 0.68, rz: 0.28, sigma: 0.09 },
];

/**
 * 创建高细分纯 3D「圆角且无尾巴」立体鼠标几何体：
 * - 返回高密度可变形网格（供大鼠标做真实受压勒痕下凹顶点变形）与轻量网格（供小鼠标群使用）
 */
function createTaillessRoundedCursorGeometry(
  highRes = false,
): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.085, 0.94);
  s.bezierCurveTo(0.28, 0.44, 0.56, -0.06, 0.72, -0.46);
  s.quadraticCurveTo(0.79, -0.64, 0.6, -0.66);
  // 底部柔和内凹燕尾弧（无尾巴）
  s.quadraticCurveTo(0.26, -0.5, 0.0, -0.36);
  s.quadraticCurveTo(-0.26, -0.5, -0.6, -0.66);
  s.quadraticCurveTo(-0.79, -0.64, -0.72, -0.46);
  s.bezierCurveTo(-0.56, -0.06, -0.28, 0.44, -0.085, 0.94);
  s.quadraticCurveTo(0.0, 1.12, 0.085, 0.94);

  const depth = 0.28;
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.095,
    bevelSize: 0.075,
    bevelSegments: highRes ? 8 : 5,
    steps: highRes ? 4 : 1,
    curveSegments: highRes ? 44 : 24,
  });
  geo.translate(0, -0.08, -depth * 0.5);

  if (highRes) {
    // 对正面与背面大三角形做细分，使中间平面也能在勒痕处真实向下凹陷！
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    const posAttr = nonIdx.attributes.position as THREE.BufferAttribute;
    const subdivided: number[] = [];
    const subdivideTri = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      cx: number,
      cy: number,
      cz: number,
      depthLeft: number,
    ) => {
      const ab = Math.hypot(bx - ax, by - ay, bz - az);
      const bc = Math.hypot(cx - bx, cy - by, cz - bz);
      const ca = Math.hypot(ax - cx, ay - cy, az - cz);
      if (depthLeft <= 0 || Math.max(ab, bc, ca) < 0.14) {
        subdivided.push(ax, ay, az, bx, by, bz, cx, cy, cz);
        return;
      }
      const mabX = (ax + bx) * 0.5;
      const mabY = (ay + by) * 0.5;
      const mabZ = (az + bz) * 0.5;
      const mbcX = (bx + cx) * 0.5;
      const mbcY = (by + cy) * 0.5;
      const mbcZ = (bz + cz) * 0.5;
      const mcaX = (cx + ax) * 0.5;
      const mcaY = (cy + ay) * 0.5;
      const mcaZ = (cz + az) * 0.5;
      subdivideTri(ax, ay, az, mabX, mabY, mabZ, mcaX, mcaY, mcaZ, depthLeft - 1);
      subdivideTri(mabX, mabY, mabZ, bx, by, bz, mbcX, mbcY, mbcZ, depthLeft - 1);
      subdivideTri(mcaX, mcaY, mcaZ, mbcX, mbcY, mbcZ, cx, cy, cz, depthLeft - 1);
      subdivideTri(mabX, mabY, mabZ, mbcX, mbcY, mbcZ, mcaX, mcaY, mcaZ, depthLeft - 1);
    };

    for (let i = 0; i < posAttr.count; i += 3) {
      subdivideTri(
        posAttr.getX(i),
        posAttr.getY(i),
        posAttr.getZ(i),
        posAttr.getX(i + 1),
        posAttr.getY(i + 1),
        posAttr.getZ(i + 1),
        posAttr.getX(i + 2),
        posAttr.getY(i + 2),
        posAttr.getZ(i + 2),
        3,
      );
    }
    const fineGeo = new THREE.BufferGeometry();
    fineGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(subdivided, 3),
    );
    fineGeo.computeVertexNormals();
    geo.dispose();
    return fineGeo as unknown as THREE.ExtrudeGeometry;
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * 为大鼠标机身生成真正贴合 3D 表面的立体缠绕缆绳（TubeGeometry 闭合斜环）
 * 挂载在 bigCursor 的父容器上，拥有真实 3D 深度遮挡（正面压住机身，背面绕过机身），
 * 并随 tightenU 实时收缩勒入鼠标表面的凹槽！
 */
function createWrapCordMesh(
  band: BindBand,
  material: THREE.MeshStandardMaterial,
): THREE.Mesh {
  const tx = band.ny;
  const ty = -band.nx;
  const pts: THREE.Vector3[] = [];
  const segs = 48;
  for (let i = 0; i < segs; i += 1) {
    const ang = (Math.PI * 2 * i) / segs;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    // 沿切向呈扁圆贴合鼠标机身宽度，沿 Z 向紧贴鼠标前后厚度
    const alongT = cosA * band.rx;
    const z = sinA * band.rz;
    // 轻微螺旋起伏增加真实缠绕质感
    const wobbleN = Math.sin(ang * 2) * 0.018;
    const x = band.nx * (band.offset + wobbleN) + tx * alongT;
    const y = band.ny * (band.offset + wobbleN) + ty * alongT;
    pts.push(new THREE.Vector3(x, y, z));
  }
  const curve = new THREE.CatmullRomCurve3(pts, true);
  const tubeGeo = new THREE.TubeGeometry(curve, 64, 0.022, 10, true);
  return new THREE.Mesh(tubeGeo, material);
}

/**
 * 实时计算 3D 鼠标表面的“受压勒痕下凹”顶点变形：
 * - 在 5 道束缚绳经过的位置向内压出清晰深邃的凹槽（indent）
 * - 凹槽两侧微微向外鼓起（bulge），强化软体/受压勒紧的物理真实感
 */
function applyRopeIndentation(
  geo: THREE.BufferGeometry,
  basePositions: Float32Array,
  tightenAmount: number,
) {
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const count = posAttr.count;

  if (tightenAmount <= 0.002) {
    (posAttr.array as Float32Array).set(basePositions);
    posAttr.needsUpdate = true;
    geo.computeVertexNormals();
    return;
  }

  for (let i = 0; i < count; i += 1) {
    const bx = basePositions[i * 3];
    const by = basePositions[i * 3 + 1];
    const bz = basePositions[i * 3 + 2];

    let totalIndent = 0;
    let totalBulge = 0;

    for (let b = 0; b < BIND_BANDS.length; b += 1) {
      const band = BIND_BANDS[b];
      const dist = bx * band.nx + by * band.ny - band.offset;
      const absD = Math.abs(dist);
      if (absD < band.sigma * 2.8) {
        const g = Math.exp(-(dist * dist) / (2 * band.sigma * band.sigma));
        totalIndent += g;
        // 凹槽两侧形成微微挤出的肉感鼓起
        const ridgeD = absD - band.sigma * 1.45;
        const ridge = Math.exp(
          -(ridgeD * ridgeD) / (2 * (band.sigma * 0.55) * (band.sigma * 0.55)),
        );
        totalBulge += ridge;
      }
    }

    const indentStrength = Math.min(1.25, totalIndent) * tightenAmount;
    const bulgeStrength = Math.min(0.6, totalBulge) * tightenAmount;

    // 径向（XY）和厚度方向（Z）同时向内勒凹：正面、背面、侧边全维度出现真实勒痕！
    const radialScale = 1 - indentStrength * 0.24 + bulgeStrength * 0.045;
    const zScale = 1 - indentStrength * 0.44 + bulgeStrength * 0.08;

    posAttr.setXYZ(i, bx * radialScale, by * radialScale, bz * zScale);
  }

  posAttr.needsUpdate = true;
  geo.computeVertexNormals();
}

interface RippleFx {
  x: number;
  y: number;
  age: number;
  dur: number;
  maxR: number;
  color: string;
}

interface SparkFx {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  dur: number;
  size: number;
  color: string;
}

interface SwarmCursor {
  mesh: THREE.Mesh;
  material: THREE.MeshPhysicalMaterial;
  targetPopupId: number | null;
  burstX: number;
  burstY: number;
  burstZ: number;
  ctrlX: number;
  ctrlY: number;
  targetX: number;
  targetY: number;
  exitX: number;
  exitY: number;
  launchDelay: number;
  flightDur: number;
  hitTime: number;
  hasHit: boolean;
  trail: Array<{ x: number; y: number }>;
  trailColor: string;
  spinSpeedX: number;
  spinSpeedY: number;
  scale: number;
}

const SWARM_TRAIL_COLORS = [
  '#38bdf8',
  '#22d3ee',
  '#818cf8',
  '#a78bfa',
  '#60a5fa',
  '#34d399',
];

export function CursorSwarmIntro({ onComplete }: CursorSwarmIntroProps) {
  const [fading, setFading] = useState(false);
  const [backdropClear, setBackdropClear] = useState(false);
  const [tetherLit, setTetherLit] = useState(false);
  const [winStates, setWinStates] = useState<
    Record<number, 'hidden' | 'open' | 'closing'>
  >(() => {
    const init: Record<number, 'hidden' | 'open' | 'closing'> = {};
    POPUP_SPECS.forEach((p) => {
      init[p.id] = 'hidden';
    });
    return init;
  });

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const fxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const finishedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const popupSpecs = useMemo(() => POPUP_SPECS, []);

  const triggerFinish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setBackdropClear(true);
    setFading(true);
    window.setTimeout(() => {
      onCompleteRef.current();
    }, 440);
  };

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      onCompleteRef.current();
      return;
    }

    const overlay = overlayRef.current;
    const fxCanvas = fxCanvasRef.current;
    const glCanvas = webglCanvasRef.current;
    if (!overlay || !fxCanvas || !glCanvas) return;

    const ctx = fxCanvas.getContext('2d');
    if (!ctx) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas: glCanvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      onCompleteRef.current();
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;

    const FOV = 42;
    const CAM_Z = 12;
    const camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.1, 100);
    camera.position.set(0, 0, CAM_Z);
    camera.lookAt(0, 0, 0);

    // 强立体侧光 + 轮廓光：让勒痕凹槽两侧形成极其清晰的明暗立体阴影
    const hemi = new THREE.HemisphereLight(0xf8fbff, 0x161b28, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
    keyLight.position.set(5.5, 6.5, 7.5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 2.0);
    rimLight.position.set(-7, 3.5, 3);
    scene.add(rimLight);

    const bottomLight = new THREE.DirectionalLight(0xa855f7, 1.3);
    bottomLight.position.set(3, -6, 4);
    scene.add(bottomLight);

    // 高细分可变形大 3D 鼠标 + 轻量小鼠标共用几何体
    const bigCursorGeo = createTaillessRoundedCursorGeometry(true);
    const bigCursorBasePos = new Float32Array(
      (bigCursorGeo.attributes.position as THREE.BufferAttribute).array,
    );
    const smallCursorGeo = createTaillessRoundedCursorGeometry(false);

    // 大鼠标根组（内部包含可变形大鼠标 + 5 道真 3D 缠绕束缚缆绳）
    const bigGroup = new THREE.Group();
    bigGroup.visible = false;
    scene.add(bigGroup);

    const bigMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4f8ff,
      metalness: 0.2,
      roughness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      transparent: true,
      opacity: 1,
    });
    const bigCursor = new THREE.Mesh(bigCursorGeo, bigMat);
    bigGroup.add(bigCursor);

    // 真 3D 缠绕束缚缆绳（紧贴大鼠标正反面，真实深度遮挡 + 实时向内勒紧收缩）
    const cordMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: new THREE.Color(0x38bdf8),
      emissiveIntensity: 1.2,
      roughness: 0.25,
      metalness: 0.35,
      transparent: true,
      opacity: 0,
    });
    const wrapCords = BIND_BANDS.map((band) => {
      const m = createWrapCordMesh(band, cordMat);
      m.visible = false;
      bigGroup.add(m);
      return m;
    });

    // 尺寸同步（严格基于容器自身矩形宽高，而非全屏 window，确保不遮挡顶栏且坐标 100% 精准）
    let W = Math.max(1, overlay.clientWidth || window.innerWidth);
    let H = Math.max(1, overlay.clientHeight || window.innerHeight);
    let halfH = Math.tan(THREE.MathUtils.degToRad(FOV * 0.5)) * CAM_Z;
    let halfW = halfH * (W / Math.max(1, H));

    const syncSize = () => {
      const rect = overlay.getBoundingClientRect();
      W = Math.max(1, Math.round(rect.width || overlay.clientWidth || 1));
      H = Math.max(1, Math.round(rect.height || overlay.clientHeight || 1));
      fxCanvas.width = Math.round(W * dpr);
      fxCanvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderer.setSize(W, H, false);
      camera.aspect = W / Math.max(1, H);
      camera.updateProjectionMatrix();
      halfH = Math.tan(THREE.MathUtils.degToRad(FOV * 0.5)) * CAM_Z;
      halfW = halfH * (W / Math.max(1, H));
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(overlay);
    window.addEventListener('resize', syncSize);

    const screenToWorld = (sx: number, sy: number, wz = 0) => {
      const depthScale = (CAM_Z - wz) / CAM_Z;
      const wx = ((sx / Math.max(1, W)) * 2 - 1) * halfW * depthScale;
      const wy = (1 - (sy / Math.max(1, H)) * 2) * halfH * depthScale;
      return { x: wx, y: wy, z: wz };
    };

    const worldToScreen = (v: THREE.Vector3) => {
      const proj = v.clone().project(camera);
      return {
        x: (proj.x * 0.5 + 0.5) * W,
        y: (-proj.y * 0.5 + 0.5) * H,
      };
    };

    /** 获取每个弹窗的红色关闭按钮像素坐标与束缚线发射锚点 */
    const getPopupMetrics = (spec: PopupSpec) => {
      const left = (spec.xPct / 100) * W;
      const top = (spec.yPct / 100) * H;
      const width = (spec.wPct / 100) * W;
      const height = (spec.hPct / 100) * H;
      const closeX = left + 16;
      const closeY = top + 15;
      const cx = left + width * 0.5;
      const cy = top + height * 0.5;
      const angleToCenter = Math.atan2(H * 0.5 - cy, W * 0.5 - cx);
      const anchorX = cx + Math.cos(angleToCenter) * (width * 0.38);
      const anchorY = cy + Math.sin(angleToCenter) * (height * 0.38);
      return { left, top, width, height, closeX, closeY, anchorX, anchorY };
    };

    const openedSet = new Set<number>();
    const closedSet = new Set<number>();
    const markWindow = (id: number, next: 'open' | 'closing') => {
      if (next === 'open') {
        if (openedSet.has(id)) return;
        openedSet.add(id);
      } else {
        if (closedSet.has(id)) return;
        closedSet.add(id);
      }
      setWinStates((prev) => (prev[id] === next ? prev : { ...prev, [id]: next }));
    };

    const ripples: RippleFx[] = [];
    const sparks: SparkFx[] = [];
    const swarm: SwarmCursor[] = [];
    let swarmSpawned = false;
    let firstClickDone = false;
    let tethersActivated = false;

    const spawnRipple = (
      x: number,
      y: number,
      maxR: number,
      color: string,
      dur = 0.42,
    ) => {
      ripples.push({ x, y, age: 0, dur, maxR, color });
    };

    const spawnExplosionSparks = (cx: number, cy: number) => {
      for (let i = 0; i < 52; i += 1) {
        const ang = (Math.PI * 2 * i) / 52 + (Math.random() - 0.5) * 0.25;
        const speed = 280 + Math.random() * 580;
        sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed,
          age: 0,
          dur: 0.45 + Math.random() * 0.38,
          size: 2 + Math.random() * 3.8,
          color:
            i % 3 === 0
              ? '#ffffff'
              : SWARM_TRAIL_COLORS[i % SWARM_TRAIL_COLORS.length],
        });
      }
    };

    // 所有剩余 14 个窗口（#1 ~ #14）都发射束缚线段！
    const tetherSources = popupSpecs.filter((p) => p.id !== 0);

    // 预先为 14 条线分配在大鼠标 3D 表面上的附着锚点（对应 5 道缠绕绳上的真实 3D 表面点）
    const ropeAttachLocalPts = tetherSources.map((_, i) => {
      const band = BIND_BANDS[i % BIND_BANDS.length];
      const tx = band.ny;
      const ty = -band.nx;
      const side = i % 2 === 0 ? 1 : -1;
      const alongT = side * band.rx * (0.78 + ((i * 7) % 3) * 0.06);
      const z = (i % 3 === 0 ? 1 : -1) * band.rz * 0.45;
      return new THREE.Vector3(
        band.nx * band.offset + tx * alongT,
        band.ny * band.offset + ty * alongT,
        z,
      );
    });

    /** 爆裂后生成 16 只带拖尾的小 3D 圆角无尾鼠标，从爆炸中心无缝膨出并清空全部剩余 14 个弹窗 */
    const spawnSwarmCursors = (originX: number, originY: number, nowSec: number) => {
      const totalSwarm = tetherSources.length + 2;

      for (let i = 0; i < totalSwarm; i += 1) {
        const targetSpec = i < tetherSources.length ? tetherSources[i] : null;
        const targetM = targetSpec ? getPopupMetrics(targetSpec) : null;
        const burstAngle =
          (Math.PI * 2 * i) / totalSwarm + (Math.random() - 0.5) * 0.22;
        const burstDist = 115 + Math.random() * 115;
        const burstX = originX + Math.cos(burstAngle) * burstDist;
        const burstY = originY + Math.sin(burstAngle) * burstDist;
        const burstZ = (Math.random() - 0.5) * 2.2;

        const targetX = targetM
          ? targetM.closeX
          : originX + Math.cos(burstAngle) * (Math.max(W, H) * 0.72);
        const targetY = targetM
          ? targetM.closeY
          : originY + Math.sin(burstAngle) * (Math.max(W, H) * 0.72);

        const midX = (burstX + targetX) * 0.5;
        const midY = (burstY + targetY) * 0.5;
        const perpAng =
          Math.atan2(targetY - burstY, targetX - burstX) +
          (i % 2 === 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
        const arcOffset = 90 + Math.random() * 110;
        const ctrlX = midX + Math.cos(perpAng) * arcOffset;
        const ctrlY = midY + Math.sin(perpAng) * arcOffset;

        const exitAng = Math.atan2(targetY - originY, targetX - originX);
        const exitX = targetX + Math.cos(exitAng) * 440;
        const exitY = targetY + Math.sin(exitAng) * 440;

        const trailColor = SWARM_TRAIL_COLORS[i % SWARM_TRAIL_COLORS.length];
        const mat = new THREE.MeshPhysicalMaterial({
          color: 0xf4f9ff,
          metalness: 0.2,
          roughness: 0.16,
          clearcoat: 1.0,
          emissive: new THREE.Color(trailColor),
          emissiveIntensity: 0.35,
        });
        const mesh = new THREE.Mesh(smallCursorGeo, mat);
        const s = 0.27 + Math.random() * 0.08;
        mesh.scale.setScalar(0.02); // 从爆炸核心无缝膨出
        scene.add(mesh);

        const launchDelay = 0.24 + (i % 5) * 0.05 + Math.floor(i / 5) * 0.09;
        const flightDur = 0.52 + Math.random() * 0.18;

        swarm.push({
          mesh,
          material: mat,
          targetPopupId: targetSpec ? targetSpec.id : null,
          burstX,
          burstY,
          burstZ,
          ctrlX,
          ctrlY,
          targetX,
          targetY,
          exitX,
          exitY,
          launchDelay,
          flightDur,
          hitTime: nowSec + launchDelay + flightDur,
          hasHit: false,
          trail: [{ x: originX, y: originY }],
          trailColor,
          spinSpeedX: (Math.random() - 0.5) * 10,
          spinSpeedY: (Math.random() - 0.5) * 12,
          scale: s,
        });
      }
    };

    // ── 电影级六段紧凑时间轴（秒） ──────────────────────────────────────────
    const T_CURSOR_IN_START = 0.75;
    const T_CURSOR_LAND = 1.56;
    const T_FIRST_CLICK = 1.74;
    const T_TETHER_START = 1.82; // 全部 14 个窗口同时发射束缚线
    const T_STRUGGLE_START = 2.08; // 缠绕完成，紧凑猛烈挣扎（0.38s）
    const T_TIGHTEN_START = 2.46; // 线段迅速绷紧收缩，鼠标表面实时受压下凹（0.48s）
    const T_SWELL_START = 2.94; // 爆开过渡：极限内缩 -> 骤然过载膨大撑裂束缚绳（0.20s）
    const T_EXPLODE = 3.14; // 闪爆破壳瞬间：大鼠标溶解 + 16 只小鼠标无缝膨出四散
    const T_END = 5.02;

    const startMs = performance.now();
    let prevMs = startMs;
    let rafId = 0;

    let bigScreenX = W * 0.5;
    let bigScreenY = H * 0.5;
    let lastTightenApplied = -1;

    const tick = (nowMs: number) => {
      if (finishedRef.current) return;
      const dt = Math.min(0.05, (nowMs - prevMs) / 1000);
      prevMs = nowMs;
      const t = (nowMs - startMs) / 1000;

      // 第 1 幕：满屏黑色弹窗涌现
      for (const spec of popupSpecs) {
        if (t >= spec.appearAt && !openedSet.has(spec.id)) {
          markWindow(spec.id, 'open');
        }
      }

      ctx.clearRect(0, 0, W, H);

      const p0 = getPopupMetrics(popupSpecs[0]);
      const centerX = W * 0.5;
      const centerY = H * 0.5;

      // 第 2 ~ 3.5 幕：大 3D 鼠标（飞入翻滚 → 点击关闭 → 14 线缠绕挣扎 → 绷紧下凹 → 膨大爆开过渡）
      if (t >= T_CURSOR_IN_START && t < T_EXPLODE + 0.14) {
        bigGroup.visible = true;

        if (t < T_CURSOR_LAND) {
          // 立体圆角无尾大 3D 鼠标多轴翻滚飞入
          const u = easeOutCubic(
            (t - T_CURSOR_IN_START) / (T_CURSOR_LAND - T_CURSOR_IN_START),
          );
          const sx0 = -W * 0.12;
          const sy0 = H * 1.08;
          const cx = W * 0.24;
          const cy = H * 0.12;
          const sx =
            (1 - u) * (1 - u) * sx0 +
            2 * (1 - u) * u * cx +
            u * u * p0.closeX;
          const sy =
            (1 - u) * (1 - u) * sy0 +
            2 * (1 - u) * u * cy +
            u * u * p0.closeY;
          const wz = lerp(5.4, 0.2, u);
          const wp = screenToWorld(sx, sy, wz);
          bigGroup.position.set(wp.x, wp.y, wp.z);
          bigGroup.scale.setScalar(lerp(1.28, 0.96, u));
          bigGroup.rotation.set(
            (1 - u) * Math.PI * 2.2,
            (1 - u) * Math.PI * 3.1,
            lerp(-1.4, 0.42, u),
          );
          bigScreenX = sx;
          bigScreenY = sy;
        } else if (t < T_TETHER_START) {
          // 下压点击第 1 个黑色弹窗关闭按钮
          const clickU = clamp(
            (t - T_CURSOR_LAND) / (T_TETHER_START - T_CURSOR_LAND),
            0,
            1,
          );
          const pressDepth = Math.sin(clickU * Math.PI);
          const wp = screenToWorld(p0.closeX, p0.closeY, 0.2 - pressDepth * 0.55);
          bigGroup.position.set(wp.x, wp.y, wp.z);
          bigGroup.scale.setScalar(0.96 - pressDepth * 0.08);
          bigGroup.rotation.set(pressDepth * 0.48, -pressDepth * 0.25, 0.42);
          bigScreenX = p0.closeX;
          bigScreenY = p0.closeY;

          if (t >= T_FIRST_CLICK && !firstClickDone) {
            firstClickDone = true;
            markWindow(0, 'closing');
            spawnRipple(p0.closeX, p0.closeY, 96, '#ff5f57', 0.45);
            spawnRipple(p0.closeX, p0.closeY, 64, '#38bdf8', 0.36);
          }
        } else {
          // ── 第 3 幕：全部 14 个窗口射出束缚线 + 真 3D 缠绕 + 挣扎 + 勒紧下凹 + 爆裂过渡 ──
          if (!tethersActivated) {
            tethersActivated = true;
            setTetherLit(true);
          }

          const pullU = easeInOutCubic(
            (t - T_TETHER_START) / (T_STRUGGLE_START - T_TETHER_START),
          );
          const tightenU = clamp(
            (t - T_TIGHTEN_START) / (T_SWELL_START - T_TIGHTEN_START),
            0,
            1,
          );
          const swellU = clamp(
            (t - T_SWELL_START) / (T_EXPLODE - T_SWELL_START),
            0,
            1,
          );
          const dissolveU = clamp((t - T_EXPLODE) / 0.14, 0, 1);

          // 挣扎动作：先剧烈扭甩拉扯，越勒越紧变成高频高压震颤
          let struggleX = 0;
          let struggleY = 0;
          let rotX = 0;
          let rotY = 0;
          let rotZ = 0.42;

          if (t >= T_STRUGGLE_START && t < T_EXPLODE) {
            const st = t - T_STRUGGLE_START;
            const freeAmp = lerp(1, 0.14, tightenU);
            struggleX =
              (Math.sin(st * 15.5) * 44 + Math.cos(st * 27.0) * 18) * freeAmp +
              Math.sin(st * 76) * (6 * tightenU + 10 * swellU);
            struggleY =
              (Math.cos(st * 12.8) * 32 + Math.sin(st * 23.0) * 15) * freeAmp +
              Math.cos(st * 82) * (6 * tightenU + 10 * swellU);
            // 略微侧转展示鼠标正面与侧面的立体勒痕深度
            rotX =
              lerp(0, 0.18, tightenU) +
              Math.sin(st * 16.5) * 0.72 * freeAmp +
              Math.sin(st * 66) * 0.16 * tightenU;
            rotY =
              lerp(0, -0.26, tightenU) +
              Math.cos(st * 14.0) * 0.85 * freeAmp +
              Math.cos(st * 62) * 0.2 * tightenU;
            rotZ =
              0.42 +
              Math.sin(st * 18.0) * 0.48 * freeAmp +
              Math.sin(st * 72) * 0.1 * tightenU;
          }

          bigScreenX = lerp(p0.closeX, centerX, pullU) + struggleX;
          bigScreenY = lerp(p0.closeY, centerY, pullU) + struggleY;

          // 缩放曲线：正常 -> 勒紧向内挤压到 0.78 -> 爆前骤然反向膨大到 1.38 -> 溶解消失
          let curScale = 1.06;
          if (swellU > 0) {
            curScale = lerp(0.78, 1.38, easeOutCubic(swellU)) + dissolveU * 0.4;
          } else {
            curScale =
              1.06 -
              tightenU * 0.28 +
              Math.sin(t * 58) * 0.025 * tightenU;
          }

          const wp = screenToWorld(bigScreenX, bigScreenY, 0.9 + tightenU * 0.4 + swellU * 0.6);
          bigGroup.position.set(wp.x, wp.y, wp.z);
          bigGroup.scale.setScalar(curScale);
          bigGroup.rotation.set(rotX, rotY, rotZ);

          // 实时应用 3D 鼠标表面受压勒痕下凹变形！（勒紧时凹陷加深，爆前膨大时瞬间撑弹）
          const indentFactor =
            swellU > 0
              ? lerp(1.0, 0.15, easeOutCubic(swellU))
              : clamp(pullU * 0.18 + tightenU * 0.88, 0, 1);
          if (Math.abs(indentFactor - lastTightenApplied) > 0.008) {
            applyRopeIndentation(bigCursorGeo, bigCursorBasePos, indentFactor);
            lastTightenApplied = indentFactor;
          }

          // 真 3D 缠绕缆绳：随线段命中浮现、随勒紧向内死死收缩勒进凹槽、爆前被撑大崩断淡出
          const shootProgress = clamp((t - T_TETHER_START) / 0.28, 0, 1);
          const cordVisible = shootProgress > 0.65 && dissolveU < 0.8;
          cordMat.opacity = cordVisible
            ? clamp((shootProgress - 0.65) / 0.35, 0, 1) * (1 - swellU * 0.85)
            : 0;
          cordMat.color.setRGB(
            lerp(0.35, 1.0, tightenU),
            lerp(0.82, 0.48 + swellU * 0.5, tightenU),
            1.0,
          );
          cordMat.emissive.setRGB(
            lerp(0.18, 0.95, tightenU),
            lerp(0.72, 0.35 + swellU * 0.6, tightenU),
            1.0,
          );
          cordMat.emissiveIntensity = 1.1 + tightenU * 1.6 + swellU * 2.5;

          // 束缚绳真实向内收缩贴合凹痕（半径随 tightenU 从 1.06 收缩至 0.78 勒入机身！）
          const cordShrinkXY =
            swellU > 0
              ? lerp(0.78, 1.32, easeOutCubic(swellU))
              : lerp(1.08, 0.78, tightenU);
          const cordShrinkZ =
            swellU > 0
              ? lerp(0.68, 1.35, easeOutCubic(swellU))
              : lerp(1.06, 0.68, tightenU);

          wrapCords.forEach((cord) => {
            cord.visible = cordVisible;
            cord.scale.set(cordShrinkXY, cordShrinkXY, cordShrinkZ);
          });

          // 大鼠标过载发光 + 爆破瞬间溶解透明过渡
          bigMat.emissive.setRGB(
            lerp(0.12, 0.95, clamp(tightenU + swellU, 0, 1)),
            lerp(0.7, 0.55 + swellU * 0.45, clamp(tightenU + swellU, 0, 1)),
            1.0,
          );
          bigMat.emissiveIntensity = tightenU * 1.2 + swellU * 3.4;
          bigMat.opacity = 1 - dissolveU;

          // 先更新大鼠标矩阵，以便精确算出 14 条外部拉绳在 3D 鼠标表面附着点的实时屏幕投影坐标！
          bigGroup.updateMatrixWorld(true);

          // 绘制全部 14 个窗口射出的束缚线段（随勒紧越来越直、越来越亮、在爆前瞬间崩断）
          if (t < T_EXPLODE) {
            const lineHueR = Math.round(lerp(56, 248, clamp(tightenU + swellU * 0.4, 0, 1)));
            const lineHueG = Math.round(lerp(189, 118 + swellU * 120, clamp(tightenU, 0, 1)));
            const lineHueB = 255;
            const strokeMain = `rgba(${lineHueR}, ${lineHueG}, ${lineHueB}, ${(0.8 + tightenU * 0.2) * (1 - swellU * 0.5)})`;

            ctx.save();
            tetherSources.forEach((src, i) => {
              const m = getPopupMetrics(src);
              // 14 条线精准吸附在 3D 鼠标表面对应的缠绕收缩点上！
              const localPt = ropeAttachLocalPts[i].clone();
              localPt.x *= cordShrinkXY;
              localPt.y *= cordShrinkXY;
              localPt.z *= cordShrinkZ;
              const worldAttach = localPt.applyMatrix4(bigGroup.matrixWorld);
              const targetScreen = worldToScreen(worldAttach);

              const endX = lerp(m.anchorX, targetScreen.x, shootProgress);
              const endY = lerp(m.anchorY, targetScreen.y, shootProgress);

              const midX = (m.anchorX + endX) * 0.5;
              const midY = (m.anchorY + endY) * 0.5;
              const perpAng =
                Math.atan2(endY - m.anchorY, endX - m.anchorX) + Math.PI * 0.5;
              // 挣扎期带大幅度绳索抖动；越勒越紧振幅趋近 0，绷成笔直紧绷的直线！
              const vibAmp =
                shootProgress >= 1
                  ? Math.sin(t * (26 + i * 3.1) + i) *
                    (14 * Math.pow(1 - tightenU, 1.8) + 1.2 * tightenU)
                  : 16 * (1 - shootProgress);

              ctx.beginPath();
              ctx.moveTo(m.anchorX, m.anchorY);
              ctx.quadraticCurveTo(
                midX + Math.cos(perpAng) * vibAmp,
                midY + Math.sin(perpAng) * vibAmp,
                endX,
                endY,
              );
              ctx.strokeStyle = strokeMain;
              ctx.lineWidth = lerp(2.0, 3.6, tightenU);
              ctx.shadowColor = strokeMain;
              ctx.shadowBlur = 10 + tightenU * 14;
              ctx.stroke();

              // 亮白高亮核心细线
              ctx.beginPath();
              ctx.moveTo(m.anchorX, m.anchorY);
              ctx.quadraticCurveTo(
                midX + Math.cos(perpAng) * vibAmp,
                midY + Math.sin(perpAng) * vibAmp,
                endX,
                endY,
              );
              ctx.strokeStyle = `rgba(255, 255, 255, ${(0.55 + tightenU * 0.42) * (1 - swellU * 0.4)})`;
              ctx.lineWidth = lerp(0.85, 1.5, tightenU);
              ctx.shadowBlur = 0;
              ctx.stroke();

              // 每个窗口的发射锚点亮点
              ctx.beginPath();
              ctx.arc(m.anchorX, m.anchorY, 3 + tightenU * 1.4, 0, Math.PI * 2);
              ctx.fillStyle = '#ffffff';
              ctx.fill();
            });
            ctx.restore();

            // 爆前过载能量光晕（随 swellU 急剧膨胀蓄光，衔接爆开过渡）
            if (swellU > 0) {
              ctx.save();
              const flashR = lerp(40, 210, easeOutCubic(swellU));
              const grad = ctx.createRadialGradient(
                bigScreenX,
                bigScreenY,
                0,
                bigScreenX,
                bigScreenY,
                flashR,
              );
              grad.addColorStop(0, `rgba(255, 255, 255, ${swellU * 0.92})`);
              grad.addColorStop(0.4, `rgba(56, 189, 248, ${swellU * 0.55})`);
              grad.addColorStop(0.75, `rgba(168, 85, 247, ${swellU * 0.28})`);
              grad.addColorStop(1, 'rgba(168, 85, 247, 0)');
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.arc(bigScreenX, bigScreenY, flashR, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }
        }
      } else {
        bigGroup.visible = false;
      }

      // ── 第 4 幕：爆裂瞬间 + 16 只带拖尾的小 3D 鼠标清空全部 14 个剩余弹窗 ──
      if (t >= T_EXPLODE) {
        if (!swarmSpawned) {
          swarmSpawned = true;
          setTetherLit(false);
          spawnRipple(bigScreenX, bigScreenY, 390, '#ffffff', 0.55);
          spawnRipple(bigScreenX, bigScreenY, 290, '#38bdf8', 0.65);
          spawnRipple(bigScreenX, bigScreenY, 210, '#c084fc', 0.5);
          spawnExplosionSparks(bigScreenX, bigScreenY);
          spawnSwarmCursors(bigScreenX, bigScreenY, t);
        }

        const sinceExplode = t - T_EXPLODE;

        // 爆裂中心短促闪光核（0.24s 快速消散，衔接膨大爆开的极强爽感）
        if (sinceExplode < 0.24) {
          const fu = sinceExplode / 0.24;
          const flashR = lerp(220, 420, easeOutCubic(fu));
          ctx.save();
          const grad = ctx.createRadialGradient(
            bigScreenX,
            bigScreenY,
            0,
            bigScreenX,
            bigScreenY,
            flashR,
          );
          grad.addColorStop(0, `rgba(255, 255, 255, ${(1 - fu) * 0.9})`);
          grad.addColorStop(0.35, `rgba(56, 189, 248, ${(1 - fu) * 0.48})`);
          grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(bigScreenX, bigScreenY, flashR, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // 14 条束缚线段齐刷刷崩断向各自弹窗急速回弹消散
        if (sinceExplode < 0.28) {
          const snapU = easeOutCubic(sinceExplode / 0.28);
          ctx.save();
          tetherSources.forEach((src) => {
            const m = getPopupMetrics(src);
            const curX = lerp(bigScreenX, m.anchorX, snapU);
            const curY = lerp(bigScreenY, m.anchorY, snapU);
            ctx.beginPath();
            ctx.moveTo(m.anchorX, m.anchorY);
            ctx.lineTo(curX, curY);
            ctx.strokeStyle = `rgba(192, 132, 252, ${(1 - snapU) * 0.85})`;
            ctx.lineWidth = 2.8 * (1 - snapU);
            ctx.stroke();
          });
          ctx.restore();
        }

        // 更新每只带拖尾的小 3D 圆角无尾鼠标
        for (const sc of swarm) {
          let sx = bigScreenX;
          let sy = bigScreenY;
          let wz = 0.2;
          let heading = 0;

          if (sinceExplode < sc.launchDelay) {
            const bu = easeOutCubic(
              sinceExplode / Math.max(0.01, sc.launchDelay),
            );
            sx = lerp(bigScreenX, sc.burstX, bu);
            sy = lerp(bigScreenY, sc.burstY, bu);
            wz = lerp(1.0, sc.burstZ, bu);
            // 从爆炸中心无缝弹性膨大
            sc.mesh.scale.setScalar(sc.scale * lerp(0.15, 1.08, bu));
            heading = Math.atan2(sc.burstY - bigScreenY, sc.burstX - bigScreenX);
            sc.mesh.rotation.set(
              sinceExplode * sc.spinSpeedX,
              sinceExplode * sc.spinSpeedY,
              -heading - Math.PI * 0.5,
            );
          } else if (t < sc.hitTime) {
            const fu = easeInOutCubic(
              (sinceExplode - sc.launchDelay) / sc.flightDur,
            );
            const oneMinus = 1 - fu;
            sx =
              oneMinus * oneMinus * sc.burstX +
              2 * oneMinus * fu * sc.ctrlX +
              fu * fu * sc.targetX;
            sy =
              oneMinus * oneMinus * sc.burstY +
              2 * oneMinus * fu * sc.ctrlY +
              fu * fu * sc.targetY;
            wz = lerp(sc.burstZ, 0.1, fu);
            sc.mesh.scale.setScalar(sc.scale);

            const dx =
              2 * oneMinus * (sc.ctrlX - sc.burstX) +
              2 * fu * (sc.targetX - sc.ctrlX);
            const dy =
              2 * oneMinus * (sc.ctrlY - sc.burstY) +
              2 * fu * (sc.targetY - sc.ctrlY);
            heading = Math.atan2(dy, dx);
            sc.mesh.rotation.set(
              Math.sin(fu * Math.PI) * 0.45,
              Math.cos(fu * Math.PI * 2) * 0.55,
              -heading - Math.PI * 0.5,
            );
          } else {
            if (!sc.hasHit) {
              sc.hasHit = true;
              if (sc.targetPopupId !== null) {
                markWindow(sc.targetPopupId, 'closing');
                spawnRipple(sc.targetX, sc.targetY, 74, sc.trailColor, 0.36);
              }
            }
            const eu = easeOutCubic((t - sc.hitTime) / 0.55);
            sx = lerp(sc.targetX, sc.exitX, eu);
            sy = lerp(sc.targetY, sc.exitY, eu);
            wz = lerp(0.1, -2.5, eu);
            heading = Math.atan2(sc.exitY - sc.targetY, sc.exitX - sc.targetX);
            sc.mesh.scale.setScalar(sc.scale * Math.max(0.01, 1 - eu * 0.85));
            sc.mesh.rotation.set(
              eu * 2.2,
              eu * 3.4,
              -heading - Math.PI * 0.5,
            );
          }

          const wp = screenToWorld(sx, sy, wz);
          sc.mesh.position.set(wp.x, wp.y, wp.z);

          sc.trail.push({ x: sx, y: sy });
          if (sc.trail.length > 22) {
            sc.trail.shift();
          }

          if (sc.trail.length >= 2) {
            ctx.save();
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            const fadeTail = sc.hasHit
              ? Math.max(0, 1 - (t - sc.hitTime) / 0.55)
              : 1;
            for (let k = 1; k < sc.trail.length; k += 1) {
              const frac = k / sc.trail.length;
              const pPrev = sc.trail[k - 1];
              const pCurr = sc.trail[k];
              ctx.beginPath();
              ctx.moveTo(pPrev.x, pPrev.y);
              ctx.lineTo(pCurr.x, pCurr.y);
              ctx.strokeStyle = sc.trailColor;
              ctx.globalAlpha = frac * frac * 0.85 * fadeTail;
              ctx.lineWidth = Math.max(0.8, frac * 8);
              ctx.shadowColor = sc.trailColor;
              ctx.shadowBlur = frac > 0.65 ? 12 : 0;
              ctx.stroke();

              if (frac > 0.45) {
                ctx.beginPath();
                ctx.moveTo(pPrev.x, pPrev.y);
                ctx.lineTo(pCurr.x, pCurr.y);
                ctx.strokeStyle = '#ffffff';
                ctx.globalAlpha = (frac - 0.45) * 1.45 * fadeTail;
                ctx.lineWidth = Math.max(0.6, frac * 2.6);
                ctx.shadowBlur = 0;
                ctx.stroke();
              }
            }
            ctx.restore();
          }
        }

        if (closedSet.size >= popupSpecs.length) {
          setBackdropClear(true);
        }
      }

      // 爆发火花粒子
      for (let i = sparks.length - 1; i >= 0; i -= 1) {
        const sp = sparks[i];
        sp.age += dt;
        if (sp.age >= sp.dur) {
          sparks.splice(i, 1);
          continue;
        }
        const u = sp.age / sp.dur;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.vx *= 0.94;
        sp.vy *= 0.94;
        ctx.save();
        ctx.globalAlpha = (1 - u) * 0.95;
        ctx.fillStyle = sp.color;
        ctx.shadowColor = sp.color;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size * (1 - u * 0.5), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 点击与爆裂冲击涟漪环
      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        const rp = ripples[i];
        rp.age += dt;
        if (rp.age >= rp.dur) {
          ripples.splice(i, 1);
          continue;
        }
        const u = easeOutCubic(rp.age / rp.dur);
        ctx.save();
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.maxR * u, 0, Math.PI * 2);
        ctx.strokeStyle = rp.color;
        ctx.globalAlpha = (1 - u) * 0.9;
        ctx.lineWidth = Math.max(1, 5 * (1 - u));
        ctx.shadowColor = rp.color;
        ctx.shadowBlur = 14;
        ctx.stroke();
        ctx.restore();
      }

      renderer.render(scene, camera);

      if (t >= T_END) {
        triggerFinish();
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', syncSize);
      disposeThreeObject(scene);
      bigCursorGeo.dispose();
      smallCursorGeo.dispose();
      bigMat.dispose();
      cordMat.dispose();
      wrapCords.forEach((c) => c.geometry.dispose());
      swarm.forEach((s) => s.material.dispose());
      envTex.dispose();
      pmrem.dispose();
      disposeWebGLRenderer(renderer);
    };
  }, [popupSpecs]);

  return (
    <div
      ref={overlayRef}
      className={`csi-overlay${fading ? ' csi-overlay--fading' : ''}`}
      aria-hidden="true"
    >
      <div
        className={`csi-backdrop${backdropClear ? ' csi-backdrop--clear' : ''}`}
      />

      <div className="csi-windows">
        {popupSpecs.map((spec) => {
          const st = winStates[spec.id];
          const isTethered = tetherLit && spec.id !== 0 && st === 'open';
          return (
            <div
              key={spec.id}
              className={[
                'csi-win',
                st === 'open' ? 'csi-win--open' : '',
                st === 'closing' ? 'csi-win--closing' : '',
                isTethered ? 'csi-win--tethered' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{
                left: `${spec.xPct}%`,
                top: `${spec.yPct}%`,
                width: `${spec.wPct}%`,
                height: `${spec.hPct}%`,
                zIndex: spec.zIndex,
              }}
            >
              <div className="csi-win__bar">
                <div className="csi-win__dots">
                  <span className="csi-win__dot csi-win__dot--close" />
                  <span className="csi-win__dot csi-win__dot--min" />
                  <span className="csi-win__dot csi-win__dot--max" />
                </div>
                <span className="csi-win__title">{spec.title}</span>
              </div>
              <div className="csi-win__body">
                <span className="csi-win__code">{spec.code}</span>
                <div className="csi-win__lines">
                  <span
                    className="csi-win__line csi-win__line--accent"
                    style={{ width: `${55 + ((spec.id * 13) % 35)}%` }}
                  />
                  <span
                    className="csi-win__line"
                    style={{ width: `${40 + ((spec.id * 17) % 45)}%` }}
                  />
                  <span
                    className="csi-win__line"
                    style={{ width: `${30 + ((spec.id * 11) % 40)}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <canvas ref={fxCanvasRef} className="csi-fx-canvas" />
      <canvas ref={webglCanvasRef} className="csi-3d-canvas" />

      <button
        type="button"
        className="csi-skip-btn"
        onClick={triggerFinish}
      >
        跳过入场
      </button>
    </div>
  );
}

export default CursorSwarmIntro;
