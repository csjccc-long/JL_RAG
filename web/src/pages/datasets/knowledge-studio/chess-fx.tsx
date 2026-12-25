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
  | 'bishop' // 0,2 后排右：象/教皇（中部）-> 与皇后同风格：从中间迸发 3D 立体赛璐璐小十字架簇爆
  | 'queen' // 1,0 前排左：王后（王冠顶部）-> 视频左上角：王冠星芒簇爆
  | 'king' // 1,1 前排中：国王（底部基座 360° 环绕）-> 同风格：细长纯色圣剑环绕棋子一圈疾刺插地与冲击波余震
  | 'knight' // 1,2 前排右：马（立体马首）-> 同风格：周围迸发星座星图与星轨连线
  | 'crown' // 2,2 后排右（马后方左侧）：皇庭权冠
  | 'none'; // 不挂载 2D 悬停特效（保留 3D 水晶晕染交互）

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
 * 2) 国王 King —— NopiA 赛璐璐风格「圣剑环阵」：
 * 12 把同调色盘撞色手绘圣剑错峰从上方高空甩出、在空中自然旋转并带弧形风痕，
 * 随后剑尖精准向下、微倾角度围绕国王棋子 360° 一圈深深插入地面，
 * 触发高频剑身余震、赛璐璐椭圆冲击波与四角星芒火花（背面经国王实体精确反裁剪，零穿模）。
 */
