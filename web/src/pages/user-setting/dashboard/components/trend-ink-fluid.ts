/*
 * Organic Domain-Warped Volumetric Cloud-Mist 2D Navier-Stokes Physics Engine.
 *
 * - Uses 2-stage FBM domain warping to break all geometric regularity so clouds
 *   stretch into natural, wispy, uneven mountain mist ribbons rather than round blobs.
 * - Soft feathered gradient falloff (power > 1.35) + multi-octave tendril erosion
 *   yields silky, seamlessly blurred mist edges around every mountain gap.
 * - Confined strictly to the unconnected gaps between the 5 pop-up cutouts and
 *   always rendered beneath the foreground data lines.
 */

const NX = 112;
const NY = 56;
const SIZE = NX * NY;

const idx = (x: number, y: number) => x + y * NX;

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

/** 4 阶横向流云 FBM：水平拉伸、细节如丝如缕 */
function fbmWispy(x: number, y: number): number {
  return (
    valueNoise(x, y) * 0.5 +
    valueNoise(x * 2.04 + 13.1, y * 2.18 - 6.7) * 0.28 +
    valueNoise(x * 4.17 - 4.9, y * 4.35 + 17.3) * 0.14 +
    valueNoise(x * 8.21 + 23.4, y * 8.5 - 11.2) * 0.08
  );
}

/** 柔和渐变空缺权重（宽缓高斯衰减，绝不产生硬边圆圈） */
function softGapWeight(
  x: number,
  y: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): number {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return Math.exp(-(dx * dx + dy * dy) * 1.45);
}

export class PureMistFluidEngine {
  private u = new Float32Array(SIZE);
  private v = new Float32Array(SIZE);
  private uPrev = new Float32Array(SIZE);
  private vPrev = new Float32Array(SIZE);
  private div = new Float32Array(SIZE);
  private p = new Float32Array(SIZE);
  private curl = new Float32Array(SIZE);

  private cloudUpper = new Float32Array(SIZE);
  private cloudUpperPrev = new Float32Array(SIZE);
  private cloudValley = new Float32Array(SIZE);
  private cloudValleyPrev = new Float32Array(SIZE);

  private upperCanvas: HTMLCanvasElement;
  private upperCtx: CanvasRenderingContext2D | null;
  private upperImg: ImageData | null;

  private valleyCanvas: HTMLCanvasElement;
  private valleyCtx: CanvasRenderingContext2D | null;
  private valleyImg: ImageData | null;

  private simTime = 0;

  constructor() {
    this.upperCanvas = document.createElement('canvas');
    this.upperCanvas.width = NX;
    this.upperCanvas.height = NY;
    this.upperCtx = this.upperCanvas.getContext('2d');
    this.upperImg = this.upperCtx
      ? this.upperCtx.createImageData(NX, NY)
      : null;

    this.valleyCanvas = document.createElement('canvas');
    this.valleyCanvas.width = NX;
    this.valleyCanvas.height = NY;
    this.valleyCtx = this.valleyCanvas.getContext('2d');
    this.valleyImg = this.valleyCtx
      ? this.valleyCtx.createImageData(NX, NY)
      : null;

    this.prewarm(34);
  }

  private prewarm(steps: number) {
    for (let i = 0; i < steps; i += 1) {
      this.step(0.036, 0, 0);
    }
  }

  private splat(
    target: Float32Array,
    nx: number,
    ny: number,
    radiusX: number,
    radiusY: number,
    vx: number,
    vy: number,
    density: number,
  ) {
    const cx = nx * (NX - 1);
    const cy = ny * (NY - 1);
    const rx = Math.max(1.5, radiusX * NX);
    const ry = Math.max(1.5, radiusY * NY);
    const x0 = Math.max(1, Math.floor(cx - rx * 1.7));
    const x1 = Math.min(NX - 2, Math.ceil(cx + rx * 1.7));
    const y0 = Math.max(1, Math.floor(cy - ry * 1.7));
    const y1 = Math.min(NY - 2, Math.ceil(cy + ry * 1.7));

    for (let y = y0; y <= y1; y += 1) {
      const dy = (y - cy) / ry;
      for (let x = x0; x <= x1; x += 1) {
        const dx = (x - cx) / rx;
        const d2 = dx * dx + dy * dy;
        if (d2 > 2.8) continue;
        const w = Math.exp(-d2 * 1.25);
        const k = idx(x, y);
        this.u[k] += vx * w;
        this.v[k] += vy * w;
        target[k] = Math.min(1.65, target[k] + density * w);
      }
    }
  }

