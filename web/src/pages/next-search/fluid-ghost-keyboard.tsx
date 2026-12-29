import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadCachedGLB } from '@/utils/glb-cache';
import { disposeThreeObject, disposeWebGLRenderer } from '@/utils/three-dispose';
import './fluid-ghost-keyboard.css';
import {
  PALETTE_SHADER_PARAMS,
  TYPEWRITER_KEYS,
  resolveTypewriterKeyId,
  type TypewriterKeySpec,
} from './typewriter-key-map';

export interface FluidGhostKeyboardProps {
  /** 当前搜索输入内容，用于同步感知输入变化 */
  value: string;
  /** 点击 3D 打字机键帽输入字符或删除 */
  onChange?: (next: string) => void;
  /** 点击回车键帽触发搜索 */
  onSubmit?: () => void;
  /** 模型落位后在屏幕上的目标视觉宽度（px），默认 620px 与搜索输入框对齐 */
  targetVisualWidth?: number;
}

/** 优先从物理扫描码 e.code，其次从 e.key / e.keyCode 解析键帽 ID（绕过输入法语言层） */
function resolveKeyIdFromEvent(e: KeyboardEvent): string | null {
  // 1. 最高优先级：物理键位 e.code（不受中文/英文/大小写/IME 影响）
  const code = e.code || '';
  if (code.startsWith('Key') && code.length === 4) {
    return resolveTypewriterKeyId(code.slice(3));
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return resolveTypewriterKeyId(code.slice(5));
  }
  if (code === 'Space') return resolveTypewriterKeyId(' ');
  if (code === 'Backspace' || code === 'Delete') {
    return resolveTypewriterKeyId('Backspace');
  }
  if (code === 'Enter' || code === 'NumpadEnter') {
    return resolveTypewriterKeyId('Enter');
  }
  if (code === 'Minus') return resolveTypewriterKeyId('-');
  if (code === 'Equal') return resolveTypewriterKeyId('=');
  if (code === 'Comma') return resolveTypewriterKeyId(',');
  if (code === 'Period') return resolveTypewriterKeyId('.');
  if (code === 'Slash') return resolveTypewriterKeyId('/');
  if (code === 'Semicolon') return resolveTypewriterKeyId(';');
  if (code === 'Quote') return resolveTypewriterKeyId("'");
  if (code === 'BracketLeft') return resolveTypewriterKeyId('[');
  if (code === 'BracketRight') return resolveTypewriterKeyId(']');
  if (code === 'Backslash') return resolveTypewriterKeyId('\\');
  if (code === 'Tab') return resolveTypewriterKeyId('Tab');
  if (code === 'Escape') return resolveTypewriterKeyId('Escape');
  if (code === 'ShiftLeft' || code === 'ShiftRight') {
    return resolveTypewriterKeyId('Shift');
  }
  if (code === 'ControlLeft' || code === 'ControlRight') {
    return resolveTypewriterKeyId('Control');
  }

  // 2. 次优先级：e.key
  if (e.key && e.key !== 'Process' && e.key !== 'Unidentified') {
    const byKey = resolveTypewriterKeyId(e.key);
    if (byKey) return byKey;
  }

  // 3. 兜底：e.keyCode
  const kc = e.keyCode;
  if (kc >= 65 && kc <= 90) {
    return resolveTypewriterKeyId(String.fromCharCode(kc));
  }
  if (kc >= 48 && kc <= 57) {
    return resolveTypewriterKeyId(String.fromCharCode(kc));
  }
  if (kc === 32) return resolveTypewriterKeyId(' ');
  if (kc === 8 || kc === 46) return resolveTypewriterKeyId('Backspace');
  if (kc === 13) return resolveTypewriterKeyId('Enter');
  return null;
}

/** 当某些外挂中文 IME 拦截并抹掉 e.code（仅派发 key:'Process' / keyCode:229）时的自然键位轮换池 */
const IME_FALLBACK_KEYS = [
  'F', 'J', 'D', 'K', 'S', 'L', 'A', 'G', 'H',
  'E', 'I', 'R', 'U', 'T', 'Y', 'W', 'O', 'N', 'M', 'C', 'V',
] as const;

/**
 * 创建纯 3D 飘逸镂空小幽灵基础几何体（无贴图、无手、无高光，表情完全由真实几何镂空呈现）
 * 坐标系：宽约 0.74，高约 1.02，Z 轴居中，预留足够曲线分段以支持实时飘逸波浪变形
 */
