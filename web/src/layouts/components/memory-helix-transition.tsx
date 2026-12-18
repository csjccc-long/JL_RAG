import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import * as THREE from 'three';

import {
  HELIX_CAM_FOV,
  HELIX_CAM_Y,
  HELIX_CAM_Z,
  HELIX_IDLE_SPIN_SPEED,
  HelixRig,
  createHelixRig,
} from '@/pages/memory/helix-sculpture';
import {
  recordHelixClock,
  setMemoryTransitionPhase,
} from '@/pages/memory/memory-helix-bridge';
import { Routes } from '@/routes';

import './memory-helix-transition.css';

/**
 * 记忆列表 (/memories) → 具体记忆 (/memory/...) 的 3D 散落汇聚螺旋转场：
 * 衔接在大脑模型散开之后，720 枚 3D 四面体碎片与 74 根金属/冰蓝玻璃细管
 * 自上而下汇聚、伸展、同步旋转扭转成参考图中的双曲面螺旋雕塑背景，
 * 随后以像素级对齐的旋转相位平滑交接给详情页常驻的 MemoryHelixBackground。
 */

export interface MemoryHelixTransitionRequest {
  commit: () => void;
  accentColor?: string;
  stageRect?: { left: number; top: number; width: number; height: number };
}

type TransitionListener = (req: MemoryHelixTransitionRequest) => boolean;

let activeListener: TransitionListener | null = null;

export function requestMemoryHelixTransition(
  req: MemoryHelixTransitionRequest,
): boolean {
  if (!activeListener) return false;
  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) return false;
  return activeListener(req);
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);

