import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { Routes } from '@/routes';

import './agent-dragonfly-transition.css';

/**
 * 智能体列表 (/agents) → 具体智能体 (/agent/:id) 的双层联合转场：
 * 1. 水位从当前液面（默认 ~10%）急速翻涌上升至 100% 满屏遮挡；
 * 2. 3D 蜻蜓模型（/dragonfly.glb）同步如知识库蜜蜂般冲向镜头并急压左翼贴镜掠过遮挡；
 * 3. 在满水 + 蜻蜓遮挡峰值瞬间提交路由跳转，随后淡出，具体智能体页面保持原本样式不变（无水、无蜻蜓）。
 */

const MODEL_URL = '/dragonfly.glb';
const NL = String.fromCharCode(10);

const CAM_FOV = 36;
const CAM_Z = 5.0;

const APPROACH_END = 0.56;
const WATER_FULL_AT = 0.76;
const COMMIT_AT = 0.82;
const WIPE_END = 1.12;
const TOTAL_DURATION = 1.48;

const HINGES = `  float hindLag = 0.0;
  if (idf < 0.5) { wp = vec3(-0.0590, 0.3605, -0.0641); wk = vec3(0.0, 0.0, -1.0); }
  else if (idf < 1.5) { wp = vec3(-0.0591, 0.2875, 0.0207); wk = vec3(0.0, 0.0, -1.0); hindLag = 0.55; }
  else if (idf < 2.5) { wp = vec3(0.0590, 0.3598, -0.0638); wk = vec3(0.0, 0.0, 1.0); }
  else { wp = vec3(0.0589, 0.2867, 0.0207); wk = vec3(0.0, 0.0, 1.0); hindLag = 0.55; }`;

const WING_VERT_HEAD = [
  'attribute vec3 _wing;',
  'uniform float uWingPhase;',
].join(NL);

const WING_VERT_BODY = [
  '#include <begin_vertex>',
  '{',
  '  float wm = clamp(_wing.x, 0.0, 1.0);',
  '  float tw = clamp(_wing.y, 0.0, 1.0);',
  '  if (wm > 0.002) {',
  '    float idf = floor(_wing.z * 255.0 / 80.0 + 0.5);',
  '    vec3 wp; vec3 wk;',
  HINGES,
  '    float ramp = smoothstep(0.02, 0.28, tw);',
  '    float wf = smoothstep(0.18, 0.55, wm);',
  '    float ang = (0.24 * sin(uWingPhase - hindLag)) * ramp * wf;',
  '    if (abs(ang) > 1e-5) {',
  '      vec3 rel = position - wp;',
  '      float ca = cos(ang), sa = sin(ang);',
  '      vec3 rp = rel * ca + cross(wk, rel) * sa + wk * dot(wk, rel) * (1.0 - ca);',
  '      transformed = wp + rp;',
  '    }',
  '  }',
  '}',
].join(NL);

export interface AgentDragonflyTransitionRequest {
  commit: () => void;
  originX?: number;
  originY?: number;
}

type TransitionListener = (req: AgentDragonflyTransitionRequest) => boolean;

let activeListener: TransitionListener | null = null;

