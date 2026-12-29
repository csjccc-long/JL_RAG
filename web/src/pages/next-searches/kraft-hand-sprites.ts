/**
 * 真实牛皮纸手绘剪纸手部贴图加载器：
 * - 加载从原图精准抠取的 5 张高清透明 PNG（/kraft-hands/hand-0.png ~ hand-4.png）
 * - 自动生成对应的 5 张水平镜像离屏 Canvas 变体，共提供 10 种不重样的真实手绘剪纸手
 * - 模块级缓存，避免重复解码与网络请求
 */

export interface HandSprite {
  source: HTMLImageElement | HTMLCanvasElement;
  width: number;
  height: number;
  /** 指尖在图片中的归一化 Y 比例（用于将指尖精准对齐到展开半径） */
  tipYRatio: number;
}

export const KRAFT_HAND_URLS: readonly string[] = [
  '/kraft-hands/hand-0.png',
  '/kraft-hands/hand-1.png',
  '/kraft-hands/hand-2.png',
  '/kraft-hands/hand-3.png',
  '/kraft-hands/hand-4.png',
];

let cachedSpritesPromise: Promise<HandSprite[]> | null = null;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

function createMirroredCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(img, 0, 0);
  }
  return canvas;
}

/**
 * 加载并缓存全部 10 种高清真实牛皮纸剪纸手（5 种原图 + 5 种水平镜像）
 */
export function loadKraftHandSprites(basePath = ''): Promise<HandSprite[]> {
  if (cachedSpritesPromise) return cachedSpritesPromise;

  cachedSpritesPromise = Promise.all(
    KRAFT_HAND_URLS.map((relUrl) => loadImage(`${basePath}${relUrl}`)),
  )
    .then((images) => {
      const sprites: HandSprite[] = [];
      for (const img of images) {
        const w = img.naturalWidth || img.width || 230;
        const h = img.naturalHeight || img.height || 430;
        sprites.push({
          source: img,
          width: w,
          height: h,
          tipYRatio: 0.04,
        });
        sprites.push({
          source: createMirroredCanvas(img),
          width: w,
          height: h,
          tipYRatio: 0.04,
        });
      }
      return sprites;
    })
    .catch(() => {
      cachedSpritesPromise = null;
      return [];
    });

  return cachedSpritesPromise;
}
