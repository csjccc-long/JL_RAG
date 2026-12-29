import type { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const MAX_CACHE_ENTRIES = 6;
const bufferCache = new Map<string, Promise<ArrayBuffer>>();

function touchCacheKey(url: string, promise: Promise<ArrayBuffer>) {
  if (bufferCache.has(url)) {
    bufferCache.delete(url);
  }
  bufferCache.set(url, promise);
  while (bufferCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = bufferCache.keys().next().value;
    if (!oldestKey) break;
    bufferCache.delete(oldestKey);
  }
}

/**
 * 带 LRU 上限的 GLB 二进制去重缓存：
 * - 并发或重复请求同一 GLB 时共享单次网络加载，避免多组件同时拉取造成瞬时双倍内存峰值；
 * - 解析时传 `buffer.slice(0)`，保证不同 WebGLRenderer 间 GPU 资源完全隔离不串扰。
 */
export function fetchGLBBuffer(url: string): Promise<ArrayBuffer> {
  const existing = bufferCache.get(url);
  if (existing) {
    touchCacheKey(url, existing);
    return existing;
  }
  const req = fetch(url).then((res) => {
    if (!res.ok) {
      throw new Error(`Failed to fetch GLB (${res.status}): ${url}`);
    }
    return res.arrayBuffer();
  });
  req.catch(() => {
    bufferCache.delete(url);
  });
  touchCacheKey(url, req);
  return req;
}

export function loadCachedGLB(
  loader: GLTFLoader,
  url: string,
  onLoad: (gltf: GLTF) => void,
  onError?: (err: unknown) => void,
) {
  fetchGLBBuffer(url)
    .then((buf) => {
      loader.parse(buf.slice(0), '', onLoad, onError);
    })
    .catch((err) => {
      if (onError) onError(err);
    });
}