const easeInOutCubic = (x: number) => {
  const t = clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

const COVER_END = 0.22;
const COMMIT_AT = 0.24;
const REVEAL_AT = 1.38;
const HANDOFF_START = 1.5;
const TOTAL_DURATION = 1.84;

export function MemoryHelixTransition() {
  const { pathname } = useLocation();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const studioRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [active, setActive] = useState(false);

  const runningRef = useRef(false);
  const initStartedRef = useRef(false);
  const rafRef = useRef(0);

  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    rig: HelixRig;
    resize: (w: number, h: number) => void;
    dispose: () => void;
  } | null>(null);

  // 访问记忆页时懒加载并常驻转场引擎，确保跨路由切换时不中断
  const [warmed, setWarmed] = useState(() => pathname === Routes.Memories);

  useEffect(() => {
    if (pathname === Routes.Memories && !warmed) {
      setWarmed(true);
    }
  }, [pathname, warmed]);

  useEffect(() => {
    if (!warmed || initStartedRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas || typeof WebGLRenderingContext === 'undefined') return;

    initStartedRef.current = true;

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
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(HELIX_CAM_FOV, 1, 0.1, 40);
    camera.position.set(0, HELIX_CAM_Y, HELIX_CAM_Z);
    camera.lookAt(0, 0, 0);

    const rig = createHelixRig({ withShards: true });
    scene.add(rig.group);

    const resize = (w: number, h: number) => {
      const sw = Math.max(1, w);
      const sh = Math.max(1, h);
      renderer.setSize(sw, sh, false);
      camera.aspect = sw / sh;
      camera.updateProjectionMatrix();
    };

    engineRef.current = {
      renderer,
      scene,
      camera,
      rig,
      resize,
      dispose: () => {
        rig.dispose();
        renderer.dispose();
      },
    };

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      engineRef.current?.dispose();
      engineRef.current = null;
      initStartedRef.current = false;
    };
  }, [warmed]);

  useEffect(() => {
    const startTransition: TransitionListener = (req) => {
      if (runningRef.current) return false;
      const engine = engineRef.current;
      const root = rootRef.current;
      const studio = studioRef.current;
      if (!engine || !root || !studio) return false;

      runningRef.current = true;
      setActive(true);
      setMemoryTransitionPhase('covering');

      // 对齐 .mem-stage / .memd-stage 的精确圆角舞台区域，保持顶部导航栏常驻清晰
      const rect = req.stageRect ?? {
        left: 20,
        top: 68,
        width: Math.max(320, window.innerWidth - 40),
        height: Math.max(240, window.innerHeight - 88),
      };
      root.style.left = `${rect.left}px`;
      root.style.top = `${rect.top}px`;
      root.style.width = `${rect.width}px`;
      root.style.height = `${rect.height}px`;
      root.style.opacity = '0';
      root.style.pointerEvents = 'auto';
      studio.style.opacity = '0';
      engine.resize(rect.width, rect.height);

      const targetIsDark = document.documentElement.classList.contains('dark');
      const accentHex = req.accentColor || '#c3976c';
      const accentColor = new THREE.Color(accentHex);

      let committed = false;
      let revealed = false;
      const startMs = performance.now();
      const baseSpinOffset = -1.65;

      const tick = (nowMs: number) => {
        const t = (nowMs - startMs) / 1000;

        // 1. 覆盖阶段：承接大脑散开后的暗黑舞台，随后平滑过渡至白/暗影棚背景
        const coverAlpha = smoothstep(0, COVER_END, t);
        const handoffAlpha =
          t >= HANDOFF_START
            ? 1 - smoothstep(HANDOFF_START, TOTAL_DURATION, t)
            : 1;
        root.style.opacity = `${clamp(coverAlpha * handoffAlpha, 0, 1)}`;

        const studioMix = easeInOutCubic(smoothstep(0.18, 0.96, t));
        studio.style.opacity = `${studioMix}`;

        // 2. 路由提交：在暗黑画布完全覆盖舞台瞬间切换路由
        if (!committed && t >= COMMIT_AT) {
          committed = true;
          setMemoryTransitionPhase('forming');
          req.commit();
        }

        // 3. 触发详情页前景 UI 错峰浮现
        if (!revealed && t >= REVEAL_AT) {
          revealed = true;
          root.style.pointerEvents = 'none';
          setMemoryTransitionPhase('revealing');
        }

        // 4. 自上而下汇聚 + 线框四面体细管渐进伸展 + 旋转扭转
        const gather = easeInOutCubic(clamp((t - 0.1) / 1.16, 0, 1));
        const grow = easeOutCubic(clamp((t - 0.22) / 1.12, 0, 1));
        const twist = easeInOutCubic(clamp((t - 0.24) / 1.16, 0, 1));

        // 碎片先承接散落态，随后随线框四面体从上到下熔合淡出
        const shardIn = smoothstep(0.0, 0.16, t);
        const shardOut = 1 - smoothstep(1.05, 1.38, t);
        const shardMix = shardIn * shardOut;
        const shardHarmonize = smoothstep(0.18, 0.78, t);

        // 旋转扭转后平滑减速至详情页的常驻缓转角速度
        const burstSpin = easeOutCubic(clamp(t / 1.48, 0, 1)) * 2.65;
        const spinY = baseSpinOffset + burstSpin + t * HELIX_IDLE_SPIN_SPEED;

        // 亮色模式下，材质光照从暗场平滑升至明亮影棚白
        const darkMode = targetIsDark ? 1 : 1 - studioMix;

        engine.rig.update({
          time: t,
          spinY,
          tiltX: 0,
          tiltZ: 0,
          gather,
          twist,
          grow,
          shardMix,
          shardHarmonize,
          darkMode,
          accentColor,
          opacity: 1,
        });

        // 持续同步时钟相位，保证交接给 MemoryHelixBackground 时零跳变
        recordHelixClock(t, spinY, accentHex);

        engine.renderer.render(engine.scene, engine.camera);

        if (t < TOTAL_DURATION) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          runningRef.current = false;
          setActive(false);
          setMemoryTransitionPhase('idle');
          root.style.opacity = '0';
        }
      };

      // 立即渲染首帧避免闪烁
      tick(startMs);
      rafRef.current = requestAnimationFrame(tick);
      return true;
    };

    activeListener = startTransition;
    return () => {
      if (activeListener === startTransition) {
        activeListener = null;
      }
    };
  }, []);

  if (!warmed) return null;

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className={
        active
          ? 'memory-helix-transition memory-helix-transition--active'
          : 'memory-helix-transition'
      }
    >
      <div className="memory-helix-transition__backdrop-dark" />
      <div ref={studioRef} className="memory-helix-transition__backdrop-studio" />
      <canvas ref={canvasRef} className="memory-helix-transition__canvas" />
    </div>
  );
}
