import { memo, type RefObject, useEffect, useRef, useState } from 'react';

export interface YarnWindPointerState {
  /** 指针是否在卡片内部 */
  inside: boolean;
  /** 指针在卡片内的局部坐标 */
  x: number;
  y: number;
  /** 本次事件产生的瞬时位移冲量 */
  dx: number;
  dy: number;
  /** 递增序号，用于驱动事件唤醒 */
  seq: number;
  /** 点击/按压果冻脉冲序号 */
  pokeSeq: number;
}

interface TemplateYarnWeaveProps {
  /** 是否处于悬停激活态（触发从左上扩散的 3D 毛线绕过穿插编织；移出收线后卸载释放内存） */
  active: boolean;
  /** 稳定种子，确保每张模板卡片的孤立不规则毛线斑纹位置与倾角自然独特 */
  seed: string;
  /** 同源 3D 毛绒头像主色（经线浓郁羊毛主色） */
  primaryHex: string;
  /** 同源 3D 毛绒头像亮色（经线高光 & 纬线暖色基调） */
  softHex: string;
  /** 同源 3D 毛绒头像极亮高光色（奶油浅色纬线与羊绒飞毛高光） */
  lightHex: string;
  /** 来自卡片容器的零重渲染鼠标风场引用 */
  pointerRef?: RefObject<YarnWindPointerState | null>;
  /** 可选：左上 3D 毛绒头像果冻微联动容器，共享同一套果冻物理时钟 */
  avatarJellyRef?: RefObject<HTMLDivElement | null>;
}

interface YarnWarp {
  idx: number;
  u: number;
  v0: number;
  v1: number;
  stagger: number;
  bowAmp: number;
  fuzzSeed: number;
}

interface YarnWeft {
  idx: number;
  v: number;
  u0: number;
  u1: number;
  stagger: number;
  bowAmp: number;
  fuzzSeed: number;
}

interface PatchCloudPuff {
  u: number;
  v: number;
  r: number;
  bright: boolean;
}

interface WovenPatch3D {
  cx: number;
  cy: number;
  angle: number;
  cosA: number;
  sinA: number;
  spacing: number;
  waveStart: number;
  waveSpan: number;
  warps: YarnWarp[];
  wefts: YarnWeft[];
  puffs: PatchCloudPuff[];
  uPhaseRef: number;
  warpIdxRef: number;
}

interface CurvePt {
  x: number;
  y: number;
  z: number;
  s: number;
  alpha: number;
  wx: number;
  wy: number;
  vx: number;
  vy: number;
  sq: number;
  sqAng: number;
}

interface FieldSample {
  dx: number;
  dy: number;
  vx: number;
  vy: number;
  sq: number;
  sqAng: number;
}

/**
 * 2D 软体云朵风压挤压 & 欠阻尼果冻回弹物理网格（10×7 = 70 个弹簧节点）
 * - 鼠标移动时注入：顺风吹弯推挤 + 迎风/核心云朵挤压凹陷 + 外缘体积守恒鼓胀
 * - 欠阻尼谐振弹簧（ζ ≈ 0.24）+ 四邻域弹性耦合：带来清脆饱满的 2.5~3 次果冻 Q 弹回弹与波纹传导
 * - 能量收敛到阈值自动静息休眠，零常驻 CPU 消耗
 */
class CloudJellyField {
  readonly cols = 10;
  readonly rows = 7;
  readonly count = 70;
  w = 320;
  h = 240;

  dx: Float32Array;
  dy: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  sq: Float32Array;
  vsq: Float32Array;
  ax: Float32Array;
  ay: Float32Array;
  private accX: Float32Array;
  private accY: Float32Array;
  private accSq: Float32Array;

  activeEnergy = 0;

  constructor(w: number, h: number) {
    this.w = Math.max(120, w);
    this.h = Math.max(120, h);
    this.dx = new Float32Array(this.count);
    this.dy = new Float32Array(this.count);
    this.vx = new Float32Array(this.count);
    this.vy = new Float32Array(this.count);
    this.sq = new Float32Array(this.count);
    this.vsq = new Float32Array(this.count);
    this.ax = new Float32Array(this.count);
    this.ay = new Float32Array(this.count);
    this.accX = new Float32Array(this.count);
    this.accY = new Float32Array(this.count);
    this.accSq = new Float32Array(this.count);
  }

  resize(w: number, h: number) {
    this.w = Math.max(120, w);
    this.h = Math.max(120, h);
  }

  reset() {
    this.dx.fill(0);
    this.dy.fill(0);
    this.vx.fill(0);
    this.vy.fill(0);
    this.sq.fill(0);
    this.vsq.fill(0);
    this.ax.fill(0);
    this.ay.fill(0);
    this.activeEnergy = 0;
  }

  /** 鼠标移动风场冲量：吹弯云朵 + 核心风压挤压 + 周围体积守恒鼓胀 */
  applyWindStroke(mx: number, my: number, moveDx: number, moveDy: number) {
    const rawSpeed = Math.hypot(moveDx, moveDy);
    // 软限幅，避免瞬移光标引起数值过激，同时保留缓慢抚摸时的轻柔云朵按压感
    const speed = Math.min(46, rawSpeed);
    const hasDir = rawSpeed > 0.35;
    const dirX = hasDir ? moveDx / rawSpeed : 0;
    const dirY = hasDir ? moveDy / rawSpeed : 0;

    // 顺风推涌主风域 + 核心云朵按压凹陷域
    const windSigma = 74;
    const windInv2S2 = 1 / (2 * windSigma * windSigma);
    const coreSigma = 48;
    const coreInv2S2 = 1 / (2 * coreSigma * coreSigma);

    // 速度越大风压越澎湃；极慢滑过也给轻微的指腹云朵压陷反馈
    const windPush = 14.5 * Math.pow(speed, 0.84) + 18;
    const coreSqueeze = 0.28 * Math.min(1.6, 0.32 + speed * 0.058);
    const partForce = 32 + speed * 4.2;

    const cols = this.cols;
    const rows = this.rows;
    const stepX = this.w / (cols - 1);
    const stepY = this.h / (rows - 1);

    for (let r = 0; r < rows; r += 1) {
      const ny = r * stepY;
      const ry = ny - my;
      for (let c = 0; c < cols; c += 1) {
        const nx = c * stepX;
        const rx = nx - mx;
        const dist2 = rx * rx + ry * ry;
        if (dist2 > 185 * 185) continue;

        const idx = r * cols + c;
        const wGust = Math.exp(-dist2 * windInv2S2);
        const wCore = Math.exp(-dist2 * coreInv2S2);
        const dist = Math.sqrt(dist2) + 0.001;
        const radX = rx / dist;
        const radY = ry / dist;

        // 1) 顺风推涌：毛绒云朵顺着鼠标移动方向被风吹弯
        if (hasDir) {
          this.vx[idx] += dirX * windPush * wGust;
          this.vy[idx] += dirY * windPush * wGust;
        }

        // 2) 云朵中心被风按压的轻微四周挤开（像手指轻压棉花糖/云团产生柔和凹涡）
        const ringWeight = wCore * (dist / (coreSigma * 0.95));
        this.vx[idx] += radX * partForce * ringWeight;
        this.vy[idx] += radY * partForce * ringWeight;

        // 3) 迎风挤压 & 体积守恒外缘鼓胀：
        //    核心区压扁（vsq < 0），迎风前方略加压，外圈波缘略微鼓起（vsq > 0）
        const along = hasDir ? radX * dirX + radY * dirY : 0;
        const frontBias = hasDir ? 1 + along * 0.45 : 1;
        const rimBulge = Math.max(0, wGust - wCore * 1.15) * 0.42;
        this.vsq[idx] += (-coreSqueeze * wCore * frontBias + coreSqueeze * rimBulge) * 14.5;

        // 4) 记录主受压风向轴，供果冻回弹振荡时保持准确的各向异性挤压拉伸方向
        const axisX = hasDir ? dirX * 0.72 + radX * 0.28 : radX;
        const axisY = hasDir ? dirY * 0.72 + radY * 0.28 : radY;
        const blend = Math.min(0.85, wGust * 0.72);
        this.ax[idx] = this.ax[idx] * (1 - blend) + axisX * blend;
        this.ay[idx] = this.ay[idx] * (1 - blend) + axisY * blend;
      }
    }

    this.activeEnergy = Math.max(this.activeEnergy, 1.0);
  }