  public injectPointerStir(nx: number, ny: number, dvx: number, dvy: number) {
    const speed = Math.hypot(dvx, dvy);
    if (speed < 0.001) return;
    this.splat(
      this.cloudValley,
      clamp(nx, 0.08, 0.94),
      clamp(ny, 0.18, 0.78),
      0.06,
      0.08,
      clamp(dvx * 28, -18, 18),
      clamp(dvy * 28, -18, 18),
      0.06,
    );
  }

  private applyVorticity(dt: number, strength: number) {
    const { u, v, curl } = this;
    for (let y = 1; y < NY - 1; y += 1) {
      for (let x = 1; x < NX - 1; x += 1) {
        const k = idx(x, y);
        curl[k] = (v[k + 1] - v[k - 1] - (u[k + NX] - u[k - NX])) * 0.5;
      }
    }
    for (let y = 2; y < NY - 2; y += 1) {
      for (let x = 2; x < NX - 2; x += 1) {
        const k = idx(x, y);
        const dwDx = (Math.abs(curl[k + 1]) - Math.abs(curl[k - 1])) * 0.5;
        const dwDy = (Math.abs(curl[k + NX]) - Math.abs(curl[k - NX])) * 0.5;
        const len = Math.hypot(dwDx, dwDy) + 1e-5;
        const c = curl[k];
        u[k] += (dwDy / len) * c * strength * dt;
        v[k] -= (dwDx / len) * c * strength * dt;
      }
    }
  }

  private project() {
    const { u, v, div, p } = this;
    for (let y = 1; y < NY - 1; y += 1) {
      for (let x = 1; x < NX - 1; x += 1) {
        const k = idx(x, y);
        div[k] = -0.5 * (u[k + 1] - u[k - 1] + v[k + NX] - v[k - NX]);
        p[k] = 0;
      }
    }
    for (let iter = 0; iter < 6; iter += 1) {
      for (let y = 1; y < NY - 1; y += 1) {
        for (let x = 1; x < NX - 1; x += 1) {
          const k = idx(x, y);
          p[k] = (div[k] + p[k - 1] + p[k + 1] + p[k - NX] + p[k + NX]) * 0.25;
        }
      }
    }
    for (let y = 1; y < NY - 1; y += 1) {
      for (let x = 1; x < NX - 1; x += 1) {
        const k = idx(x, y);
        u[k] -= 0.5 * (p[k + 1] - p[k - 1]);
        v[k] -= 0.5 * (p[k + NX] - p[k - NX]);
      }
    }
  }

  private advect(
    src: Float32Array,
    dst: Float32Array,
    dt: number,
    dissipation: number,
    diffuseAmt: number,
  ) {
    const { u, v } = this;
    const maxX = NX - 1.001;
    const maxY = NY - 1.001;
    for (let y = 1; y < NY - 1; y += 1) {
      for (let x = 1; x < NX - 1; x += 1) {
        const k = idx(x, y);
        const bx = clamp(x - u[k] * dt, 0.5, maxX);
        const by = clamp(y - v[k] * dt, 0.5, maxY);
        const x0 = Math.floor(bx);
        const y0 = Math.floor(by);
        const tx = bx - x0;
        const ty = by - y0;
        const k00 = idx(x0, y0);
        const top = src[k00] * (1 - tx) + src[k00 + 1] * tx;
        const bot = src[k00 + NX] * (1 - tx) + src[k00 + NX + 1] * tx;
        let val = top * (1 - ty) + bot * ty;
        if (diffuseAmt > 0) {
          const avg =
            (src[k - 1] + src[k + 1] + src[k - NX] + src[k + NX]) * 0.25;
          val += (avg - val) * diffuseAmt;
        }
        dst[k] = val * dissipation;
      }
    }
    for (let x = 0; x < NX; x += 1) {
      dst[idx(x, 0)] = dst[idx(x, 1)] * 0.45;
      dst[idx(x, NY - 1)] = dst[idx(x, NY - 2)] * 0.45;
    }
    for (let y = 0; y < NY; y += 1) {
      dst[idx(0, y)] = dst[idx(1, y)] * 0.45;
      dst[idx(NX - 1, y)] = dst[idx(NX - 2, y)] * 0.45;
    }
  }