function createFloatingGhostBaseGeometry(): {
  geometry: THREE.ExtrudeGeometry;
  basePositions: Float32Array;
} {
  const shape = new THREE.Shape();
  // 从左侧肩腰处起笔，顺时针绘制圆润可爱的无手幽灵轮廓与柔美多波浪飘逸裙摆
  shape.moveTo(-0.31, 0.14);
  // 圆润蓬松头顶
  shape.bezierCurveTo(-0.31, 0.39, -0.17, 0.49, 0.0, 0.49);
  shape.bezierCurveTo(0.17, 0.49, 0.31, 0.39, 0.31, 0.14);
  // 右侧流畅垂坠的飘逸裙身（无手，自然向外微展）
  shape.bezierCurveTo(0.32, -0.04, 0.35, -0.22, 0.37, -0.36);
  // 底部飘逸四波浪裙摆（轻盈灵动，略带错落随风起伏感）
  shape.quadraticCurveTo(0.37, -0.49, 0.28, -0.48);
  shape.quadraticCurveTo(0.21, -0.47, 0.18, -0.38);
  shape.quadraticCurveTo(0.14, -0.53, 0.05, -0.53);
  shape.quadraticCurveTo(-0.02, -0.52, -0.04, -0.4);
  shape.quadraticCurveTo(-0.09, -0.52, -0.18, -0.51);
  shape.quadraticCurveTo(-0.24, -0.5, -0.26, -0.39);
  shape.quadraticCurveTo(-0.33, -0.48, -0.37, -0.38);
  // 左侧流畅垂坠裙身回到起点
  shape.bezierCurveTo(-0.36, -0.23, -0.32, -0.04, -0.31, 0.14);

  // 表情完全使用真实几何镂空孔洞：两个清晰的“叉叉（× ×）”代表删除文本
  const createCrossHolePath = (
    cx: number,
    cy: number,
    armLen: number,
    halfThick: number,
  ) => {
    const s = Math.SQRT1_2;
    const t = halfThick;
    const L = armLen;
    // 在局部坐标中沿 45° 旋转后的 12 顶点对称 X 形路径（外端 4 个臂 + 内侧 4 个交叉点）
    const pts: Array<[number, number]> = [
      // 右上臂外端 -> 右内角
      [(L - t) * s, (L + t) * s],
      [(L + t) * s, (L - t) * s],
      [2 * t * s, 0],
      // 右下臂外端 -> 下内角
      [(L + t) * s, -(L - t) * s],
      [(L - t) * s, -(L + t) * s],
      [0, -2 * t * s],
      // 左下臂外端 -> 左内角
      [-(L - t) * s, -(L + t) * s],
      [-(L + t) * s, -(L - t) * s],
      [-2 * t * s, 0],
      // 左上臂外端 -> 上内角
      [-(L + t) * s, (L - t) * s],
      [-(L - t) * s, (L + t) * s],
      [0, 2 * t * s],
    ];
    const path = new THREE.Path();
    path.moveTo(cx + pts[0][0], cy + pts[0][1]);
    for (let i = 1; i < pts.length; i += 1) {
      path.lineTo(cx + pts[i][0], cy + pts[i][1]);
    }
    path.closePath();
    return path;
  };

  shape.holes.push(createCrossHolePath(-0.115, 0.145, 0.068, 0.017));
  shape.holes.push(createCrossHolePath(0.115, 0.145, 0.068, 0.017));

  const depth = 0.042;
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: 0.011,
    bevelThickness: 0.018,
    curveSegments: 24,
  });
  // 将厚度沿 Z 轴居中，旋转摇摆时更自然
  geometry.translate(0, 0, -depth * 0.5);
  geometry.computeVertexNormals();

  const basePositions = new Float32Array(
    (geometry.attributes.position as THREE.BufferAttribute).array,
  );
  return { geometry, basePositions };
}

/** 幽灵纯色 3D 材质柔和配色表（极光青 / 柔雾紫 / 冰川蓝，兼顾浅色与深色背景的通透辨识度） */
const GHOST_COLORS = [
  { color: 0x38d9cf, emissive: 0x0d7a74 },
  { color: 0x9b82ff, emissive: 0x3b2a85 },
  { color: 0x60c5ff, emissive: 0x165e91 },
] as const;

/** 创建圆角长条几何体（贴合打字机空格条碰撞热区与按压光环） */
function createSpaceCapGeometry(halfW: number, halfD: number): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(halfW * 2, halfD * 2, 1, 1);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/** 预绘制温润复古象牙白信纸纹理（极淡横格暗纹 + 精致极光青页眉细线） */
function createPaperTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // 温润米白信纸底色
    const bg = ctx.createLinearGradient(0, 0, 0, canvas.height);
    bg.addColorStop(0, '#fffefb');
    bg.addColorStop(1, '#f4efe2');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 顶部极光青页眉细装饰线
    ctx.fillStyle = 'rgba(0, 190, 180, 0.55)';
    ctx.fillRect(48, 54, canvas.width - 96, 3);
    ctx.fillStyle = 'rgba(0, 190, 180, 0.22)';
    ctx.fillRect(48, 63, 140, 2);

    // 细腻淡灰横格信纸线
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.14)';
    ctx.lineWidth = 1.5;
    for (let y = 108; y < canvas.height - 48; y += 36) {
      ctx.beginPath();
      ctx.moveTo(48, y);
      ctx.lineTo(canvas.width - 48, y);
      ctx.stroke();
    }

    // 极淡纸边折光边框
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

interface KeycapRuntime {
  spec: TypewriterKeySpec;
  hitMesh: THREE.Mesh;
  pressFill: THREE.Mesh;
  pressFillMat: THREE.MeshBasicMaterial;
  halo: THREE.Mesh;
  haloMaterial: THREE.MeshBasicMaterial;
  baseY: number;
  pressValue: number;
  targetPress: number;
  hoverValue: number;
  targetHover: number;
}

interface FloatingGhost {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  age: number;
  dur: number;
  originX: number;
  originY: number;
  originZ: number;
  driftX: number;
  riseY: number;
  driftZ: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  baseScale: number;
}