  /** 按下或入场微风果冻脉冲：产生一圈云朵软糯下压与 Q 弹回弹涟漪 */
  applyPoke(mx: number, my: number, strength = 1.0) {
    const sigma = 68;
    const inv2S2 = 1 / (2 * sigma * sigma);
    const cols = this.cols;
    const rows = this.rows;
    const stepX = this.w / (cols - 1);
    const stepY = this.h / (rows - 1);

    for (let r = 0; r < rows; r += 1) {
      const ny = r * stepY;
      const ry = ny - my;
      for (let c = 0; c < cols; c += 1) {
        const nx = c * stepX;
        const rx = nx - mx;
        const dist2 = rx * rx + ry * ry;
        if (dist2 > 175 * 175) continue;

        const idx = r * cols + c;
        const w = Math.exp(-dist2 * inv2S2);
        const dist = Math.sqrt(dist2) + 0.001;
        const radX = rx / dist;
        const radY = ry / dist;

        const ring = w * Math.min(1.2, dist / 38);
        this.vx[idx] += radX * 155 * strength * ring;
        this.vy[idx] += radY * 155 * strength * ring;
        this.vsq[idx] -= 5.8 * strength * w;
        this.ax[idx] = this.ax[idx] * (1 - w * 0.6) + radX * (w * 0.6);
        this.ay[idx] = this.ay[idx] * (1 - w * 0.6) + radY * (w * 0.6);
      }
    }

    this.activeEnergy = Math.max(this.activeEnergy, 1.0);
  }

  /** 固定子步欠阻尼弹簧积分：保证任意帧率下稳定丝滑、呈现经典果冻 Q 弹回弹 */
  step(dt: number): boolean {
    if (this.activeEnergy <= 0) return false;

    const clampedDt = Math.min(0.032, Math.max(0.001, dt));
    const subSteps = clampedDt > 0.017 ? 2 : 1;
    const hDt = clampedDt / subSteps;

    // 欠阻尼果冻参数：ζ ≈ 5.8 / (2 * sqrt(165)) ≈ 0.226 → 2.5~3 次清脆饱满 Q 弹过冲
    const kRestore = 165;
    const kCouple = 54;
    const damp = 5.8;

    const kSqRestore = 182;
    const kSqCouple = 46;
    const dampSq = 6.0;

    const cols = this.cols;
    const rows = this.rows;
    const count = this.count;

    const accX = this.accX;
    const accY = this.accY;
    const accSq = this.accSq;

    let maxE = 0;

    for (let s = 0; s < subSteps; s += 1) {
      maxE = 0;
      for (let r = 0; r < rows; r += 1) {
        const isBorderY = r === 0 || r === rows - 1;
        for (let c = 0; c < cols; c += 1) {
          const idx = r * cols + c;
          const isBorder = isBorderY || c === 0 || c === cols - 1;
          // 边界点稍微提高一点归位弹性，防止云朵拉出边界过猛
          const borderBoost = isBorder ? 1.28 : 1.0;

          let nDx = 0;
          let nDy = 0;
          let nSq = 0;
          let nCnt = 0;
          if (c > 0) {
            const ni = idx - 1;
            nDx += this.dx[ni];
            nDy += this.dy[ni];
            nSq += this.sq[ni];
            nCnt += 1;
          }
          if (c < cols - 1) {
            const ni = idx + 1;
            nDx += this.dx[ni];
            nDy += this.dy[ni];
            nSq += this.sq[ni];
            nCnt += 1;
          }
          if (r > 0) {
            const ni = idx - cols;
            nDx += this.dx[ni];
            nDy += this.dy[ni];
            nSq += this.sq[ni];
            nCnt += 1;
          }
          if (r < rows - 1) {
            const ni = idx + cols;
            nDx += this.dx[ni];
            nDy += this.dy[ni];
            nSq += this.sq[ni];
            nCnt += 1;
          }

          const invN = nCnt > 0 ? 1 / nCnt : 0;
          const avgDx = nDx * invN;
          const avgDy = nDy * invN;
          const avgSq = nSq * invN;

          accX[idx] =
            -kRestore * borderBoost * this.dx[idx] +
            kCouple * (avgDx - this.dx[idx]) -
            damp * this.vx[idx];
          accY[idx] =
            -kRestore * borderBoost * this.dy[idx] +
            kCouple * (avgDy - this.dy[idx]) -
            damp * this.vy[idx];
          accSq[idx] =
            -kSqRestore * this.sq[idx] +
            kSqCouple * (avgSq - this.sq[idx]) -
            dampSq * this.vsq[idx];
        }
      }

      const axisDecay = Math.exp(-hDt * 2.2);
      for (let i = 0; i < count; i += 1) {
        this.vx[i] += accX[i] * hDt;
        this.vy[i] += accY[i] * hDt;
        this.dx[i] += this.vx[i] * hDt;
        this.dy[i] += this.vy[i] * hDt;

        // 柔和软限幅，确保云朵始终蓬松圆润绝不失真撕裂
        const disp = Math.hypot(this.dx[i], this.dy[i]);
        if (disp > 32) {
          const clampRatio = 32 / disp;
          this.dx[i] *= clampRatio;
          this.dy[i] *= clampRatio;
          this.vx[i] *= 0.85;
          this.vy[i] *= 0.85;
        }

        this.vsq[i] += accSq[i] * hDt;
        this.sq[i] += this.vsq[i] * hDt;
        if (this.sq[i] > 0.62) {
          this.sq[i] = 0.62;
          this.vsq[i] *= 0.7;
        } else if (this.sq[i] < -0.62) {
          this.sq[i] = -0.62;
          this.vsq[i] *= 0.7;
        }

        this.ax[i] *= axisDecay;
        this.ay[i] *= axisDecay;

        const e =
          Math.abs(this.dx[i]) +
          Math.abs(this.dy[i]) +
          (Math.abs(this.vx[i]) + Math.abs(this.vy[i])) * 0.045 +
          Math.abs(this.sq[i]) * 18 +
          Math.abs(this.vsq[i]) * 1.6;
        if (e > maxE) maxE = e;
      }
    }

    if (maxE < 0.08) {
      this.reset();
      return false;
    }

    this.activeEnergy = maxE;
    return true;
  }

  /** 双线性插值采样任意卡片坐标点的云朵风压形变与挤压量 */
  sample(x: number, y: number, out: FieldSample): FieldSample {
    if (this.activeEnergy <= 0) {
      out.dx = 0;
      out.dy = 0;
      out.vx = 0;
      out.vy = 0;
      out.sq = 0;
      out.sqAng = 0;
      return out;
    }

    const cols = this.cols;
    const rows = this.rows;
    const gx = clamp01(x / this.w) * (cols - 1);
    const gy = clamp01(y / this.h) * (rows - 1);

    const c0 = Math.min(cols - 2, Math.floor(gx));
    const r0 = Math.min(rows - 2, Math.floor(gy));
    const fx = gx - c0;
    const fy = gy - r0;

    const i00 = r0 * cols + c0;
    const i10 = i00 + 1;
    const i01 = i00 + cols;
    const i11 = i01 + 1;

    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;

    const rawDx =
      this.dx[i00] * w00 +
      this.dx[i10] * w10 +
      this.dx[i01] * w01 +
      this.dx[i11] * w11;
    const rawDy =
      this.dy[i00] * w00 +
      this.dy[i10] * w10 +
      this.dy[i01] * w01 +
      this.dy[i11] * w11;

    // 柔和双曲正切软限幅（单点最大视觉推挤 ~24px，保持丝绒曲线平滑）
    const dMag = Math.hypot(rawDx, rawDy);
    const softScale = dMag > 0.001 ? (24 * Math.tanh(dMag / 24)) / dMag : 1;

    out.dx = rawDx * softScale;
    out.dy = rawDy * softScale;
    out.vx =
      this.vx[i00] * w00 +
      this.vx[i10] * w10 +
      this.vx[i01] * w01 +
      this.vx[i11] * w11;
    out.vy =
      this.vy[i00] * w00 +
      this.vy[i10] * w10 +
      this.vy[i01] * w01 +
      this.vy[i11] * w11;

    const rawSq =
      this.sq[i00] * w00 +
      this.sq[i10] * w10 +
      this.sq[i01] * w01 +
      this.sq[i11] * w11;
    out.sq = 0.52 * Math.tanh(rawSq / 0.45);

    const ax =
      this.ax[i00] * w00 +
      this.ax[i10] * w10 +
      this.ax[i01] * w01 +
      this.ax[i11] * w11;
    const ay =
      this.ay[i00] * w00 +
      this.ay[i10] * w10 +
      this.ay[i01] * w01 +
      this.ay[i11] * w11;
    out.sqAng = Math.hypot(ax, ay) > 0.01 ? Math.atan2(ay, ax) : 0;

    return out;
  }
}