  public step(dtRaw: number, camYawShift = 0, camElevShift = 0) {
    const dt = Math.min(0.045, Math.max(0.012, dtRaw));
    this.simTime += dt;
    const t = this.simTime;
    const sx = clamp(-camYawShift * 0.07, -0.09, 0.09);
    const sy = clamp(-camElevShift * 0.04, -0.05, 0.05);
    const wind = 2.25 + 0.65 * Math.sin(t * 0.55);

    // 错落分布的不规则细长风流云源（打破对称与圆团，拉出丝缕穿谷流云！）
    // 1) 远峰底缘 ↔ 左中主峰顶之间的扁长流云
    this.splat(
      this.cloudUpper,
      0.44 + sx * 0.4,
      0.27 + Math.sin(t * 0.5) * 0.02 + sy,
      0.16,
      0.065,
      wind * 1.15,
      0.18 * Math.cos(t * 0.75),
      0.34,
    );
    this.splat(
      this.cloudUpper,
      0.56 + sx * 0.45,
      0.35 + Math.cos(t * 0.62) * 0.025 + sy,
      0.14,
      0.085,
      wind * 0.95,
      -0.22 + Math.sin(t * 0.9) * 0.28,
      0.32,
    );

    // 2) 最左青崖 ↔ 左中主峰 ↔ 岸石间的细长山腰与山脚流云
    this.splat(
      this.cloudValley,
      0.19 + sx * 0.55,
      0.61 + Math.sin(t * 0.64) * 0.028 + sy,
      0.13,
      0.095,
      wind * 1.25,
      -0.26 + Math.cos(t * 0.9) * 0.42,
      0.44,
    );
    this.splat(
      this.cloudValley,
      0.37 + sx * 0.62,
      0.68 + Math.cos(t * 0.53) * 0.025 + sy,
      0.18,
      0.095,
      wind * 1.35,
      -0.18 + Math.sin(t * 0.95) * 0.45,
      0.48,
    );

    // 3) 中央大峡谷斜向穿谷游云
    this.splat(
      this.cloudValley,
      0.57 + sx * 0.68,
      0.58 + Math.sin(t * 0.72) * 0.032 + sy,
      0.15,
      0.13,
      wind * 1.1,
      -0.44 + Math.cos(t * 1.05) * 0.48,
      0.48,
    );

    // 4) 右侧双瀑巨峰脚下与岸石间的翻涌水雾
    this.splat(
      this.cloudValley,
      0.74 + sx * 0.7,
      0.71 + Math.cos(t * 1.05) * 0.022 + sy,
      0.15,
      0.085,
      -0.85 + Math.sin(t * 0.95) * 0.48,
      -0.52,
      0.42,
    );
    this.splat(
      this.cloudValley,
      0.86 + sx * 0.6,
      0.72 + Math.sin(t * 0.72) * 0.02 + sy,
      0.11,
      0.075,
      -0.5,
      -0.24,
      0.32,
    );

    // 更高涡量让流云卷出自然不规则的丝缕卷尾
    this.applyVorticity(dt, 3.4);
    this.project();

    this.uPrev.set(this.u);
    this.vPrev.set(this.v);
    this.advect(this.uPrev, this.u, dt * 1.25, 0.96, 0.02);
    this.advect(this.vPrev, this.v, dt * 1.25, 0.96, 0.02);
    this.project();

    this.cloudUpperPrev.set(this.cloudUpper);
    this.cloudValleyPrev.set(this.cloudValley);
    this.advect(this.cloudUpperPrev, this.cloudUpper, dt * 1.38, 0.948, 0.14);
    this.advect(this.cloudValleyPrev, this.cloudValley, dt * 1.42, 0.952, 0.14);
  }