export function FluidGhostKeyboard({
  value,
  onChange,
  onSubmit,
  targetVisualWidth = 620,
}: FluidGhostKeyboardProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loaded, setLoaded] = useState(false);

  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  const keyRuntimesRef = useRef<Map<string, KeycapRuntime>>(new Map());
  const timersRef = useRef<Map<string, number>>(new Map());
  const lastKeyTriggerAtRef = useRef<Map<string, number>>(new Map());
  const lastAnyKeyAtRef = useRef<number>(0);
  const imeFallbackIdxRef = useRef<number>(0);
  const recoilRef = useRef<number>(0);
  const spawnGhostRef = useRef<(() => void) | null>(null);
  const lastGhostAtRef = useRef<number>(0);
  const prevValueRef = useRef(value);

  const triggerDeleteGhost = useCallback(() => {
    const now = performance.now();
    // 防抖 70ms，避免同一按键在 keydown 与 value 变化中重复双发
    if (now - lastGhostAtRef.current < 70) return;
    lastGhostAtRef.current = now;
    spawnGhostRef.current?.();
  }, []);

  const triggerKeyPress = useCallback((keyId: string, durationMs = 280) => {
    const now = performance.now();
    // 同键 30ms 轻度防重，不影响高速连打
    const lastAt = lastKeyTriggerAtRef.current.get(keyId) ?? 0;
    if (now - lastAt < 30) return;
    lastKeyTriggerAtRef.current.set(keyId, now);
    lastAnyKeyAtRef.current = now;

    const rt = keyRuntimesRef.current.get(keyId);
    if (rt) {
      rt.targetPress = 1;
      // 立刻赋予起始按压冲量，保证高频连续打拼音时每一下敲击都干脆利落
      rt.pressValue = Math.max(rt.pressValue, 0.55);
    }
    recoilRef.current = 1;

    const oldTimer = timersRef.current.get(keyId);
    if (oldTimer) window.clearTimeout(oldTimer);
    const tid = window.setTimeout(() => {
      const cur = keyRuntimesRef.current.get(keyId);
      if (cur) cur.targetPress = 0;
      timersRef.current.delete(keyId);
    }, durationMs);
    timersRef.current.set(keyId, tid);
  }, []);

  // 纯物理键盘事件监听（window capture 阶段监听 keydown + keyup，直接读取物理扫描码 e.code，不依赖输入框内容变化）
  useEffect(() => {
    const isDeleteEvent = (e: KeyboardEvent) =>
      e.code === 'Backspace' ||
      e.code === 'Delete' ||
      e.key === 'Backspace' ||
      e.key === 'Delete' ||
      e.keyCode === 8 ||
      e.keyCode === 46;

    const handleKeyDown = (e: KeyboardEvent) => {
      const keyId = resolveKeyIdFromEvent(e);
      if (keyId) {
        triggerKeyPress(keyId, 280);
      } else if (
        e.key === 'Process' ||
        e.keyCode === 229 ||
        e.isComposing
      ) {
        // 某些外挂中文 IME 会抹掉 keydown 的 e.code，此时依然立刻给出主键盘自然按动反馈
        const fallbackId =
          IME_FALLBACK_KEYS[imeFallbackIdxRef.current % IME_FALLBACK_KEYS.length];
        imeFallbackIdxRef.current += 1;
        triggerKeyPress(fallbackId, 280);
      }

      if (isDeleteEvent(e)) {
        triggerDeleteGhost();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      // 某些输入法会拦截 keydown 但放行带真实物理扫描码 e.code 的 keyup：若刚未触发过按键，立即补触发
      if (performance.now() - lastAnyKeyAtRef.current < 110) return;
      const keyId = resolveKeyIdFromEvent(e);
      if (keyId) {
        triggerKeyPress(keyId, 260);
      }
      if (isDeleteEvent(e)) {
        triggerDeleteGhost();
      }
    };

    window.addEventListener('keydown', handleKeyDown, {
      capture: true,
      passive: true,
    });
    window.addEventListener('keyup', handleKeyUp, {
      capture: true,
      passive: true,
    });

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current.clear();
    };
  }, [triggerKeyPress, triggerDeleteGhost]);

  // 仅在点击“清空”按钮或非键盘删字导致文本变短时补飘幽灵（不再用输入框内容反推打字按压）
  useEffect(() => {
    const prev = prevValueRef.current;
    prevValueRef.current = value;
    if (value.length < prev.length) {
      triggerDeleteGhost();
    }
  }, [value, triggerDeleteGhost]);

  // Three.js 纯净 3D 复古打字机舞台（无键帽贴图遮盖 + 全屏贴脸遮挡大半屏幕后旋转远离落位入场）
  useEffect(() => {
    const container = containerRef.current;
    const canvasWrap = canvasWrapRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvasWrap || !canvas) return;
    if (typeof WebGLRenderingContext === 'undefined') return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();

    // 柔和影棚环境贴图，赋予打字机原模型金属件、漆面与原键帽清晰立体反射质感
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;

    const camera = new THREE.PerspectiveCamera(31, 16 / 9, 0.05, 30);

    // 影棚三点布光（强化正面与顶面补光，让原模型键帽结构自然清晰）
    const hemi = new THREE.HemisphereLight(0xf8faff, 0x262938, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff9f2, 2.0);
    keyLight.position.set(1.6, 3.0, 2.4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xa6ccff, 1.0);
    rimLight.position.set(-2.0, 1.8, -1.6);
    scene.add(rimLight);

    // 整台打字机根容器（承载贴屏旋转远离入场、鼠标微视差与打字震动反馈）
    const typewriterGroup = new THREE.Group();
    scene.add(typewriterGroup);

    // 3D 飘飞入槽信纸（挂在 typewriterGroup 内，随打字机入场同步从远处滑翔飘入滚筒卡槽）
    const paperW = 0.44;
    const paperH = 0.38;
    const paperGeo = new THREE.PlaneGeometry(paperW, paperH, 16, 22);
    const paperBasePos = new Float32Array(
      (paperGeo.attributes.position as THREE.BufferAttribute).array,
    );
    const paperTex = createPaperTexture();
    const paperMat = new THREE.MeshStandardMaterial({
      map: paperTex,
      roughness: 0.78,
      metalness: 0.02,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
    });
    const paperMesh = new THREE.Mesh(paperGeo, paperMat);
    paperMesh.visible = false;
    typewriterGroup.add(paperMesh);

    // 删除字符时从打字机中央扇形击字篮飘出的纯 3D 飘逸镂空小幽灵基础几何体与活动列表（零贴图）
    const { geometry: baseGhostGeo, basePositions: baseGhostPos } =
      createFloatingGhostBaseGeometry();
    const floatingGhosts: FloatingGhost[] = [];
    const ghostOriginPos = new THREE.Vector3(0, 0.34, 0.04);

    // 仅保留透明交互热区与高可见度按压涟漪反馈（不覆盖原键帽常态质感，敲击时一眼清晰可见）
    const keycapHitMeshes: THREE.Object3D[] = [];
    const runtimes = new Map<string, KeycapRuntime>();
    const disposables: Array<{ dispose: () => void }> = [
      paperGeo,
      paperTex,
      paperMat,
      baseGhostGeo,
    ];

    const invisibleHitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    disposables.push(invisibleHitMat);

    for (const spec of TYPEWRITER_KEYS) {
      const paletteCfg = PALETTE_SHADER_PARAMS[spec.palette];
      const hitGeo = spec.isSpace
        ? createSpaceCapGeometry(
            spec.spaceHalfSize?.[0] ?? 0.22,
            spec.spaceHalfSize?.[1] ?? 0.019,
          )
        : (() => {
            const g = new THREE.CircleGeometry(spec.radius * 1.06, 24);
            g.rotateX(-Math.PI / 2);
            return g;
          })();
      disposables.push(hitGeo);

      const baseY = spec.pos[1] + 0.0038;
      const hitMesh = new THREE.Mesh(hitGeo, invisibleHitMat);
      hitMesh.position.set(spec.pos[0], baseY, spec.pos[2]);
      hitMesh.userData = { keyId: spec.id };
      typewriterGroup.add(hitMesh);
      keycapHitMeshes.push(hitMesh);

      // 按压瞬间在键帽顶面点亮的半透明彩色亮面（浅色白底打字机上也能清晰看到每个按键跳动）
      const pressFillMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(...paletteCfg.glow),
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      disposables.push(pressFillMat);
      const pressFill = new THREE.Mesh(hitGeo, pressFillMat);
      pressFill.position.set(spec.pos[0], baseY + 0.0006, spec.pos[2]);
      typewriterGroup.add(pressFill);

      // 悬停/按压时的清晰彩色外扩涟漪环（NormalBlending 保证浅色和深色背景下都清晰醒目）
      const haloGeo = spec.isSpace
        ? createSpaceCapGeometry(
            (spec.spaceHalfSize?.[0] ?? 0.22) * 1.06,
            (spec.spaceHalfSize?.[1] ?? 0.019) * 1.45,
          )
        : (() => {
            const g = new THREE.RingGeometry(
              spec.radius * 0.92,
              spec.radius * 1.42,
              32,
            );
            g.rotateX(-Math.PI / 2);
            return g;
          })();
      const haloMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(...paletteCfg.glow),
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      disposables.push(haloGeo, haloMat);

      const haloMesh = new THREE.Mesh(haloGeo, haloMat);
      haloMesh.position.set(spec.pos[0], baseY + 0.0002, spec.pos[2]);
      typewriterGroup.add(haloMesh);

      runtimes.set(spec.id, {
        spec,
        hitMesh,
        pressFill,
        pressFillMat,
        halo: haloMesh,
        haloMaterial: haloMat,
        baseY,
        pressValue: 0,
        targetPress: 0,
        hoverValue: 0,
        targetHover: 0,
      });
    }
    keyRuntimesRef.current = runtimes;

    // 发射一只从打字机中央扇形击字篮飘出的纯 3D 飘逸镂空小幽灵（无贴图、无手、无高光）
    let ghostVariantSeq = 0;
    spawnGhostRef.current = () => {
      if (floatingGhosts.length >= 8) {
        const oldest = floatingGhosts.shift();
        if (oldest) {
          typewriterGroup.remove(oldest.mesh);
          oldest.geometry.dispose();
          oldest.material.dispose();
        }
      }
      const pal = GHOST_COLORS[ghostVariantSeq % GHOST_COLORS.length];
      ghostVariantSeq += 1;

      const geo = baseGhostGeo.clone();
      const mat = new THREE.MeshStandardMaterial({
        color: pal.color,
        emissive: pal.emissive,
        emissiveIntensity: 0.24,
        roughness: 0.42,
        metalness: 0.02,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const jitterX = (Math.random() - 0.5) * 0.14;
      const jitterZ = (Math.random() - 0.5) * 0.06;
      mesh.position.set(
        ghostOriginPos.x + jitterX,
        ghostOriginPos.y,
        ghostOriginPos.z + jitterZ,
      );
      mesh.scale.setScalar(0.01);
      typewriterGroup.add(mesh);

      floatingGhosts.push({
        mesh,
        geometry: geo,
        material: mat,
        age: 0,
        dur: 1.7 + Math.random() * 0.35,
        originX: ghostOriginPos.x + jitterX,
        originY: ghostOriginPos.y,
        originZ: ghostOriginPos.z + jitterZ,
        driftX: (Math.random() - 0.5) * 0.3,
        riseY: 0.46 + Math.random() * 0.16,
        driftZ: (Math.random() - 0.5) * 0.08,
        swayAmp: 0.05 + Math.random() * 0.028,
        swayFreq: 4.4 + Math.random() * 1.2,
        phase: Math.random() * Math.PI * 2,
        baseScale: 0.175 + Math.random() * 0.035,
      });
    };

    // 动态全景相机自适应：根据真实 3D 包围盒计算安全落位视距，确保整台打字机永不被截断
    const modelBounds = {
      center: new THREE.Vector3(0, 0.2, 0.04),
      size: new THREE.Vector3(1.12, 0.56, 0.92),
      min: new THREE.Vector3(-0.56, -0.08, -0.42),
      max: new THREE.Vector3(0.56, 0.48, 0.5),
    };
    // 滚筒进纸卡槽精确锚点（模型加载后根据真实包围盒更新）
    const paperSlotPos = new THREE.Vector3(0, 0.44, -0.15);
    const paperStartPos = new THREE.Vector3(0.95, 1.45, -1.85);
    const paperCtrlPos = new THREE.Vector3(-0.28, 1.05, -0.78);
    const paperPosAttr = paperGeo.attributes.position as THREE.BufferAttribute;

    /** 根据飘飞进度实时弯曲纸张顶点（空中随风波浪起伏 -> 入槽后顺滚筒柔和微卷） */
    let lastPaperDeformSec = -1;
    let settledNormalsComputed = false;
    const updatePaperDeform = (
      elapsedSec: number,
      waveStrength: number,
      curlAmount: number,
    ) => {
      const isIdleBreeze = waveStrength <= 0.05 && curlAmount >= 0.99;
      if (isIdleBreeze && settledNormalsComputed && elapsedSec - lastPaperDeformSec < 0.04) {
        return;
      }
      lastPaperDeformSec = elapsedSec;
      const count = paperPosAttr.count;
      for (let i = 0; i < count; i += 1) {
        const bx = paperBasePos[i * 3];
        const by = paperBasePos[i * 3 + 1];
        const u = bx / paperW;
        const v = by / paperH + 0.5;
        const flutter =
          waveStrength *
          (Math.sin(v * 4.4 - elapsedSec * 6.2 + u * 2.2) * 0.042 +
            Math.cos(u * 4.8 + elapsedSec * 4.6) * 0.024);
        const curl = -curlAmount * v * v * 0.065;
        paperPosAttr.setZ(i, flutter + curl);
      }
      paperPosAttr.needsUpdate = true;
      // 仅在剧烈飘飞阶段或刚入槽首帧重算法线，静止微风阶段免去 60fps CPU 全网格法线重算
      if (!isIdleBreeze || !settledNormalsComputed) {
        paperGeo.computeVertexNormals();
        if (isIdleBreeze) settledNormalsComputed = true;
      }
    };
    const viewDir = new THREE.Vector3(0, 0.66, 0.88).normalize();
    const cameraTarget = new THREE.Vector3(0, 0.18, 0.08);
    let finalCamDist = 1.85;

    // 入场动效状态：全屏 fixed 阶段模型以广角超近视距直接怼在镜头前（遮挡大半屏幕），
    // 蓄势慢转一拍后以 S 型电影运镜曲线潇洒旋转并流畅远离屏幕，最终通过数学恒等投影 0px 误差落入下方 dock
    const INTRO_DURATION = 1.85;
    let modelReady = false;
    let introWarmupFrames = 0;
    let introElapsedSec = 0;
    let currentIntroEase = 0;
    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    let isFullscreenIntro = !reducedMotion;

    const setWrapMode = (fullscreen: boolean) => {
      if (fullscreen) {
        canvasWrap.style.position = 'fixed';
        canvasWrap.style.inset = '0';
        canvasWrap.style.width = '100vw';
        canvasWrap.style.height = '100vh';
        canvasWrap.style.zIndex = '60';
        canvasWrap.style.pointerEvents = 'none';
      } else {
        canvasWrap.style.position = 'absolute';
        canvasWrap.style.inset = '0';
        canvasWrap.style.width = '100%';
        canvasWrap.style.height = '100%';
        canvasWrap.style.zIndex = '1';
        canvasWrap.style.pointerEvents = 'auto';
      }
    };
    setWrapMode(isFullscreenIntro);

    const FINAL_FOV = 31;
    const CLOSE_FOV = 54; // 怼镜头广角 FOV，大幅放大近大远小的贴脸冲击力

    const computeFinalCamera = (dockW: number, dockH: number) => {
      const dockAspect = dockW / Math.max(1, dockH);
      const vFovRad = THREE.MathUtils.degToRad(FINAL_FOV);
      const tanHalfV = Math.tan(vFovRad * 0.5);
      const tanHalfH = tanHalfV * Math.max(0.6, dockAspect);

      // 精确按目标视觉像素宽度反算相机视距（去除多余外推，让机身更贴近饱满、视觉宽度贴合输入框）
      const desiredWidthPx = Math.min(targetVisualWidth, dockW * 0.94);
      const widthRatio = Math.max(0.28, desiredWidthPx / Math.max(1, dockW));
      const distByWidth =
        (modelBounds.size.x * 0.43) / (tanHalfH * widthRatio);

      // 垂直方向轻量兜底防裁切
      const projHalfH =
        (modelBounds.size.y * 0.72 + modelBounds.size.z * 0.52) * 0.5;
      const distV = (projHalfH * 1.06) / tanHalfV + modelBounds.size.z * 0.12;

      finalCamDist = Math.max(distByWidth, distV);

      cameraTarget.set(
        modelBounds.center.x,
        modelBounds.center.y - 0.02,
        modelBounds.center.z + 0.04,
      );
    };

    const syncRendererAndCamera = (introEase: number) => {
      const dockRect = container.getBoundingClientRect();
      const dockW = Math.max(1, Math.round(dockRect.width));
      const dockH = Math.max(1, Math.round(dockRect.height));
      computeFinalCamera(dockW, dockH);

      if (isFullscreenIntro) {
        // 以 canvasWrap 自身的真实屏幕矩形为基准（避免任意祖先 transform/filter 改变 fixed 包含块导致交接瞬移）
        const wrapRect = canvasWrap.getBoundingClientRect();
        const fullW = Math.max(
          1,
          Math.round(wrapRect.width || window.innerWidth),
        );
        const fullH = Math.max(
          1,
          Math.round(wrapRect.height || window.innerHeight),
        );
        if (
          canvas.width !== Math.round(fullW * renderer.getPixelRatio()) ||
          canvas.height !== Math.round(fullH * renderer.getPixelRatio())
        ) {
          renderer.setSize(fullW, fullH, false);
        }
        camera.aspect = fullW / fullH;

        // 数学严格恒等的终点全屏 FOV：保证 introEase === 1 时与 dock 局部渲染的 3D 透视逐像素 100% 相同（0px 瞬移）
        const tanHalfFinal = Math.tan(THREE.MathUtils.degToRad(FINAL_FOV * 0.5));
        const endFullFov = THREE.MathUtils.radToDeg(
          2 * Math.atan(tanHalfFinal * (fullH / dockH)),
        );
        camera.fov = CLOSE_FOV + (endFullFov - CLOSE_FOV) * introEase;

        // 起始视距极度贴脸怼镜头，终点视距直接收敛至 finalCamDist（不再篡改视距导致透视畸变跳动）
        const closeDist = Math.max(
          0.54,
          modelBounds.size.z * 0.44 + modelBounds.size.y * 0.48,
        );
        const dist = closeDist + (finalCamDist - closeDist) * introEase;

        // 怼镜头时视角略平（更强的压迫贴脸感），远离后平滑抬升至与 viewDir 完全一致的俯视观赏角
        const curDir = new THREE.Vector3(
          0,
          0.32 + (viewDir.y - 0.32) * introEase,
          0.95 + (viewDir.z - 0.95) * introEase,
        ).normalize();

        // 统一以 cameraTarget 为原点推远，保证终点相机坐标与 dock 模式严格一致
        camera.position.copy(cameraTarget).addScaledVector(curDir, dist);
        camera.lookAt(cameraTarget);

        // 视口中心从全屏正中平滑落位到 dock 盒子的真实相对中心，实现 0px 误差无缝交接
        const wrapCenterX = wrapRect.left + fullW * 0.5;
        const wrapCenterY = wrapRect.top + fullH * 0.5;
        const dockCenterX = dockRect.left + dockRect.width * 0.5;
        const dockCenterY = dockRect.top + dockRect.height * 0.5;
        const shiftX = (wrapCenterX - dockCenterX) * introEase;
        const shiftY = (wrapCenterY - dockCenterY) * introEase;
        camera.setViewOffset(fullW, fullH, shiftX, shiftY, fullW, fullH);
        camera.updateProjectionMatrix();
      } else {
        camera.fov = FINAL_FOV;
        camera.clearViewOffset();
        if (
          canvas.width !== Math.round(dockW * renderer.getPixelRatio()) ||
          canvas.height !== Math.round(dockH * renderer.getPixelRatio())
        ) {
          renderer.setSize(dockW, dockH, false);
        }
        camera.aspect = dockW / dockH;
        camera.position.copy(cameraTarget).addScaledVector(viewDir, finalCamDist);
        camera.lookAt(cameraTarget);
        camera.updateProjectionMatrix();
      }
    };

    // 加载减面优化后的复古打字机 GLB 模型（走共享 LRU 缓存避免重复下载解析）
    let disposed = false;
    const loader = new GLTFLoader();
    loadCachedGLB(
      loader,
      '/typewriter-lite.glb',
      (gltf) => {
        if (disposed) {
          disposeThreeObject(gltf.scene);
          return;
        }
        const model = gltf.scene;
        model.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            mesh.castShadow = false;
            mesh.receiveShadow = false;
            if (mesh.material) {
              const mat = mesh.material as THREE.MeshStandardMaterial;
              if (typeof mat.envMapIntensity === 'number') {
                mat.envMapIntensity = 1.2;
              }
            }
          }
        });
        typewriterGroup.add(model);
        typewriterGroup.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        if (!box.isEmpty()) {
          box.getCenter(modelBounds.center);
          box.getSize(modelBounds.size);
          modelBounds.min.copy(box.min);
          modelBounds.max.copy(box.max);
          // 依据打字机真实滚筒卡槽位置精确锚定纸张插入落点与远处飘飞起点
          paperSlotPos.set(
            modelBounds.center.x,
            box.min.y + modelBounds.size.y * 0.86,
            box.min.z + modelBounds.size.z * 0.27,
          );
          paperStartPos.set(
            modelBounds.center.x + modelBounds.size.x * 0.85,
            box.max.y + modelBounds.size.y * 1.9,
            box.min.z - modelBounds.size.z * 1.65,
          );
          paperCtrlPos.set(
            modelBounds.center.x - modelBounds.size.x * 0.26,
            box.max.y + modelBounds.size.y * 1.1,
            box.min.z - modelBounds.size.z * 0.45,
          );
          // 锚定在打字机正中央的扇形击字篮（Typebar Basket）处，删字时可爱小幽灵从此飘出
          ghostOriginPos.set(
            modelBounds.center.x,
            box.min.y + modelBounds.size.y * 0.56,
            box.min.z + modelBounds.size.z * 0.48,
          );
        }
        modelReady = true;
        introWarmupFrames = 2; // 跳过首 2 帧 GPU 首次着色器/纹理上传卡顿，防止首帧跳进度
        introElapsedSec = 0;
        currentIntroEase = reducedMotion ? 1 : 0;
        syncRendererAndCamera(currentIntroEase);
        setLoaded(true);
      },
      () => {
        if (!disposed) {
          modelReady = true;
          introWarmupFrames = 0;
          introElapsedSec = 0;
          currentIntroEase = reducedMotion ? 1 : 0;
          setLoaded(true);
        }
      },
    );

    // 尺寸自适应（使用当前真实进度 currentIntroEase，严禁重置为 0 导致异步 DOM 重排时模型瞬移）
    const updateSize = () => {
      syncRendererAndCamera(isFullscreenIntro ? currentIntroEase : 1);
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);
    window.addEventListener('resize', updateSize, { passive: true });

    // 鼠标悬停与点击 3D 键帽热区交互（Raycaster）
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2(-9, -9);
    const tiltTarget = { x: 0, y: 0 };
    const tiltCurrent = { x: 0, y: 0 };
    let hoveredKeyId: string | null = null;

    const pickKeyAtEvent = (e: PointerEvent): string | null => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      pointerNdc.set(nx, ny);
      tiltTarget.y = nx * 0.055;
      tiltTarget.x = -ny * 0.032;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(keycapHitMeshes, false);
      if (hits.length > 0) {
        return (hits[0].object.userData?.keyId as string) ?? null;
      }
      return null;
    };

    const handlePointerMove = (e: PointerEvent) => {
      const hitId = pickKeyAtEvent(e);
      if (hitId !== hoveredKeyId) {
        if (hoveredKeyId) {
          const prevRt = runtimes.get(hoveredKeyId);
          if (prevRt) prevRt.targetHover = 0;
        }
        hoveredKeyId = hitId;
        if (hoveredKeyId) {
          const nextRt = runtimes.get(hoveredKeyId);
          if (nextRt) nextRt.targetHover = 1;
        }
        canvas.style.cursor = hoveredKeyId ? 'pointer' : 'default';
      }
    };

    const handlePointerLeave = () => {
      tiltTarget.x = 0;
      tiltTarget.y = 0;
      if (hoveredKeyId) {
        const prevRt = runtimes.get(hoveredKeyId);
        if (prevRt) prevRt.targetHover = 0;
        hoveredKeyId = null;
      }
      canvas.style.cursor = 'default';
    };

    const handlePointerDown = (e: PointerEvent) => {
      const hitId = pickKeyAtEvent(e);
      if (!hitId) return;
      const rt = runtimes.get(hitId);
      if (!rt) return;

      triggerKeyPress(hitId, 280);

      if (rt.spec.isEnter) {
        onSubmitRef.current?.();
        return;
      }
      const change = onChangeRef.current;
      if (!change) return;
      if (rt.spec.isSpace) {
        change(`${valueRef.current} `);
      } else {
        change(`${valueRef.current}${rt.spec.label.toLowerCase()}`);
      }
    };

    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerleave', handlePointerLeave);
    canvas.addEventListener('pointerdown', handlePointerDown);

    let rafId = 0;
    const startMs = performance.now();
    let lastFrameMs = startMs;

    const animate = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameMs) / 1000));
      lastFrameMs = now;
      const elapsedSec = (now - startMs) / 1000;

      // 计算入场进度：使用受钳制的帧步长累加器（杜绝加载掉帧导致进度跳变瞬移）
      let introEase = 1;
      let rawIntro = 1;
      if (!reducedMotion) {
        if (!modelReady) {
          rawIntro = 0;
          introEase = 0;
        } else {
          if (introWarmupFrames > 0) {
            introWarmupFrames -= 1;
          } else {
            introElapsedSec = Math.min(
              INTRO_DURATION,
              introElapsedSec + Math.min(0.033, dt),
            );
          }
          rawIntro = Math.min(1, introElapsedSec / INTRO_DURATION);
          if (rawIntro < 0.16) {
            // 前 0.3s 几乎贴在镜头前，让用户清晰感受到巨物怼屏的震撼压迫感
            introEase = (rawIntro / 0.16) * 0.035;
          } else {
            const p = (rawIntro - 0.16) / 0.84;
            // S 型 easeInOutCubic：丝滑加速旋转远离，末尾优雅阻尼刹停落位
            const sCurve =
              p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
            introEase = 0.035 + 0.965 * sCurve;
          }
        }
      }
      currentIntroEase = introEase;
      const remain = 1 - introEase;

      // 入场结束瞬间无缝切换回 dock 局部定位（数学 100% 等价投影，零跳动）
      if (isFullscreenIntro) {
        if (rawIntro >= 1) {
          isFullscreenIntro = false;
          setWrapMode(false);
          syncRendererAndCamera(1);
        } else {
          syncRendererAndCamera(introEase);
        }
      }

      // 柔和的鼠标微视差 + 打字机机械敲击微回弹 + 入场大幅旋转归正
      tiltCurrent.x += (tiltTarget.x - tiltCurrent.x) * 0.08;
      tiltCurrent.y += (tiltTarget.y - tiltCurrent.y) * 0.08;
      recoilRef.current *= 0.84;

      // 贴脸蓄势期间持续慢转，随后大角度潇洒旋正
      const introRotY = -Math.PI * 1.12 * remain;
      const introRotX = 0.38 * remain;
      const introRotZ = -0.22 * remain;

      typewriterGroup.rotation.x =
        introRotX + tiltCurrent.x * introEase + recoilRef.current * 0.012;
      typewriterGroup.rotation.y = introRotY + tiltCurrent.y * introEase;
      typewriterGroup.rotation.z = introRotZ;
      typewriterGroup.position.y = -recoilRef.current * 0.004;

      // ── 3D 信纸入场动画：随打字机退远同步从远处飘飞滑翔，精准插进滚筒卡槽并轻微回弹卡稳 ──
      if (modelReady) {
        paperMesh.visible = true;
        if (reducedMotion) {
          paperMesh.position.copy(paperSlotPos);
          paperMesh.rotation.set(-0.22, 0, 0);
          paperMat.opacity = 1;
          updatePaperDeform(elapsedSec, 0, 1);
        } else {
          // 纸张同步使用受钳制的 introElapsedSec 计时，彻底避免卡顿跳帧
          const pElapsed = introElapsedSec - 0.28;
          const flyDur = 1.18; // 空中飘飞滑翔至卡槽上方
          const insertDur = 0.36; // 顺着卡槽滑入并轻微回弹卡稳

          if (pElapsed <= 0) {
            paperMat.opacity = 0;
            paperMesh.position.copy(paperStartPos);
          } else if (pElapsed < flyDur) {
            // 阶段 1：从远处高空沿二次贝塞尔曲线柔韧飘飞至卡槽正上方
            const u = Math.min(1, pElapsed / flyDur);
            const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
            const inv = 1 - e;
            const hoverSlotY = paperSlotPos.y + 0.16;
            const hoverSlotZ = paperSlotPos.z - 0.035;

            const px =
              inv * inv * paperStartPos.x +
              2 * inv * e * paperCtrlPos.x +
              e * e * paperSlotPos.x;
            const py =
              inv * inv * paperStartPos.y +
              2 * inv * e * paperCtrlPos.y +
              e * e * hoverSlotY +
              Math.sin(u * Math.PI * 2) * 0.035 * (1 - u);
            const pz =
              inv * inv * paperStartPos.z +
              2 * inv * e * paperCtrlPos.z +
              e * e * hoverSlotZ;

            paperMesh.position.set(px, py, pz);
            // 空中随风飘摇旋转，临近卡槽时平滑摆正对准插槽角度 (-0.22, 0, 0)
            const rem = 1 - e;
            paperMesh.rotation.set(
              -0.22 - 0.85 * rem + Math.sin(u * Math.PI * 2.2) * 0.18 * rem,
              0.72 * rem * Math.cos(u * Math.PI),
              -0.55 * rem + Math.sin(u * Math.PI * 1.8) * 0.22 * rem,
            );
            paperMat.opacity = Math.min(1, u / 0.18);
            updatePaperDeform(elapsedSec, 1 - e * 0.65, 0.25 + e * 0.55);
          } else if (pElapsed < flyDur + insertDur) {
            // 阶段 2：顺着导纸卡槽斜向下滑入滚筒，末尾带轻微机械卡稳回弹
            const iu = Math.min(1, (pElapsed - flyDur) / insertDur);
            // 滑入并略微过冲下沉后轻弹回稳
            const slideEase = 1 - Math.pow(1 - iu, 3);
            const bounce =
              iu > 0.65 ? Math.sin(((iu - 0.65) / 0.35) * Math.PI) * 0.014 : 0;

            const hoverSlotY = paperSlotPos.y + 0.16;
            const hoverSlotZ = paperSlotPos.z - 0.035;
            paperMesh.position.set(
              paperSlotPos.x,
              hoverSlotY + (paperSlotPos.y - hoverSlotY) * slideEase + bounce,
              hoverSlotZ + (paperSlotPos.z - hoverSlotZ) * slideEase,
            );
            paperMesh.rotation.set(-0.22, 0, 0);
            paperMat.opacity = 1;
            updatePaperDeform(elapsedSec, (1 - iu) * 0.3, 0.8 + iu * 0.2);
          } else {
            // 阶段 3：稳稳插在卡槽内，敲击键盘时跟随产生细腻微震动
            paperMesh.position.set(
              paperSlotPos.x,
              paperSlotPos.y + recoilRef.current * 0.006,
              paperSlotPos.z,
            );
            paperMesh.rotation.set(
              -0.22 - recoilRef.current * 0.025,
              0,
              0,
            );
            paperMat.opacity = 1;
            updatePaperDeform(elapsedSec, 0.04, 1);
          }
        }
      }

      // 更新键帽按压亮面与清晰外扩涟漪光环（始终保持在键帽顶面之上，避免沉入不透明 GLB 模型被遮挡）
      runtimes.forEach((rt) => {
        rt.pressValue += (rt.targetPress - rt.pressValue) * 0.36;
        rt.hoverValue += (rt.targetHover - rt.hoverValue) * 0.24;

        // 限制最大下压偏移严格小于 baseY 抬升量，永不穿模进入不透明键帽内部
        const safeDropY = rt.pressValue * 0.0022;
        rt.pressFillMat.opacity =
          (rt.pressValue * 0.78 + rt.hoverValue * 0.2) * introEase;
        // 通过轻微缩进比例表现键帽被按下的立体凹陷感
        const fillScale = 1 - rt.pressValue * 0.14;
        rt.pressFill.scale.set(fillScale, 1, fillScale);
        rt.pressFill.position.y = rt.baseY + 0.0022 - safeDropY;

        rt.haloMaterial.opacity =
          (rt.pressValue * 0.94 + rt.hoverValue * 0.3) * introEase;
        const haloScale = 1 + rt.pressValue * 0.36;
        rt.halo.scale.set(haloScale, 1, haloScale);
        // 涟漪光环略微向上浮起扩散，在任何角度都清晰醒目
        rt.halo.position.y = rt.baseY + 0.0028 + rt.pressValue * 0.003;
      });

      // 更新删除字符时从中央击字篮飘出的纯 3D 飘逸镂空小幽灵动画（实时裙摆风浪变形）
      for (let i = floatingGhosts.length - 1; i >= 0; i -= 1) {
        const g = floatingGhosts[i];
        g.age += dt;
        const u = g.age / g.dur;
        if (u >= 1) {
          typewriterGroup.remove(g.mesh);
          g.geometry.dispose();
          g.material.dispose();
          floatingGhosts.splice(i, 1);
          continue;
        }
        // 弹性“啵”地钻出 -> 轻盈 S 型摇摆上升 -> 柔和淡出
        const riseEase = 1 - Math.pow(1 - u, 2.2);
        const pop =
          u < 0.16
            ? (u / 0.16) * 1.14
            : u < 0.3
              ? 1.14 - ((u - 0.16) / 0.14) * 0.14
              : 1 - Math.max(0, (u - 0.72) / 0.28) * 0.22;
        const alpha =
          u < 0.12
            ? u / 0.12
            : u > 0.68
              ? Math.max(0, 1 - (u - 0.68) / 0.32)
              : 1;

        const sway = Math.sin(g.age * g.swayFreq + g.phase) * g.swayAmp;
        const swayVel = Math.cos(g.age * g.swayFreq + g.phase);
        g.mesh.position.set(
          g.originX + g.driftX * riseEase + sway,
          g.originY + g.riseY * riseEase,
          g.originZ + g.driftZ * riseEase,
        );
        const sc = g.baseScale * pop;
        g.mesh.scale.setScalar(sc);

        // 面向观众略微抬头，伴随优雅的左右轻摇与 3D 转向，展现镂空立体感
        g.mesh.rotation.set(
          -0.24 + Math.sin(g.age * 3.4 + g.phase) * 0.08,
          Math.sin(g.age * g.swayFreq * 0.65 + g.phase) * 0.36,
          -swayVel * 0.18,
        );
        g.material.opacity = alpha * 0.9;

        // 实时柔韧布料顶点波浪：头部与镂空表情保持圆润稳定，裙摆越往下越飘逸翻涌与滞后甩尾
        const posAttr = g.geometry.attributes.position as THREE.BufferAttribute;
        const vCount = posAttr.count;
        const tWave = g.age * 7.8 + g.phase;
        for (let vi = 0; vi < vCount; vi += 1) {
          const bx = baseGhostPos[vi * 3];
          const by = baseGhostPos[vi * 3 + 1];
          const bz = baseGhostPos[vi * 3 + 2];
          // 仅对嘴巴下方及裙摆区域施加强烈飘逸变形，保证头顶与镂空五官圆润不变形
          const tailNorm = Math.min(1, Math.max(0, (0.04 - by) / 0.58));
          const w = tailNorm * tailNorm;
          const waveZ =
            (Math.sin(by * 8.2 - tWave + bx * 3.4) * 0.15 +
              Math.cos(bx * 6.5 + tWave * 0.72) * 0.055) *
            w;
          const trailX =
            (Math.sin(g.age * g.swayFreq + g.phase - tailNorm * 2.1) * 0.15 -
              g.driftX * 0.35) *
            w;
          posAttr.setXYZ(vi, bx + trailX, by, bz + waveZ);
        }
        posAttr.needsUpdate = true;
        g.geometry.computeVertexNormals();
      }

      renderer.render(scene, camera);
      if (!document.hidden && isInView) {
        rafId = window.requestAnimationFrame(animate);
      } else {
        rafId = 0;
      }
    };

    let isInView = true;
    const resumeLoop = () => {
      if (!disposed && !rafId && !document.hidden && isInView) {
        lastFrameMs = performance.now();
        rafId = window.requestAnimationFrame(animate);
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        resumeLoop();
      }
    };
    const io = new IntersectionObserver(([entry]) => {
      isInView = entry.isIntersecting;
      if (isInView) {
        resumeLoop();
      } else if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    });
    io.observe(container);
    document.addEventListener('visibilitychange', onVisibilityChange);
    rafId = window.requestAnimationFrame(animate);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerleave', handlePointerLeave);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      keyRuntimesRef.current.clear();
      spawnGhostRef.current = null;
      floatingGhosts.forEach((g) => {
        typewriterGroup.remove(g.mesh);
        g.geometry.dispose();
        g.material.dispose();
      });
      floatingGhosts.length = 0;
      disposeThreeObject(typewriterGroup);
      disposables.forEach((d) => d.dispose());
      envTex.dispose();
      pmrem.dispose();
      disposeWebGLRenderer(renderer);
    };
  }, [triggerKeyPress, targetVisualWidth]);

  return (
    <div className="fgk-stage">
      <div
        ref={containerRef}
        className={`fgk-typewriter-dock ${loaded ? 'is-loaded' : ''}`}
        data-testid="fluid-ghost-keyboard"
        aria-label="复古 3D 打字机"
      >
        <div ref={canvasWrapRef} className="fgk-typewriter-wrap">
          <canvas ref={canvasRef} className="fgk-typewriter-canvas" />
        </div>
      </div>
    </div>
  );
}
