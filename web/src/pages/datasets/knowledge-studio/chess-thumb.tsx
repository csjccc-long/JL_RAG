import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** 内存缓存：modelUrl -> 侧 45° 棚拍高清快照 DataURL */
const SNAPSHOT_CACHE = new Map<string, string>();
const INFLIGHT_PROMISES = new Map<string, Promise<string>>();

let sharedRenderer: THREE.WebGLRenderer | null = null;
let sharedLoader: GLTFLoader | null = null;

function getSharedRenderer(): THREE.WebGLRenderer {
  if (!sharedRenderer) {
    const canvas = document.createElement('canvas');
    canvas.width = 520;
    canvas.height = 240;
    sharedRenderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
    sharedRenderer.setSize(520, 240, false);
    sharedRenderer.setPixelRatio(1);
    sharedRenderer.outputColorSpace = THREE.SRGBColorSpace;
    sharedRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    sharedRenderer.toneMappingExposure = 1.12;
  }
  return sharedRenderer;
}

function renderChessSnapshot45(modelUrl: string): Promise<string> {
  const cached = SNAPSHOT_CACHE.get(modelUrl);
  if (cached) return Promise.resolve(cached);

  const pending = INFLIGHT_PROMISES.get(modelUrl);
  if (pending) return pending;

  const task = new Promise<string>((resolve, reject) => {
    if (!sharedLoader) {
      sharedLoader = new GLTFLoader();
    }
    sharedLoader.load(
      modelUrl,
      (gltf) => {
        try {
          const renderer = getSharedRenderer();
          const scene = new THREE.Scene();

          // 柔和三点白玉雕塑棚拍布光
          const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.15);
          scene.add(hemi);

          const keyLight = new THREE.DirectionalLight(0xfffcf5, 1.65);
          keyLight.position.set(3.2, 4.8, 3.6);
          scene.add(keyLight);

          const fillLight = new THREE.DirectionalLight(0xcbd5e1, 0.85);
          fillLight.position.set(-3.8, 2.2, 1.8);
          scene.add(fillLight);

          const rimLight = new THREE.DirectionalLight(0xe2e8f0, 1.1);
          rimLight.position.set(-1.5, 3.6, -4.2);
          scene.add(rimLight);

          // 归一化并居中到原点，且整体旋转至黄金侧 45° 视角
          const root = gltf.scene;
          root.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(root);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);

          const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
          const scale = 2.05 / maxDim;

          const holder = new THREE.Group();
          root.position.set(-center.x, -center.y, -center.z);
          holder.add(root);
          holder.scale.setScalar(scale);
          // 侧 45° 偏航 + 轻微俯角突出立体雕塑轮廓
          holder.rotation.set(0.06, Math.PI * 0.25, 0);
          scene.add(holder);

          // 极柔和的底座微光盘，增强陈列质感
          const discGeo = new THREE.CircleGeometry(0.78, 36);
          discGeo.rotateX(-Math.PI / 2);
          const discMat = new THREE.MeshBasicMaterial({
            color: 0x0f172a,
            transparent: true,
            opacity: 0.22,
          });
          const disc = new THREE.Mesh(discGeo, discMat);
          disc.position.y = -(size.y * scale) * 0.5 - 0.02;
          scene.add(disc);

          // 45° 侧向微俯棚拍相机
          const camera = new THREE.PerspectiveCamera(28, 520 / 240, 0.1, 30);
          const dist = 4.65;
          const elev = (16 * Math.PI) / 180;
          const azim = (45 * Math.PI) / 180;
          camera.position.set(
            Math.sin(azim) * Math.cos(elev) * dist,
            Math.sin(elev) * dist + 0.08,
            Math.cos(azim) * Math.cos(elev) * dist,
          );
          camera.lookAt(0, 0.02, 0);

          renderer.setClearColor(0x000000, 0);
          renderer.render(scene, camera);
          const dataUrl = renderer.domElement.toDataURL('image/png');

          // 释放临时网格资源
          discGeo.dispose();
          discMat.dispose();
          root.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (mesh.isMesh) {
              mesh.geometry?.dispose();
              const mats = Array.isArray(mesh.material)
                ? mesh.material
                : [mesh.material];
              mats.forEach((m) => m?.dispose());
            }
          });

          SNAPSHOT_CACHE.set(modelUrl, dataUrl);
          INFLIGHT_PROMISES.delete(modelUrl);
          resolve(dataUrl);
        } catch (err) {
          INFLIGHT_PROMISES.delete(modelUrl);
          reject(err);
        }
      },
      undefined,
      (err) => {
        INFLIGHT_PROMISES.delete(modelUrl);
        reject(err);
      },
    );
  });

  INFLIGHT_PROMISES.set(modelUrl, task);
  return task;
}

export function ChessPieceThumb({
  modelUrl,
  alt = '棋子雕塑侧45度预览',
}: {
  modelUrl: string;
  alt?: string;
}) {
  const [src, setSrc] = useState<string | null>(
    () => SNAPSHOT_CACHE.get(modelUrl) ?? null,
  );

  useEffect(() => {
    let cancelled = false;
    const cached = SNAPSHOT_CACHE.get(modelUrl);
    if (cached) {
      setSrc(cached);
      return;
    }
    renderChessSnapshot45(modelUrl)
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {
        // 静默忽略加载异常
      });
    return () => {
      cancelled = true;
    };
  }, [modelUrl]);

  if (!src) {
    return (
      <div className="ks-chess-thumb ks-chess-thumb--loading" aria-hidden="true" />
    );
  }

  return (
    <div className="ks-chess-thumb">
      <img
        src={src}
        alt={alt}
        className="ks-chess-thumb__img"
        draggable={false}
      />
    </div>
  );
}
