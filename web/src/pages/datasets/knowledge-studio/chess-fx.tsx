import { useEffect, useRef } from 'react';
import { Camera3D } from './model';
import {
  PAWN_FLAME_KEYFRAMES,
  PAWN_FLAME_PALETTE,
} from './pawn-flame-vectors';
import {
  QUEEN_SPARKLE_KEYFRAMES,
  QUEEN_SPARKLE_PALETTE,
} from './queen-sparkle-vectors';

export type ChessPieceKind =
  | 'pawn' // 0,0 后排左：士兵（中间镂空双拱门）-> 视频右下角：高保真手绘多色火焰
  | 'rook' // 0,1 后排中：车（城垛塔楼）-> 视频左下角风格：星轨飘带烟花
  | 'bishop' // 0,2 后排右：象（尖顶斜切口）-> 同风格：斜切口光棱星芒与脉冲圆环
  | 'queen' // 1,0 前排左：王后（王冠顶部）-> 视频左上角：王冠星芒簇爆
  | 'king' // 1,1 前排中：国王（底部基座 360° 环绕）-> 视频右上角：胶囊流星与泡泡星光环
  | 'knight'; // 1,2 前排右：马（立体马首）-> 同风格：鬃毛跃动弧光与星尘

export interface ChessFxAnchor {
  key: string;
  kind: ChessPieceKind;
  /** 特效渲染的世界空间锚点坐标 */
  wx: number;
  wy: number;
  wz: number;
  /** 棋子底座中心的世界坐标（用于精确屏幕包围盒 hover 命中测试） */
  baseX: number;
  baseY: number;
  baseZ: number;
  /** 柱体世界宽度与高度，用于按棋子真实比例缩放与命中检测 */
  pillarSize: number;
  pillarHeight: number;
  /** 雕刻进度 0..1（雕刻完成后才允许 hover 触发特效） */
  carveProgress: number;
  /** 棋子透明度 */
  opacity: number;
  /** 随机相位偏移 */
  phase: number;
}

interface ChessFxOverlayProps {
  camera: Camera3D;
  viewW: number;
  viewH: number;
  anchors: ChessFxAnchor[];
  isDark: boolean;
  /** 当前鼠标悬停的棋子 key 变化回调（用于同步 3D 王冠水晶晕染着色器） */
  onHoverKeyChange?: (hoveredKey: string | null) => void;
}

// ==================== NopiA 手書きエフェクト [キラキラ] 撞色调色盘 ====================
const PAL = {
  purple: '#5B28E8',
  purpleDeep: '#3E16B8',
  violet: '#A858FF',
  pink: '#F2589C',
  pinkSoft: '#FF8AC0',
  coral: '#E87B78',
  yellow: '#F7D96B',
  yellowSoft: '#FFF1B8',
  ochre: '#C9B35C',
  mint: '#8DF0B8',
  mintSoft: '#C6FBE0',
  white: '#FFFFFF',
};

const PAWN_FLAME_FRAMES = PAWN_FLAME_KEYFRAMES.length;
const PAWN_FLAME_FPS = 10.5;
const QUEEN_SPARKLE_FRAMES = QUEEN_SPARKLE_KEYFRAMES.length;
const QUEEN_SPARKLE_FPS = 12.0;

type CompiledVectorFrame = Array<{ color: string; path: Path2D }>;

/** 通用纯矢量关键帧 Path2D 预编译器（按色层合并，零位图、无限高清锐利、每帧仅 8 次 fill！） */
function compileVectorKeyframes(
  keyframes: ReadonlyArray<ReadonlyArray<readonly [number, ReadonlyArray<ReadonlyArray<number>>]>>,
  palette: ReadonlyArray<string>,
): CompiledVectorFrame[] {
  return keyframes.map((frameShapes) => {
    const byColor = new Map<number, Path2D>();
    for (const [colorIdx, rings] of frameShapes) {
      let path = byColor.get(colorIdx);
      if (!path) {
        path = new Path2D();
        byColor.set(colorIdx, path);
      }
      for (const pts of rings) {
        if (pts.length < 6) continue;
        path.moveTo(pts[0], pts[1]);
        for (let i = 2; i < pts.length; i += 2) {
          path.lineTo(pts[i], pts[i + 1]);
        }
        path.closePath();
      }
    }
    const layers: CompiledVectorFrame = [];
    for (let ci = 0; ci < palette.length; ci += 1) {
      const path = byColor.get(ci);
      if (path) {
        layers.push({ color: palette[ci], path });
      }
    }
    return layers;
  });
}

let cachedFlamePaths: CompiledVectorFrame[] | null = null;
let cachedQueenPaths: CompiledVectorFrame[] | null = null;

function getCompiledFlamePaths(): CompiledVectorFrame[] {
  if (!cachedFlamePaths) {
    cachedFlamePaths = compileVectorKeyframes(PAWN_FLAME_KEYFRAMES, PAWN_FLAME_PALETTE);
  }
  return cachedFlamePaths;
}