interface YarnPalette {
  deep: [number, number, number];
  dark: [number, number, number];
  mid: [number, number, number];
  light: [number, number, number];
  fuzz: [number, number, number];
  groove: [number, number, number];
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed: number) {
  let s = seed || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(rgb: [number, number, number], a: number): string {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a.toFixed(3)})`;
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function darkenSaturated(
  rgb: [number, number, number],
  factor: number,
): [number, number, number] {
  return [
    Math.max(0, Math.min(255, Math.round(Math.pow(rgb[0] / 255, 1.3) * 255 * factor))),
    Math.max(0, Math.min(255, Math.round(Math.pow(rgb[1] / 255, 1.3) * 255 * factor))),
    Math.max(0, Math.min(255, Math.round(Math.pow(rgb[2] / 255, 1.3) * 255 * factor))),
  ];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

/* ============================================================================
   核心材质黑科技：离屏 3D 爆蓬雪尼尔 / 超厚马海毛股节印章（96×96 Cloud-Plush Stamp）
   - 尺寸 96×96（极度蓬松柔和云团轮廓，彻底无硬边！）
   - 融合：三层空气感云朵绒晕 + 44 团软糯鼓胀毛绒云团 + 210 根长短交错微卷马海毛绒羽
     + 3D 饱满绒心 + 280 根细密卷曲羊绒纤维 + 螺旋深缝阴影！
   - 沿平滑弯曲曲线紧密串联盖印：弯曲 100% 丝滑圆润，蓬松得像刚晒松的粗雪尼尔羊绒线！
   ============================================================================ */

const plyStampCache = new Map<string, HTMLCanvasElement[]>();

function getFluffyPlyStamps(pal: YarnPalette, isDark: boolean): HTMLCanvasElement[] {
  const key = `chenille3|${pal.mid.join(',')}|${pal.light.join(',')}|${pal.dark.join(',')}|${isDark ? 1 : 0}`;
  const cached = plyStampCache.get(key);
  if (cached) return cached;

  const variants: HTMLCanvasElement[] = [];
  const size = 96;
  const cx = size * 0.5;
  const cy = size * 0.5;
  // 96×96 超大蓬松画布：核心 rx=14.0, ry=18.2，四周预留足足 30px 供爆蓬毛绒云团与长马海毛舒展！
  const rx = 14.0;
  const ry = 18.2;

  for (let v = 0; v < 3; v += 1) {
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const g = off.getContext('2d');
    if (!g) {
      variants.push(off);
      continue;
    }

    const rng = createRng(hashString(`${key}#${v}`));

    // 1. 三层云朵空气感爆蓬绒雾底晕（厚实轻盈，视觉体积鼓胀 1.5 倍！）
    const outerHalo = g.createRadialGradient(cx, cy, ry * 0.28, cx, cy, ry * 2.45);
    outerHalo.addColorStop(0, rgba(pal.mid, isDark ? 0.58 : 0.48));
    outerHalo.addColorStop(0.38, rgba(pal.fuzz, isDark ? 0.42 : 0.35));
    outerHalo.addColorStop(0.68, rgba(pal.light, isDark ? 0.22 : 0.18));
    outerHalo.addColorStop(1, rgba(pal.light, 0));
    g.fillStyle = outerHalo;
    g.beginPath();
    g.arc(cx, cy, ry * 2.45, 0, Math.PI * 2);
    g.fill();

    // 2. 44 团饱满鼓胀的软云毛绒绒球环绕四周（彻底打散几何轮廓，呈棉花糖/雪尼尔绒线蓬松边缘！）
    for (let i = 0; i < 44; i += 1) {
      const th = (i / 44) * Math.PI * 2 + (rng() - 0.5) * 0.2;
      const distR = 0.78 + rng() * 0.52;
      const tx = cx + Math.cos(th) * rx * distR;
      const ty = cy + Math.sin(th) * ry * distR;
      const puffR = 5.5 + rng() * 6.5;
      const lit = -Math.cos(th) * 0.45 - Math.sin(th) * 0.65;
      const pCol =
        lit > 0.05
          ? rng() < 0.72
            ? pal.light
            : pal.fuzz
          : lit < -0.28
            ? pal.dark
            : pal.fuzz;
      const puffG = g.createRadialGradient(tx, ty, 0.5, tx, ty, puffR);
      puffG.addColorStop(0, rgba(pCol, isDark ? 0.56 : 0.48));
      puffG.addColorStop(0.55, rgba(pCol, isDark ? 0.26 : 0.21));
      puffG.addColorStop(1, rgba(pCol, 0));
      g.fillStyle = puffG;
      g.beginPath();
      g.arc(tx, ty, puffR, 0, Math.PI * 2);
      g.fill();
    }

    // 3. 210 根长短交错、自然卷曲炸开的爆蓬马海毛绒羽（三层长度：浓密短绒 + 蓬松中绒 + 飘逸长绒！）
    g.lineCap = 'round';
    for (let i = 0; i < 210; i += 1) {
      const theta = (i / 210) * Math.PI * 2 + (rng() - 0.5) * 0.14;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const tier = i % 3; // 0: 短密绒, 1: 中蓬绒, 2: 超长飘逸马海毛
      const rStart = 0.55 + rng() * 0.36;
      const sx = cx + cosT * rx * rStart;
      const sy = cy + sinT * ry * rStart;

      const hairLen =
        tier === 2
          ? 17.0 + rng() * 11.5
          : tier === 1
            ? 11.0 + rng() * 8.5
            : 7.2 + rng() * 6.5;
      const curl = (rng() - 0.5) * (tier === 2 ? 1.45 : 0.95);
      const midAngle = theta + curl * 0.46;
      const endAngle = theta + curl;
      const mx = sx + Math.cos(midAngle) * (hairLen * 0.56);
      const my = sy + Math.sin(midAngle) * (hairLen * 0.56);
      const ex = sx + Math.cos(endAngle) * hairLen;
      const ey = sy + Math.sin(endAngle) * hairLen;

      const litFactor = -cosT * 0.45 - sinT * 0.65;
      const col =
        tier === 2
          ? litFactor > -0.2
            ? pal.light
            : pal.fuzz
          : litFactor > 0.1
            ? rng() < 0.78
              ? pal.light
              : pal.fuzz
            : litFactor < -0.28
              ? rng() < 0.6
                ? pal.dark
                : pal.mid
              : rng() < 0.55
                ? pal.fuzz
                : pal.mid;

      const baseA =
        tier === 2
          ? isDark
            ? 0.5
            : 0.44
          : tier === 1
            ? isDark
              ? 0.64
              : 0.56
            : isDark
              ? 0.7
              : 0.62;
      g.strokeStyle = rgba(col, baseA * (0.64 + rng() * 0.36));
      g.lineWidth = tier === 2 ? 0.95 + rng() * 0.85 : 1.15 + rng() * 1.2;
      g.beginPath();
      g.moveTo(sx, sy);
      g.quadraticCurveTo(mx, my, ex, ey);
      g.stroke();
    }

    // 4. 极度柔焦的 3D 饱满羊毛核心（丝滑溶入周边绒云，呈现鼓囊囊立体体积）
    const coreGrad = g.createRadialGradient(
      cx - rx * 0.32,
      cy - ry * 0.32,
      rx * 0.1,
      cx,
      cy,
      ry * 1.32,
    );
    coreGrad.addColorStop(0, rgba(pal.light, 0.94));
    coreGrad.addColorStop(0.4, rgba(pal.mid, 0.92));
    coreGrad.addColorStop(0.74, rgba(pal.dark, 0.84));
    coreGrad.addColorStop(0.92, rgba(pal.deep, 0.38));
    coreGrad.addColorStop(1, rgba(pal.deep, 0));

    g.fillStyle = coreGrad;
    g.beginPath();
    g.ellipse(cx, cy, rx * 1.22, ry * 1.22, 0, 0, Math.PI * 2);
    g.fill();

    // 5. 内部 18 团微亮柔绒毛团，营造“松软弹松过的羊绒球”凹凸肌理
    for (let i = 0; i < 18; i += 1) {
      const a = rng() * Math.PI * 2;
      const rr = Math.sqrt(rng()) * 0.82;
      const px = cx - rx * 0.12 + Math.cos(a) * rx * rr;
      const py = cy - ry * 0.12 + Math.sin(a) * ry * rr;
      const rCloud = 3.8 + rng() * 4.5;
      const cCol = rng() < 0.65 ? pal.light : pal.fuzz;
      const cg = g.createRadialGradient(px, py, 0.3, px, py, rCloud);
      cg.addColorStop(0, rgba(cCol, 0.44));
      cg.addColorStop(1, rgba(cCol, 0));
      g.fillStyle = cg;
      g.beginPath();
      g.arc(px, py, rCloud, 0, Math.PI * 2);
      g.fill();
    }

    // 6. 280 根细密微卷羊绒纤维覆盖全股节
    for (let i = 0; i < 280; i += 1) {
      const a = rng() * Math.PI * 2;
      const rr = Math.sqrt(rng()) * 1.16;
      const px = cx + Math.cos(a) * rx * rr;
      const py = cy + Math.sin(a) * ry * rr;
      const fibLen = 5.6 + rng() * 9.0;
      const fibAng = Math.PI * 0.46 + (rng() - 0.5) * 0.96;
      const dx = Math.cos(fibAng) * fibLen * 0.5;
      const dy = Math.sin(fibAng) * fibLen * 0.5;
      const bend = (rng() - 0.5) * 4.2;

      const normY = (py - cy) / ry;
      const normX = (px - cx) / rx;
      const lightSide = -normX * 0.45 - normY * 0.55;

      let col: [number, number, number];
      let al: number;
      if (rng() < 0.48) {
        col = lightSide > -0.18 ? pal.light : pal.fuzz;
        al = 0.5 + rng() * 0.36;
      } else if (rng() < 0.76) {
        col = pal.mid;
        al = 0.4 + rng() * 0.3;
      } else {
        col = lightSide < 0.25 ? pal.dark : pal.groove;
        al = 0.3 + rng() * 0.28;
      }

      const falloff = Math.max(0.15, 1 - Math.max(0, rr - 0.85) * 1.6);
      g.strokeStyle = rgba(col, al * falloff);
      g.lineWidth = 0.95 + rng() * 1.1;
      g.beginPath();
      g.moveTo(px - dx, py - dy);
      g.quadraticCurveTo(px + bend, py - bend * 0.55, px + dx, py + dy);
      g.stroke();
    }

    // 7. 核心内侧柔和螺旋股缝阴影（保持立体三股拧绞层次，绝不切伤外围毛绒！）
    g.save();
    g.beginPath();
    g.ellipse(cx, cy, rx * 1.0, ry * 1.0, 0, 0, Math.PI * 2);
    g.clip();
    const grooveGrad = g.createLinearGradient(cx + rx * 0.14, cy, cx + rx * 1.05, cy);
    grooveGrad.addColorStop(0, rgba(pal.groove, 0));
    grooveGrad.addColorStop(0.65, rgba(pal.groove, isDark ? 0.48 : 0.38));
    grooveGrad.addColorStop(1, rgba(pal.deep, isDark ? 0.66 : 0.52));
    g.fillStyle = grooveGrad;
    g.fillRect(cx, cy - ry * 1.1, rx * 1.2, ry * 2.2);
    g.restore();

    // 8. 顶面散落 46 根软糯卷曲逆光亮绒丝
    for (let i = 0; i < 46; i += 1) {
      const a = rng() * Math.PI * 2;
      const rr = Math.sqrt(rng()) * 1.05;
      const px = cx - rx * 0.14 + Math.cos(a) * rx * rr * 0.92;
      const py = cy - ry * 0.14 + Math.sin(a) * ry * rr * 0.92;
      const ang = (rng() - 0.5) * Math.PI * 2;
      const len = 3.8 + rng() * 5.6;
      const bend = (rng() - 0.5) * 2.8;
      g.strokeStyle = rgba(pal.light, 0.62 + rng() * 0.3);
      g.lineWidth = 0.95;
      g.beginPath();
      g.moveTo(px, py);
      g.quadraticCurveTo(
        px + Math.cos(ang) * len * 0.5 + bend,
        py + Math.sin(ang) * len * 0.5 - bend,
        px + Math.cos(ang) * len,
        py + Math.sin(ang) * len,
      );
      g.stroke();
    }

    variants.push(off);
  }

  if (plyStampCache.size > 48) {
    const first = plyStampCache.keys().next().value;
    if (first) plyStampCache.delete(first);
  }
  plyStampCache.set(key, variants);
  return variants;
}

