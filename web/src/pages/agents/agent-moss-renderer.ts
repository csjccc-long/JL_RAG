/**
 * 智能体卡片 Hover 专属：微距密集 3D 双色毛茸茸青苔渲染 + 顺风吹动延迟消散风场引擎
 *
 * 视觉结构（四层微距物理管线）：
 * 1. Layer 0 — 离屏预渲染 3D 起伏青苔丘陵基底（含顶左林间光照、深暗谷底 AO 与微绒肌理，零每帧重建成本）
 * 2. Layer 1 — 440+ 团高密度 3D 毛茸茸苔藓绒簇（深幽森林墨绿 × 日光嫩芽黄绿双色有机聚落，
 *              离线生成 36×36 蓬松星状微毛印章，实时随风向倾倒拉伸并呈现天鹅绒顺/逆毛反光波）
 * 3. Layer 2 — ~960 根分批提交的微距毛茸茸立毛纤维与亮嫩芽尖（根部锚定、尖端沿鼠标风向优雅弯腰倒伏）
 * 4. 2D 延迟平流风场（16×8 独立卡片网格）：
 *    - 鼠标滑过时严格向鼠标移动方向注入强劲风压，并带微弱顺风延迟扩散；
 *    - 风痕以较慢阻尼延迟回正（约 1.4~2.0s 缓缓舒展直立并逐渐消失），静息后自动休眠零 CPU 占用。
 */

type Rgb = [number, number, number];

export interface MossRevealBlob {
  x: number;
  y: number;
  r: number;
  weight: number;
}

interface MossTuft {
  x: number;
  y: number;
  /** 0 = 深幽森林绿（冷暗绿），1 = 日光嫩芽绿（暖亮黄绿） */
  variant: 0 | 1;
  stampIdx: number;
  size: number;
  height: number;
  baseRot: number;
  phase: number;
}

interface MossHair {
  x: number;
  y: number;
  len: number;
  /** 颜色桶索引：0-2 深森林绿暗/中/亮，3-5 日光嫩芽绿暗/中/亮 */
  bucket: number;
  leanX: number;
  leanY: number;
  curl: number;
  bendFactor: number;
  tipDot: boolean;
}

interface WindSample {
  bx: number;
  by: number;
  gust: number;
}