function getCompiledQueenPaths(): CompiledVectorFrame[] {
  if (!cachedQueenPaths) {
    cachedQueenPaths = compileVectorKeyframes(QUEEN_SPARKLE_KEYFRAMES, QUEEN_SPARKLE_PALETTE);
  }
  return cachedQueenPaths;
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

/** 绘制 NopiA 风格锐利凹弧四角星（支持双层套色描边） */
function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  rot: number,
  fill: string,
  stroke?: string,
  strokeWidth = 2,
  innerRatio = 0.24,
) {
  if (rx <= 0.4 || ry <= 0.4) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(0, -ry);
  ctx.quadraticCurveTo(rx * innerRatio, -ry * innerRatio, rx, 0);
  ctx.quadraticCurveTo(rx * innerRatio, ry * innerRatio, 0, ry);
  ctx.quadraticCurveTo(-rx * innerRatio, ry * innerRatio, -rx, 0);
  ctx.quadraticCurveTo(-rx * innerRatio, -ry * innerRatio, 0, -ry);
  ctx.closePath();
  if (stroke && strokeWidth > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

/** 绘制纤细空心圆环（或虚线星环） */
function drawCrispRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  lineWidth = 1.3,
  dashed = false,
  rot = 0,
) {
  if (r <= 0.5) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  if (dashed) {
    ctx.setLineDash([Math.max(1.5, r * 0.24), Math.max(2.2, r * 0.34)]);
  }
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

/** 绘制斜向圆角胶囊流星（右上角 King 核心元素） */
function drawCapsule(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  len: number,
  thick: number,
  angle: number,
  fill: string,
  stroke?: string,
  strokeWidth = 0,
) {
  if (len <= 0.6 || thick <= 0.6) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const r = thick * 0.5;
  const halfL = Math.max(r, len * 0.5);
  ctx.beginPath();
  ctx.moveTo(-halfL + r, -r);
  ctx.lineTo(halfL - r, -r);
  ctx.arc(halfL - r, 0, r, -Math.PI * 0.5, Math.PI * 0.5);
  ctx.lineTo(-halfL + r, r);
  ctx.arc(-halfL + r, 0, r, Math.PI * 0.5, Math.PI * 1.5);
  ctx.closePath();
  if (stroke && strokeWidth > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.stroke();
  }
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

/** 绘制带套色外圈的实心圆球 */
function drawCelOrb(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  fill: string,
  stroke?: string,
  strokeWidth = 1.8,
) {
  if (r <= 0.4) return;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke && strokeWidth > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.stroke();
  }
}

/**
 * 1) 王后 Queen（王冠顶部）—— 纯 Canvas 矢量 Path2D 逐帧精确实现视频【左上角】29 帧 NopiA 原画星芒簇爆
 * 8 色分层矢量轮廓（含内外孔洞 evenodd 填充），完整还原大四角星弹性绽放、繁星簇拥、细虚线星环与绿紫方钻收束
 */
function drawQueenSparkleCluster(
  ctx: CanvasRenderingContext2D,
  t: number,
  s: number,
) {
  const frames = getCompiledQueenPaths();
  const f =
    ((Math.floor(t * QUEEN_SPARKLE_FPS) % QUEEN_SPARKLE_FRAMES) +
      QUEEN_SPARKLE_FRAMES) %
    QUEEN_SPARKLE_FRAMES;
  const layers = frames[f];
  if (!layers) return;

  // 归一化跨度为 100，缩放到 86*s 精准绽放于王后王冠正上方
  const scale = 0.86 * s;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(0, -6);
  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i];
    ctx.fillStyle = layer.color;
    ctx.fill(layer.path, 'evenodd');
  }
  ctx.restore();
}

/**
 * 2) 国王 King（沿双曲面沙漏螺旋轨迹从下到上逐渐消失）—— 纯正复刻视频【右上角】NopiA 赛璐璐饱满元素
 * 保留已验证的双曲面沙漏轨迹（下宽汇聚 -> 中腰紧束 -> 顶部外甩渐隐），彻底移除杂乱细条：
 * 仅用视频右上角标志性的饱满分段撞色圆角胶囊流星、厚紫边泡泡圆球、锐利四角星芒与精致空心细圆环，
 * 沿着沙漏螺旋切线优雅攀升、拉伸收缩，并在顶部外甩展开时从下到上逐渐缩小渐隐消失（背面精确反裁剪遮挡，零穿模）。
 */
