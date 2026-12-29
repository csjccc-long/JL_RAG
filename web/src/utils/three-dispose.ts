import type * as THREE from 'three';

const TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'envMap',
  'lightMap',
  'specularMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'transmissionMap',
  'thicknessMap',
  'iridescenceMap',
] as const;

export function disposeMaterial(
  material: THREE.Material | THREE.Material[] | null | undefined,
) {
  if (!material) return;
  const list = Array.isArray(material) ? material : [material];
  for (const mat of list) {
    if (!mat) continue;
    const record = mat as unknown as Record<string, unknown>;
    for (const key of TEXTURE_KEYS) {
      const tex = record[key] as { dispose?: () => void } | undefined;
      if (tex && typeof tex.dispose === 'function') {
        tex.dispose();
      }
    }
    mat.dispose();
  }
}

/**
 * 深度遍历释放 Three.js 对象树（含 GLTF scene）内的全部几何体、材质与贴图，
 * 杜绝路由切换后的 GPU 显存泄漏。
 */
export function disposeThreeObject(root: THREE.Object3D | null | undefined) {
  if (!root) return;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      disposeMaterial(mesh.material);
    }
  });
}

/**
 * 安全释放 WebGLRenderer 与全屏帧缓冲显存：
 * - 清理内部 renderLists 与资源；
 * - 将画布像素尺寸收缩为 1x1 以立即释放数十 MB Backbuffer/MSAA 显存；
 * - 不调用破坏性的 forceContextLoss()，防止 React StrictMode 二次挂载或复用同一 <canvas> 时
 *   导致 getShaderPrecisionFormat 返回 null 抛出 precision 报错。
 */
export function disposeWebGLRenderer(
  renderer: THREE.WebGLRenderer | null | undefined,
) {
  if (!renderer) return;
  try {
    renderer.renderLists?.dispose?.();
  } catch {
    // ignore
  }
  try {
    const canvas = renderer.domElement;
    if (canvas) {
      canvas.width = 1;
      canvas.height = 1;
    }
  } catch {
    // ignore
  }
  try {
    renderer.dispose();
  } catch {
    // ignore
  }
}

/** 安全收缩原生 WebGL / WebGL2 画布后备缓冲显存（不永久破坏复用的 canvas 上下文） */
export function releaseRawWebGLContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined,
) {
  if (!gl) return;
  try {
    const canvas = gl.canvas as HTMLCanvasElement | undefined;
    if (canvas && typeof canvas.width === 'number') {
      canvas.width = 1;
      canvas.height = 1;
    }
  } catch {
    // ignore
  }
}