function makeOrganicBlobTest(rx: number, ry: number, rng: () => number) {
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;
  const a1 = 0.14 + rng() * 0.12;
  const a2 = 0.1 + rng() * 0.08;
  const a3 = 0.05 + rng() * 0.05;
  return (lx: number, ly: number): boolean => {
    const nx = lx / rx;
    const ny = ly / ry;
    const r = Math.hypot(nx, ny);
    const theta = Math.atan2(ny, nx);
    const limit =
      1 +
      a1 * Math.sin(2 * theta + p1) +
      a2 * Math.cos(3 * theta + p2) +
      a3 * Math.sin(5 * theta + p3);
    return r <= limit;
  };
}

function buildPatch3D(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  angle: number,
  spacing: number,
  waveStart: number,
  waveSpan: number,
  rng: () => number,
): WovenPatch3D {
  const isInside = makeOrganicBlobTest(rx, ry, rng);
  const warps: YarnWarp[] = [];
  const wefts: YarnWeft[] = [];

  const minUIdx = Math.floor((-rx * 1.25) / spacing);
  const maxUIdx = Math.ceil((rx * 1.25) / spacing);
  for (let idx = minUIdx; idx <= maxUIdx; idx += 1) {
    const u = idx * spacing;
    let bestA = 0;
    let bestB = 0;
    let curA: number | null = null;
    for (let v = -ry * 1.3; v <= ry * 1.3; v += 2.0) {
      if (isInside(u, v)) {
        if (curA === null) curA = v;
      } else if (curA !== null) {
        if (v - curA > bestB - bestA) {
          bestA = curA;
          bestB = v;
        }
        curA = null;
      }
    }
    if (curA !== null && ry * 1.3 - curA > bestB - bestA) {
      bestA = curA;
      bestB = ry * 1.3;
    }
    if (bestB - bestA < spacing * 1.15) continue;
    const tail0 = 3.5 + rng() * 6.5;
    const tail1 = 3.5 + rng() * 6.5;
    warps.push({
      idx,
      u,
      v0: bestA - tail0,
      v1: bestB + tail1,
      stagger: 0,
      bowAmp: (rng() - 0.5) * 1.2,
      fuzzSeed: Math.floor(rng() * 100000),
    });
  }

  const minVIdx = Math.floor((-ry * 1.25) / spacing);
  const maxVIdx = Math.ceil((ry * 1.25) / spacing);
  for (let idx = minVIdx; idx <= maxVIdx; idx += 1) {
    const v = idx * spacing;
    let bestA = 0;
    let bestB = 0;
    let curA: number | null = null;
    for (let u = -rx * 1.3; u <= rx * 1.3; u += 2.0) {
      if (isInside(u, v)) {
        if (curA === null) curA = u;
      } else if (curA !== null) {
        if (u - curA > bestB - bestA) {
          bestA = curA;
          bestB = u;
        }
        curA = null;
      }
    }
    if (curA !== null && rx * 1.3 - curA > bestB - bestA) {
      bestA = curA;
      bestB = rx * 1.3;
    }
    if (bestB - bestA < spacing * 1.15) continue;
    const tail0 = 4.0 + rng() * 6.5;
    const tail1 = 4.0 + rng() * 6.5;
    wefts.push({
      idx,
      v,
      u0: bestA - tail0,
      u1: bestB + tail1,
      stagger: 0,
      bowAmp: (rng() - 0.5) * 1.1,
      fuzzSeed: Math.floor(rng() * 100000),
    });
  }

  warps.forEach((w, i) => {
    w.stagger = (i / Math.max(1, warps.length - 1)) * 0.22;
  });
  wefts.forEach((wf, i) => {
    wf.stagger = (i / Math.max(1, wefts.length - 1)) * 0.44;
  });

  // 为每块孤立斑纹预生成 6 朵有机软云绒底晕，增强蓬松棉花糖体积，并同步响应风压挤压与果冻回弹
  const puffs: PatchCloudPuff[] = [];
  for (let i = 0; i < 6; i += 1) {
    const th = (i / 6) * Math.PI * 2 + (rng() - 0.5) * 0.55;
    const rr = i === 0 ? 0.08 : 0.28 + rng() * 0.44;
    puffs.push({
      u: Math.cos(th) * rx * rr,
      v: Math.sin(th) * ry * rr,
      r: (rx + ry) * (i === 0 ? 0.34 : 0.22 + rng() * 0.14),
      bright: i % 2 === 0,
    });
  }

  const refWarp = warps[0];
  return {
    cx,
    cy,
    angle,
    cosA: Math.cos(angle),
    sinA: Math.sin(angle),
    spacing,
    waveStart,
    waveSpan,
    warps,
    wefts,
    puffs,
    uPhaseRef: refWarp ? refWarp.u : 0,
    warpIdxRef: refWarp ? refWarp.idx : 0,
  };
}

/**
 * 构建 5 块彼此孤立、像自然毛绒斑纹般环抱卡片的不规则手工编织斑块：
 * - 17.5px 黄金透空织距 × 8px 毛茸茸 3D 粗羊毛线（加蓬松毛边 ~12.5px），留出清晰透底窗格；
 * - 左上角 3D 毛绒头像处 0.0 率先穿织，波前顺次扩散，中间留白护读。
 */