function drawKingCapsuleOrbits(
  ctx: CanvasRenderingContext2D,
  t: number,
  s: number,
) {
  const totalH = 154 * s;
  const kingBodyH = 124 * s;

  // 国王实体真实收腰半径（仅用于背面精确反裁剪遮罩，确保零穿模）
  const kingSolidRadiusAt = (h: number): number => {
    const u = clamp(h, 0, 1);
    const flareBot = Math.pow(1 - u, 2.35) * 23;
    const flareTop = Math.pow(Math.max(0, u - 0.62) / 0.38, 1.8) * 6.5;
    return (22.5 + flareBot + flareTop) * s;
  };

  /** 双曲面沙漏螺旋半径曲线（底部宽阔 -> 中腰紧束 -> 顶部外甩张开） */
  const hourglassRadiusAt = (h: number, layerSpread = 0): number => {
    const waistH = 0.45;
    const norm = (h - waistH) / (h < waistH ? waistH : 1 - waistH);
    const flare = Math.pow(Math.abs(norm), 1.78);
    const botOrTopSpan = h < waistH ? 46 : 52;
    return (26.5 + botOrTopSpan * flare + layerSpread * (0.45 + 0.85 * flare)) * s;
  };

  /** 3D 双曲面沙漏螺旋线坐标（正面左下 -> 右上盘旋攀升） */
  const helixPoint = (h: number, baseAngle: number, layerSpread = 0) => {
    const twist = 2.95;
    const ang = baseAngle - h * twist;
    const r = hourglassRadiusAt(h, layerSpread);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const x = ca * r;
    const perspY = lerp(0.24, 0.2, clamp(h, 0, 1));
    const y = 8 * s - h * totalH + sa * r * perspY;
    return { x, y, ang, isFront: sa >= 0, front: clamp(sa * 0.5 + 0.5, 0, 1) };
  };

  /** 精确贴合国王柱身、圆底座与王冠的反裁剪遮罩：背面元素 100% 被棋子实体自然遮挡，零穿模 */
  const applyBehindKingClip = () => {
    ctx.beginPath();
    ctx.rect(-220 * s, -220 * s, 440 * s, 280 * s);
    const steps = 16;
    ctx.moveTo(-kingSolidRadiusAt(0), 6 * s);
    for (let i = 1; i <= steps; i += 1) {
      const h = i / steps;
      ctx.lineTo(-kingSolidRadiusAt(h) * 0.96, 4 * s - h * kingBodyH);
    }
    ctx.lineTo(-34 * s, -158 * s);
    ctx.lineTo(34 * s, -158 * s);
    for (let i = steps; i >= 0; i -= 1) {
      const h = i / steps;
      ctx.lineTo(kingSolidRadiusAt(h) * 0.96, 4 * s - h * kingBodyH);
    }
    ctx.ellipse(
      0,
      6 * s,
      kingSolidRadiusAt(0),
      kingSolidRadiusAt(0) * 0.28,
      0,
      0,
      Math.PI,
      false,
    );
    ctx.closePath();
    ctx.clip('evenodd');
  };

  /** 绘制视频右上角招牌“分段撞色赛璐璐圆角大胶囊”（带紫边厚感 + 内部撞色斑点/微星高光） */
  const drawNopiaCapsule = (
    x: number,
    y: number,
    len: number,
    thick: number,
    angle: number,
    primary: string,
    tail: string,
    accent: string,
    sparkle: boolean,
  ) => {
    // 1) 后段电光紫/桃粉主拖尾胶囊
    drawCapsule(
      ctx,
      x - Math.cos(angle) * len * 0.16,
      y - Math.sin(angle) * len * 0.16,
      len * 0.84,
      thick,
      angle,
      tail,
      PAL.purpleDeep,
      1.1 * s,
    );
    // 2) 前段薄荷绿/奶黄饱满主体胶囊
    drawCapsule(
      ctx,
      x + Math.cos(angle) * len * 0.14,
      y + Math.sin(angle) * len * 0.14,
      len * 0.68,
      thick * 0.96,
      angle,
      primary,
    );
    // 3) 胶囊中段撞色圆斑（视频右上角 00:00.000 & 00:02.000 灵魂细节）
    drawCapsule(
      ctx,
      x - Math.cos(angle) * len * 0.04,
      y - Math.sin(angle) * len * 0.04,
      len * 0.26,
      thick * 0.56,
      angle,
      accent,
    );
    // 4) 可选：胶囊表面一颗精致小星点高光
    if (sparkle && len > thick * 1.6) {
      drawFourPointStar(
        ctx,
        x + Math.cos(angle) * len * 0.16,
        y + Math.sin(angle) * len * 0.16,
        thick * 0.42,
        thick * 0.42,
        angle,
        PAL.pink,
        undefined,
        0,
        0.22,
      );
    }
  };

  const spin = t * 0.48;

  // 1) 主角：10 颗饱满分段撞色圆角胶囊流星，沿双曲面沙漏螺旋切线盘旋攀升，从下到上逐渐收缩并渐隐消失
  const capsules = [
    { period: 2.35, ph: 0.0, baseA: 0.2, spread: 4, maxLen: 44, thick: 10.6, primary: PAL.mint, tail: PAL.purple, accent: PAL.pink, spk: true },
    { period: 2.35, ph: 0.12, baseA: 1.45, spread: -1, maxLen: 34, thick: 8.8, primary: PAL.purple, tail: PAL.pink, accent: PAL.yellowSoft, spk: false },
    { period: 2.35, ph: 0.24, baseA: 2.7, spread: 6, maxLen: 40, thick: 9.8, primary: PAL.mintSoft, tail: PAL.purple, accent: PAL.pink, spk: true },
    { period: 2.35, ph: 0.36, baseA: 3.95, spread: 1, maxLen: 32, thick: 8.4, primary: PAL.pink, tail: PAL.purple, accent: PAL.yellow, spk: false },
    { period: 2.35, ph: 0.48, baseA: 5.2, spread: 5, maxLen: 42, thick: 10.2, primary: PAL.mint, tail: PAL.purple, accent: PAL.pinkSoft, spk: true },
    { period: 2.05, ph: 0.58, baseA: 0.85, spread: 8, maxLen: 30, thick: 8.0, primary: PAL.yellowSoft, tail: PAL.purple, accent: PAL.pink, spk: false },
    { period: 2.05, ph: 0.69, baseA: 2.1, spread: 2, maxLen: 36, thick: 9.2, primary: PAL.purple, tail: PAL.pink, accent: PAL.mint, spk: false },
    { period: 2.05, ph: 0.8, baseA: 3.35, spread: 7, maxLen: 38, thick: 9.6, primary: PAL.mint, tail: PAL.purple, accent: PAL.pink, spk: true },
    { period: 2.05, ph: 0.91, baseA: 4.6, spread: 0, maxLen: 28, thick: 7.8, primary: PAL.pinkSoft, tail: PAL.purple, accent: PAL.yellowSoft, spk: false },
    { period: 2.05, ph: 0.42, baseA: 5.85, spread: 4, maxLen: 34, thick: 8.6, primary: PAL.mintSoft, tail: PAL.purple, accent: PAL.pink, spk: false },
  ];

  // 2) 14 颗大小错落的饱满撞色泡泡圆球（奶黄大球、紫边粉芯球、薄荷绿圆球）沿沙漏螺旋攀升并渐隐
  const orbs = [
    { period: 2.2, ph: 0.04, baseA: 0.55, spread: 10, r: 7.2, fill: PAL.yellow, stroke: undefined },
    { period: 2.2, ph: 0.11, baseA: 1.2, spread: 3, r: 5.8, fill: PAL.pink, stroke: PAL.purple },
    { period: 2.2, ph: 0.19, baseA: 1.9, spread: 11, r: 6.8, fill: PAL.mint, stroke: undefined },
    { period: 2.2, ph: 0.27, baseA: 2.55, spread: 2, r: 5.4, fill: PAL.pinkSoft, stroke: PAL.purple },
    { period: 2.2, ph: 0.35, baseA: 3.2, spread: 9, r: 6.4, fill: PAL.yellowSoft, stroke: PAL.purple },
    { period: 2.2, ph: 0.43, baseA: 3.85, spread: 5, r: 5.6, fill: PAL.mint, stroke: PAL.purple },
    { period: 2.2, ph: 0.51, baseA: 4.5, spread: 12, r: 7.0, fill: PAL.yellow, stroke: undefined },
    { period: 2.2, ph: 0.59, baseA: 5.15, spread: 3, r: 5.2, fill: PAL.pink, stroke: PAL.purple },
    { period: 2.2, ph: 0.67, baseA: 5.8, spread: 8, r: 6.2, fill: PAL.mintSoft, stroke: undefined },
    { period: 2.2, ph: 0.75, baseA: 0.9, spread: 6, r: 4.8, fill: PAL.violet, stroke: PAL.purpleDeep },
    { period: 2.2, ph: 0.83, baseA: 2.25, spread: 9, r: 5.8, fill: PAL.pink, stroke: PAL.purple },
    { period: 2.2, ph: 0.91, baseA: 3.6, spread: 4, r: 5.0, fill: PAL.yellow, stroke: undefined },
    { period: 1.9, ph: 0.3, baseA: 4.95, spread: 7, r: 4.6, fill: PAL.mint, stroke: PAL.purple },
    { period: 1.9, ph: 0.72, baseA: 6.1, spread: 5, r: 5.4, fill: PAL.pinkSoft, stroke: PAL.purple },
  ];

  // 3) 8 颗厚紫边锐利四角星芒 + 6 个精致空心细圆环（视频右上角经典点缀）
  const stars = [
    { period: 2.3, ph: 0.08, baseA: 0.4, spread: 7, r: 12.2, fill: PAL.purple, edge: PAL.pink },
    { period: 2.3, ph: 0.21, baseA: 1.5, spread: 4, r: 10.6, fill: PAL.mint, edge: PAL.purple },
    { period: 2.3, ph: 0.34, baseA: 2.6, spread: 9, r: 11.4, fill: PAL.yellowSoft, edge: PAL.purple },
    { period: 2.3, ph: 0.47, baseA: 3.7, spread: 3, r: 10.2, fill: PAL.pink, edge: PAL.purple },
    { period: 2.3, ph: 0.6, baseA: 4.8, spread: 8, r: 11.8, fill: PAL.purple, edge: PAL.mint },
    { period: 2.3, ph: 0.73, baseA: 5.9, spread: 5, r: 9.8, fill: PAL.mintSoft, edge: PAL.purple },
    { period: 2.0, ph: 0.16, baseA: 2.05, spread: 6, r: 9.4, fill: PAL.yellow, edge: PAL.purple },
    { period: 2.0, ph: 0.66, baseA: 4.25, spread: 6, r: 10.8, fill: PAL.pinkSoft, edge: PAL.purple },
  ];

  const rings = [
    { period: 2.1, ph: 0.05, baseA: 0.7, spread: 10, col: PAL.white },
    { period: 2.1, ph: 0.22, baseA: 1.85, spread: 6, col: PAL.mintSoft },
    { period: 2.1, ph: 0.39, baseA: 3.0, spread: 11, col: PAL.white },
    { period: 2.1, ph: 0.56, baseA: 4.15, spread: 5, col: PAL.pinkSoft },
    { period: 2.1, ph: 0.73, baseA: 5.3, spread: 9, col: PAL.white },
    { period: 2.1, ph: 0.9, baseA: 1.2, spread: 8, col: PAL.yellowSoft },
  ];

  /** 按前后两遍绘制（背面经国王实体剪影反裁剪遮挡，正面直接叠在棋子前），确保 100% 立体零穿模 */
  const renderPass = (wantFront: boolean) => {
    ctx.save();
    if (!wantFront) applyBehindKingClip();

    // 胶囊流星
    for (const cp of capsules) {
      const u = ((t / cp.period + cp.ph) % 1 + 1) % 1;
      const h = lerp(0.0, 1.02, u);
      const ang0 = cp.baseA + spin;
      const pos = helixPoint(h, ang0, cp.spread);
      if (pos.isFront !== wantFront) continue;

      const heightFade = smoothstep(0.0, 0.12, h) * (1 - smoothstep(0.52, 1.0, h));
      if (heightFade <= 0.03) continue;

      const p0 = helixPoint(Math.max(0, h - 0.03), ang0, cp.spread);
      const p1 = helixPoint(Math.min(1.04, h + 0.03), ang0, cp.spread);
      const tangent = Math.atan2(p1.y - p0.y, p1.x - p0.x);

      // 底部饱满拉伸 -> 顶部逐渐收缩成圆润短胶囊后消散
      const stretch = Math.sin(clamp(u / 0.92, 0, 1) * Math.PI);
      const shrink = 0.45 + 0.55 * heightFade;
      const len = lerp(cp.thick * 1.1, cp.maxLen, stretch) * shrink * s;
      const thick = cp.thick * (0.68 + 0.32 * shrink) * s;

      ctx.save();
      ctx.globalAlpha *= heightFade * (wantFront ? 1.0 : 0.78);
      drawNopiaCapsule(
        pos.x,
        pos.y,
        len,
        thick,
        tangent,
        cp.primary,
        cp.tail,
        cp.accent,
        cp.spk,
      );
      ctx.restore();
    }

    // 饱满撞色泡泡球
    for (const ob of orbs) {
      const u = ((t / ob.period + ob.ph) % 1 + 1) % 1;
      const h = lerp(0.0, 1.02, u);
      const pos = helixPoint(h, ob.baseA + spin, ob.spread);
      if (pos.isFront !== wantFront) continue;

      const heightFade = smoothstep(0.0, 0.12, h) * (1 - smoothstep(0.5, 1.0, h));
      if (heightFade <= 0.03) continue;

      const shrink = 0.42 + 0.58 * heightFade;
      const pulse = 0.85 + 0.15 * Math.sin(t * 5.2 + ob.ph * 18);
      ctx.save();
      ctx.globalAlpha *= heightFade * (wantFront ? 1.0 : 0.74);
      drawCelOrb(
        ctx,
        pos.x,
        pos.y,
        ob.r * shrink * pulse * s,
        ob.fill,
        ob.stroke,
        2.0 * shrink * s,
      );
      ctx.restore();
    }

    // 精致空心细圆环
    for (const rg of rings) {
      const u = ((t / rg.period + rg.ph) % 1 + 1) % 1;
      const h = lerp(0.04, 0.98, u);
      const pos = helixPoint(h, rg.baseA + spin, rg.spread);
      if (pos.isFront !== wantFront) continue;

      const heightFade = smoothstep(0.04, 0.15, h) * (1 - smoothstep(0.54, 0.98, h));
      if (heightFade <= 0.03) continue;

      ctx.save();
      ctx.globalAlpha *= heightFade * (wantFront ? 0.95 : 0.65);
      drawCrispRing(
        ctx,
        pos.x,
        pos.y,
        lerp(4.0, 12.5, u) * (0.55 + 0.45 * heightFade) * s,
        rg.col,
        1.35 * s,
        false,
      );
      ctx.restore();
    }

    // 厚紫边锐利四角星芒
    for (const st of stars) {
      const u = ((t / st.period + st.ph) % 1 + 1) % 1;
      const h = lerp(0.02, 1.0, u);
      const pos = helixPoint(h, st.baseA + spin, st.spread);
      if (pos.isFront !== wantFront) continue;

      const heightFade = smoothstep(0.02, 0.14, h) * (1 - smoothstep(0.5, 0.98, h));
      const twinkle = 0.55 + 0.45 * Math.sin(t * 6.2 + st.ph * 15);
      const sc = heightFade * twinkle;
      if (sc <= 0.05) continue;

      ctx.save();
      ctx.globalAlpha *= heightFade * (wantFront ? 1.0 : 0.76);
      drawFourPointStar(
        ctx,
        pos.x,
        pos.y,
        st.r * sc * s,
        st.r * 1.15 * sc * s,
        0,
        st.fill,
        st.edge,
        1.8 * s,
        0.22,
      );
      ctx.restore();
    }

    ctx.restore();
  };

  renderPass(false);
  renderPass(true);
}