interface CardMossScene {
  w: number;
  h: number;
  seedKey: string;
  tufts: MossTuft[];
  hairs: MossHair[];
  wind: MossWindField;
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
  let s = seed || 1337;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

function rgba(rgb: Rgb, a: number): string {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a.toFixed(3)})`;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/* ============================================================================
   双色高区分度青苔色板：
   - A 组（深幽森林翡翠墨绿 — 冷调深邃）：作厚实绒毯谷底与阴面深丛
   - B 组（日光嫩芽柠檬黄绿 — 暖调明嫩）：作隆起 3D 绒丘顶与新生毛茸茸嫩芽
   ============================================================================ */

const DEEP_FOREST_PAL = {
  ao: [5, 24, 15] as Rgb,
  shadow: [10, 44, 27] as Rgb,
  mid: [18, 86, 51] as Rgb,
  rich: [29, 118, 69] as Rgb,
  light: [58, 158, 96] as Rgb,
  fuzz: [96, 188, 126] as Rgb,
};

const SUNLIT_LIME_PAL = {
  ao: [32, 62, 11] as Rgb,
  shadow: [62, 108, 16] as Rgb,
  mid: [112, 178, 26] as Rgb,
  rich: [148, 212, 36] as Rgb,
  light: [194, 242, 74] as Rgb,
  fuzz: [224, 252, 128] as Rgb,
};

// 顶层微距立绒 6 组批量绘制颜色桶（批量 stroke 兼得 1000 根绒丝细腻度与 60fps）
const HAIR_BUCKET_STYLES: ReadonlyArray<{ stroke: string; width: number }> = [
  { stroke: 'rgba(13, 62, 37, 0.90)', width: 1.35 }, // 0: 深森林阴绒
  { stroke: 'rgba(26, 108, 64, 0.92)', width: 1.15 }, // 1: 深森林主体立毛
  { stroke: 'rgba(66, 168, 104, 0.88)', width: 0.92 }, // 2: 深森林亮绒尖
  { stroke: 'rgba(92, 150, 20, 0.92)', width: 1.28 }, // 3: 嫩绿绒丛阴影丝
  { stroke: 'rgba(154, 216, 38, 0.94)', width: 1.08 }, // 4: 明亮嫩芽黄绿立毛
  { stroke: 'rgba(214, 248, 104, 0.92)', width: 0.86 }, // 5: 阳光毛茸茸嫩芽高光尖
];

/**
 * 高密交错微起伏光照场（Fine Interleaved Micro-Relief）：
 * 不再划分“东一块西一块”的大色块斑点，而是仅提供细腻的微距 3D 表面高低起伏与顶光呼吸，
 * 真正的双色配合由全区域高密相互交叉穿插的深森林绿 × 嫩芽黄绿绒簇与立毛纤维自然交织而成！
 */
function makeMicroRelief(seed: number) {
  const rng = createRng(seed);
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;
  return (nx: number, ny: number): number => {
    const a = Math.sin(nx * 19.0 + p1) * Math.cos(ny * 13.0 + p2);
    const b = Math.sin((nx * 27.0 - ny * 21.0) + p3) * 0.55;
    return clamp01(0.5 + (a + b) * 0.24);
  };
}

/* ============================================================================
   离线高精细 3D 毛茸茸青苔小绒簇印章（40×40 Fuzzy 3D Moss Tuft Stamps）
   - 分别生成 4 个深幽森林绿变体 + 4 个阳光嫩芽黄绿变体（全局静态共享缓存）
   - 每个印章融合：底部立体阴影 + 蓬松微绒球心 + 46 根星状炸开卷曲细绒须 + 迎光微芽亮粒
   ============================================================================ */

let cachedTuftStamps: { deep: HTMLCanvasElement[]; bright: HTMLCanvasElement[] } | null =
  null;

function buildTuftVariant(
  pal: typeof DEEP_FOREST_PAL,
  seed: number,
  isBright: boolean,
): HTMLCanvasElement {
  const size = 40;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const rCore = 8.4;

  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const g = off.getContext('2d');
  if (!g) return off;

  const rng = createRng(seed);

  // 1. 底部向右下偏置的立体环境光遮蔽暗影（赋予 3D 丘陵隆起厚度）
  const shGrad = g.createRadialGradient(
    cx + 2.2,
    cy + 2.8,
    rCore * 0.15,
    cx + 2.2,
    cy + 2.8,
    rCore * 1.65,
  );
  shGrad.addColorStop(0, rgba(pal.ao, isBright ? 0.56 : 0.72));
  shGrad.addColorStop(0.6, rgba(pal.ao, 0.24));
  shGrad.addColorStop(1, rgba(pal.ao, 0));
  g.fillStyle = shGrad;
  g.beginPath();
  g.arc(cx + 2.2, cy + 2.8, rCore * 1.65, 0, Math.PI * 2);
  g.fill();

  // 2. 外圈 16 团微绒柔云团（打碎几何圆形，呈现软糯天然绒苔边）
  for (let i = 0; i < 16; i += 1) {
    const th = (i / 16) * Math.PI * 2 + (rng() - 0.5) * 0.3;
    const dist = rCore * (0.58 + rng() * 0.42);
    const px = cx + Math.cos(th) * dist;
    const py = cy + Math.sin(th) * dist;
    const pr = 2.6 + rng() * 3.0;
    const lit = -Math.cos(th) * 0.5 - Math.sin(th) * 0.6;
    const c = lit > 0.08 ? pal.rich : lit < -0.25 ? pal.shadow : pal.mid;
    const pg = g.createRadialGradient(px, py, 0.3, px, py, pr);
    pg.addColorStop(0, rgba(c, 0.72));
    pg.addColorStop(1, rgba(c, 0));
    g.fillStyle = pg;
    g.beginPath();
    g.arc(px, py, pr, 0, Math.PI * 2);
    g.fill();
  }

  // 3. 54 根从绒心向外炸开、带微弯弧度的毛茸茸青苔细绒须（核心毛绒感来源！）
  g.lineCap = 'round';
  for (let i = 0; i < 54; i += 1) {
    const th = (i / 54) * Math.PI * 2 + (rng() - 0.5) * 0.22;
    const cosT = Math.cos(th);
    const sinT = Math.sin(th);
    const r0 = rCore * (0.28 + rng() * 0.42);
    const len = 4.5 + rng() * 6.8;
    const curl = (rng() - 0.5) * 0.85;
    const sx = cx + cosT * r0;
    const sy = cy + sinT * r0;
    const mx = sx + Math.cos(th + curl * 0.45) * (len * 0.55);
    const my = sy + Math.sin(th + curl * 0.45) * (len * 0.55);
    const ex = sx + Math.cos(th + curl) * len;
    const ey = sy + Math.sin(th + curl) * len;

    const lit = -cosT * 0.48 - sinT * 0.62;
    const col =
      lit > 0.16
        ? rng() < 0.55
          ? pal.fuzz
          : pal.light
        : lit < -0.28
          ? pal.shadow
          : rng() < 0.55
            ? pal.rich
            : pal.mid;

    g.strokeStyle = rgba(col, 0.62 + rng() * 0.34);
    g.lineWidth = 0.72 + rng() * 0.75;
    g.beginPath();
    g.moveTo(sx, sy);
    g.quadraticCurveTo(mx, my, ex, ey);
    g.stroke();
  }

  // 4. 3D 球面光照饱满绒心（左上受光高亮、右下浑厚深绿）
  const bodyGrad = g.createRadialGradient(
    cx - rCore * 0.34,
    cy - rCore * 0.34,
    rCore * 0.1,
    cx,
    cy,
    rCore * 1.15,
  );
  bodyGrad.addColorStop(0, rgba(pal.light, 0.96));
  bodyGrad.addColorStop(0.42, rgba(pal.rich, 0.94));
  bodyGrad.addColorStop(0.78, rgba(pal.mid, 0.88));
  bodyGrad.addColorStop(1, rgba(pal.shadow, 0));
  g.fillStyle = bodyGrad;
  g.beginPath();
  g.arc(cx, cy, rCore * 1.15, 0, Math.PI * 2);
  g.fill();

  // 5. 顶面 28 粒细密毛绒星状小芽尖（微距绒毯颗粒感与蓬松反光）
  for (let i = 0; i < 28; i += 1) {
    const a = rng() * Math.PI * 2;
    const rr = Math.sqrt(rng()) * rCore * 1.05;
    const px = cx - 1.0 + Math.cos(a) * rr;
    const py = cy - 1.2 + Math.sin(a) * rr;
    const lit = -(px - cx) * 0.08 - (py - cy) * 0.1;
    const col = lit > 0 ? pal.fuzz : pal.light;
    const rad = 0.65 + rng() * 0.95;
    g.fillStyle = rgba(col, 0.58 + rng() * 0.36);
    g.beginPath();
    g.arc(px, py, rad, 0, Math.PI * 2);
    g.fill();
  }

  return off;
}

function getMossTuftStamps() {
  if (cachedTuftStamps) return cachedTuftStamps;
  const deep: HTMLCanvasElement[] = [];
  const bright: HTMLCanvasElement[] = [];
  for (let i = 0; i < 4; i += 1) {
    deep.push(buildTuftVariant(DEEP_FOREST_PAL, 7101 + i * 97, false));
    bright.push(buildTuftVariant(SUNLIT_LIME_PAL, 9203 + i * 131, true));
  }
  cachedTuftStamps = { deep, bright };
  return cachedTuftStamps;
}

/* ============================================================================
   2D 延迟平流风场网格（16×8 = 128 格）
   - 鼠标移动时严格沿移动方向 (dirX, dirY) 注入风力；
   - 风激励 gust 缓慢衰减并顺风微幅平流扩散（产生自然“滞后推进”风浪）；
   - 青苔实际倒伏量 (bx, by) 带延迟平滑追随 + 缓慢粘滞舒展回正（~1.5~2.0s 渐渐消失）！
   ============================================================================ */

class MossWindField {
  readonly cols = 16;
  readonly rows = 8;
  readonly count = 128;
  w: number;
  h: number;

  // 瞬时持续风激励（带微平流扩散）
  gx: Float32Array;
  gy: Float32Array;
  // 平流暂存缓冲（零每帧 GC）
  private tmpGx: Float32Array;
  private tmpGy: Float32Array;
  // 青苔实际倒伏位移向量（带一阶滞后与缓慢舒展回正）
  bx: Float32Array;
  by: Float32Array;
  // 轻微绒毛弹性速度（让起风与回正更自然柔软，不死板）
  vx: Float32Array;
  vy: Float32Array;

  energy = 0;

  constructor(w: number, h: number) {
    this.w = Math.max(80, w);
    this.h = Math.max(60, h);
    this.gx = new Float32Array(this.count);
    this.gy = new Float32Array(this.count);
    this.tmpGx = new Float32Array(this.count);
    this.tmpGy = new Float32Array(this.count);
    this.bx = new Float32Array(this.count);
    this.by = new Float32Array(this.count);
    this.vx = new Float32Array(this.count);
    this.vy = new Float32Array(this.count);
  }

  resize(w: number, h: number) {
    this.w = Math.max(80, w);
    this.h = Math.max(60, h);
  }

  reset() {
    this.gx.fill(0);
    this.gy.fill(0);
    this.bx.fill(0);
    this.by.fill(0);
    this.vx.fill(0);
    this.vy.fill(0);
    this.energy = 0;
  }

  /**
   * 沿鼠标移动方向吹拂青苔：
   * @param mx 卡片内局部 X
   * @param my 卡片内局部 Y
   * @param vx 鼠标速度 X (px/s)
   * @param vy 鼠标速度 Y (px/s)
   */
  injectWind(mx: number, my: number, vx: number, vy: number) {
    const spd = Math.hypot(vx, vy);
    if (spd < 8) return;

    const dirX = vx / spd;
    const dirY = vy / spd;
    // 速度映射至充足且柔和的倒伏强度（慢滑柔拂、快划劲吹成浪）
    const strength = Math.min(1.65, 0.36 + Math.pow(Math.min(spd, 1800) / 720, 0.78) * 1.15);

    const sigma = 34;
    const inv2S2 = 1 / (2 * sigma * sigma);
    const maxR2 = 105 * 105;

    const cols = this.cols;
    const rows = this.rows;
    const stepX = this.w / (cols - 1);
    const stepY = this.h / (rows - 1);

    for (let r = 0; r < rows; r += 1) {
      const ny = r * stepY;
      const dy = ny - my;
      for (let c = 0; c < cols; c += 1) {
        const nx = c * stepX;
        const dx = nx - mx;
        const d2 = dx * dx + dy * dy;
        if (d2 > maxR2) continue;

        const idx = r * cols + c;
        const falloff = Math.exp(-d2 * inv2S2);
        // 轻微侧向展宽气流，令风道更自然蓬松，但主方向 92% 精准锁定鼠标移动方向
        const dist = Math.sqrt(d2) + 0.001;
        const sideSpread = 0.08 * (1 - falloff);
        const fx = (dirX + (dx / dist) * sideSpread) * strength * falloff;
        const fy = (dirY + (dy / dist) * sideSpread) * strength * falloff;

        // 叠合并软限幅，让连续经过同一区域的风向平滑过渡
        const ngX = this.gx[idx] * 0.72 + fx * 1.28;
        const ngY = this.gy[idx] * 0.72 + fy * 1.28;
        const mag = Math.hypot(ngX, ngY);
        if (mag > 1.85) {
          const s = 1.85 / mag;
          this.gx[idx] = ngX * s;
          this.gy[idx] = ngY * s;
        } else {
          this.gx[idx] = ngX;
          this.gy[idx] = ngY;
        }
      }
    }

    this.energy = Math.max(this.energy, 1.0);
  }

  /**
   * 推进风场平流衰减与青苔延迟倒伏/缓缓回正：
   * - gust 顺着自身风向轻微向前平流扩散，并缓慢衰减（τ ≈ 0.78s）
   * - bend (bx, by) 快速迎风弯腰，风过后再以较慢阻尼延迟缓缓舒展直立（~1.5~2.0s 渐渐消失）
   */
  step(dt: number): boolean {
    if (this.energy <= 0) return false;
    const hDt = Math.min(0.035, Math.max(0.001, dt));

    const cols = this.cols;
    const rows = this.rows;
    const count = this.count;

    // 1. 风激励顺风轻微平流 + 柔和邻域扩散 + 悠长衰减（制造 1.6~2.2s 清晰可见的延迟消散风道！）
    const gustDecay = Math.exp(-hDt * 1.14);
    const diffRate = Math.min(0.3, hDt * 5.6);

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const idx = r * cols + c;
        const cgx = this.gx[idx];
        const cgy = this.gy[idx];

        // 半拉格朗日顺风回溯采样（让风团沿鼠标方向多向前推进一小段滞后风浪）
        const srcC = clamp01((c - cgx * hDt * 5.5) / (cols - 1)) * (cols - 1);
        const srcR = clamp01((r - cgy * hDt * 5.5) / (rows - 1)) * (rows - 1);
        const c0 = Math.min(cols - 2, Math.floor(srcC));
        const r0 = Math.min(rows - 2, Math.floor(srcR));
        const fx = srcC - c0;
        const fy = srcR - r0;
        const i00 = r0 * cols + c0;
        const i10 = i00 + 1;
        const i01 = i00 + cols;
        const i11 = i01 + 1;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const advX =
          this.gx[i00] * w00 +
          this.gx[i10] * w10 +
          this.gx[i01] * w01 +
          this.gx[i11] * w11;
        const advY =
          this.gy[i00] * w00 +
          this.gy[i10] * w10 +
          this.gy[i01] * w01 +
          this.gy[i11] * w11;

        // 轻度混合邻域扩散，使风带边沿像柔软风浪般散开
        let nX = 0;
        let nY = 0;
        let nCnt = 0;
        if (c > 0) {
          nX += this.gx[idx - 1];
          nY += this.gy[idx - 1];
          nCnt += 1;
        }
        if (c < cols - 1) {
          nX += this.gx[idx + 1];
          nY += this.gy[idx + 1];
          nCnt += 1;
        }
        if (r > 0) {
          nX += this.gx[idx - cols];
          nY += this.gy[idx - cols];
          nCnt += 1;
        }
        if (r < rows - 1) {
          nX += this.gx[idx + cols];
          nY += this.gy[idx + cols];
          nCnt += 1;
        }
        const avgX = nCnt > 0 ? nX / nCnt : advX;
        const avgY = nCnt > 0 ? nY / nCnt : advY;

        this.tmpGx[idx] = (advX * (1 - diffRate) + avgX * diffRate) * gustDecay;
        this.tmpGy[idx] = (advY * (1 - diffRate) + avgY * diffRate) * gustDecay;
      }
    }

    this.gx.set(this.tmpGx);
    this.gy.set(this.tmpGy);

    // 2. 青苔倒伏量 (bx, by) 动力学：
    //    - 当 gust 存在时被风压迅捷吹弯；
    //    - 当 gust 减弱后以低刚度慢阻尼缓缓直立（显著的延迟逐渐消失感 + 极轻微绒毛回弹）
    let maxE = 0;
    for (let i = 0; i < count; i += 1) {
      const targetX = this.gx[i];
      const targetY = this.gy[i];
      const gustMag = Math.hypot(targetX, targetY);

      // 受风时刚度高迅速顺风吹倒，风过后以柔和悠长的阻尼延迟缓缓舒展直立（~1.8~2.2s 渐渐消失）
      const k = gustMag > 0.14 ? 28.0 : 7.4;
      const damp = gustMag > 0.14 ? 7.8 : 4.4;

      const ax = (targetX - this.bx[i]) * k - this.vx[i] * damp;
      const ay = (targetY - this.by[i]) * k - this.vy[i] * damp;

      this.vx[i] += ax * hDt;
      this.vy[i] += ay * hDt;
      this.bx[i] += this.vx[i] * hDt;
      this.by[i] += this.vy[i] * hDt;

      const bMag = Math.hypot(this.bx[i], this.by[i]);
      if (bMag > 1.75) {
        const sc = 1.75 / bMag;
        this.bx[i] *= sc;
        this.by[i] *= sc;
      }

      const e =
        bMag +
        gustMag +
        Math.hypot(this.vx[i], this.vy[i]) * 0.12;
      if (e > maxE) maxE = e;
    }

    if (maxE < 0.012) {
      this.reset();
      return false;
    }

    this.energy = maxE;
    return true;
  }

  sample(x: number, y: number, out: WindSample): WindSample {
    if (this.energy <= 0) {
      out.bx = 0;
      out.by = 0;
      out.gust = 0;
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

    out.bx =
      this.bx[i00] * w00 +
      this.bx[i10] * w10 +
      this.bx[i01] * w01 +
      this.bx[i11] * w11;
    out.by =
      this.by[i00] * w00 +
      this.by[i10] * w10 +
      this.by[i01] * w01 +
      this.by[i11] * w11;

    const gX =
      this.gx[i00] * w00 +
      this.gx[i10] * w10 +
      this.gx[i01] * w01 +
      this.gx[i11] * w11;
    const gY =
      this.gy[i00] * w00 +
      this.gy[i10] * w10 +
      this.gy[i01] * w01 +
      this.gy[i11] * w11;
    out.gust = Math.hypot(gX, gY);

    return out;
  }
}

/* ============================================================================
   离线生成每张卡片独一无二的「3D 双色青苔丘陵基底」与毛绒丛/微距立毛拓扑
   ============================================================================ */

function buildCardMossScene(w: number, h: number, seedKey: string): CardMossScene {
  const seed = hashString(seedKey || 'moss-card');
  const rng = createRng(seed);
  const relief = makeMicroRelief(seed ^ 0x51f29a);

  // 1. 生成 ~620 团全区域高密度相互交叉的 3D 毛茸茸青苔小簇（仅在 hover 局部范围内按需立体长出）：
  //    深幽森林墨绿与日光嫩芽黄绿严格以棋盘微扰 + 1:1 交替方式紧密交织，彻底杜绝“东一块西一块”！
  const tufts: MossTuft[] = [];
  const gridCols = 30;
  const gridRows = 14;
  const cellW = w / gridCols;
  const cellH = h / gridRows;

  // 第一遍：420 团高密交错底层绒簇（相邻两格天然异色交替，任意 50px 局部视窗内皆双色均密交织！）
  for (let r = 0; r < gridRows; r += 1) {
    for (let c = 0; c < gridCols; c += 1) {
      const x = (c + 0.14 + rng() * 0.72) * cellW;
      const y = (r + 0.14 + rng() * 0.72) * cellH;
      const checkerBright = (r + c) % 2 === 0;
      const isBright = checkerBright ? rng() < 0.84 : rng() < 0.16;
      const microH = relief(x / w, y / h);
      tufts.push({
        x,
        y,
        variant: isBright ? 1 : 0,
        stampIdx: Math.floor(rng() * 4),
        size: isBright ? 13.0 + rng() * 7.0 : 14.5 + rng() * 7.5,
        height: 0.44 + microH * 0.26 + rng() * 0.34,
        baseRot: rng() * Math.PI * 2,
        phase: rng() * Math.PI * 2,
      });
    }
  }

  // 第二遍：210 团上层立体穿插毛绒簇（深森林绿与亮嫩绿 1:1 严格穿插在底层缝隙间，立体层次爆棚！）
  for (let i = 0; i < 210; i += 1) {
    const x = rng() * w;
    const y = rng() * h;
    const isBright = i % 2 === 0;
    const microH = relief(x / w, y / h);
    tufts.push({
      x,
      y,
      variant: isBright ? 1 : 0,
      stampIdx: Math.floor(rng() * 4),
      size: isBright ? 11.5 + rng() * 6.0 : 12.5 + rng() * 6.5,
      height: 0.78 + microH * 0.22 + rng() * 0.32,
      baseRot: rng() * Math.PI * 2,
      phase: rng() * Math.PI * 2,
    });
  }

  // Painter's Algorithm：按立体高度由低到高交错压叠，令双绿绒簇层层互嵌
  tufts.sort((a, b) => a.height - b.height || a.y - b.y);

  // 2. 生成 ~1,350 根双色 1:1 严格交替穿插的微距毛茸茸弯曲立绒纤维（深翠绿丝与亮嫩绿丝交叉斜生！）
  const hairs: MossHair[] = [];
  const hairCount = Math.min(1400, Math.max(1050, Math.round((w * h) / 31)));
  for (let i = 0; i < hairCount; i += 1) {
    const x = rng() * w;
    const y = rng() * h;
    const isBright = i % 2 === 0;
    const tier = rng();
    let bucket: number;
    if (isBright) {
      bucket = tier < 0.22 ? 3 : tier < 0.66 ? 4 : 5;
    } else {
      bucket = tier < 0.24 ? 0 : tier < 0.72 ? 1 : 2;
    }
    const len = isBright ? 5.8 + rng() * 6.4 : 5.2 + rng() * 6.0;
    // 双向交错倾角：一部分略向左斜、一部分略向右斜，展现真苔藓绒毛交叉编织感
    const crossSide = (i % 4 < 2 ? 1 : -1) * (0.28 + rng() * 0.56);
    hairs.push({
      x,
      y,
      len,
      bucket,
      leanX: Math.sin(crossSide) * len * 0.5,
      leanY: -Math.cos(crossSide) * len,
      curl: (rng() - 0.5) * 3.5,
      bendFactor: (isBright ? 1.12 : 0.94) * (0.76 + rng() * 0.52),
      tipDot: bucket === 5 || (bucket === 2 && rng() < 0.62),
    });
  }

  return {
    w,
    h,
    seedKey,
    tufts,
    hairs,
    wind: new MossWindField(w, h),
  };
}

/* ============================================================================
   对外暴露的轻量管理器：每张活跃智能体卡片仅在鼠标 Hover 局部区域单独生长呈现 3D 交织青苔
   ============================================================================ */

export class AgentMossManager {
  private scenes = new WeakMap<HTMLElement, CardMossScene>();
  private activeSet = new Set<HTMLElement>();
  private sampleBuf: WindSample = { bx: 0, by: 0, gust: 0 };

  private ensureScene(el: HTMLElement, w: number, h: number): CardMossScene {
    const rw = Math.max(120, Math.round(w));
    const rh = Math.max(80, Math.round(h));
    const existing = this.scenes.get(el);
    if (
      existing &&
      Math.abs(existing.w - rw) <= 6 &&
      Math.abs(existing.h - rh) <= 6
    ) {
      return existing;
    }
    const seedKey =
      el.getAttribute('data-agent-name') ||
      el.getAttribute('data-warp-id') ||
      'agent-moss';
    const created = buildCardMossScene(rw, rh, seedKey);
    this.scenes.set(el, created);
    return created;
  }

  /** 向指定卡片注入鼠标滑过的定向风力（自动激活延迟消散风场） */
  blow(
    el: HTMLElement,
    cardW: number,
    cardH: number,
    localX: number,
    localY: number,
    vx: number,
    vy: number,
  ) {
    const scene = this.ensureScene(el, cardW, cardH);
    scene.wind.injectWind(localX, localY, vx, vy);
    this.activeSet.add(el);
  }

  /** 每帧推进全部有残余风痕的卡片风场；返回是否仍有任意卡片在延迟消散中 */
  stepAll(dt: number): boolean {
    let anyAlive = false;
    this.activeSet.forEach((el) => {
      if (!el.isConnected) {
        this.activeSet.delete(el);
        return;
      }
      const scene = this.scenes.get(el);
      if (!scene) {
        this.activeSet.delete(el);
        return;
      }
      const alive = scene.wind.step(dt);
      if (alive) {
        anyAlive = true;
      } else {
        this.activeSet.delete(el);
      }
    });
    return anyAlive;
  }

  hasActiveWind(el: HTMLElement): boolean {
    const scene = this.scenes.get(el);
    return Boolean(scene && scene.wind.energy > 0);
  }

  clearAllWind() {
    this.activeSet.forEach((el) => {
      this.scenes.get(el)?.wind.reset();
    });
    this.activeSet.clear();
  }

  /**
   * Hover 局部单独呈现模式（无硬切圆洞！）：
   * 仅在 `blobs` 标记的鼠标 hover / 滑过局部区域内独立生长出立体毛茸茸 3D 双色交织青苔，
   * 四周绒须与细密立毛自然探出边缘自由绽放，完全告别“铺满容器挖圆洞”的扁平感！
   */
  renderLocalMoss(
    targetCtx: CanvasRenderingContext2D,
    el: HTMLElement,
    blobs: MossRevealBlob[],
    logicalW: number,
    logicalH: number,
    pixelW: number,
    pixelH: number,
    clock: number,
  ) {
    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    targetCtx.clearRect(0, 0, pixelW, pixelH);
    if (blobs.length === 0) return;

    const scaleX = pixelW / Math.max(1, logicalW);
    const scaleY = pixelH / Math.max(1, logicalH);
    const scene = this.ensureScene(el, logicalW, logicalH);
    const stamps = getMossTuftStamps();
    const wind = scene.wind;
    const sBuf = this.sampleBuf;

    // 计算当前局部青苔群的包围盒，用于超高速跳过非 hover 区域的绒簇与立毛
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < blobs.length; i += 1) {
      const b = blobs[i];
      const pad = b.r + 12;
      if (b.x - pad < minX) minX = b.x - pad;
      if (b.y - pad < minY) minY = b.y - pad;
      if (b.x + pad > maxX) maxX = b.x + pad;
      if (b.y + pad > maxY) maxY = b.y + pad;
    }

    // 有机 Metaball 局部势场评估：把多个悬停/轨迹点融合成不规则天然苔藓团轮廓
    const evalLocalCoverage = (px: number, py: number): number => {
      if (px < minX || px > maxX || py < minY || py > maxY) return 0;
      let field = 0;
      for (let i = 0; i < blobs.length; i += 1) {
        const b = blobs[i];
        const dx = px - b.x;
        const dy = py - b.y;
        const rr = b.r * b.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * 1.15) continue;
        const q = Math.max(0, 1 - d2 / (rr * 1.15));
        field += q * q * b.weight;
      }
      if (field <= 0.01) return 0;
      // 柔和有机边缘起伏，让苔藓团外轮廓像野生自然簇生般错落毛绒，而非圆规正圆
      const edgeRipple =
        0.92 +
        0.14 * Math.sin(px * 0.14 + py * 0.09) * Math.cos(py * 0.16 - px * 0.08);
      return clamp01(field * 1.55 * edgeRipple);
    };

    targetCtx.save();
    targetCtx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    // 【Layer 0】局部苔藓群底部的 3D 浮雕投射柔影 & 深森林墨绿绒根垫（仅长在 hover 局部，四周边缘留给绒毛自由舒展！）
    for (let i = 0; i < blobs.length; i += 1) {
      const b = blobs[i];
      if (b.r < 2 || b.weight <= 0.02) continue;

      // 向右下偏置的立体悬浮苔丘软阴影（营造苔藓独立立体长在卡片上的 3D 厚度！）
      const shR = b.r * 1.06;
      const shG = targetCtx.createRadialGradient(
        b.x + 2.2,
        b.y + 3.2,
        shR * 0.18,
        b.x + 2.2,
        b.y + 3.2,
        shR,
      );
      shG.addColorStop(0, rgba(DEEP_FOREST_PAL.ao, 0.56 * b.weight));
      shG.addColorStop(0.65, rgba(DEEP_FOREST_PAL.ao, 0.24 * b.weight));
      shG.addColorStop(1, rgba(DEEP_FOREST_PAL.ao, 0));
      targetCtx.fillStyle = shG;
      targetCtx.beginPath();
      targetCtx.arc(b.x + 2.2, b.y + 3.2, shR, 0, Math.PI * 2);
      targetCtx.fill();

      // 中心深幽森林绒根垫（比外圈略小，确保核心厚密不透底、同时外缘绝不发硬！）
      const padR = b.r * 0.88;
      const padG = targetCtx.createRadialGradient(
        b.x - padR * 0.15,
        b.y - padR * 0.15,
        padR * 0.1,
        b.x,
        b.y,
        padR,
      );
      padG.addColorStop(0, rgba(DEEP_FOREST_PAL.shadow, 0.92 * b.weight));
      padG.addColorStop(0.62, rgba(DEEP_FOREST_PAL.ao, 0.78 * b.weight));
      padG.addColorStop(1, rgba(DEEP_FOREST_PAL.ao, 0));
      targetCtx.fillStyle = padG;
      targetCtx.beginPath();
      targetCtx.arc(b.x, b.y, padR, 0, Math.PI * 2);
      targetCtx.fill();
    }

    // 【Layer 1】仅在 hover 局部范围内立体长出的双色相互交叉 3D 毛茸茸绒簇（边缘绒须自然探出，绝不硬切！）
    const hasWind = wind.energy > 0;
    for (let i = 0; i < scene.tufts.length; i += 1) {
      const t = scene.tufts[i];
      const cov = evalLocalCoverage(t.x, t.y);
      if (cov <= 0.045) continue;

      let bx = 0;
      let by = 0;
      let gust = 0;
      if (hasWind) {
        wind.sample(t.x, t.y, sBuf);
        bx = sBuf.bx;
        by = sBuf.by;
        gust = sBuf.gust;
      }

      const grow = 1 - Math.pow(1 - cov, 2.2);
      const breath = Math.sin(clock * 1.9 + t.phase) * 0.42 * t.height;
      const pushX = bx * 14.5 * t.height + breath;
      const pushY = by * 14.5 * t.height;
      const bMag = Math.hypot(bx, by);

      const stampArr = t.variant === 1 ? stamps.bright : stamps.deep;
      const stamp = stampArr[t.stampIdx];
      // 边缘绒簇自然缩小过渡，呈现出野生苔藓向四周柔毛蔓延生长的立体层次
      const drawSize = t.size * (0.42 + 0.62 * grow);
      const alpha = clamp01(cov * 2.15);

      targetCtx.save();
      targetCtx.globalAlpha = alpha;
      targetCtx.translate(t.x + pushX, t.y + pushY);

      if (bMag > 0.03) {
        const windAng = Math.atan2(by, bx);
        const stretch = 1 + Math.min(0.55, bMag * 0.42);
        const squash = 1 - Math.min(0.25, bMag * 0.18);
        targetCtx.rotate(windAng);
        targetCtx.scale(stretch, squash);
        targetCtx.rotate(-windAng);
      }

      targetCtx.rotate(t.baseRot + bx * 0.3);
      targetCtx.drawImage(
        stamp,
        -drawSize * 0.5,
        -drawSize * 0.5,
        drawSize,
        drawSize,
      );

      // 天鹅绒丝绒顺毛风浪反光波
      if (bMag > 0.06) {
        const dirLit = (-bx * 0.52 - by * 0.62) / (bMag + 0.001);
        const sheenIntensity = Math.min(0.44, bMag * 0.28 + gust * 0.1);
        if (dirLit >= -0.18) {
          const glowCol = t.variant === 1 ? SUNLIT_LIME_PAL.fuzz : DEEP_FOREST_PAL.fuzz;
          targetCtx.fillStyle = rgba(
            glowCol,
            sheenIntensity * (0.48 + Math.max(0, dirLit) * 0.52),
          );
        } else {
          targetCtx.fillStyle = rgba(DEEP_FOREST_PAL.ao, sheenIntensity * 0.7);
        }
        targetCtx.beginPath();
        targetCtx.arc(0, 0, drawSize * 0.26, 0, Math.PI * 2);
        targetCtx.fill();
      }

      targetCtx.restore();
    }

    // 【Layer 2】仅在 hover 局部范围内绽放的双色相互交叉弯曲立毛纤维（边缘细毛完全不截断，齐刷刷顺风弯腰！）
    targetCtx.lineCap = 'round';
    const bucketPaths: Path2D[] = [
      new Path2D(),
      new Path2D(),
      new Path2D(),
      new Path2D(),
      new Path2D(),
      new Path2D(),
    ];
    const brightTipPath = new Path2D();
    const deepTipPath = new Path2D();

    for (let i = 0; i < scene.hairs.length; i += 1) {
      const h = scene.hairs[i];
      const cov = evalLocalCoverage(h.x, h.y);
      if (cov <= 0.075) continue;

      let bx = 0;
      let by = 0;
      if (hasWind) {
        wind.sample(h.x, h.y, sBuf);
        bx = sBuf.bx;
        by = sBuf.by;
      }

      const lenScale = 0.48 + 0.56 * cov;
      const windMag = Math.hypot(bx, by);
      const sway = Math.sin(clock * 2.4 + h.x * 0.06 + h.y * 0.05) * 0.65;

      // 绒毛受风沿鼠标移动方向弯腰成浪，并随延迟缓缓舒展回直
      const bendDx = (bx * 19.0 * h.bendFactor + sway) * lenScale;
      const bendDy = by * 19.0 * h.bendFactor * lenScale;
      const flatten = Math.max(0.24, 1 - Math.min(0.76, windMag * 0.56));

      const tipX = h.x + h.leanX * lenScale * flatten + bendDx;
      const tipY = h.y + h.leanY * lenScale * flatten + bendDy;

      const ctrlX =
        h.x + (tipX - h.x) * 0.45 + h.curl * lenScale * flatten + bendDx * 0.14;
      const ctrlY =
        h.y + (tipY - h.y) * 0.52 - 1.2 * lenScale * flatten + bendDy * 0.14;

      const p = bucketPaths[h.bucket];
      p.moveTo(h.x, h.y);
      p.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);

      if (h.tipDot && cov > 0.25) {
        const tp = h.bucket >= 3 ? brightTipPath : deepTipPath;
        tp.moveTo(tipX + 0.88, tipY);
        tp.arc(tipX, tipY, 0.88, 0, Math.PI * 2);
      }
    }

    for (let b = 0; b < HAIR_BUCKET_STYLES.length; b += 1) {
      const st = HAIR_BUCKET_STYLES[b];
      targetCtx.strokeStyle = st.stroke;
      targetCtx.lineWidth = st.width;
      targetCtx.stroke(bucketPaths[b]);
    }

    targetCtx.fillStyle = 'rgba(232, 255, 142, 0.82)';
    targetCtx.fill(brightTipPath);
    targetCtx.fillStyle = 'rgba(116, 212, 146, 0.66)';
    targetCtx.fill(deepTipPath);

    targetCtx.restore();
  }
}
