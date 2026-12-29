import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

import { Routes } from '@/routes';
import { loadCachedGLB } from '@/utils/glb-cache';
import { disposeThreeObject, disposeWebGLRenderer } from '@/utils/three-dispose';
import {
  DatasetBeeTransitionRequest,
  notifyDatasetBeeActive,
  registerDatasetBeeListener,
  requestDatasetBeeTransition,
} from './transition-bridges';

import './dataset-bee-transition.css';

export { requestDatasetBeeTransition };
export type { DatasetBeeTransitionRequest };

/**
 * 知识库列表 → 具体知识库 的 3D 蜜蜂贴镜遮挡转场：
 * 沿用首页昆虫靠近镜头并横向掠过遮挡画面的运动方式，模型使用知识库页同款
 * `/melli-bee.glb` 与 `/melli-bee-wing.png` 蜜蜂，挂载在 RootLayout 层，
 * 确保路由切换时 WebGL 画布不被卸载。
 */

const LOCAL_BEE_GLB = '/melli-bee.glb';
const LOCAL_WING_TEX = '/melli-bee-wing.png';

const CAM_FOV = 36;
const CAM_Z = 5.0;

const APPROACH_END = 0.56;
const COMMIT_AT = 0.82;
const WIPE_END = 1.12;
const TOTAL_DURATION = 1.46;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const easeInOutCubic = (x: number) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