  /**
   * 域扭曲（Domain-Warped）不规则空缺遮罩：
   * 先用两级随风飘动的 FBM 场大幅扭曲采样坐标，把所有空缺区域拉伸打散为
   * 毫无几何痕迹的自然飘逸云带，且边沿拥有极长极其柔和的模糊渐变衰减！
   */
  private computeOrganicGapMask(
    nx: number,
    ny: number,
    isUpper: boolean,
    sx: number,
    sy: number,
    driftX: number,
  ): number {
    // 一级大尺度域扭曲：彻底破坏任何椭圆与直线轮廓！
    const w1x = (fbmWispy(nx * 3.2 - driftX * 0.55, ny * 3.6 + 1.4) - 0.5) * 0.28;
    const w1y = (fbmWispy(nx * 3.8 + 8.7, ny * 3.9 - driftX * 0.35) - 0.5) * 0.24;
    // 二级细丝云须扭曲：在边沿拉出飘逸丝缕
    const w2x = (fbmWispy((nx + w1x) * 6.5 - driftX * 0.9, (ny + w1y) * 5.8 + 4.1) - 0.5) * 0.1;
    const w2y = (fbmWispy((nx + w1x) * 7.2 + 2.3, (ny + w1y) * 6.4 - driftX * 0.6) - 0.5) * 0.08;

    const x = nx - sx * 0.6 + w1x + w2x;
    const y = ny - sy * 0.5 + w1y + w2y;

    if (isUpper) {
      // 远峰底缘 ↔ 左中主峰顶部之间的细长飘云
      const g1 = softGapWeight(x, y, 0.48, 0.27, 0.21, 0.1);
      const g2 = softGapWeight(x, y, 0.59, 0.39, 0.14, 0.13);
      return Math.min(1, g1 + g2 * 0.85);
    }

    // 4 处未连接山脚与峡谷空缺（采用平滑高斯叠加而非生硬硬切，边缘天然羽化）
    const gLeft = softGapWeight(x, y, 0.22, 0.62, 0.18, 0.16);
    const gCenter = softGapWeight(x, y, 0.4, 0.68, 0.24, 0.15);
    const gCanyon = softGapWeight(x, y, 0.57, 0.57, 0.16, 0.22);
    const gRight = softGapWeight(x, y, 0.76, 0.71, 0.2, 0.11);

    const sumGap = 1 - (1 - gLeft) * (1 - gCenter) * (1 - gCanyon) * (1 - gRight);

    // 不规则波动的岸石底缘渐变裁剪（既彻底不溢出到下方月份刻度，又没有生硬水平切线！）
    const shoreWave = (fbmWispy(nx * 5.0 - driftX * 0.5, 3.2) - 0.5) * 0.08;
    const shoreFade = 1 - smoothstep(0.7 + shoreWave, 0.82 + shoreWave * 0.5, ny);
    // 左右最边缘极柔和模糊渐变收尾
    const sideFade = smoothstep(0.03, 0.14, nx) * smoothstep(0.02, 0.11, 1 - nx);

    return sumGap * shoreFade * sideFade;
  }