function buildCardPatches3D(w: number, h: number, seed: string): WovenPatch3D[] {
  const rng = createRng(hashString(seed || 'yarn-fluffy-3d'));
  const jitter = (amp: number) => (rng() - 0.5) * amp;

  const specs = [
    // 1. 左上角源头主斑纹（紧抱 3D 毛绒头像底托，21px 豪华透气间距容得下爆蓬雪尼尔绒团！）
    {
      cx: w * (0.095 + jitter(0.02)),
      cy: h * (0.095 + jitter(0.02)),
      rx: Math.max(58, w * (0.18 + rng() * 0.02)),
      ry: Math.max(48, h * (0.17 + rng() * 0.02)),
      angle: (-20 + jitter(14)) * (Math.PI / 180),
      spacing: 21.0,
    },
    // 2. 顶部偏中孤立自然斑纹（落在头像与右上「精选」徽章之间的干净天窗区）
    {
      cx: w * (0.43 + jitter(0.03)),
      cy: h * (0.02 + jitter(0.018)),
      rx: Math.max(50, w * (0.145 + rng() * 0.02)),
      ry: Math.max(34, h * (0.125 + rng() * 0.018)),
      angle: (15 + jitter(16)) * (Math.PI / 180),
      spacing: 20.0,
    },
    // 3. 左侧下缘孤立手工织斑（轻探卡片最左弧缘，不干扰正文行首）
    {
      cx: w * (-0.01 + jitter(0.012)),
      cy: h * (0.72 + jitter(0.04)),
      rx: Math.max(34, w * (0.096 + rng() * 0.015)),
      ry: Math.max(44, h * (0.16 + rng() * 0.02)),
      angle: (-12 + jitter(14)) * (Math.PI / 180),
      spacing: 19.8,
    },
    // 4. 右侧中缘孤立织斑（错落点缀右侧边缘，丰富天然斑纹不规则感）
    {
      cx: w * (1.0 + jitter(0.012)),
      cy: h * (0.46 + jitter(0.05)),
      rx: Math.max(38, w * (0.115 + rng() * 0.018)),
      ry: Math.max(46, h * (0.17 + rng() * 0.02)),
      angle: (22 + jitter(16)) * (Math.PI / 180),
      spacing: 20.0,
    },
    // 5. 右下角饱满呼应主斑纹（波前最后抵达，托起「使用 →」按钮完整展现爆蓬经纬编织）
    {
      cx: w * (0.875 + jitter(0.025)),
      cy: h * (0.935 + jitter(0.022)),
      rx: Math.max(66, w * (0.205 + rng() * 0.022)),
      ry: Math.max(54, h * (0.195 + rng() * 0.022)),
      angle: (-24 + jitter(16)) * (Math.PI / 180),
      spacing: 21.0,
    },
  ];

  const maxDiag = Math.hypot(w, h) || 1;
  return specs.map((sp, i) => {
    const dist = Math.hypot(Math.max(0, sp.cx), Math.max(0, sp.cy)) / maxDiag;
    const waveStart = i === 0 ? 0 : Math.min(0.4, Math.max(0.11, dist * 0.46));
    const waveSpan = i === 0 ? 0.52 : 0.54;
    return buildPatch3D(
      sp.cx,
      sp.cy,
      sp.rx,
      sp.ry,
      sp.angle,
      sp.spacing,
      waveStart,
      waveSpan,
      rng,
    );
  });
}

function traceSmoothCurve(
  ctx: CanvasRenderingContext2D,
  pts: CurvePt[],
  ox = 0,
  oy = 0,
) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x + ox, pts[0].y + oy);
  if (pts.length === 2) {
    ctx.lineTo(pts[1].x + ox, pts[1].y + oy);
    return;
  }
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = (pts[i].x + pts[i + 1].x) * 0.5;
    const my = (pts[i].y + pts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(pts[i].x + ox, pts[i].y + oy, mx + ox, my + oy);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x + ox, last.y + oy);
}

function splitCurveByZ(pts: CurvePt[], wantOver: boolean): CurvePt[][] {
  const runs: CurvePt[][] = [];
  let cur: CurvePt[] = [];
  const isTarget = (z: number) => (wantOver ? z >= 0 : z < 0);

  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    const ok = isTarget(p.z);

    if (i > 0) {
      const prev = pts[i - 1];
      const prevOk = isTarget(prev.z);
      if (ok !== prevOk) {
        const denom = p.z - prev.z;
        const t = Math.abs(denom) > 1e-5 ? -prev.z / denom : 0.5;
        const crossPt: CurvePt = {
          x: prev.x + (p.x - prev.x) * t,
          y: prev.y + (p.y - prev.y) * t,
          z: 0,
          s: prev.s + (p.s - prev.s) * t,
          alpha: prev.alpha + (p.alpha - prev.alpha) * t,
          wx: prev.wx + (p.wx - prev.wx) * t,
          wy: prev.wy + (p.wy - prev.wy) * t,
          vx: prev.vx + (p.vx - prev.vx) * t,
          vy: prev.vy + (p.vy - prev.vy) * t,
          sq: prev.sq + (p.sq - prev.sq) * t,
          sqAng: prev.sqAng,
        };
        if (prevOk) {
          cur.push(crossPt);
          if (cur.length >= 2) runs.push(cur);
          cur = [];
        } else {
          cur = [crossPt];
        }
      }
    }
    if (ok) cur.push(p);
  }

  if (cur.length >= 2) runs.push(cur);
  return runs;
}

/**
 * 每块孤立编织斑纹底层的动态软云绒雾衬垫（Cloud Puff Halo）：
 * 既让整体比普通毛线更蓬松绵软、自带云朵空气体积，又会跟随弹簧网格同步被风按扁与果冻回弹！
 */