function drawKingCapsuleOrbits(
  ctx: CanvasRenderingContext2D,
  t: number,
  s: number,
) {
  const kingBodyH = 124 * s;
  const ringCenterY = 8 * s;

  // 国王实体真实收腰半径（用于背面精确反裁剪遮罩，确保插在国王身后的剑 100% 被遮挡、零穿模）
  const kingSolidRadiusAt = (h: number): number => {
    const u = clamp(h, 0, 1);
    const flareBot = Math.pow(1 - u, 2.35) * 23;
    const flareTop = Math.pow(Math.max(0, u - 0.62) / 0.38, 1.8) * 6.5;
    return (22.5 + flareBot + flareTop) * s;
  };

  /** 精确贴合国王柱身、圆底座与王冠的反裁剪遮罩 */
  const applyBehindKingClip = () => {
    ctx.beginPath();
    ctx.rect(-240 * s, -300 * s, 480 * s, 380 * s);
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

  /** 绘制 NopiA 赛璐璐风格细长纯色圣剑（局部坐标：原点 (0,0) 在剑身质心，+Y 指向剑尖，-Y 指向剑柄） */
  const drawNopiaSword = (
    len: number,
    color: string,
    embedRatio: number, // 0 = 空中完整剑身，>0 = 剑尖已没入地面比例
  ) => {
    const halfL = len * 0.5;
    const tipY = halfL;
    const guardY = -halfL * 0.52;
    const pommelY = -halfL;
    const bladeW = len * 0.048;
    const guardW = len * 0.155;
    const guardH = len * 0.026;
    const hiltW = len * 0.022;
    const pommelR = len * 0.036;

    ctx.save();
    // 若已插入地面，沿剑轴将剑尖末端裁剪隐藏，营造真实“没入石板”的插地感
    if (embedRatio > 0) {
      const cutY = tipY - len * embedRatio;
      ctx.beginPath();
      ctx.rect(-len, -len, len * 2, len + cutY);
      ctx.clip();
    }

    ctx.fillStyle = color;

    // 1) 细长双刃剑身（纯色利落菱刃）
    ctx.beginPath();
    ctx.moveTo(0, tipY);
    ctx.lineTo(-bladeW, tipY - len * 0.13);
    ctx.lineTo(-bladeW * 0.82, guardY);
    ctx.lineTo(bladeW * 0.82, guardY);
    ctx.lineTo(bladeW, tipY - len * 0.13);
    ctx.closePath();
    ctx.fill();

    // 2) 纤细利落十字护手（微尖翼造型）
    ctx.beginPath();
    ctx.moveTo(-guardW, guardY);
    ctx.lineTo(-guardW * 0.36, guardY - guardH);
    ctx.lineTo(guardW * 0.36, guardY - guardH);
    ctx.lineTo(guardW, guardY);
    ctx.lineTo(guardW * 0.36, guardY + guardH);
    ctx.lineTo(-guardW * 0.36, guardY + guardH);
    ctx.closePath();
    ctx.fill();

    // 3) 细长剑柄
    ctx.beginPath();
    ctx.roundRect(
      -hiltW,
      pommelY + pommelR * 1.1,
      hiltW * 2,
      guardY - (pommelY + pommelR * 1.1),
      hiltW,
    );
    ctx.fill();

    // 4) 精致菱形剑首
    ctx.beginPath();
    ctx.moveTo(0, pommelY);
    ctx.lineTo(pommelR, pommelY + pommelR * 1.15);
    ctx.lineTo(0, pommelY + pommelR * 2.2);
    ctx.lineTo(-pommelR, pommelY + pommelR * 1.15);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  };

  // 12 把围绕国王棋子 360° 一圈的细长纯色圣剑配置（去掉高空甩落前半段，直接短距疾刺插地 + 冲击波余震微光）
  const swords = [
    { theta: 0.22, rx: 74, delay: 0.0, stabDur: 0.11, len: 80, tilt: 0.22, col: PAL.mint, spk: PAL.pink },
    { theta: 1.05, rx: 68, delay: 0.05, stabDur: 0.11, len: 84, tilt: 0.12, col: PAL.pink, spk: PAL.yellowSoft },
    { theta: 1.98, rx: 70, delay: 0.03, stabDur: 0.11, len: 86, tilt: -0.1, col: PAL.yellow, spk: PAL.purple },
    { theta: 2.86, rx: 76, delay: 0.09, stabDur: 0.11, len: 78, tilt: -0.24, col: PAL.purple, spk: PAL.mint },
    { theta: 3.55, rx: 74, delay: 0.13, stabDur: 0.11, len: 72, tilt: -0.2, col: PAL.pinkSoft, spk: PAL.white },
    { theta: 4.22, rx: 66, delay: 0.17, stabDur: 0.11, len: 70, tilt: -0.08, col: PAL.mint, spk: PAL.purple },
    { theta: 4.88, rx: 66, delay: 0.11, stabDur: 0.11, len: 70, tilt: 0.06, col: PAL.violet, spk: PAL.yellowSoft },
    { theta: 5.56, rx: 74, delay: 0.21, stabDur: 0.11, len: 74, tilt: 0.2, col: PAL.pink, spk: PAL.mintSoft },
    // 第二波外圈补位 4 把
    { theta: 0.62, rx: 88, delay: 0.24, stabDur: 0.11, len: 76, tilt: 0.26, col: PAL.purple, spk: PAL.yellow },
    { theta: 2.42, rx: 88, delay: 0.28, stabDur: 0.11, len: 76, tilt: -0.26, col: PAL.mintSoft, spk: PAL.pink },
    { theta: 3.88, rx: 84, delay: 0.32, stabDur: 0.11, len: 68, tilt: -0.16, col: PAL.yellowSoft, spk: PAL.purple },
    { theta: 5.22, rx: 84, delay: 0.36, stabDur: 0.11, len: 68, tilt: 0.16, col: PAL.violet, spk: PAL.mint },
  ];

  // 透视排序：先画背面半圈（经过国王实体反裁剪遮挡），再画正面半圈
  const renderPass = (wantFront: boolean) => {
    ctx.save();
    if (!wantFront) applyBehindKingClip();

    // 同半圈内按深度从远到近排序（sin(theta) 从小到大）
    const ordered = swords
      .filter((sw) => (Math.sin(sw.theta) >= 0) === wantFront)
      .sort((a, b) => Math.sin(a.theta) - Math.sin(b.theta));

    for (const sw of ordered) {
      const localT = t - sw.delay;
      if (localT < 0) continue;

      const sinA = Math.sin(sw.theta);
      const cosA = Math.cos(sw.theta);
      // 3D 透视深度缩放（前排剑略大、后排剑略小）
      const depthScale = lerp(0.84, 1.08, sinA * 0.5 + 0.5);
      const swordLen = sw.len * depthScale * s;

      // 最终插地落点坐标（剑尖插入点）
      const groundX = cosA * sw.rx * s;
      const groundY = ringCenterY + sinA * sw.rx * 0.31 * s;
      // 插稳时剑身质心位于落点沿插入倾角反方向偏移处
      const embedRatio = 0.16;
      const halfOffset = swordLen * (0.5 - embedRatio);

      if (localT < sw.stabDur) {
        // 仅保留干脆利落的最后瞬刺入地段（无高空甩落与空中翻滚）
        const u = clamp(localT / sw.stabDur, 0, 1);
        const stabEase = 1 - Math.pow(1 - u, 3);
        const lift = (1 - stabEase) * 26 * depthScale * s;
        const curCx = groundX + Math.sin(sw.tilt) * (halfOffset + lift);
        const curCy = groundY - Math.cos(sw.tilt) * (halfOffset + lift);

        ctx.save();
        ctx.globalAlpha *= smoothstep(0, 0.35, u) * (wantFront ? 1.0 : 0.82);
        ctx.translate(curCx, curCy);
        ctx.rotate(sw.tilt);
        drawNopiaSword(swordLen, sw.col, embedRatio * stabEase);
        ctx.restore();
      } else {
        // ── 后半段主体：插地冲击波 + 高频阻尼震颤 + 环绕稳固剑阵微光 ──
        const afterT = localT - sw.stabDur;

        // 1) 地面插点微阴影椭圆（让每把剑扎实“钉”在棋子周围）
        ctx.save();
        ctx.globalAlpha *= wantFront ? 0.5 : 0.34;
        ctx.beginPath();
        ctx.ellipse(
          groundX,
          groundY + 1.2 * s,
          swordLen * 0.1,
          swordLen * 0.036,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fillStyle = PAL.purpleDeep;
        ctx.fill();
        ctx.restore();

        // 2) 插地瞬间 NopiA 冲击波椭圆环 + 飞溅星点（0 ~ 0.48s）
        if (afterT < 0.48) {
          const iu = clamp(afterT / 0.48, 0, 1);
          const ringFade = 1 - smoothstep(0.32, 1, iu);
          const rx = lerp(4, 22, easeOutCubic(iu)) * depthScale * s;
          const ry = rx * 0.34;

          ctx.save();
          ctx.globalAlpha *= ringFade * (wantFront ? 0.95 : 0.65);
          ctx.beginPath();
          ctx.ellipse(groundX, groundY, rx, ry, 0, 0, Math.PI * 2);
          ctx.strokeStyle = sw.col;
          ctx.lineWidth = lerp(2.2, 0.8, iu) * s;
          ctx.stroke();

          // 插点核心四角星芒闪光
          const starR = Math.sin(iu * Math.PI) * 10 * depthScale * s;
          if (starR > 0.8) {
            drawFourPointStar(
              ctx,
              groundX,
              groundY - 2 * s,
              starR,
              starR * 0.72,
              0,
              PAL.white,
              sw.col,
              1.0 * s,
              0.24,
            );
          }

          // 3 颗弹跳飞溅的撞色小泡泡星点
          for (let k = 0; k < 3; k += 1) {
            const spAngle = -Math.PI * (0.2 + k * 0.3) + (sw.theta % 0.4);
            const dist = easeOutCubic(iu) * (15 + k * 5) * depthScale * s;
            const px = groundX + Math.cos(spAngle) * dist;
            const py =
              groundY +
              Math.sin(spAngle) * dist * 0.65 -
              Math.sin(iu * Math.PI) * 8 * s;
            const pr = (3.0 - k * 0.55) * ringFade * depthScale * s;
            drawCelOrb(
              ctx,
              px,
              py,
              pr,
              k === 0 ? sw.spk : k === 1 ? PAL.yellowSoft : PAL.white,
              undefined,
              0,
            );
          }
          ctx.restore();
        }

        // 3) 剑身插地高频弹性余震（沿插入倾角轻微摆动后迅速归零稳固）
        const quiver =
          afterT < 0.75
            ? Math.sin(afterT * 44) * Math.exp(-afterT * 8.5) * 0.085
            : 0;
        const settleAngle = sw.tilt + quiver;
        const curCx = groundX + Math.sin(settleAngle) * halfOffset;
        const curCy = groundY - Math.cos(settleAngle) * halfOffset;

        ctx.save();
        ctx.globalAlpha *= wantFront ? 1.0 : 0.82;
        ctx.translate(curCx, curCy);
        ctx.rotate(settleAngle);
        drawNopiaSword(swordLen, sw.col, embedRatio);
        ctx.restore();

        // 4) 插稳后周期性掠过剑身的精致四角星微光（让剑阵保持鲜活灵动）
        const glintCycle = ((t * 0.65 + sw.theta * 0.37) % 1 + 1) % 1;
        if (afterT > 0.35 && glintCycle < 0.24) {
          const gp = Math.sin((glintCycle / 0.24) * Math.PI);
          const glintX = curCx - Math.sin(settleAngle) * swordLen * 0.14;
          const glintY = curCy + Math.cos(settleAngle) * swordLen * 0.14;
          ctx.save();
          ctx.globalAlpha *= gp * (wantFront ? 0.95 : 0.6);
          drawFourPointStar(
            ctx,
            glintX,
            glintY,
            7.0 * gp * depthScale * s,
            7.0 * gp * depthScale * s,
            glintCycle * 2.2,
            PAL.white,
            sw.spk,
            0.9 * s,
            0.22,
          );
          ctx.restore();
        }
      }
    }

    ctx.restore();
  };

  // 先绘背面半圈（被国王实体自然遮挡），再绘正面半圈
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
 * 5) 教皇 / 象 Bishop —— 与皇后一致的 NopiA 赛璐璐风格：
 * 纯粹的 2D 呈现 3D 立体挤出质感小十字架（无闪光、无杂乱圆环），
 * 围绕教皇棋子中间腰身 360° 向外散开并沿 3D 轴自然翻滚，背面经棋子实体精确反裁剪遮挡，立体零穿模。
 */
function drawBishopPrismGlow(
  ctx: CanvasRenderingContext2D,
  t: number,
  s: number,
) {
  /** 教皇棋子实体反裁剪遮罩（锚点位于棋子正中间 y=0，向上约 64*s，向下约 62*s） */
  const applyBehindBishopClip = () => {
    ctx.beginPath();
    ctx.rect(-200 * s, -160 * s, 400 * s, 320 * s);
    // 贴合教皇棋子中段柱身与冠/底座轮廓，确保背后散出的十字架被棋子自然遮挡
    ctx.moveTo(-22 * s, 58 * s);
    ctx.lineTo(-17 * s, 18 * s);
    ctx.lineTo(-16 * s, -22 * s);
    ctx.lineTo(-20 * s, -54 * s);
    ctx.lineTo(20 * s, -54 * s);
    ctx.lineTo(16 * s, -22 * s);
    ctx.lineTo(17 * s, 18 * s);
    ctx.lineTo(22 * s, 58 * s);
    ctx.closePath();
    ctx.clip('evenodd');
  };

  /** 绘制 2D 呈现 3D 挤出立体感的小十字架（实时 3D 旋转 + 侧壁体积着色 + NopiA 赛璐璐硬描边） */
  const drawCross3D = (
    cx: number,
    cy: number,
    size: number,
    rx: number,
    ry: number,
    rz: number,
    faceColor: string,
    sideColor: string,
  ) => {
    if (size < 1.2) return;
    const armW = size * 0.28;
    const topH = size * 0.72;
    const botH = size * 1.05;
    const sideW = size * 0.76;
    const thick = size * 0.34;

    const poly2D: Array<[number, number]> = [
      [-armW, -topH],
      [armW, -topH],
      [armW, -armW],
      [sideW, -armW],
      [sideW, armW],
      [armW, armW],
      [armW, botH],
      [-armW, botH],
      [-armW, armW],
      [-sideW, armW],
      [-sideW, -armW],
      [-armW, -armW],
    ];

    const cxR = Math.cos(rx),
      sxR = Math.sin(rx);
    const cyR = Math.cos(ry),
      syR = Math.sin(ry);
    const czR = Math.cos(rz),
      szR = Math.sin(rz);

    const projectPt = (x: number, y: number, z: number): [number, number, number] => {
      const y1 = y * cxR - z * sxR;
      const z1 = y * sxR + z * cxR;
      const x2 = x * cyR + z1 * syR;
      const z2 = -x * syR + z1 * cyR;
      const x3 = x2 * czR - y1 * szR;
      const y3 = x2 * szR + y1 * czR;
      const persp = 1 / (1 - z2 / (size * 7.2));
      return [cx + x3 * persp, cy + y3 * persp, z2];
    };

    const frontPts = poly2D.map(([x, y]) => projectPt(x, y, thick * 0.5));
    const backPts = poly2D.map(([x, y]) => projectPt(x, y, -thick * 0.5));

    let signedArea = 0;
    for (let i = 0; i < frontPts.length; i += 1) {
      const a = frontPts[i];
      const b = frontPts[(i + 1) % frontPts.length];
      signedArea += a[0] * b[1] - b[0] * a[1];
    }
    const frontFacesCamera = signedArea >= 0;
    const capFront = frontFacesCamera ? frontPts : backPts;
    const capBack = frontFacesCamera ? backPts : frontPts;

    const strokeW = Math.max(0.95, size * 0.11);

    // 1) 3D 挤出侧壁（按深度从远到近绘制）
    const n = poly2D.length;
    const quads: Array<{ pts: Array<[number, number]>; z: number; shade: boolean }> = [];
    for (let i = 0; i < n; i += 1) {
      const j = (i + 1) % n;
      const f0 = capFront[i];
      const f1 = capFront[j];
      const b1 = capBack[j];
      const b0 = capBack[i];
      const avgZ = (f0[2] + f1[2] + b0[2] + b1[2]) * 0.25;
      quads.push({
        pts: [
          [f0[0], f0[1]],
          [f1[0], f1[1]],
          [b1[0], b1[1]],
          [b0[0], b0[1]],
        ],
        z: avgZ,
        shade: i % 2 === 1,
      });
    }
    quads.sort((a, b) => a.z - b.z);

    ctx.save();
    ctx.lineJoin = 'round';
    for (const q of quads) {
      ctx.beginPath();
      ctx.moveTo(q.pts[0][0], q.pts[0][1]);
      ctx.lineTo(q.pts[1][0], q.pts[1][1]);
      ctx.lineTo(q.pts[2][0], q.pts[2][1]);
      ctx.lineTo(q.pts[3][0], q.pts[3][1]);
      ctx.closePath();
      ctx.fillStyle = q.shade ? PAL.purpleDeep : sideColor;
      ctx.fill();
      ctx.strokeStyle = PAL.purpleDeep;
      ctx.lineWidth = strokeW * 0.75;
      ctx.stroke();
    }

    // 2) 朝向镜头的高饱和正面
    ctx.beginPath();
    ctx.moveTo(capFront[0][0], capFront[0][1]);
    for (let i = 1; i < n; i += 1) {
      ctx.lineTo(capFront[i][0], capFront[i][1]);
    }
    ctx.closePath();
    ctx.fillStyle = faceColor;
    ctx.fill();
    ctx.strokeStyle = PAL.purpleDeep;
    ctx.lineWidth = strokeW;
    ctx.stroke();
    ctx.restore();
  };

  // 12 枚 3D 小十字架：围绕教皇棋子中间腰身 360° 水平环绕向外散开（带轻微上下层次与持续 3D 自转）
  const period = 2.2;
  const crosses = [
    { ph: 0.0, theta: 0.25, r0: 18, r1: 58, y0: -4, y1: -18, sz: 8.6, rx: 0.4, ry: 0.2, rz: 0.1, vx: 2.6, vy: 4.0, vz: 1.4, face: PAL.mint, side: PAL.purple },
    { ph: 0.08, theta: 0.85, r0: 17, r1: 54, y0: 4, y1: 12, sz: 8.2, rx: -0.3, ry: 0.6, rz: -0.2, vx: -3.0, vy: 3.6, vz: -1.6, face: PAL.yellowSoft, side: PAL.pink },
    { ph: 0.16, theta: 1.55, r0: 18, r1: 52, y0: -2, y1: -12, sz: 8.8, rx: 0.5, ry: -0.4, rz: 0.3, vx: 2.8, vy: -3.8, vz: 1.5, face: PAL.pink, side: PAL.purple },
    { ph: 0.24, theta: 2.2, r0: 17, r1: 56, y0: 5, y1: 16, sz: 8.0, rx: -0.5, ry: 0.3, rz: 0.2, vx: 2.4, vy: 4.2, vz: -1.4, face: PAL.white, side: PAL.violet },
    { ph: 0.32, theta: 2.88, r0: 18, r1: 60, y0: -5, y1: -16, sz: 8.4, rx: 0.2, ry: -0.6, rz: -0.3, vx: -2.6, vy: -3.7, vz: 1.8, face: PAL.mintSoft, side: PAL.purple },
    { ph: 0.4, theta: 3.55, r0: 18, r1: 56, y0: 2, y1: -14, sz: 7.4, rx: 0.6, ry: 0.5, rz: 0.1, vx: 3.2, vy: 3.4, vz: -1.5, face: PAL.yellow, side: PAL.purple },
    { ph: 0.48, theta: 4.18, r0: 17, r1: 52, y0: -6, y1: -22, sz: 7.2, rx: -0.4, ry: -0.5, rz: 0.4, vx: -2.9, vy: 3.9, vz: 1.6, face: PAL.pinkSoft, side: PAL.purple },
    { ph: 0.56, theta: 4.78, r0: 17, r1: 50, y0: 3, y1: -10, sz: 7.0, rx: 0.3, ry: 0.7, rz: -0.2, vx: 2.7, vy: -4.2, vz: -1.4, face: PAL.mint, side: PAL.purple },
    { ph: 0.64, theta: 5.38, r0: 18, r1: 54, y0: -3, y1: -18, sz: 7.4, rx: -0.6, ry: 0.2, rz: 0.3, vx: -2.5, vy: 3.5, vz: 1.7, face: PAL.white, side: PAL.pink },
    { ph: 0.72, theta: 5.95, r0: 18, r1: 58, y0: 4, y1: 14, sz: 8.0, rx: 0.4, ry: -0.3, rz: 0.1, vx: 3.0, vy: 4.4, vz: 1.3, face: PAL.yellowSoft, side: PAL.purple },
    { ph: 0.82, theta: 1.18, r0: 16, r1: 62, y0: -7, y1: -24, sz: 7.8, rx: 0.5, ry: 0.4, rz: -0.2, vx: -2.8, vy: 4.1, vz: 1.5, face: PAL.violet, side: PAL.purpleDeep },
    { ph: 0.91, theta: 2.55, r0: 16, r1: 60, y0: -6, y1: -20, sz: 7.6, rx: -0.4, ry: 0.5, rz: 0.2, vx: 2.9, vy: -3.6, vz: -1.6, face: PAL.pink, side: PAL.purple },
  ];

  // 前后双遍渲染：背面半圈经教皇棋子实体反裁剪遮挡，正面半圈叠于棋子前方
  const renderPass = (wantFront: boolean) => {
    ctx.save();
    if (!wantFront) applyBehindBishopClip();

    const ordered = crosses
      .filter((cr) => (Math.sin(cr.theta) >= 0) === wantFront)
      .sort((a, b) => Math.sin(a.theta) - Math.sin(b.theta));

    for (const cr of ordered) {
      const cu = ((t / period + cr.ph) % 1 + 1) % 1;
      const spread = easeOutCubic(clamp(cu / 0.82, 0, 1));
      const popScale =
        cu < 0.16
          ? smoothstep(0, 0.16, cu) * 1.08
          : cu < 0.74
            ? lerp(1.08, 0.92, (cu - 0.16) / 0.58)
            : lerp(0.92, 0, (cu - 0.74) / 0.26);
      const alpha = smoothstep(0, 0.1, cu) * (1 - smoothstep(0.7, 0.96, cu));
      if (alpha <= 0.02 || popScale <= 0.05) continue;

      const sinA = Math.sin(cr.theta);
      const cosA = Math.cos(cr.theta);
      const depthScale = lerp(0.82, 1.1, sinA * 0.5 + 0.5);
      // 从棋子中段腰身半径 r0 水平环绕向外扩散至 r1
      const radius = lerp(cr.r0, cr.r1, spread) * s;
      const x = cosA * radius;
      const y =
        lerp(cr.y0, cr.y1, spread) * s + sinA * radius * 0.34;

      ctx.save();
      ctx.globalAlpha *= alpha * (wantFront ? 1.0 : 0.84);
      drawCross3D(
        x,
        y,
        cr.sz * popScale * depthScale * s,
        cr.rx + cu * cr.vx,
        cr.ry + cu * cr.vy,
        cr.rz + cu * cr.vz,
        cr.face,
        cr.side,
      );
      ctx.restore();
    }

    ctx.restore();
  };

  renderPass(false);
  renderPass(true);
}

/**
 * 6) 马 Knight（前排右）—— 同 NopiA 手绘风：周围迸发出分组独立、留白清晰的星座星图
 * 分为 3 组互不相连的独立星座折线（左上天马折线、右上星弓、右下星角）+ 散落孤星点缀，避免连成一整张网。
 */
function drawKnightConstellation(
  ctx: CanvasRenderingContext2D,
  t: number,
  s: number,
) {
  // 3 组彼此独立的星座（每组 3~4 颗星，仅组内连线，组间留白分明）
  const constellations = [
    {
      // 星座 A（左上方：经典 4 星折线）
      delay: 0.0,
      lineCol: PAL.mintSoft,
      stars: [
        { x: -72, y: -22, r: 7.8, main: true, col: PAL.mint, edge: PAL.purple, ph: 0.2 },
        { x: -52, y: -44, r: 5.4, main: false, col: PAL.white, edge: PAL.purple, ph: 1.0 },
        { x: -34, y: -32, r: 8.6, main: true, col: PAL.yellowSoft, edge: PAL.purple, ph: 1.8 },
        { x: -24, y: -58, r: 5.6, main: false, col: PAL.pinkSoft, edge: PAL.purple, ph: 2.5 },
      ],
      edges: [
        [0, 1],
        [1, 2],
        [2, 3],
      ] as Array<[number, number]>,
    },
    {
      // 星座 B（右上方：4 星舒展星弓）
      delay: 0.1,
      lineCol: PAL.yellowSoft,
      stars: [
        { x: 24, y: -58, r: 5.8, main: false, col: PAL.yellow, edge: PAL.purple, ph: 0.6 },
        { x: 48, y: -46, r: 9.0, main: true, col: PAL.pink, edge: PAL.purple, ph: 1.4 },
        { x: 70, y: -26, r: 5.4, main: false, col: PAL.white, edge: PAL.purple, ph: 2.2 },
        { x: 56, y: -10, r: 7.4, main: true, col: PAL.mintSoft, edge: PAL.purple, ph: 3.1 },
      ],
      edges: [
        [0, 1],
        [1, 2],
        [1, 3],
      ] as Array<[number, number]>,
    },
    {
      // 星座 C（左下方/右下方：3 星轻盈折角）
      delay: 0.18,
      lineCol: PAL.pinkSoft,
      stars: [
        { x: -64, y: 24, r: 6.2, main: false, col: PAL.pinkSoft, edge: PAL.purple, ph: 0.9 },
        { x: -42, y: 40, r: 8.0, main: true, col: PAL.mint, edge: PAL.purple, ph: 2.0 },
        { x: -18, y: 34, r: 5.2, main: false, col: PAL.yellowSoft, edge: PAL.purple, ph: 3.4 },
      ],
      edges: [
        [0, 1],
        [1, 2],
      ] as Array<[number, number]>,
    },
  ];

  // 右下与外围点缀的 4 颗独立孤星（不连线，增强星图层次与呼吸感）
  const soloStars = [
    { x: 46, y: 32, r: 7.6, main: true, col: PAL.yellowSoft, edge: PAL.purple, ph: 0.4, delay: 0.2 },
    { x: 70, y: 18, r: 4.6, main: false, col: PAL.mint, edge: PAL.purple, ph: 1.7, delay: 0.26 },
    { x: 2, y: -70, r: 5.0, main: false, col: PAL.white, edge: PAL.purple, ph: 2.9, delay: 0.14 },
    { x: 24, y: 44, r: 4.4, main: false, col: PAL.pink, edge: PAL.purple, ph: 3.8, delay: 0.3 },
  ];

  const drawStarNode = (
    px: number,
    py: number,
    r: number,
    main: boolean,
    col: string,
    edge: string,
    ready: number,
    ph: number,
  ) => {
    if (ready <= 0.02) return;
    const twinkle = 0.85 + 0.15 * Math.sin(t * 4.2 + ph * 2.1);
    const rr = r * ready * twinkle * s;
    ctx.save();
    ctx.globalAlpha *= smoothstep(0, 0.25, ready);
    if (main) {
      drawCrispRing(ctx, px, py, rr * 1.15, col, 0.95 * s, false);
      drawFourPointStar(ctx, px, py, rr, rr * 1.12, 0, col, edge, 1.45 * s, 0.22);
      drawFourPointStar(ctx, px, py, rr * 0.4, rr * 0.4, 0, PAL.white, undefined, 0, 0.25);
    } else {
      drawCelOrb(ctx, px, py, rr * 0.56, col, edge, 1.3 * s);
    }
    ctx.restore();
  };

  // 逐组绘制独立星座（先组内连线，再组内星点）
  for (let g = 0; g < constellations.length; g += 1) {
    const group = constellations[g];
    const pts = group.stars.map((st, idx) => {
      const ready = easeOutCubic(clamp((t - group.delay - idx * 0.04) / 0.38, 0, 1));
      const fx = Math.sin(t * 1.5 + st.ph) * 2.0;
      const fy = Math.cos(t * 1.35 + st.ph * 1.2) * 2.4;
      return {
        x: (st.x + fx) * ready * s,
        y: (st.y + fy) * ready * s,
        ready,
      };
    });

    // 组内纤细星座连线（清晰留白，绝不跨组乱连）
    ctx.save();
    ctx.lineCap = 'round';
    for (let e = 0; e < group.edges.length; e += 1) {
      const [aIdx, bIdx] = group.edges[e];
      const pa = pts[aIdx];
      const pb = pts[bIdx];
      const edgeU = easeOutCubic(clamp((t - group.delay - 0.14 - e * 0.05) / 0.28, 0, 1));
      if (edgeU <= 0.01) continue;

      const ex = lerp(pa.x, pb.x, edgeU);
      const ey = lerp(pa.y, pb.y, edgeU);

      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(ex, ey);
      ctx.strokeStyle = PAL.purpleDeep;
      ctx.globalAlpha = 0.34 * edgeU;
      ctx.lineWidth = 2.4 * s;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(ex, ey);
      ctx.strokeStyle = group.lineCol;
      ctx.globalAlpha = 0.9 * edgeU;
      ctx.lineWidth = 1.3 * s;
      ctx.stroke();

      if (edgeU > 0.95) {
        const pulseU = ((t * 0.55 + g * 0.31 + e * 0.22) % 1 + 1) % 1;
        ctx.globalAlpha = Math.sin(pulseU * Math.PI) * 0.9;
        drawCelOrb(
          ctx,
          lerp(pa.x, pb.x, pulseU),
          lerp(pa.y, pb.y, pulseU),
          1.7 * s,
          PAL.white,
          undefined,
          0,
        );
      }
    }
    ctx.restore();

    for (let i = 0; i < group.stars.length; i += 1) {
      const st = group.stars[i];
      const p = pts[i];
      drawStarNode(p.x, p.y, st.r, st.main, st.col, st.edge, p.ready, st.ph);
    }
  }

  // 绘制独立孤星点缀
  for (const st of soloStars) {
    const ready = easeOutCubic(clamp((t - st.delay) / 0.4, 0, 1));
    const fx = Math.sin(t * 1.6 + st.ph) * 2.0;
    const fy = Math.cos(t * 1.4 + st.ph) * 2.4;
    drawStarNode(
      (st.x + fx) * ready * s,
      (st.y + fy) * ready * s,
      st.r,
      st.main,
      st.col,
      st.edge,
      ready,
      st.ph,
    );
  }
}

/**
 * 7) 皇庭权冠 Crown（马后方左侧棋子 glacier-2-2）—— 同 NopiA 手绘风：
 * 顺着原有王冠上沿向外张开的斜向朝向，平滑向上外扩延伸出一层光辉延伸冠沿（非重画锯齿王冠），
 * 带前后 3D 透视圆台光壁、斜向外扩棱线与顶部流光沿。
 */
function drawCrownTierHalo(
  ctx: CanvasRenderingContext2D,
  t: number,
  s: number,
) {
  // 顺着王冠外倾方向弹性向上延伸一层
  const rawU = clamp(t / 0.42, 0, 1);
  const rise =
    rawU < 1
      ? clamp(
          1 + Math.sin(rawU * Math.PI) * 0.1 * (1 - rawU) - Math.pow(1 - rawU, 3),
          0,
          1.1,
        )
      : 1;
  const breath = Math.sin(t * 2.6) * 1.1 * s;

  // 下沿精确贴合原有王冠上沿圆周，上沿顺着王冠向外张开的斜度（flare = 1.32）继续向上外扩延伸
  const botRx = 24.5 * s;
  const botRy = 7.8 * s;
  const flare = 1 + 0.34 * rise;
  const topRx = botRx * flare;
  const topRy = botRy * flare;
  const baseY = 2 * s;
  const extH = 19 * rise * s + breath * 0.45;
  const topY = baseY - extH;

  const drawHalfExtension = (isFront: boolean) => {
    const startA = isFront ? 0 : Math.PI;
    const endA = isFront ? Math.PI : Math.PI * 2;
    const steps = 40;

    ctx.save();
    // 1) 顺着王冠向外斜向延伸的圆台光壁面
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const ang = lerp(startA, endA, i / steps);
      const x = Math.cos(ang) * botRx;
      const y = baseY + Math.sin(ang) * botRy;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = steps; i >= 0; i -= 1) {
      const ang = lerp(startA, endA, i / steps);
      const x = Math.cos(ang) * topRx;
      const y = topY + Math.sin(ang) * topRy;
      ctx.lineTo(x, y);
    }
    ctx.closePath();

    if (isFront) {
      const grad = ctx.createLinearGradient(0, baseY, 0, topY);
      grad.addColorStop(0, PAL.pinkSoft);
      grad.addColorStop(0.52, PAL.yellowSoft);
      grad.addColorStop(1, PAL.mint);
      ctx.fillStyle = grad;
      ctx.globalAlpha *= 0.86;
    } else {
      const grad = ctx.createLinearGradient(0, baseY, 0, topY);
      grad.addColorStop(0, PAL.purpleDeep);
      grad.addColorStop(1, PAL.purple);
      ctx.fillStyle = grad;
      ctx.globalAlpha *= 0.62;
    }
    ctx.fill();

    // 2) 沿王冠向外延伸母线方向的 5 条立体斜向棱线，凸显向外扩张的朝向感
    const ribs = 5;
    ctx.strokeStyle = isFront ? PAL.white : PAL.violet;
    ctx.lineWidth = (isFront ? 1.15 : 0.9) * s;
    ctx.globalAlpha *= isFront ? 0.72 : 0.45;
    for (let k = 1; k < ribs; k += 1) {
      const ang = lerp(startA, endA, k / ribs);
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * botRx, baseY + Math.sin(ang) * botRy);
      ctx.lineTo(Math.cos(ang) * topRx, topY + Math.sin(ang) * topRy);
      ctx.stroke();
    }

    // 3) 延伸层顶部外扩亮边（赛璐璐硬描边 + 内侧高光细线）
    ctx.beginPath();
    for (let i = 0; i <= steps; i += 1) {
      const ang = lerp(startA, endA, i / steps);
      const x = Math.cos(ang) * topRx;
      const y = topY + Math.sin(ang) * topRy;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = PAL.purpleDeep;
    ctx.lineWidth = (isFront ? 2.0 : 1.35) * s;
    ctx.globalAlpha = 1;
    ctx.stroke();

    if (isFront) {
      ctx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const ang = lerp(startA, endA, i / steps);
        const x = Math.cos(ang) * topRx * 0.985;
        const y = topY + Math.sin(ang) * topRy + 1.6 * s;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = PAL.white;
      ctx.lineWidth = 1.25 * s;
      ctx.globalAlpha = 0.92;
      ctx.stroke();
    }

    ctx.restore();
  };

  drawHalfExtension(false);
  drawHalfExtension(true);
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
              drawKnightConstellation(ctx, t, p.scale * 1.15);
              break;
            case 'crown':
              drawCrownTierHalo(ctx, t, p.scale * 1.12);
              break;
            case 'none':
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