  private rasterizeVolumetricLayer(
    field: Float32Array,
    img: ImageData,
    dark: boolean,
    isUpper: boolean,
    intensity: number,
    phaseOffset: number,
    sx: number,
    sy: number,
  ) {
    const data = img.data;
    const driftX = this.simTime * 0.34 + phaseOffset;
    const driftY = this.simTime * 0.05;

    for (let y = 0; y < NY; y += 1) {
      const ny = y / (NY - 1);
      for (let x = 0; x < NX; x += 1) {
        const nx = x / (NX - 1);
        const gapMask = this.computeOrganicGapMask(
          nx,
          ny,
          isUpper,
          sx,
          sy,
          driftX,
        );
        const k = idx(x, y);
        const p = k * 4;

        if (gapMask <= 0.008) {
          data[p + 3] = 0;
          continue;
        }

        const raw = field[k];
        if (raw < 0.012) {
          data[p + 3] = 0;
          continue;
        }

        // 域扭曲流云絮理（横向拉长 nx*4.8 vs ny*8.4，呈现真实飘逸丝缕流云而不是圆疙瘩！）
        const qx = fbmWispy(nx * 4.2 - driftX, ny * 6.2 + driftY);
        const qy = fbmWispy(nx * 4.8 + 5.1, ny * 6.8 - driftX * 0.5);
        const wisp = fbmWispy(
          nx * 5.2 - driftX * 1.1 + qx * 1.15,
          ny * 8.2 + driftY + qy * 0.85,
        );

        // 边缘柔软侵蚀 + 宽梯度渐变（核心清晰遮挡断口，边沿自然淡入白纸，绝无硬轮廓！）
        const core = Math.max(0, raw * (0.56 + 0.92 * wisp) - 0.045);
        const shaped = core * gapMask;
        if (shaped <= 0.008) {
          data[p + 3] = 0;
          continue;
        }

        // 体积光照：顶面雪白亮润、云腹清雅烟岚冷雾灰（白底上清晰可见真实立体卷云肌理）
        const yUp = y > 0 ? y - 1 : y;
        const yDn = y < NY - 1 ? y + 1 : y;
        const xLt = x > 0 ? x - 1 : x;
        const xRt = x < NX - 1 ? x + 1 : x;
        const gradY = field[idx(x, yDn)] - field[idx(x, yUp)];
        const gradX = field[idx(xRt, y)] - field[idx(xLt, y)];

        const lit = clamp(
          0.54 + gradY * 1.7 + gradX * 0.45 + (wisp - 0.5) * 0.56 - shaped * 0.28,
          0,
          1,
        );

        // 边沿柔和渐隐，核心饱满托起山体未连接断口
        const edgeSoftness = Math.pow(clamp(gapMask, 0, 1), 1.15);
        const alpha = clamp(
          Math.pow(shaped, 0.96) * (0.42 + 0.58 * edgeSoftness) * intensity,
          0,
          dark ? 0.72 : 0.94,
        );

        if (dark) {
          const r = Math.round(42 + lit * 116);
          const g = Math.round(50 + lit * 124);
          const b = Math.round(58 + lit * 130);
          data[p] = r;
          data[p + 1] = g;
          data[p + 2] = b;
        } else {
          // 顶部亮雪白 (#F8FBFD)，云腹与卷云暗部为清雅烟岚青灰 (#BCCBD3)，既飘逸通透又一眼清晰！
          const shadowMix =
            (1 - lit) * clamp(shaped * 1.25, 0.24, 1.0) * (0.35 + 0.65 * edgeSoftness);
          const r = Math.round(252 - shadowMix * 66);
          const g = Math.round(254 - shadowMix * 56);
          const b = Math.round(255 - shadowMix * 46);
          data[p] = r;
          data[p + 1] = g;
          data[p + 2] = b;
        }
        data[p + 3] = Math.round(alpha * 255);
      }
    }
  }

  public flushTexture(dark: boolean, camYawShift = 0, camElevShift = 0) {
    const sx = clamp(-camYawShift * 0.07, -0.09, 0.09);
    const sy = clamp(-camElevShift * 0.04, -0.05, 0.05);
    if (this.upperCtx && this.upperImg) {
      this.rasterizeVolumetricLayer(
        this.cloudUpper,
        this.upperImg,
        dark,
        true,
        dark ? 0.78 : 1.22,
        0,
        sx,
        sy,
      );
      this.upperCtx.putImageData(this.upperImg, 0, 0);
    }
    if (this.valleyCtx && this.valleyImg) {
      this.rasterizeVolumetricLayer(
        this.cloudValley,
        this.valleyImg,
        dark,
        false,
        dark ? 0.88 : 1.34,
        5.7,
        sx,
        sy,
      );
      this.valleyCtx.putImageData(this.valleyImg, 0, 0);
    }
  }

  public getUpperMistCanvas(): HTMLCanvasElement {
    return this.upperCanvas;
  }

  public getValleyMistCanvas(): HTMLCanvasElement {
    return this.valleyCanvas;
  }
}