export function requestAgentDragonflyTransition(
  req: AgentDragonflyTransitionRequest,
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

const easeInOutCubic = (x: number) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

function getWaterPalette() {
  const isDark =
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('dark');
  if (isDark) {
    return {
      top: 'rgba(244, 244, 248, 0.96)',
      mid: 'rgba(226, 228, 236, 0.98)',
      bottom: 'rgba(202, 206, 218, 1)',
      back: 'rgba(218, 222, 232, 0.62)',
      crest: 'rgba(255, 255, 255, 0.95)',
    };
  }
  return {
    top: 'rgba(232, 235, 242, 0.96)',
    mid: 'rgba(212, 216, 226, 0.98)',
    bottom: 'rgba(186, 192, 206, 1)',
    back: 'rgba(198, 204, 216, 0.62)',
    crest: 'rgba(255, 255, 255, 0.95)',
  };
}

export function AgentDragonflyTransition() {
  const { pathname } = useLocation();
  const waterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [active, setActive] = useState(false);

  const runningRef = useRef(false);
  const modelLoadedRef = useRef(false);
  const initStartedRef = useRef(false);

  // 一旦访问过智能体列表页即懒加载并常驻转场引擎，确保跨路由切换时永不中途卸载
  const [warmed, setWarmed] = useState(() => pathname === Routes.Agents);

  useEffect(() => {
    if (pathname === Routes.Agents && !warmed) {
      setWarmed(true);
    }
  }, [pathname, warmed]);

  useEffect(() => {
    if (!warmed || initStartedRef.current) return;
    const waterCanvas = waterCanvasRef.current;
    const glCanvas = webglCanvasRef.current;
    if (!waterCanvas || !glCanvas) return;

    initStartedRef.current = true;
    let disposed = false;

    const waterCtx = waterCanvas.getContext('2d');
    let W = Math.max(1, window.innerWidth);
    let H = Math.max(1, window.innerHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    // --- 3D WebGL 蜻蜓渲染器 ---
    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let camera: THREE.PerspectiveCamera | null = null;
    let envTarget: THREE.WebGLRenderTarget | null = null;
    const dragonflyGroup = new THREE.Group();
    const holder = new THREE.Group();
    dragonflyGroup.add(holder);
    const wingUniforms = { uWingPhase: { value: 0 } };
    const disposables: Array<{ dispose: () => void }> = [];

    if (typeof WebGLRenderingContext !== 'undefined') {
      try {
        renderer = new THREE.WebGLRenderer({
          canvas: glCanvas,
          alpha: true,
          antialias: true,
          powerPreference: 'high-performance',
        });
        renderer.setPixelRatio(dpr);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.15;

        scene = new THREE.Scene();
        camera = new THREE.PerspectiveCamera(CAM_FOV, W / H, 0.02, 40);
        camera.position.set(0, 0, CAM_Z);
        camera.lookAt(0, 0, 0);

        const pmrem = new THREE.PMREMGenerator(renderer);
        const roomEnv = new RoomEnvironment();
        envTarget = pmrem.fromScene(roomEnv, 0.04);
        scene.environment = envTarget.texture;
        roomEnv.dispose();
        pmrem.dispose();

        scene.add(new THREE.HemisphereLight(0xf0fbff, 0x2c4a52, 1.35));
        const keyLight = new THREE.DirectionalLight(0xfff5e4, 2.7);
        keyLight.position.set(3, 5, 6);
        scene.add(keyLight);
        const rimLight = new THREE.DirectionalLight(0x9be7ff, 2.0);
        rimLight.position.set(-4, 2, -3);
        scene.add(rimLight);

        scene.add(dragonflyGroup);

        const loader = new GLTFLoader();
        loader.load(
          MODEL_URL,
          (gltf) => {
            if (disposed) return;
            const model = gltf.scene;
            model.traverse((obj) => {
              const mesh = obj as THREE.Mesh;
              if (!mesh.isMesh) return;
              mesh.frustumCulled = false;
              const mats = Array.isArray(mesh.material)
                ? mesh.material
                : [mesh.material];
              mats.forEach((raw) => {
                const mat = raw as THREE.MeshStandardMaterial;
                if (!mat) return;
                if ('envMapIntensity' in mat) mat.envMapIntensity = 0.85;
                if (mesh.geometry.getAttribute('_wing')) {
                  mat.onBeforeCompile = (shader) => {
                    shader.uniforms.uWingPhase = wingUniforms.uWingPhase;
                    shader.vertexShader = shader.vertexShader
                      .replace('#include <common>', `#include <common>${NL}${WING_VERT_HEAD}`)
                      .replace('#include <begin_vertex>', WING_VERT_BODY);
                  };
                  mat.customProgramCacheKey = () => 'agent-dragonfly-trans-wing-v1';
                  mat.needsUpdate = true;
                }
              });
            });

            // dragonfly.glb 原生即头部朝 -Z、尾部朝 +Z、背部朝 +Y
            holder.add(model);
            const box = new THREE.Box3().setFromObject(holder);
            const size = box.getSize(new THREE.Vector3());
            const center = box.getCenter(new THREE.Vector3());
            model.position.sub(center);
            const normScale = 1.0 / Math.max(size.x, size.y, size.z, 0.001);
            model.scale.setScalar(normScale);
            modelLoadedRef.current = true;
          },
          undefined,
          (err) => {
            console.warn('AgentDragonflyTransition: failed to load dragonfly.glb', err);
          },
        );
      } catch {
        renderer = null;
      }
    }

    const resize = () => {
      W = Math.max(1, window.innerWidth);
      H = Math.max(1, window.innerHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      waterCanvas.width = Math.round(W * dpr);
      waterCanvas.height = Math.round(H * dpr);
      waterCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (renderer && camera) {
        camera.aspect = W / H;
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(dpr);
        renderer.setSize(W, H, false);
      }
    };
    resize();

    const drawRisingWater = (
      t: number,
      startFill: number,
      palette: ReturnType<typeof getWaterPalette>,
    ) => {
      if (!waterCtx) return;
      waterCtx.clearRect(0, 0, W, H);

      const riseU = clamp(t / WATER_FULL_AT, 0, 1);
      const fill = startFill + (1.08 - startFill) * easeInOutCubic(riseU);
      const baseY = H * (1 - fill);

      const fadeIn = smoothstep(0.0, 0.06, t);
      const fadeOut = 1 - smoothstep(COMMIT_AT + 0.1, TOTAL_DURATION, t);
      const alpha = fadeIn * fadeOut;
      if (alpha <= 0.002) return;

      waterCtx.save();
      waterCtx.globalAlpha = alpha;

      // 后层翻涌波浪
      const waveAmp = (1 - smoothstep(0.75, 1.0, riseU)) * 28 + 6;
      waterCtx.beginPath();
      waterCtx.moveTo(0, H + 4);
      const steps = 64;
      for (let i = 0; i <= steps; i += 1) {
        const x = (i / steps) * W;
        const nx = i / steps;
        const wy =
          baseY -
          8 +
          Math.sin(nx * Math.PI * 3.4 - t * 6.5) * waveAmp * 0.72 +
          Math.cos(nx * Math.PI * 6.2 + t * 4.8) * waveAmp * 0.32;
        waterCtx.lineTo(x, wy);
      }
      waterCtx.lineTo(W, H + 4);
      waterCtx.closePath();
      waterCtx.fillStyle = palette.back;
      waterCtx.fill();

      // 前层主水体
      waterCtx.beginPath();
      waterCtx.moveTo(0, H + 4);
      for (let i = 0; i <= steps; i += 1) {
        const x = (i / steps) * W;
        const nx = i / steps;
        const wy =
          baseY +
          Math.sin(nx * Math.PI * 2.8 + t * 7.8) * waveAmp +
          Math.sin(nx * Math.PI * 5.6 - t * 5.2) * waveAmp * 0.36;
        waterCtx.lineTo(x, wy);
      }
      waterCtx.lineTo(W, H + 4);
      waterCtx.closePath();

      const grad = waterCtx.createLinearGradient(0, Math.max(0, baseY - 30), 0, H);
      grad.addColorStop(0, palette.top);
      grad.addColorStop(0.45, palette.mid);
      grad.addColorStop(1, palette.bottom);
      waterCtx.fillStyle = grad;
      waterCtx.fill();

      // 浪尖高光线
      if (baseY > -24 && baseY < H + 24) {
        waterCtx.beginPath();
        for (let i = 0; i <= steps; i += 1) {
          const x = (i / steps) * W;
          const nx = i / steps;
          const wy =
            baseY +
            Math.sin(nx * Math.PI * 2.8 + t * 7.8) * waveAmp +
            Math.sin(nx * Math.PI * 5.6 - t * 5.2) * waveAmp * 0.36;
          if (i === 0) waterCtx.moveTo(x, wy);
          else waterCtx.lineTo(x, wy);
        }
        waterCtx.strokeStyle = palette.crest;
        waterCtx.lineWidth = 2.5;
        waterCtx.stroke();
      }

      waterCtx.restore();
    };

    const lookMat = new THREE.Matrix4();
    const fromVec = new THREE.Vector3();
    const toVec = new THREE.Vector3();
    const upVec = new THREE.Vector3();
    const targetQuat = new THREE.Quaternion();
    const rollQuat = new THREE.Quaternion();
    const axisZ = new THREE.Vector3(0, 0, 1);

    const drawDragonfly = (t: number, startNdcX: number, startNdcY: number) => {
      if (!renderer || !scene || !camera) return;
      if (!modelLoadedRef.current) {
        renderer.clear();
        return;
      }

      const halfH0 = Math.tan(THREE.MathUtils.degToRad(CAM_FOV * 0.5)) * CAM_Z;
      const halfW0 = halfH0 * camera.aspect;
      const startX = clamp(startNdcX, -0.7, 0.7) * halfW0 * 0.65;
      const startY = clamp(startNdcY, -0.6, 0.6) * halfH0 * 0.65;

      let px = startX;
      let py = startY;
      let pz = -0.35;
      let sc = 0.78;
      let roll = 0;

      if (t <= APPROACH_END) {
        // 阶段 1：转身朝向观众 (+Z) 并加速扑向镜头右侧
        const u = t / APPROACH_END;
        const ue = easeInOutCubic(u);
        px = THREE.MathUtils.lerp(startX, 0.52, ue) + Math.sin(u * Math.PI) * 0.34;
        py = THREE.MathUtils.lerp(startY, -0.02, ue) + Math.sin(u * Math.PI) * 0.16;
        pz = THREE.MathUtils.lerp(-0.35, CAM_Z - 0.56, Math.pow(ue, 0.92));
        sc = THREE.MathUtils.lerp(0.75, 1.5, ue);

        fromVec.set(px, py, pz);
        toVec.set(0.56, -0.02, CAM_Z + 0.4);
        upVec.set(0, 0.9, 0.44).normalize();
        roll = -Math.sin(u * Math.PI) * 0.32;
      } else if (t <= WIPE_END) {
        // 阶段 2：贴近镜头 (-X) 急压左翼横向掠过屏幕中心，身体与四翼遮挡画面
        const u = (t - APPROACH_END) / (WIPE_END - APPROACH_END);
        const ue = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;

        px = THREE.MathUtils.lerp(0.52, -0.98, ue);
        py = THREE.MathUtils.lerp(-0.02, -0.04, u);
        const closePulse = Math.sin(clamp(u / 0.85, 0, 1) * Math.PI);
        pz = Math.min(
          CAM_Z - 0.16,
          THREE.MathUtils.lerp(CAM_Z - 0.56, CAM_Z - 0.24, Math.min(1, u * 1.4)) +
            closePulse * 0.12,
        );
        sc = 1.5 + closePulse * 1.05;

        fromVec.set(px, py, pz);
        toVec.set(px - 1.4, py - 0.04, pz - 0.08);
        upVec.set(0, 0.24, 0.97).normalize();
        roll = -0.22;
      } else {
        // 阶段 3：顺势向左飞离并淡出
        const u = (t - WIPE_END) / (TOTAL_DURATION - WIPE_END);
        const accel = u * u;
        px = -0.98 - accel * 2.3;
        py = -0.04 + Math.sin(u * Math.PI) * 0.12;
        pz = CAM_Z - 0.28 - accel * 1.4;
        sc = Math.max(0.9, 1.5 * (1 - u * 0.25));

        fromVec.set(px, py, pz);
        toVec.set(px - 1.6, py + 0.1, pz - 0.4);
        upVec.set(0, 0.55, 0.83).normalize();
        roll = -0.35 - u * 0.28;
      }

      dragonflyGroup.position.set(px, py, pz);
      lookMat.lookAt(fromVec, toVec, upVec);
      targetQuat.setFromRotationMatrix(lookMat);
      if (Math.abs(roll) > 1e-4) {
        rollQuat.setFromAxisAngle(axisZ, roll);
        targetQuat.multiply(rollQuat);
      }
      dragonflyGroup.quaternion.copy(targetQuat);
      dragonflyGroup.scale.setScalar(sc);

      wingUniforms.uWingPhase.value = t * 44.0;

      const fadeIn = smoothstep(0.0, 0.08, t);
      const fadeOut = 1 - smoothstep(WIPE_END + 0.06, TOTAL_DURATION, t);
      glCanvas.style.opacity = (fadeIn * fadeOut).toFixed(3);

      renderer.render(scene, camera);
    };

    window.addEventListener('resize', resize);

    let rafId = 0;
    activeListener = (req) => {
      if (runningRef.current) return false;
      runningRef.current = true;
      document.documentElement.classList.add('agent-dragonfly-transitioning');
      setActive(true);
      resize();

      const startFill = clamp(
        window.__agentWaterBridge?.fillRatio ?? 0.1,
        0.08,
        0.85,
      );
      const palette = getWaterPalette();
      const startNdcX =
        typeof req.originX === 'number' ? (req.originX / W) * 2 - 1 : 0.32;
      const startNdcY =
        typeof req.originY === 'number' ? 1 - (req.originY / H) * 2 : -0.1;

      const startedAt = performance.now();
      let committed = false;

      const tick = (now: number) => {
        const elapsed = (now - startedAt) / 1000;
        drawRisingWater(elapsed, startFill, palette);
        drawDragonfly(elapsed, startNdcX, startNdcY);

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
          document.documentElement.classList.remove(
            'agent-dragonfly-transitioning',
          );
          setActive(false);
          waterCtx?.clearRect(0, 0, W, H);
          glCanvas.style.opacity = '0';
        }
      };

      drawRisingWater(0, startFill, palette);
      drawDragonfly(0, startNdcX, startNdcY);
      rafId = window.requestAnimationFrame(tick);
      return true;
    };

    return () => {
      disposed = true;
      activeListener = null;
      runningRef.current = false;
      modelLoadedRef.current = false;
      initStartedRef.current = false;
      document.documentElement.classList.remove('agent-dragonfly-transitioning');
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      disposables.forEach((d) => d.dispose());
      envTarget?.dispose();
      renderer?.dispose();
    };
  }, [warmed]);

  return (
    <div
      data-testid="agent-dragonfly-transition"
      className={
        active
          ? 'agent-dragonfly-transition agent-dragonfly-transition--active'
          : 'agent-dragonfly-transition'
      }
      aria-hidden="true"
    >
      <canvas
        className="agent-dragonfly-transition__water"
        ref={waterCanvasRef}
      />
      <canvas
        className="agent-dragonfly-transition__canvas"
        ref={webglCanvasRef}
      />
    </div>
  );
}