/**
 * 3) 士兵 Pawn（中间镂空拱门内部）—— 纯 Canvas 矢量 Path2D 逐帧精确实现视频【右下角】8 帧 NopiA 原画火焰
 * 8 色分层矢量轮廓（含内外孔洞 evenodd 填充），无限高清锐利、零位图依赖、100% 复刻每一帧的火焰形态与星芒火花
 */
function drawPawnCelFlame(
  ctx: CanvasRenderingContext2D,
  t: number,
  s: number,
) {
  const frames = getCompiledFlamePaths();
  const f =
    ((Math.floor(t * PAWN_FLAME_FPS) % PAWN_FLAME_FRAMES) + PAWN_FLAME_FRAMES) %
    PAWN_FLAME_FRAMES;
  const layers = frames[f];
  if (!layers) return;

  // 归一化高度为 100，缩放到 86*s 精准契合士兵中间镂空双拱门
  const scale = 0.86 * s;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(0, -3);
  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i];
    ctx.fillStyle = layer.color;
    ctx.fill(layer.path, 'evenodd');
  }
  ctx.restore();
}

/**
 * 4) 车 Rook（城垛顶部）—— 复刻视频【左下角】：星轨彩带烟花 (Ribbon Starburst)
 * 多条细长手绘弧线光带从城垛中心向四周优雅划出，末端绽放微型放射星花与空心圆环
 */