function drawPatchCloudUnderlay(
  ctx: CanvasRenderingContext2D,
  patch: WovenPatch3D,
  field: CloudJellyField,
  pal: YarnPalette,
  alpha: number,
  isDark: boolean,
  sampleBuf: FieldSample,
) {
  if (alpha <= 0.02) return;
  ctx.save();
  for (let i = 0; i < patch.puffs.length; i += 1) {
    const pf = patch.puffs[i];
    const baseX = patch.cx + pf.u * patch.cosA - pf.v * patch.sinA;
    const baseY = patch.cy + pf.u * patch.sinA + pf.v * patch.cosA;
    field.sample(baseX, baseY, sampleBuf);

    const px = baseX + sampleBuf.dx * 1.08;
    const py = baseY + sampleBuf.dy * 1.08;
    const sq = sampleBuf.sq;
    const compAxis = 1 + sq * 0.52;
    const bulgeAxis = 1 - sq * 0.32 + Math.abs(sq) * 0.08;
    const puffR = pf.r * (1 + Math.max(0, sq) * 0.18);

    ctx.save();
    ctx.translate(px, py);
    if (Math.abs(sq) > 0.008) {
      ctx.rotate(sampleBuf.sqAng);
      ctx.scale(compAxis, bulgeAxis);
      ctx.rotate(-sampleBuf.sqAng);
    }

    const col = pf.bright ? pal.light : pal.fuzz;
    const peakA = (pf.bright ? (isDark ? 0.22 : 0.24) : (isDark ? 0.2 : 0.19)) * alpha;
    const g = ctx.createRadialGradient(0, 0, puffR * 0.12, 0, 0, puffR);
    g.addColorStop(0, rgba(col, peakA));
    g.addColorStop(0.55, rgba(pal.fuzz, peakA * 0.48));
    g.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, puffR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/**
 * 连续平滑 3D 毛茸茸羊毛线渲染器（叠加云朵风压挤压与体积守恒果冻回弹）：
 * 1) 一次 stroke 画连续 3D 离地柔影（随风压下沉贴紧卡面，回弹鼓起时影距舒展）
 * 2) 三层厚云朵空气感绒雾外晕（随 sq 动态收缩/膨大）
 * 3) 沿平滑弯曲曲线紧密串联「96×96 爆蓬雪尼尔羊绒股节印章」并施加沿风压轴体积守恒各向异性果冻挤压拉伸
 * 4) 外围丰盈长卷马海毛飞毛与线尾绒花随风顺向弯折倒伏并弹性甩尾回摆！
 */
function drawFluffyStampedYarnRun(
  ctx: CanvasRenderingContext2D,
  pts: CurvePt[],
  yarnDia: number,
  pal: YarnPalette,
  stamps: HTMLCanvasElement[],
  fuzzSeed: number,
  alpha: number,
  castShadow: boolean,
  isDark: boolean,
) {
  if (pts.length < 2 || alpha <= 0.015) return;

  let zSum = 0;
  let sqSum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    zSum += pts[i].z;
    sqSum += pts[i].sq;
  }
  const zAvg = zSum / pts.length;
  const sqAvg = sqSum / pts.length;
  const lift = Math.max(0, zAvg + sqAvg * 0.9);
  const scale = 1 + Math.max(-0.08, Math.min(0.24, zAvg * 0.055 + sqAvg * 0.14));
  const dia = yarnDia * scale;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. 连续平滑的 3D 离地柔和投影（被风按压时影距缩短贴合卡面，回弹鼓胀时柔和抬升）
  if (castShadow) {
    const shOffX = Math.max(0.4, 1.0 + lift * 1.9);
    const shOffY = Math.max(0.7, 1.7 + lift * 2.5);
    ctx.strokeStyle = `rgba(6, 10, 22, ${((isDark ? 0.48 : 0.24) * alpha).toFixed(3)})`;
    ctx.lineWidth = dia * (1.04 + lift * 0.08);
    traceSmoothCurve(ctx, pts, shOffX, shOffY);
    ctx.stroke();
  }

  // 2. 三层厚云朵空气感羊绒外晕（逆光爆蓬绒雾，随风压云朵压缩/回弹膨大呼吸！）
  const haloBoost = Math.max(0.78, 1 + sqAvg * 0.36);
  ctx.strokeStyle = rgba(pal.light, (isDark ? 0.23 : 0.21) * alpha);
  ctx.lineWidth = (dia + 16.5) * haloBoost;
  traceSmoothCurve(ctx, pts, 0, 0);
  ctx.stroke();

  ctx.strokeStyle = rgba(pal.fuzz, (isDark ? 0.4 : 0.34) * alpha);
  ctx.lineWidth = (dia + 10.4) * haloBoost;
  traceSmoothCurve(ctx, pts, 0, 0);
  ctx.stroke();

  // 3. 沿平滑弯曲曲线紧密串联「96×96 爆蓬雪尼尔羊绒股节印章」+ 果冻各向异性云朵挤压拉伸：
  // 印章画幅 localDia * 2.98（更蓬松软糯），被风压时沿受压轴压扁、垂直轴肥嘟嘟鼓胀，回弹时过冲膨起！
  const plyStep = dia * 0.45;
  let nextPlyS = pts[0].s + 0.4;
  let plyCount = Math.floor(pts[0].s / plyStep);

  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const segLen = b.s - a.s;
    if (segLen < 0.05) continue;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);

    while (nextPlyS <= b.s) {
      const f = clamp01((nextPlyS - a.s) / segLen);
      const px = a.x + (b.x - a.x) * f;
      const py = a.y + (b.y - a.y) * f;
      const pz = a.z + (b.z - a.z) * f;
      const psq = a.sq + (b.sq - a.sq) * f;
      const pwx = a.wx + (b.wx - a.wx) * f;
      const pwy = a.wy + (b.wy - a.wy) * f;
      const pvx = a.vx + (b.vx - a.vx) * f;
      const pvy = a.vy + (b.vy - a.vy) * f;
      const pAng = a.sqAng;

      const localDia =
        yarnDia * (1 + Math.max(-0.08, Math.min(0.24, pz * 0.058 + psq * 0.12)));
      const stampDraw = localDia * 2.98;
      const stamp = stamps[((plyCount % stamps.length) + stamps.length) % stamps.length];

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(px, py);

      // 沿风压轴体积守恒的果冻挤压拉伸（Squash & Stretch）：
      // psq < 0 被风按扁（受压轴缩至 ~0.70、垂直轴鼓胖至 ~1.22）；psq > 0 回弹过冲（受压轴弹长 ~1.24、微收腰）
      const velStretch = Math.min(0.14, Math.hypot(pvx, pvy) * 0.00045);
      const hasJelly = Math.abs(psq) > 0.006 || velStretch > 0.015;
      if (hasJelly) {
        const compAxis = Math.max(0.68, Math.min(1.32, 1 + psq * 0.56 + velStretch * 0.5));
        const bulgeAxis = Math.max(
          0.78,
          Math.min(1.34, 1 - psq * 0.36 + Math.abs(psq) * 0.08),
        );
        ctx.rotate(pAng);
        ctx.scale(compAxis, bulgeAxis);
        ctx.rotate(-pAng);
      }

      // 绒球随风侧倾的细腻回摆角
      const windLean = Math.max(-0.34, Math.min(0.34, (pwx * 0.018 + pwy * 0.012)));
      ctx.rotate(ang + 0.64 + windLean);
      ctx.drawImage(
        stamp,
        -stampDraw * 0.5,
        -stampDraw * 0.5,
        stampDraw,
        stampDraw,
      );
      ctx.restore();

      nextPlyS += plyStep;
      plyCount += 1;
    }
  }

  // 4. 外围超丰盈长卷马海毛飞毛：叠加风吹顺向弯折倒伏 + 弹性甩尾回摆！
  const rng = createRng(fuzzSeed + Math.round(pts[0].s * 13));
  ctx.lineWidth = 0.96;
  let nextWispS = pts[0].s + 0.9;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const segLen = b.s - a.s;
    if (segLen < 0.05) continue;
    const tx = (b.x - a.x) / segLen;
    const ty = (b.y - a.y) / segLen;
    const nx = -ty;
    const ny = tx;

    while (nextWispS <= b.s) {
      const f = clamp01((nextWispS - a.s) / segLen);
      const px = a.x + (b.x - a.x) * f;
      const py = a.y + (b.y - a.y) * f;
      const pwx = a.wx + (b.wx - a.wx) * f;
      const pwy = a.wy + (b.wy - a.wy) * f;
      const pvx = a.vx + (b.vx - a.vx) * f;
      const pvy = a.vy + (b.vy - a.vy) * f;
      const psq = a.sq + (b.sq - a.sq) * f;

      // 飞毛受风吹弯折矢量（风压位移 + 瞬时风速滞后甩尾）
      const bendX = pwx * 0.44 + pvx * 0.022;
      const bendY = pwy * 0.44 + pvy * 0.022;
      // 被风按压时绒毛微微贴伏，回弹过冲时猛然蓬起炸开！
      const fluffStretch = Math.max(0.76, Math.min(1.28, 1 + psq * 0.36));

      for (const side of [-1, 1]) {
        if (rng() < 0.93) {
          const sx = px + nx * side * (dia * 0.28);
          const sy = py + ny * side * (dia * 0.28);
          const outLen = (4.8 + rng() * 6.4) * fluffStretch;
          const curlAlong = (rng() - 0.35) * 7.2;
          const cx1 =
            sx +
            nx * side * (outLen * 0.76) +
            tx * (curlAlong * 0.3) +
            bendX * 0.45;
          const cy1 =
            sy +
            ny * side * (outLen * 0.76) +
            ty * (curlAlong * 0.3) +
            bendY * 0.45;
          const ex = sx + nx * side * outLen + tx * curlAlong + bendX;
          const ey = sy + ny * side * outLen + ty * curlAlong + bendY;

          const brightWisp = side < 0 ? rng() < 0.75 : rng() < 0.48;
          ctx.strokeStyle = rgba(
            brightWisp ? pal.light : pal.fuzz,
            (brightWisp ? (isDark ? 0.74 : 0.64) : (isDark ? 0.64 : 0.54)) *
              alpha,
          );
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.quadraticCurveTo(cx1, cy1, ex, ey);
          ctx.stroke();
        }
      }
      nextWispS += 1.32 + rng() * 0.52;
    }
  }

  // 线尾自然炸开的小绒花（同样随风弯折摇曳并果冻回弹！）
  const endpoints: Array<{ pt: CurvePt; dirX: number; dirY: number }> = [
    {
      pt: pts[0],
      dirX: pts[0].x - pts[1].x,
      dirY: pts[0].y - pts[1].y,
    },
    {
      pt: pts[pts.length - 1],
      dirX: pts[pts.length - 1].x - pts[pts.length - 2].x,
      dirY: pts[pts.length - 1].y - pts[pts.length - 2].y,
    },
  ];
  for (const ep of endpoints) {
    const baseA = Math.atan2(ep.dirY, ep.dirX);
    const eBendX = ep.pt.wx * 0.48 + ep.pt.vx * 0.025;
    const eBendY = ep.pt.wy * 0.48 + ep.pt.vy * 0.025;
    for (let k = 0; k < 7; k += 1) {
      const ang = baseA + (rng() - 0.5) * 1.9;
      const len = (4.0 + rng() * 4.8) * Math.max(0.8, 1 + ep.pt.sq * 0.3);
      const cAng = ang + (rng() - 0.5) * 0.8;
      ctx.strokeStyle = rgba(
        k % 2 === 0 ? pal.light : pal.fuzz,
        (isDark ? 0.66 : 0.56) * alpha,
      );
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(ep.pt.x, ep.pt.y);
      ctx.quadraticCurveTo(
        ep.pt.x + Math.cos(ang) * len * 0.55 + eBendX * 0.45,
        ep.pt.y + Math.sin(ang) * len * 0.55 + eBendY * 0.45,
        ep.pt.x + Math.cos(cAng) * len + eBendX,
        ep.pt.y + Math.sin(cAng) * len + eBendY,
      );
      ctx.stroke();
    }
  }

  ctx.restore();
}