export function DatasetBeeTransition() {
  const { pathname } = useLocation();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(false);

  const runningRef = useRef(false);
  const loadedRef = useRef(false);
  const initStartedRef = useRef(false);

  const engineRef = useRef<{
    resize: () => void;
    applyAt: (t: number, startNdcX: number, startNdcY: number) => void;
    dispose: () => void;
  } | null>(null);

  // 一旦访问过知识库列表页即懒加载并常驻蜜蜂转场引擎，确保跨路由切换时永不中途卸载
  const [warmed, setWarmed] = useState(() => pathname === Routes.Datasets);

  useEffect(() => {
    if (pathname === Routes.Datasets && !warmed) {
      setWarmed(true);
    }
  }, [pathname, warmed]);

  useEffect(() => {
    if (!warmed || initStartedRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas || typeof WebGLRenderingContext === 'undefined') return;

    initStartedRef.current = true;
    let disposed = false;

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
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      CAM_FOV,
      window.innerWidth / Math.max(window.innerHeight, 1),
      0.02,
      40,
    );
    camera.position.set(0, 0, CAM_Z);
    camera.lookAt(0, 0, 0);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0xfff5e4, 0x5c4a7a, 1.35));
    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.8);
    keyLight.position.set(3, 5, 6);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xd2c4ff, 1.9);
    fillLight.position.set(-5, 2, -3);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0xffe082, 1.6);
    rimLight.position.set(2, -3, 5);
    scene.add(rimLight);

    // beeGroup 负责全局 3D 飞行位置/姿态，holder 内部使蜜蜂头部朝向 -Z、背部朝向 +Y（与 home-bee 一致）
    const beeGroup = new THREE.Group();
    const holder = new THREE.Group();
    beeGroup.add(holder);
    scene.add(beeGroup);

    const wingFlaps: THREE.Group[] = [];
    const disposables: Array<{ dispose: () => void }> = [];

    const createWings = (anchor: THREE.Vector3) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (disposed) return;
        const c = document.createElement('canvas');
        c.width = 512;
        c.height = 288;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 512, 288);
        const d = ctx.getImageData(0, 0, 512, 288);
        const p = d.data;
        for (let i = 0; i < p.length; i += 4) {
          const l = (p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11) / 255;
          p[i + 3] = clamp((l - 0.035) * 4.2, 0, 1) * 255;
          p[i] = Math.min(255, p[i] * 1.5 + 30);
          p[i + 1] = Math.min(255, p[i + 1] * 1.5 + 30);
          p[i + 2] = Math.min(255, p[i + 2] * 1.5 + 40);
        }
        ctx.putImageData(d, 0, 0);

        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        disposables.push(tex);

        const wingPairs: Array<[number, number, number, number]> = [
          [0.72, -0.42, 0, 0.02],
          [0.52, -0.95, -0.5, -0.01],
        ];
        const ghostLayers: Array<[number, number]> = [
          [0, 0.92],
          [0.5, 0.28],
          [-0.5, 0.28],
        ];

        wingPairs.forEach(([span, sweep, phase, lift]) => {
          for (const side of [1, -1]) {
            const sg = new THREE.Group();
            sg.position.copy(anchor);
            sg.scale.x = side;

            const flap = new THREE.Group();
            flap.userData = { phase, side };
            sg.add(flap);
            wingFlaps.push(flap);

            ghostLayers.forEach(([offset, op]) => {
              const mat = new THREE.MeshBasicMaterial({
                map: tex,
                transparent: true,
                opacity: op,
                side: THREE.DoubleSide,
                depthWrite: false,
                color: 0xffffff,
              });
              const geo = new THREE.PlaneGeometry(span, span * 0.56);
              geo.translate(span * 0.5, 0, 0);
              disposables.push(mat, geo);

              const mesh = new THREE.Mesh(geo, mat);
              mesh.rotation.order = 'YXZ';
              mesh.rotation.x = -Math.PI / 2 + 0.14;
              mesh.rotation.y = sweep;
              mesh.rotation.z = offset * 0.32 + lift;
              flap.add(mesh);
            });

            holder.add(sg);
          }
        });
      };
      img.src = LOCAL_WING_TEX;
    };

    const loader = new GLTFLoader();
    loadCachedGLB(
      loader,
      LOCAL_BEE_GLB,
      (gltf) => {
        if (disposed) {
          disposeThreeObject(gltf.scene);
          return;
        }
        const model = gltf.scene;
        model.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.frustumCulled = false;
            const mat = mesh.material as THREE.MeshStandardMaterial;
            if (mat && 'envMapIntensity' in mat) {
              mat.envMapIntensity = 0.85;
            }
          }
        });

        // 原模型头部朝 +Z，绕 Y 旋转 180° 使头部朝 -Z（与 home-bee lookAt 约定一致）
        model.rotation.set(0, Math.PI, 0);
        holder.add(model);

        const box = new THREE.Box3().setFromObject(holder);
        const size = box.getSize(new THREE.Vector3());
        const normScale = 1 / Math.max(size.x, size.y, size.z, 0.001);
        model.scale.setScalar(normScale);
        box.setFromObject(holder);
        model.position.sub(box.getCenter(new THREE.Vector3()));
        box.setFromObject(holder);

        const anchor = new THREE.Vector3(
          0,
          box.max.y * 0.78,
          (box.max.z - box.min.z) * 0.05,
        );
        createWings(anchor);
        loadedRef.current = true;
      },
      (err) => {
        console.warn('DatasetBeeTransition: failed to load melli-bee.glb', err);
      },
    );

    const resize = () => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    resize();

    const lookMat = new THREE.Matrix4();
    const fromVec = new THREE.Vector3();
    const toVec = new THREE.Vector3();
    const upVec = new THREE.Vector3();
    const targetQuat = new THREE.Quaternion();
    const rollQuat = new THREE.Quaternion();
    const axisZ = new THREE.Vector3(0, 0, 1);

    const applyAt = (t: number, startNdcX: number, startNdcY: number) => {
      const halfH0 =
        Math.tan(THREE.MathUtils.degToRad(CAM_FOV * 0.5)) * CAM_Z;
      const halfW0 = halfH0 * camera.aspect;

      const startX = clamp(startNdcX, -0.7, 0.7) * halfW0 * 0.65;
      const startY = clamp(startNdcY, -0.6, 0.6) * halfH0 * 0.65;

      let px = startX;
      let py = startY;
      let pz = -0.35;
      let sc = 0.72;
      let roll = 0;

      if (t <= APPROACH_END) {
        // 阶段 1：转身朝向观众 (+Z) 并加速俯冲扑向镜头右侧
        const u = t / APPROACH_END;
        const ue = easeInOutCubic(u);
        const arcX = Math.sin(u * Math.PI) * 0.34;
        const arcY = Math.sin(u * Math.PI) * 0.18;

        px = THREE.MathUtils.lerp(startX, 0.52, ue) + arcX;
        py = THREE.MathUtils.lerp(startY, -0.02, ue) + arcY;
        pz = THREE.MathUtils.lerp(-0.35, CAM_Z - 0.56, Math.pow(ue, 0.92));
        sc = THREE.MathUtils.lerp(0.68, 1.38, ue);

        fromVec.set(px, py, pz);
        toVec.set(0.56, -0.02, CAM_Z + 0.4);
        upVec.set(0, 0.9, 0.44).normalize();
        roll = -Math.sin(u * Math.PI) * 0.34;
      } else if (t <= WIPE_END) {
        // 阶段 2：贴近镜头 (-X) 急压左翼横向掠过屏幕中心，身体完全遮挡镜头完成切换
        const u = (t - APPROACH_END) / (WIPE_END - APPROACH_END);
        const ue = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;

        px = THREE.MathUtils.lerp(0.52, -0.95, ue);
        py = THREE.MathUtils.lerp(-0.02, -0.04, u);
        const closePulse = Math.sin(clamp(u / 0.85, 0, 1) * Math.PI);
        pz = Math.min(
          CAM_Z - 0.16,
          THREE.MathUtils.lerp(CAM_Z - 0.56, CAM_Z - 0.24, Math.min(1, u * 1.4)) +
            closePulse * 0.12,
        );
        sc = 1.38 + closePulse * 0.95;

        fromVec.set(px, py, pz);
        toVec.set(px - 1.4, py - 0.04, pz - 0.08);
        // 背部朝向镜头 (+Z) 最大化蜜蜂身体遮挡面积（与 home-bee wipe_left_vanish 一致）
        upVec.set(0, 0.24, 0.97).normalize();
        roll = -0.22;
      } else {
        // 阶段 3：顺势向左飞离画面并淡出，揭开新加载的具体知识库页面
        const u = (t - WIPE_END) / (TOTAL_DURATION - WIPE_END);
        const accel = u * u;

        px = -0.95 - accel * 2.2;
        py = -0.04 + Math.sin(u * Math.PI) * 0.12;
        pz = CAM_Z - 0.28 - accel * 1.4;
        sc = Math.max(0.85, 1.38 * (1 - u * 0.25));

        fromVec.set(px, py, pz);
        toVec.set(px - 1.6, py + 0.1, pz - 0.4);
        upVec.set(0, 0.55, 0.83).normalize();
        roll = -0.35 - u * 0.28;
      }

      beeGroup.position.set(px, py, pz);
      lookMat.lookAt(fromVec, toVec, upVec);
      targetQuat.setFromRotationMatrix(lookMat);
      if (Math.abs(roll) > 1e-4) {
        rollQuat.setFromAxisAngle(axisZ, roll);
        targetQuat.multiply(rollQuat);
      }
      beeGroup.quaternion.copy(targetQuat);
      beeGroup.scale.setScalar(sc);

      // 高频振翅动效
      const wingPhase = t * 44.0;
      for (const flap of wingFlaps) {
        const phase = (flap.userData.phase as number) || 0;
        const side = (flap.userData.side as number) || 1;
        flap.rotation.z = Math.sin(wingPhase + phase) * 0.58 * side;
      }

      // 贴镜遮挡瞬间的柔和暗暖过渡幕布
      const scrimEl = scrimRef.current;
      if (scrimEl) {
        const scrimIn = smoothstep(APPROACH_END - 0.12, COMMIT_AT - 0.02, t);
        const scrimOut = 1 - smoothstep(COMMIT_AT + 0.08, TOTAL_DURATION - 0.05, t);
        scrimEl.style.opacity = (scrimIn * scrimOut).toFixed(3);
      }

      const canvasEl = canvasRef.current;
      if (canvasEl) {
        const fadeIn = smoothstep(0.0, 0.08, t);
        const fadeOut = 1 - smoothstep(WIPE_END + 0.08, TOTAL_DURATION, t);
        canvasEl.style.opacity = (fadeIn * fadeOut).toFixed(3);
      }

      renderer.render(scene, camera);
    };

    engineRef.current = {
      resize,
      applyAt,
      dispose: () => {
        disposeThreeObject(scene);
        disposables.forEach((d) => d.dispose());
        envTarget.dispose();
        disposeWebGLRenderer(renderer);
      },
    };

    window.addEventListener('resize', resize);

    let rafId = 0;
    const listener = (req: DatasetBeeTransitionRequest) => {
      if (runningRef.current || !loadedRef.current) {
        return false;
      }
      const eng = engineRef.current;
      if (!eng) return false;

      runningRef.current = true;
      document.documentElement.classList.add('dataset-bee-transitioning');
      setActive(true);
      notifyDatasetBeeActive(true);
      eng.resize();

      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const startNdcX =
        typeof req.originX === 'number' ? (req.originX / w) * 2 - 1 : 0.25;
      const startNdcY =
        typeof req.originY === 'number' ? 1 - (req.originY / h) * 2 : 0.05;

      const startedAt = performance.now();
      let committed = false;

      const tick = (now: number) => {
        const elapsed = (now - startedAt) / 1000;
        eng.applyAt(elapsed, startNdcX, startNdcY);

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
          document.documentElement.classList.remove('dataset-bee-transitioning');
          setActive(false);
          notifyDatasetBeeActive(false);
          if (scrimRef.current) scrimRef.current.style.opacity = '0';
          if (canvasRef.current) canvasRef.current.style.opacity = '0';
        }
      };

      eng.applyAt(0, startNdcX, startNdcY);
      rafId = window.requestAnimationFrame(tick);
      return true;
    };
    registerDatasetBeeListener(listener);

    return () => {
      disposed = true;
      registerDatasetBeeListener(null);
      notifyDatasetBeeActive(false);
      runningRef.current = false;
      document.documentElement.classList.remove('dataset-bee-transitioning');
      loadedRef.current = false;
      initStartedRef.current = false;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [warmed]);

  return (
    <div
      data-testid="dataset-bee-transition"
      className={
        active
          ? 'dataset-bee-transition dataset-bee-transition--active'
          : 'dataset-bee-transition'
      }
      aria-hidden="true"
    >
      <div className="dataset-bee-transition__scrim" ref={scrimRef} />
      <canvas className="dataset-bee-transition__canvas" ref={canvasRef} />
    </div>
  );
}