function drawRookRibbonStarburst(
  ctx: CanvasRenderingContext2D,
  t: number,
  s: number,
) {
  const cycle = 3.0;
  const u = (t % cycle) / cycle;

  const ribbons = [
    { a: -2.5, len: 38, bend: -14, col: PAL.purple, tip: PAL.pink, d: 0.0 },
    { a: -1.8, len: 42, bend: 12, col: PAL.mint, tip: PAL.yellow, d: 0.05 },
    { a: -1.1, len: 36, bend: -10, col: PAL.pink, tip: PAL.purple, d: 0.08 },
    { a: -0.5, len: 34, bend: 13, col: PAL.yellow, tip: PAL.mint, d: 0.12 },
    { a: -2.9, len: 30, bend: 10, col: PAL.pinkSoft, tip: PAL.yellowSoft, d: 0.14 },
  ];

  for (const rb of ribbons) {
    const lu = ((u - rb.d) % 1 + 1) % 1;
    const head = easeOutCubic(clamp(lu / 0.58, 0, 1));
    const tail = easeOutCubic(clamp((lu - 0.18) / 0.62, 0, 1));
    const alpha = 1 - smoothstep(0.66, 0.92, lu);
    if (alpha <= 0.02 || head <= tail + 0.02) continue;

    const ex = Math.cos(rb.a) * rb.len;
    const ey = Math.sin(rb.a) * rb.len;
    const cx = ex * 0.5 - Math.sin(rb.a) * rb.bend;
    const cy = ey * 0.5 + Math.cos(rb.a) * rb.bend;

    const evalPt = (p: number) => {
      const ip = 1 - p;
      return {
        x: (2 * ip * p * cx + p * p * ex) * s,
        y: (2 * ip * p * cy + p * p * ey) * s,
      };
    };

    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.beginPath();
    const steps = 10;
    for (let k = 0; k <= steps; k += 1) {
      const p = lerp(tail, head, k / steps);
      const pt = evalPt(p);
      if (k === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.strokeStyle = rb.col;
    ctx.lineWidth = 2.6 * s * (1 - tail * 0.5);
    ctx.lineCap = 'round';
    ctx.stroke();

    // 末端绽放微型放射星花 / 空心圈
    const tipPt = evalPt(head);
    const burst = smoothstep(0.35, 0.72, lu) * (1 - smoothstep(0.72, 0.94, lu));
    if (burst > 0.05) {
      drawFourPointStar(
        ctx,
        tipPt.x,
        tipPt.y,
        7.5 * burst * s,
        7.5 * burst * s,
        lu * 2.5,
        rb.tip,
        PAL.purple,
        1.2 * s,
        0.2,
      );
      drawCrispRing(ctx, tipPt.x, tipPt.y, 9.5 * burst * s, rb.col, 1.0 * s, true, lu * 3);
    }
    ctx.restore();
  }

  // 中心爆点粉紫小星
  const coreP = Math.sin(clamp(u / 0.5, 0, 1) * Math.PI);
  if (coreP > 0.05) {
    drawCelOrb(ctx, 0, 0, 5.2 * coreP * s, PAL.pink, PAL.purple, 1.8 * s);
  }
}

/**
 * 5) 象 Bishop（尖顶斜切口）—— 同 NopiA 手绘风：斜切口光棱星芒与双脉冲细圆环
 */
function drawBishopPrismGlow(
  ctx: CanvasRenderingContext2D,
  t: number,
  s: number,
) {
  const u = (t * 0.45) % 1;
  // 倾斜的双层手绘细环（呼应象冠斜切口角度）
  ctx.save();
  ctx.rotate(-0.42);
  ctx.scale(1.25, 0.52);
  const r1 = lerp(8, 24, easeOutCubic(u)) * s;
  ctx.globalAlpha *= 1 - smoothstep(0.55, 0.96, u);
  drawCrispRing(ctx, 0, 0, r1, PAL.mint, 1.8 * s, false);
  ctx.restore();

  const u2 = (u + 0.5) % 1;
  ctx.save();
  ctx.rotate(-0.42);
  ctx.scale(1.25, 0.52);
  const r2 = lerp(7, 22, easeOutCubic(u2)) * s;
  ctx.globalAlpha *= 1 - smoothstep(0.55, 0.96, u2);
  drawCrispRing(ctx, 0, 0, r2, PAL.pinkSoft, 1.5 * s, true, t * 1.4);
  ctx.restore();

  // 斜切口处呼吸的薄荷绿/靛紫细长菱星
  const breath = 0.72 + 0.28 * Math.sin(t * 3.8);
  drawFourPointStar(
    ctx,
    0,
    -2 * s,
    11 * breath * s,
    18 * breath * s,
    -0.25,
    PAL.mint,
    PAL.purple,
    2.4 * s,
    0.18,
  );
  drawFourPointStar(
    ctx,
    0,
    -2 * s,
    4.5 * breath * s,
    7.5 * breath * s,
    -0.25,
    PAL.yellowSoft,
    undefined,
    0,
    0.2,
  );

  // 飘浮的 3 颗撞色小星点
  const dots = [
    { a: 0.4, r: 19, col: PAL.pink, edge: PAL.purple, sz: 5.5 },
    { a: 2.6, r: 17, col: PAL.yellow, edge: PAL.purple, sz: 4.8 },
    { a: 4.5, r: 21, col: PAL.mintSoft, edge: PAL.pink, sz: 4.2 },
  ];
  for (const d of dots) {
    const ang = d.a + t * 0.85;
    const x = Math.cos(ang) * d.r * s;
    const y = Math.sin(ang) * d.r * 0.62 * s - 4 * s;
    drawFourPointStar(ctx, x, y, d.sz * s, d.sz * s, ang, d.col, d.edge, 1.2 * s, 0.22);
  }
}

/**
 * 6) 马 Knight（立体马首鬃毛侧）—— 同 NopiA 手绘风：跃动鬃毛弧光与星尘
 */
function drawKnightManeArcs(
  ctx: CanvasRenderingContext2D,
  t: number,
  s: number,
) {
  // 两条沿马首鬃毛斜向跃动的彩色短弧光轨
  const arcs = [
    { ph: 0.0, r: 22, a0: -2.2, a1: -0.6, col: PAL.purple, inner: PAL.mint, w: 3.4 },
    { ph: 0.5, r: 27, a0: -1.9, a1: -0.3, col: PAL.pink, inner: PAL.yellow, w: 2.6 },
  ];

  for (const ac of arcs) {
    const u = ((t * 0.58 + ac.ph) % 1 + 1) % 1;
    const head = lerp(ac.a0, ac.a1, easeOutCubic(clamp(u / 0.65, 0, 1)));
    const tail = lerp(ac.a0, ac.a1, easeOutCubic(clamp((u - 0.22) / 0.65, 0, 1)));
    const alpha = 1 - smoothstep(0.68, 0.94, u);
    if (alpha <= 0.02 || head <= tail + 0.04) continue;

    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.beginPath();
    ctx.arc(0, 6 * s, ac.r * s, tail, head);
    ctx.strokeStyle = ac.col;
    ctx.lineWidth = ac.w * s;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 6 * s, ac.r * s, lerp(tail, head, 0.25), head);
    ctx.strokeStyle = ac.inner;
    ctx.lineWidth = ac.w * 0.48 * s;
    ctx.lineCap = 'round';
    ctx.stroke();

    // 弧轨前端跳跃的星芒
    const hx = Math.cos(head) * ac.r * s;
    const hy = (6 + Math.sin(head) * ac.r) * s;
    drawFourPointStar(ctx, hx, hy, 7.5 * s, 8.2 * s, head, ac.inner, ac.col, 1.5 * s, 0.22);
    ctx.restore();
  }

  // 鬃毛周围漂浮的星尘小圆球与细圆环
  const sparks = [
    { x: 16, y: -12, r: 4.2, col: PAL.yellow, edge: PAL.purple, ph: 0.3 },
    { x: -18, y: -6, r: 3.6, col: PAL.mint, edge: PAL.purple, ph: 1.9 },
    { x: 22, y: 4, r: 3.8, col: PAL.pink, edge: PAL.purple, ph: 3.5 },
  ];
  for (const sp of sparks) {
    const floatY = Math.sin(t * 3.4 + sp.ph) * 4.5;
    const pop = 0.55 + 0.45 * Math.sin(t * 4.6 + sp.ph);
    drawCelOrb(ctx, sp.x * s, (sp.y + floatY) * s, sp.r * pop * s, sp.col, sp.edge, 1.5 * s);
  }
  drawCrispRing(
    ctx,
    -12 * s,
    -16 * s,
    (4.5 + 2.5 * Math.sin(t * 2.8)) * s,
    PAL.yellowSoft,
    1.1 * s,
    false,
  );
}

/**
 * 知识库 6 枚雕刻棋子专属手绘赛璐璐特效层（NopiA 风格）
 * 与底层 SVG / WebGL Canvas 使用完全一致的 Camera3D 投影与 slice 视口映射，实现 0.0px 精准贴合。
 */
export function ChessFxOverlay({
  camera,
  viewW,
  viewH,
  anchors,
  isDark,
  onHoverKeyChange,
}: ChessFxOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestRef = useRef({ camera, viewW, viewH, anchors, isDark, onHoverKeyChange });
  latestRef.current = { camera, viewW, viewH, anchors, isDark, onHoverKeyChange };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // 鼠标指针位置与每枚棋子独立的 hover 渐入/渐出权重 + 起播时间
    const pointer = { x: -9999, y: -9999, active: false };
    const hoverGain = new Map<string, number>();
    const hoverStartSec = new Map<string, number>();
    let prevHoveredKey: string | null = null;

    const FOREGROUND_UI_SELECTOR =
      '.ks-kb, .ks-overview, .ks-empty, button, input, textarea, select, a, [role="button"], header, nav';

    const onPointerMove = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && typeof target.closest === 'function' && target.closest(FOREGROUND_UI_SELECTOR)) {
        pointer.active = false;
        return;
      }
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
    };

    const onPointerLeave = () => {
      pointer.active = false;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave);
    window.addEventListener('blur', onPointerLeave);

    let rafId = 0;
    let lastNow = performance.now();
    const startAt = lastNow;

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) * 0.001));
      lastNow = now;
      const { camera: cam, viewW: vw, viewH: vh, anchors: items } = latestRef.current;
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const pw = Math.round(rect.width * dpr);
        const ph = Math.round(rect.height * dpr);
        if (canvas.width !== pw || canvas.height !== ph) {
          canvas.width = pw;
          canvas.height = ph;
        }

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, rect.width, rect.height);

        // 与 SVG preserveAspectRatio="xMidYMid slice" & WebGL uViewMap 100% 一致的坐标变换
        const sliceScale = Math.max(rect.width / vw, rect.height / vh);
        const offX = (rect.width - vw * sliceScale) * 0.5;
        const offY = (rect.height - vh * sliceScale) * 0.5;

        const elapsed = (now - startAt) * 0.001;
        const sinYaw = Math.sin(cam.yaw);
        const cosYaw = Math.cos(cam.yaw);
        const sinTilt = Math.sin(cam.tilt);
        const cosTilt = Math.cos(cam.tilt);

        // 1) 投影全部 6 枚棋子的屏幕包围盒（用于精确 hover 命中检测，近处前排棋子优先命中）
        const projected = items
          .map((item) => {
            const carveReady = smoothstep(0.76, 0.99, item.carveProgress) * item.opacity;
            if (carveReady <= 0.01) return null;

            const pt = cam.project(item.wx, item.wy, item.wz);
            const fwd = item.wx * sinYaw + item.wz * cosYaw;
            const depth = Math.max(0.6, (cam.eye - item.wy) * sinTilt + fwd * cosTilt);
            const perspScale = clamp((cam.focal / depth) / 82, 0.65, 1.85);

            // 计算棋子本体在屏幕上的精确垂直与水平包围盒（用于 hover 检测）
            const botP = cam.project(item.baseX, item.baseY, item.baseZ);
            const topP = cam.project(
              item.baseX,
              item.baseY + item.pillarHeight,
              item.baseZ,
            );
            const botFwd = item.baseX * sinYaw + item.baseZ * cosYaw;
            const botDepth = Math.max(
              0.6,
              (cam.eye - item.baseY) * sinTilt + botFwd * cosTilt,
            );
            const halfW =
              ((item.pillarSize * 0.44 * cam.focal) / botDepth) * sliceScale;
            const hitX = offX + botP.x * sliceScale;
            const hitTopY = offY + topP.y * sliceScale - halfW * 0.25;
            const hitBotY = offY + botP.y * sliceScale + halfW * 0.22;

            return {
              item,
              carveReady,
              sx: offX + pt.x * sliceScale,
              sy: offY + pt.y * sliceScale,
              scale: perspScale * sliceScale,
              depth,
              hitX,
              hitHalfW: Math.max(24, halfW),
              hitTopY,
              hitBotY,
            };
          })
          .filter((v): v is NonNullable<typeof v> => v !== null);

        // 2) 按深度从近到远命中检测当前悬停的棋子
        let hoveredKey: string | null = null;
        if (pointer.active) {
          const lx = pointer.x - rect.left;
          const ly = pointer.y - rect.top;
          const frontToBack = [...projected].sort((a, b) => a.depth - b.depth);
          for (const p of frontToBack) {
            if (
              Math.abs(lx - p.hitX) <= p.hitHalfW &&
              ly >= p.hitTopY &&
              ly <= p.hitBotY
            ) {
              hoveredKey = p.item.key;
              break;
            }
          }
        }

        // 新悬停到某枚棋子时，若之前已完全淡出则重置起播时间，从第 0 帧完整绽放
        if (hoveredKey !== prevHoveredKey) {
          if (hoveredKey && (hoverGain.get(hoveredKey) ?? 0) < 0.08) {
            hoverStartSec.set(hoveredKey, elapsed);
          }
          latestRef.current.onHoverKeyChange?.(hoveredKey);
        }
        prevHoveredKey = hoveredKey;

        // 3) 按深度从远到近绘制激活中的棋子特效（未 hover 时完全静默隐藏）
        const backToFront = [...projected].sort((a, b) => b.depth - a.depth);
        for (const p of backToFront) {
          const key = p.item.key;
          const isHovered = key === hoveredKey;
          const curGain = hoverGain.get(key) ?? 0;
          const nextGain = isHovered
            ? Math.min(1, curGain + dt / 0.16)
            : Math.max(0, curGain - dt / 0.24);
          hoverGain.set(key, nextGain);

          const reveal = p.carveReady * smoothstep(0, 1, nextGain);
          if (reveal <= 0.01) continue;

          const startSec = hoverStartSec.get(key) ?? elapsed;
          const t = reducedMotion ? 0.65 : Math.max(0, elapsed - startSec);
          ctx.save();
          ctx.translate(p.sx, p.sy);
          ctx.globalAlpha = reveal;

          switch (p.item.kind) {
            case 'queen':
              drawQueenSparkleCluster(ctx, t, p.scale);
              break;
            case 'king':
              drawKingCapsuleOrbits(ctx, t, p.scale);
              break;
            case 'pawn':
              drawPawnCelFlame(ctx, t, p.scale);
              break;
            case 'rook':
              drawRookRibbonStarburst(ctx, t, p.scale * 1.25);
              break;
            case 'bishop':
              drawBishopPrismGlow(ctx, t, p.scale * 1.08);
              break;
            case 'knight':
              drawKnightManeArcs(ctx, t, p.scale * 1.32);
              break;
          }
          ctx.restore();
        }
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('blur', onPointerLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 3,
      }}
    />
  );
}