export const TemplateYarnWeave = memo(function TemplateYarnWeave({
  active,
  seed,
  primaryHex,
  softHex,
  lightHex,
  pointerRef,
  avatarJellyRef,
}: TemplateYarnWeaveProps) {
  const [mounted, setMounted] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  const progressRef = useRef(0);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const fieldRef = useRef<CloudJellyField | null>(null);
  const patchesRef = useRef<{
    w: number;
    h: number;
    patches: WovenPatch3D[];
  } | null>(null);

  activeRef.current = active;

  useEffect(() => {
    if (active) {
      setMounted(true);
    }
    // 激活态变化时直接唤醒现有循环，无需销毁重建弹簧网格与事件监听
    wakeLoopRef.current?.();
  }, [active]);

  useEffect(() => {
    if (!mounted) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const ensureGeometry = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(120, Math.round(rect.width));
      const h = Math.max(120, Math.round(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (!fieldRef.current) {
        fieldRef.current = new CloudJellyField(w, h);
      } else if (
        Math.abs(fieldRef.current.w - w) > 8 ||
        Math.abs(fieldRef.current.h - h) > 8
      ) {
        fieldRef.current.resize(w, h);
      }

      if (
        !patchesRef.current ||
        Math.abs(patchesRef.current.w - w) > 8 ||
        Math.abs(patchesRef.current.h - h) > 8
      ) {
        patchesRef.current = {
          w,
          h,
          patches: buildCardPatches3D(w, h, seed),
        };
      }
      return {
        w,
        h,
        patches: patchesRef.current.patches,
        field: fieldRef.current,
      };
    };

    const primaryRgb = hexToRgb(primaryHex);
    const softRgb = hexToRgb(softHex);
    const lightRgb = hexToRgb(lightHex);
    const whiteRgb: [number, number, number] = [255, 255, 255];
    const creamRgb: [number, number, number] = [255, 250, 242];
    const sampleBuf: FieldSample = {
      dx: 0,
      dy: 0,
      vx: 0,
      vy: 0,
      sq: 0,
      sqAng: 0,
    };

    const resetAvatarJelly = () => {
      const el = avatarJellyRef?.current;
      if (el && el.style.transform) {
        el.style.transform = '';
      }
    };

    const syncAvatarJelly = (field: CloudJellyField, p: number) => {
      const el = avatarJellyRef?.current;
      if (!el) return;
      if (p <= 0.04 || field.activeEnergy <= 0) {
        if (el.style.transform) el.style.transform = '';
        return;
      }
      // 采样左上角 3D 毛绒头像底托中心（约 49, 49）的云朵风压与果冻回弹
      field.sample(49, 49, sampleBuf);
      const dampWeight = clamp01(p * 1.6);
      const tx = Math.max(-6, Math.min(6, sampleBuf.dx * 0.28 * dampWeight));
      const ty = Math.max(-6, Math.min(6, sampleBuf.dy * 0.28 * dampWeight));
      const sq = sampleBuf.sq * 0.34 * dampWeight;
      const sx = 1 + sq * 0.56;
      const sy = 1 - sq * 0.42;
      const rot = Math.max(
        -5.5,
        Math.min(5.5, (sampleBuf.dx * 0.22 - sampleBuf.dy * 0.08) * dampWeight),
      );
      if (
        Math.abs(tx) < 0.06 &&
        Math.abs(ty) < 0.06 &&
        Math.abs(sq) < 0.004 &&
        Math.abs(rot) < 0.06
      ) {
        if (el.style.transform) el.style.transform = '';
        return;
      }
      el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
    };

    const render = (p: number) => {
      const { w, h, patches, field } = ensureGeometry();
      ctx.clearRect(0, 0, w, h);
      if (p <= 0.002) {
        resetAvatarJelly();
        return;
      }

      const isDark = document.documentElement.classList.contains('dark');

      // 1) 经线（Warp）：同源浓郁深饱和毛绒主色羊毛线
      const warpPal: YarnPalette = {
        deep: darkenSaturated(primaryRgb, 0.36),
        dark: darkenSaturated(primaryRgb, isDark ? 0.62 : 0.66),
        mid: isDark ? mixRgb(primaryRgb, whiteRgb, 0.1) : primaryRgb,
        light: mixRgb(softRgb, whiteRgb, isDark ? 0.56 : 0.5),
        fuzz: mixRgb(softRgb, whiteRgb, 0.36),
        groove: darkenSaturated(primaryRgb, 0.32),
      };

      // 2) 纬线上绕正面（Weft Over）：同源高明度奶油浅色毛绒羊毛线（与深色经线一深一浅清晰锁扣！）
      const weftOverPal: YarnPalette = {
        deep: mixRgb(primaryRgb, softRgb, 0.48),
        dark: mixRgb(softRgb, creamRgb, 0.16),
        mid: mixRgb(lightRgb, creamRgb, isDark ? 0.54 : 0.44),
        light: mixRgb(lightRgb, whiteRgb, 0.92),
        fuzz: mixRgb(lightRgb, creamRgb, 0.66),
        groove: darkenSaturated(primaryRgb, 0.54),
      };

      // 3) 纬线下穿背面（Weft Under）：受经线遮光略压深的同源奶油毛绒羊毛线
      const weftUnderPal: YarnPalette = {
        deep: darkenSaturated(primaryRgb, 0.38),
        dark: darkenSaturated(softRgb, 0.68),
        mid: mixRgb(softRgb, creamRgb, isDark ? 0.32 : 0.24),
        light: mixRgb(lightRgb, creamRgb, 0.58),
        fuzz: mixRgb(softRgb, creamRgb, 0.36),
        groove: darkenSaturated(primaryRgb, 0.4),
      };

      const warpStamps = getFluffyPlyStamps(warpPal, isDark);
      const weftOverStamps = getFluffyPlyStamps(weftOverPal, isDark);
      const weftUnderStamps = getFluffyPlyStamps(weftUnderPal, isDark);

      // 粗雪尼尔爆蓬绳径 8.5px（印章外延至 ~25.3px 超蓬松云朵绒毛层），搭配 21px 织距兼得爆蓬与透空交织！
      const yarnDia = 8.5;
      const globalFade = clamp01(p * 3.4);

      for (let pi = 0; pi < patches.length; pi += 1) {
        const patch = patches[pi];
        const rawLocal = (p - patch.waveStart) / patch.waveSpan;
        if (rawLocal <= 0) continue;
        const lp = clamp01(rawLocal);
        const patchAlpha = globalFade * clamp01(lp * 3.2);

        // 【Layer 0】斑纹底层动态软云绒雾衬垫（更蓬松绵软，同步响应风压挤压与果冻 Q 弹！）
        drawPatchCloudUnderlay(
          ctx,
          patch,
          field,
          weftOverPal,
          patchAlpha * easeOutCubic(lp),
          isDark,
          sampleBuf,
        );

        const toWorld = (u: number, v: number) => ({
          x: patch.cx + u * patch.cosA - v * patch.sinA,
          y: patch.cy + u * patch.sinA + v * patch.cosA,
        });

        const weftStates = patch.wefts.map((wf) => {
          const rawW = (lp - 0.19 - wf.stagger * 0.74) / 0.56;
          const prog = easeOutCubic(rawW);
          const uHead = wf.u0 + (wf.u1 - wf.u0) * prog;
          const activeLoop = prog < 0.86 ? 1.0 : clamp01((1 - prog) / 0.14);
          return { wf, prog, uHead, activeLoop };
        });

        const weftData: Array<{
          wf: YarnWeft;
          underRuns: CurvePt[][];
          overRuns: CurvePt[][];
        }> = [];

        for (let fi = 0; fi < weftStates.length; fi += 1) {
          const { wf, prog, uHead, activeLoop } = weftStates[fi];
          if (prog <= 0.015) continue;

          const totalLen = Math.max(1, uHead - wf.u0);
          const stepPx = 2.4;
          const steps = Math.max(6, Math.ceil(totalLen / stepPx));
          const pts: CurvePt[] = [];
          let arcS = 0;
          let prevX = 0;
          let prevY = 0;

          const parity = Math.abs(wf.idx + patch.warpIdxRef) % 2 === 0 ? 1 : -1;

          for (let k = 0; k <= steps; k += 1) {
            const frac = k / steps;
            const u = wf.u0 + totalLen * frac;
            const distFromHead = uHead - u;

            const waveAngle = ((u - patch.uPhaseRef) / patch.spacing) * Math.PI;
            const zBase = parity * Math.cos(waveAngle);
            const dzDu = -parity * Math.sin(waveAngle);

            const headEnv = Math.exp(
              -(distFromHead * distFromHead) / (18 * 18),
            );
            const zLive = zBase * (1 + 2.35 * headEnv * activeLoop);

            // 动静分离平滑穿针轨迹：前端高拱大圆弧绕过 + 俯冲插入，后端弹性拉紧平顺清晰
            const settledWaveV = -zBase * 1.05;
            const liveBypassArcV =
              (-zBase * 6.8 - dzDu * 2.4) * headEnv * activeLoop;
            const naturalBow = Math.sin(frac * Math.PI) * wf.bowAmp;
            const vCur = wf.v + naturalBow + settledWaveV + liveBypassArcV;

            const wp = toWorld(u, vCur);
            field.sample(wp.x, wp.y, sampleBuf);
            const fx = wp.x + sampleBuf.dx;
            const fy = wp.y + sampleBuf.dy;

            if (k > 0) arcS += Math.hypot(fx - prevX, fy - prevY);
            prevX = fx;
            prevY = fy;

            pts.push({
              x: fx,
              y: fy,
              z: zLive + sampleBuf.sq * 0.55,
              s: arcS,
              alpha: 1,
              wx: sampleBuf.dx,
              wy: sampleBuf.dy,
              vx: sampleBuf.vx,
              vy: sampleBuf.vy,
              sq: sampleBuf.sq,
              sqAng: sampleBuf.sqAng,
            });
          }

          weftData.push({
            wf,
            underRuns: splitCurveByZ(pts, false),
            overRuns: splitCurveByZ(pts, true),
          });
        }

        // ==================== Z-Sorted 3D 毛绒编织三层绘制 ====================

        // 【Layer 1】钻入经线底下的毛绒纬线段（Weft Under）
        for (let i = 0; i < weftData.length; i += 1) {
          const item = weftData[i];
          for (let r = 0; r < item.underRuns.length; r += 1) {
            drawFluffyStampedYarnRun(
              ctx,
              item.underRuns[r],
              yarnDia * 0.94,
              weftUnderPal,
              weftUnderStamps,
              item.wf.fuzzSeed + r * 31,
              patchAlpha * (isDark ? 0.94 : 0.92),
              false,
              isDark,
            );
          }
        }

        // 【Layer 2】浓郁深主色 3D 毛绒经线（完整遮盖 Under 纬线 + 穿过瞬间微颤 + 同步风压弯曲！）
        for (let wi = 0; wi < patch.warps.length; wi += 1) {
          const wa = patch.warps[wi];
          const wProg = easeOutCubic((lp - wa.stagger * 0.65) / 0.35);
          if (wProg <= 0.015) continue;

          const vEnd = wa.v0 + (wa.v1 - wa.v0) * wProg;
          const totalLen = Math.max(1, vEnd - wa.v0);
          const steps = Math.max(6, Math.ceil(totalLen / 2.8));
          const pts: CurvePt[] = [];
          let arcS = 0;
          let prevX = 0;
          let prevY = 0;

          for (let k = 0; k <= steps; k += 1) {
            const frac = k / steps;
            const v = wa.v0 + totalLen * frac;

            let poke = 0;
            for (let fi = 0; fi < weftStates.length; fi += 1) {
              const st = weftStates[fi];
              if (st.prog <= 0.02 || st.activeLoop <= 0.02) continue;
              const parity = Math.abs(st.wf.idx + wa.idx) % 2 === 0 ? 1 : -1;
              if (parity < 0) {
                const du = Math.abs(st.uHead - wa.u);
                const dv = Math.abs(v - st.wf.v);
                if (du < 14 && dv < 15) {
                  poke +=
                    Math.exp(-(du * du) / 48) *
                    Math.exp(-(dv * dv) / 62) *
                    st.activeLoop *
                    1.45;
                }
              }
            }

            const uCur =
              wa.u + Math.sin(frac * Math.PI) * wa.bowAmp + poke * 0.9;
            const wp = toWorld(uCur, v - poke * 0.7);
            field.sample(wp.x, wp.y, sampleBuf);
            const fx = wp.x + sampleBuf.dx;
            const fy = wp.y + sampleBuf.dy;

            if (k > 0) arcS += Math.hypot(fx - prevX, fy - prevY);
            prevX = fx;
            prevY = fy;

            pts.push({
              x: fx,
              y: fy,
              z: 0.25 + poke * 0.8 + sampleBuf.sq * 0.48,
              s: arcS,
              alpha: 1,
              wx: sampleBuf.dx,
              wy: sampleBuf.dy,
              vx: sampleBuf.vx,
              vy: sampleBuf.vy,
              sq: sampleBuf.sq,
              sqAng: sampleBuf.sqAng,
            });
          }

          drawFluffyStampedYarnRun(
            ctx,
            pts,
            yarnDia,
            warpPal,
            warpStamps,
            wa.fuzzSeed,
            patchAlpha * (isDark ? 0.97 : 0.95),
            true,
            isDark,
          );
        }

        // 【Layer 3】高拱绕过经线正面的奶油浅色 3D 毛绒纬线段（Weft Over）+ 离地投影！
        for (let i = 0; i < weftData.length; i += 1) {
          const item = weftData[i];
          for (let r = 0; r < item.overRuns.length; r += 1) {
            drawFluffyStampedYarnRun(
              ctx,
              item.overRuns[r],
              yarnDia * 1.02,
              weftOverPal,
              weftOverStamps,
              item.wf.fuzzSeed + 500 + r * 37,
              patchAlpha * (isDark ? 0.99 : 0.98),
              true,
              isDark,
            );
          }
        }
      }

      // 中央正文阅读安全区柔和羽化保护，确保标题、简介、徽章与节点数 100% 锐利清晰
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.translate(w * 0.48, h * 0.54);
      ctx.scale(w * 0.46, h * 0.31);
      const safeGrad = ctx.createRadialGradient(0, 0, 0.46, 0, 0, 1.0);
      safeGrad.addColorStop(0, 'rgba(0,0,0,0.95)');
      safeGrad.addColorStop(0.74, 'rgba(0,0,0,0.72)');
      safeGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = safeGrad;
      ctx.beginPath();
      ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      syncAvatarJelly(field, p);
    };

    if (reducedMotion) {
      progressRef.current = activeRef.current ? 1 : 0;
      render(progressRef.current);
      if (!activeRef.current) setMounted(false);
      return;
    }

    let raf = 0;
    let running = false;
    let last = performance.now();
    let lastSeq = -1;
    let lastPokeSeq = -1;
    let lastPtrX = Number.NaN;
    let lastPtrY = Number.NaN;
    const enterSpeed = 1 / 1.45;
    const leaveSpeed = 1 / 0.36;

    const consumePointerRef = () => {
      const pState = pointerRef?.current;
      if (!pState) return;
      const { field } = ensureGeometry();
      if (pState.seq !== lastSeq) {
        lastSeq = pState.seq;
        if (pState.inside) {
          field.applyWindStroke(pState.x, pState.y, pState.dx, pState.dy);
          lastPtrX = pState.x;
          lastPtrY = pState.y;
        }
      }
      if (pState.pokeSeq !== lastPokeSeq) {
        lastPokeSeq = pState.pokeSeq;
        if (pState.inside) {
          field.applyPoke(pState.x, pState.y, 1.15);
        }
      }
    };

    const tick = (now: number) => {
      raf = 0;
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;

      const { field } = ensureGeometry();
      consumePointerRef();

      const target = activeRef.current ? 1 : 0;
      if (activeRef.current) {
        progressRef.current = Math.min(1, progressRef.current + dt * enterSpeed);
      } else {
        progressRef.current = Math.max(0, progressRef.current - dt * leaveSpeed);
      }

      const fieldAlive = field.step(dt);
      render(progressRef.current);

      const progMoving = progressRef.current !== target;
      if (progMoving || (activeRef.current && fieldAlive)) {
        raf = window.requestAnimationFrame(tick);
      } else {
        running = false;
        if (!activeRef.current) {
          field.reset();
          resetAvatarJelly();
          setMounted(false);
        }
      }
    };

    const wakeLoop = () => {
      if (running) return;
      running = true;
      last = performance.now();
      raf = window.requestAnimationFrame(tick);
    };
    wakeLoopRef.current = wakeLoop;

    // 监听卡片容器上的原生指针风场事件（零 React 重渲染，60fps 丝滑响应）
    const hostEl = canvas.parentElement;
    const handlePointerMove = (e: PointerEvent) => {
      if (!activeRef.current || !hostEl) return;
      const rect = hostEl.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const dx = Number.isNaN(lastPtrX) ? 0 : x - lastPtrX;
      const dy = Number.isNaN(lastPtrY) ? 0 : y - lastPtrY;
      lastPtrX = x;
      lastPtrY = y;

      const { field } = ensureGeometry();
      field.applyWindStroke(x, y, dx, dy);
      if (pointerRef?.current) {
        lastSeq = pointerRef.current.seq;
      }
      wakeLoop();
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!hostEl) return;
      const rect = hostEl.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      lastPtrX = x;
      lastPtrY = y;
      const { field } = ensureGeometry();
      field.applyPoke(x, y, 1.2);
      if (pointerRef?.current) {
        lastPokeSeq = pointerRef.current.pokeSeq;
      }
      wakeLoop();
    };

    const handlePointerLeave = () => {
      // 离场时在最后停留位置吹拂一缕轻柔尾风，随后优雅收线
      if (!Number.isNaN(lastPtrX) && !Number.isNaN(lastPtrY)) {
        const { field } = ensureGeometry();
        field.applyPoke(lastPtrX, lastPtrY, 0.35);
      }
      lastPtrX = Number.NaN;
      lastPtrY = Number.NaN;
      wakeLoop();
    };

    hostEl?.addEventListener('pointermove', handlePointerMove, { passive: true });
    hostEl?.addEventListener('pointerdown', handlePointerDown, { passive: true });
    hostEl?.addEventListener('pointerleave', handlePointerLeave, { passive: true });

    // 首帧入场：立刻消费卡片传入的初始进入风势（若无则给左上源头云团一缕极轻的迎风呼吸）
    const { field } = ensureGeometry();
    if (pointerRef?.current?.inside) {
      consumePointerRef();
    } else if (activeRef.current) {
      field.applyPoke(46, 42, 0.42);
    }
    wakeLoop();

    return () => {
      wakeLoopRef.current = null;
      hostEl?.removeEventListener('pointermove', handlePointerMove);
      hostEl?.removeEventListener('pointerdown', handlePointerDown);
      hostEl?.removeEventListener('pointerleave', handlePointerLeave);
      if (raf) window.cancelAnimationFrame(raf);
      resetAvatarJelly();
    };
  }, [avatarJellyRef, lightHex, mounted, pointerRef, primaryHex, seed, softHex]);

  if (!mounted) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="template-yarn-weave"
      className="atpl-card__weave-canvas"
    />
  );
});

TemplateYarnWeave.displayName = 'TemplateYarnWeave';
