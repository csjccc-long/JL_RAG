import { useEffect, useRef } from 'react';

import { useIsDarkTheme } from '@/components/theme-provider';

import { TrendCurve } from './trend-geometry';
import { PureMistFluidEngine } from './trend-ink-fluid';
import {
  clamp,
  clamp01,
  easeInOutCubic,
  easeOutBackPop,
  easeOutCubic,
  easeOutQuart,
  lerp,
  MOUNTAIN_ELEV_3D,
  MOUNTAIN_ELEV_RANGE,
  MOUNTAIN_YAW_3D,
  MOUNTAIN_YAW_RANGE,
  mountainCamera,
  projectMountain,
  smoothstep,
} from './trend-mountain-math';

export type TrendMountainStageProps = {
  /** 累计总量平滑 2D 曲线（主题青绿主线） */
  curve2d: TrendCurve;
  /** 增长幅度（当期新增）平滑曲线（仅在 3D「增长」模式出现） */
  growthCurve2d: TrendCurve;
  /** 曲线（2D）还是增长（3D 立体书山水）模式 */
  mode: 'line' | 'terrain';
  /** 当前 Scrub 选中的归一化索引（0..last），null 表示展示末端最新点 */
  scrubIndex: number | null;
  /** 数据点总数 */
  pointCount: number;
  /** 底部时间轴标签数组 */
  labels: string[];
  /** 当前选中读数文案（累计总量 + 当期增长） */
  activeValueLabel: string;
  activeGrowthLabel: string;
  activePeriodLabel: string;
  /** 主线主题色 */
  accentColor: string;
  /** 增长幅度曲线色（朱砂赤金橙，仅 3D 出现） */
  growthColor?: string;
  /** 数据变更（粒度切换）标识 */
  seriesKey: string;
  onScrubChange: (index: number | null) => void;
  onScrubTick: (index: number) => void;
  ariaLabel: string;
};

type PopUpLayerSpec = {
  id: 'far' | 'left' | 'center' | 'right' | 'shore';
  src: string;
  /** 精确对应原图 970x346 的归一化水平范围 [0..1] */
  u0: number;
  u1: number;
  /** 精确对应原图 970x346 的归一化底/顶高度 [0..1]（0=底缘，1=顶缘） */
  vBot: number;
  vTop: number;
  /** 在 3D 立体书书页上的纵深折痕坐标（负=远，正=近） */
  yHinge: number;
  /** 逐一立起的错峰起点与耗时（在 tMorph ∈ [0..1] 内） */
  delay: number;
  span: number;
  /** 立体书底边折痕是否绘制接地阴影 */
  castShadow: boolean;
  /** 是否在暗色模式下稍微提亮以便看清纯墨线条（仅前景岸石） */
  invertInDark?: boolean;
};

/** 5 层干净透明抠图：严格按远→近纵深排布，像立体书一样逐一绕底边折痕翻折立起！ */
const POPUP_LAYERS: PopUpLayerSpec[] = [
  {
    id: 'far',
    src: '/mountain-popup/far.webp',
    u0: 356 / 970,
    u1: 616 / 970,
    vBot: (346 - 84) / 346,
    vTop: 1.0,
    yHinge: -0.58,
    delay: 0.08,
    span: 0.34,
    castShadow: false,
  },
  {
    id: 'left',
    src: '/mountain-popup/left.webp',
    u0: 92 / 970,
    u1: 234 / 970,
    vBot: (346 - 258) / 346,
    vTop: (346 - 146) / 346,
    yHinge: -0.34,
    delay: 0.22,
    span: 0.34,
    castShadow: true,
  },
  {
    id: 'center',
    src: '/mountain-popup/center.webp',
    u0: 230 / 970,
    u1: 606 / 970,
    vBot: (346 - 306) / 346,
    vTop: (346 - 52) / 346,
    yHinge: -0.08,
    delay: 0.34,
    span: 0.36,
    castShadow: true,
  },
  {
    id: 'right',
    src: '/mountain-popup/right.webp',
    u0: 576 / 970,
    u1: 970 / 970,
    vBot: (346 - 326) / 346,
    vTop: (346 - 4) / 346,
    yHinge: 0.16,
    delay: 0.48,
    span: 0.36,
    castShadow: true,
  },
  {
    id: 'shore',
    src: '/mountain-popup/shore.webp',
    u0: 0,
    u1: 1,
    vBot: 0,
    vTop: (346 - 286) / 346,
    yHinge: 0.42,
    delay: 0.62,
    span: 0.32,
    castShadow: false,
    invertInDark: true,
  },
];

const SAMPLES = 96;
/** 完整立体书逐一立起转场总时长 */
const MORPH_DURATION_MS = 1850;
const DATA_MORPH_MS = 420;
const WORLD_HALF_X = 1.44;
const WORLD_HALF_Y = 0.64;
const Z_WORLD_MAX = 1.24;
/** 朱砂赤金橙（仅在「增长」3D 模式显现） */
const DEFAULT_GROWTH_RGB: [number, number, number] = [238, 86, 42];
/** 3D 透视贴图垂直切条数（6 条即可实现无失真真透视立体书纸片折起） */
const STRIPS = 6;

function parseRgb(
  color: string,
  fallback: [number, number, number],
): [number, number, number] {
  const nums = color.match(/\d+(?:\.\d+)?/g);
  if (nums && nums.length >= 3) {
    return [Number(nums[0]), Number(nums[1]), Number(nums[2])];
  }
  if (color.startsWith('#')) {
    const hex = color.slice(1);
    if (hex.length === 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ];
    }
  }
  return fallback;
}

function sampleCurveNormalized(
  line: TrendCurve,
  out: Float32Array,
  minZ: number,
  maxZ: number,
) {
  const last = Math.max(1, line.points.length - 1);
  const usable = Math.max(1e-4, line.height - line.pad * 2);
  for (let i = 0; i < SAMPLES; i += 1) {
    const u = i / (SAMPLES - 1);
    const pt = line.at(u * last);
    const norm = clamp01((line.height - line.pad - pt.y) / usable);
    out[i] = lerp(minZ, maxZ, norm);
  }
}

export function TrendMountainStage({
  curve2d,
  growthCurve2d,
  mode,
  scrubIndex,
  pointCount,
  labels,
  activeValueLabel,
  activeGrowthLabel,
  activePeriodLabel,
  accentColor,
  growthColor = '#EE562A',
  seriesKey,
  onScrubChange,
  onScrubTick,
  ariaLabel,
}: TrendMountainStageProps) {
  const isDark = useIsDarkTheme();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const scrubRef = useRef(scrubIndex);
  scrubRef.current = scrubIndex;
  const pointCountRef = useRef(pointCount);
  pointCountRef.current = pointCount;
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  const accentRef = useRef(accentColor);
  accentRef.current = accentColor;
  const growthColorRef = useRef(growthColor);
  growthColorRef.current = growthColor;
  const onScrubChangeRef = useRef(onScrubChange);
  onScrubChangeRef.current = onScrubChange;
  const onScrubTickRef = useRef(onScrubTick);
  onScrubTickRef.current = onScrubTick;

  const engineRef = useRef<{
    syncTarget: () => void;
    updateData: (
      nextMain: TrendCurve,
      nextGrowth: TrendCurve,
      animate: boolean,
    ) => void;
    redraw: () => void;
    syncTipWidth: (w: number) => void;
  } | null>(null);

  const prevSeriesKeyRef = useRef(seriesKey);

  useEffect(() => {
    const animate = prevSeriesKeyRef.current !== seriesKey;
    prevSeriesKeyRef.current = seriesKey;
    engineRef.current?.updateData(curve2d, growthCurve2d, animate);
  }, [curve2d, growthCurve2d, seriesKey]);

  useEffect(() => {
    engineRef.current?.syncTarget();
  }, [mode]);

  useEffect(() => {
    engineRef.current?.redraw();
  }, [isDark, accentColor, growthColor, scrubIndex, labels]);

  useEffect(() => {
    const w = tipRef.current ? tipRef.current.offsetWidth : 0;
    engineRef.current?.syncTipWidth(w);
  }, [scrubIndex, activeValueLabel, activeGrowthLabel, activePeriodLabel, mode]);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    const tip = tipRef.current;
    if (!stage || !canvas || !tip) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = reduceMq.matches;

    // 预加载 5 张干净透明立体书山水抠图
    const loadedImgs = new Map<string, HTMLImageElement>();
    let disposed = false;
    for (const spec of POPUP_LAYERS) {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (disposed) return;
        loadedImgs.set(spec.id, img);
        draw();
      };
      img.src = spec.src;
    }

    // 纯白物理流体云雾引擎（无任何黄/青晕染，且严格渲染在前景数据曲线之下！）
    let fluid: PureMistFluidEngine | null = null;
    const ensureFluid = () => {
      if (!fluid) {
        fluid = new PureMistFluidEngine();
        fluid.flushTexture(isDarkRef.current);
      }
      return fluid;
    };

    let tMorph = modeRef.current === 'terrain' ? 1 : 0;
    let targetMorph = tMorph;
    let dYaw = 0;
    let dElev = 0;
    let dYawGoal = 0;
    let dElevGoal = 0;
    let shiverClock = 0;
    let fluidAccum = 0;
    let isInView = true;

    const mainCurr = new Float32Array(SAMPLES);
    const mainFrom = new Float32Array(SAMPLES);
    const mainGoal = new Float32Array(SAMPLES);
    const growthCurr = new Float32Array(SAMPLES);
    const growthFrom = new Float32Array(SAMPLES);
    const growthGoal = new Float32Array(SAMPLES);

    sampleCurveNormalized(curve2d, mainGoal, 0.1, 0.92);
    mainCurr.set(mainGoal);
    mainFrom.set(mainGoal);

    sampleCurveNormalized(growthCurve2d, growthGoal, 0.04, 0.68);
    growthCurr.set(growthGoal);
    growthFrom.set(growthGoal);

    let dataMorphT = 1;

    const heroSXBuf = new Float32Array(SAMPLES);
    const heroSYBuf = new Float32Array(SAMPLES);
    const heroBaseSXBuf = new Float32Array(SAMPLES);
    const heroBaseSYBuf = new Float32Array(SAMPLES);
    const growthSXBuf = new Float32Array(SAMPLES);
    const growthSYBuf = new Float32Array(SAMPLES);
    const growthBaseSXBuf = new Float32Array(SAMPLES);
    const growthBaseSYBuf = new Float32Array(SAMPLES);

    let W = 0;
    let H = 272;
    let dpr = 1;
    let font = '11px sans-serif';
    let tipW = 0;
    let raf = 0;
    let lastTs = 0;

    /**
     * 将一张透明抠图作为「3D 立体书折页纸片」绕底部折痕铰链翻折投影绘制：
     * - foldAngle = π/2：完全向后平躺在书页面上；
     * - foldAngle = 0：挺拔竖立在 3D 空间中；
     * - 支持过冲（轻微负角，体现弹性纸艺回弹手感）与自由 3D 旋转视差！
     */
    const drawPopUpCutout = (
      spec: PopUpLayerSpec,
      img: HTMLImageElement,
      foldAngle: number,
      opacity: number,
      cam: ReturnType<typeof mountainCamera>,
      toScreenX: (px: number) => number,
      toScreenY: (py: number) => number,
      dark: boolean,
    ) => {
      if (opacity <= 0.005) return;
      const imgW = img.naturalWidth || img.width;
      const imgH = img.naturalHeight || img.height;
      if (!imgW || !imgH) return;

      const xLeft = lerp(-WORLD_HALF_X, WORLD_HALF_X, spec.u0);
      const xRight = lerp(-WORLD_HALF_X, WORLD_HALF_X, spec.u1);
      const zBot = spec.vBot * Z_WORLD_MAX;
      const cardH = Math.max(0.05, (spec.vTop - spec.vBot) * Z_WORLD_MAX);

      // 绕底部折痕铰链向后躺平 (sin) / 向上立起 (cos)
      const sinF = Math.sin(foldAngle);
      const cosF = Math.cos(foldAngle);
      const yBot = spec.yHinge;
      const yTop = spec.yHinge - cardH * sinF;
      const zTop = zBot + cardH * cosF;

      // 1. 立体书折痕底部极淡接地影（仅主山体纸片绘制，增强立在书页上的 3D 空间锚定感）
      if (spec.castShadow && cosF > 0.15) {
        const pL = projectMountain(cam, xLeft, yBot, Math.max(0, zBot * 0.18));
        const pR = projectMountain(cam, xRight, yBot, Math.max(0, zBot * 0.18));
        const sxL = toScreenX(pL.px);
        const syL = toScreenY(pL.py);
        const sxR = toScreenX(pR.px);
        const syR = toScreenY(pR.py);
        const cx = (sxL + sxR) * 0.5;
        const cy = (syL + syR) * 0.5 + 3;
        const rx = Math.max(10, Math.hypot(sxR - sxL, syR - syL) * 0.44);
        const ry = Math.max(3, rx * 0.085);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(Math.atan2(syR - syL, sxR - sxL));
        const shGrad = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
        const shA = (dark ? 0.32 : 0.13) * opacity * cosF;
        shGrad.addColorStop(0, `rgba(8, 22, 24, ${shA.toFixed(3)})`);
        shGrad.addColorStop(1, 'rgba(8, 22, 24, 0)');
        ctx.fillStyle = shGrad;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 2. 分条带 3D 透视仿射贴图（每条带 100% 精准跟随 3D 透视投影与折叠角度！）
      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (dark && spec.invertInDark) {
        // 暗色模式下将纯黑前景干笔岸石微提亮为松烟青银，避免沉入深黑卡底
        ctx.filter = 'brightness(3.8) contrast(0.85) opacity(0.75)';
      }

      for (let s = 0; s < STRIPS; s += 1) {
        const t0 = s / STRIPS;
        const t1 = (s + 1) / STRIPS;
        const sx0 = t0 * imgW;
        // 微微重叠 0.6px 源像素彻底杜绝子像素拼接缝隙
        const sw = (t1 - t0) * imgW;
        const drawSw = s < STRIPS - 1 ? sw + 0.6 : sw;

        const wx0 = lerp(xLeft, xRight, t0);
        const wx1 = lerp(xLeft, xRight, t1);

        const pTL = projectMountain(cam, wx0, yTop, zTop);
        const pTR = projectMountain(cam, wx1, yTop, zTop);
        const pBL = projectMountain(cam, wx0, yBot, zBot);

        const tlX = toScreenX(pTL.px);
        const tlY = toScreenY(pTL.py);
        const trX = toScreenX(pTR.px);
        const trY = toScreenY(pTR.py);
        const blX = toScreenX(pBL.px);
        const blY = toScreenY(pBL.py);

        // 防止极端折平态矩阵退化
        const area = Math.abs((trX - tlX) * (blY - tlY) - (trY - tlY) * (blX - tlX));
        if (area < 0.25) continue;

        const a = (trX - tlX) / sw;
        const b = (trY - tlY) / sw;
        const c = (blX - tlX) / imgH;
        const d = (blY - tlY) / imgH;

        ctx.save();
        ctx.transform(a, b, c, d, tlX, tlY);
        ctx.drawImage(img, sx0, 0, drawSw, imgH, 0, 0, drawSw, imgH);
        ctx.restore();
      }

      ctx.restore();
      ctx.filter = 'none';
    };

    const draw = () => {
      if (!W || !H) return;
      const dark = isDarkRef.current;
      const accentRgb = parseRgb(accentRef.current, [0, 190, 180]);
      const growthRgb = parseRgb(growthColorRef.current, DEFAULT_GROWTH_RGB);
      const cardBg = dark ? '#14171a' : '#ffffff';

      // 转场时间轴：
      // - camE (0.04 -> 0.56)：平滑倾转打开 3D 立体书舞台视角
      // - POPUP_LAYERS 逐一在 [0.08..0.94] 按远→近依次绕底边折痕弹性立起！
      // - growthReveal (0.50 -> 0.90)：增长幅度曲线仅在 3D「增长」模式显现！
      const camE = easeInOutCubic(clamp01((tMorph - 0.03) / 0.54));
      const growthReveal = smoothstep(0.5, 0.9, tMorph);

      // 切换瞬间主线的轻微弹性呼吸微振（干净克制、不杂乱）
      const lineRipple =
        tMorph > 0.005 && tMorph < 0.55
          ? Math.sin(clamp01(tMorph / 0.55) * Math.PI) * 0.032
          : 0;

      const cam = mountainCamera(camE, dYaw, dElev);

      // 3D 立体书舞台自适应包围盒
      const maxBoxZ = lerp(1.02, Z_WORLD_MAX * 1.04, camE);
      const corners = [
        [-WORLD_HALF_X, -WORLD_HALF_Y * camE, 0],
        [WORLD_HALF_X, -WORLD_HALF_Y * camE, 0],
        [-WORLD_HALF_X, WORLD_HALF_Y * camE, 0],
        [WORLD_HALF_X, WORLD_HALF_Y * camE, 0],
        [-WORLD_HALF_X, -WORLD_HALF_Y * camE, maxBoxZ],
        [WORLD_HALF_X, -WORLD_HALF_Y * camE, maxBoxZ],
        [-WORLD_HALF_X, WORLD_HALF_Y * camE, maxBoxZ],
        [WORLD_HALF_X, WORLD_HALF_Y * camE, maxBoxZ],
      ] as const;

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const [cx, cy, cz] of corners) {
        const p = projectMountain(cam, cx, cy, cz);
        if (p.px < minX) minX = p.px;
        if (p.px > maxX) maxX = p.px;
        if (p.py < minY) minY = p.py;
        if (p.py > maxY) maxY = p.py;
      }

      const padX = lerp(10, 6, camE);
      const padTop = lerp(12, 6, camE);
      const padBottom = lerp(22, 22, camE);
      const availW = Math.max(40, W - padX * 2);
      const availH = Math.max(40, H - padTop - padBottom);
      const spanX = Math.max(1e-4, maxX - minX);
      const spanY = Math.max(1e-4, maxY - minY);

      const fitScaleX = availW / spanX;
      const fitScaleY = availH / spanY;
      const scaleX = lerp(fitScaleX, fitScaleX * 1.02, camE);
      const scaleY = lerp(
        fitScaleY,
        Math.min(fitScaleY * 1.04, fitScaleX * 0.78),
        camE,
      );

      const ox = padX + (availW - spanX * scaleX) / 2 - minX * scaleX;
      const oy = padTop + (availH - spanY * scaleY) / 2 - minY * scaleY;

      const toScreenX = (px: number) => ox + px * scaleX;
      const toScreenY = (py: number) => oy + py * scaleY;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // 100% 纯净无晕染底板（已彻底移除背景黄色晕染与主题色晕染！）
      ctx.clearRect(0, 0, W, H);

      const activeFluid = tMorph > 0.04 ? ensureFluid() : null;

      // =====================================================================
      // LAYER 1：立体书 3D 书页折痕极淡底线（仅提供轻微空间透视，无任何颜色晕染）
      // =====================================================================
      if (camE > 0.05) {
        const pageA = smoothstep(0.05, 0.55, camE) * (dark ? 0.09 : 0.07);
        const b0 = projectMountain(cam, -WORLD_HALF_X, -WORLD_HALF_Y, 0);
        const b1 = projectMountain(cam, WORLD_HALF_X, -WORLD_HALF_Y, 0);
        const b2 = projectMountain(cam, WORLD_HALF_X, WORLD_HALF_Y, 0);
        const b3 = projectMountain(cam, -WORLD_HALF_X, WORLD_HALF_Y, 0);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(toScreenX(b0.px), toScreenY(b0.py));
        ctx.lineTo(toScreenX(b1.px), toScreenY(b1.py));
        ctx.lineTo(toScreenX(b2.px), toScreenY(b2.py));
        ctx.lineTo(toScreenX(b3.px), toScreenY(b3.py));
        ctx.closePath();
        ctx.strokeStyle = dark
          ? `rgba(255,255,255,${pageA.toFixed(3)})`
          : `rgba(15,23,42,${pageA.toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }

      // =====================================================================
      // LAYER 2：5 层干净抠图「立体书逐一绕折痕弹起」+ 穿插于山体层之间的纯白物理云雾
      // （所有云雾全部绘制在此层，绝对位于最顶层数据曲线之下，永不遮挡线条！）
      // =====================================================================
      if (tMorph > 0.02) {
        // 按当前 3D 视角深度（由远及近）动态排序，保证拖拽旋转到任何角度都零穿帮
        const sortedSpecs = [...POPUP_LAYERS].sort((a, b) => {
          const da = projectMountain(cam, 0, a.yHinge, 0).depth;
          const db = projectMountain(cam, 0, b.yHinge, 0).depth;
          return da - db;
        });

        for (let idx = 0; idx < sortedSpecs.length; idx += 1) {
          const spec = sortedSpecs[idx];
          const img = loadedImgs.get(spec.id);

          // 计算该立体书折页的独立翻折立起进度（错峰逐一立起 + 纸艺弹性回弹！）
          const rawP = clamp01((tMorph - spec.delay) / spec.span);
          if (img && rawP > 0.005) {
            const popped = easeOutBackPop(rawP);
            // 从躺平 88° 弹性翻折立起至 0°（带约 -5° 立体书纸片回弹！）
            const foldAngle = (1 - popped) * (Math.PI * 0.49);
            const alpha = smoothstep(0, 0.24, rawP);
            drawPopUpCutout(
              spec,
              img,
              foldAngle,
              alpha,
              cam,
              toScreenX,
              toScreenY,
              dark,
            );
          }

          // 精准将不规则飘逸云雾穿插分布在背景抠图未连接的空缺处，并做两遍光学模糊渐变羽化边沿
          // 显式清空 ctx.filter = 'none' 确保绝不污染后续前景干笔岸石与最顶层数据曲线的锐利度！
          const drawFeatheredMist = (
            srcCanvas: HTMLCanvasElement,
            alpha: number,
            wideBlurPx: number,
            fineBlurPx: number,
          ) => {
            if (alpha <= 0.01) return;
            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            // Pass 1：大半径光学柔和模糊渐变底层（让云雾外缘如雾纱般极柔和地渐隐化开）
            ctx.filter = `blur(${wideBlurPx}px)`;
            ctx.globalAlpha = alpha * 0.58;
            ctx.drawImage(srcCanvas, 0, 0, W, H);
            // Pass 2：轻度羽化云絮纹理层（保留丝缕体积流云层次同时彻底消除任何生硬边缘）
            ctx.filter = `blur(${fineBlurPx}px)`;
            ctx.globalAlpha = alpha * 0.86;
            ctx.drawImage(srcCanvas, 0, 0, W, H);
            ctx.filter = 'none';
            ctx.restore();
            ctx.filter = 'none';
          };

          if (activeFluid && spec.id === 'far') {
            // 空缺 ①：远峰底缘 ↔ 左中主峰顶部之间的飘逸柔雾
            drawFeatheredMist(
              activeFluid.getUpperMistCanvas(),
              smoothstep(0.16, 0.7, tMorph) * 0.96,
              6.5,
              1.8,
            );
          }
          if (activeFluid && spec.id === 'center') {
            // 空缺 ② & ③（中层）：衔接最左青崖与左中主峰之间及中央峡谷深处的自然流云
            drawFeatheredMist(
              activeFluid.getValleyMistCanvas(),
              smoothstep(0.28, 0.82, tMorph) * 0.88,
              7.0,
              2.0,
            );
          }
          if (activeFluid && spec.id === 'right') {
            // 空缺 ② & ③ & ④（山脚衔接层）：柔和遮挡所有山峰底缘至前景岸石间的未连接断口
            drawFeatheredMist(
              activeFluid.getValleyMistCanvas(),
              smoothstep(0.36, 0.9, tMorph) * 0.96,
              7.5,
              2.2,
            );
          }
        }
      }

      // =====================================================================
      // LAYER 3：底部时间刻度标签
      // =====================================================================
      const lbls = labelsRef.current;
      const totalPts = Math.max(1, pointCountRef.current);
      if (lbls.length > 0) {
        ctx.save();
        ctx.font = font;
        ctx.fillStyle = dark
          ? 'rgba(226, 232, 240, 0.64)'
          : 'rgba(82, 98, 112, 0.86)';
        ctx.textBaseline = 'top';
        const lastIdx = Math.max(1, totalPts - 1);
        const yEdge = lerp(0, WORLD_HALF_Y + 0.1, camE);
        let prevRight = -Infinity;
        for (let idx = 0; idx < lbls.length; idx += 1) {
          const u = totalPts === 1 ? 0 : idx / lastIdx;
          const xWorld = lerp(-WORLD_HALF_X, WORLD_HALF_X, u);
          const p = projectMountain(cam, xWorld, yEdge, 0);
          const tx = toScreenX(p.px);
          const ty = lerp(H - 16, toScreenY(p.py) + 4, camE);
          const text = lbls[idx];
          const tw = ctx.measureText(text).width;
          let drawX = tx - tw / 2;
          if (idx === 0) drawX = Math.max(2, tx);
          else if (idx === lbls.length - 1) drawX = Math.min(W - tw - 2, tx - tw);
          if (drawX < prevRight + 10) continue;
          if (drawX + tw > W - 1) continue;
          ctx.fillText(text, drawX, Math.min(H - 14, ty));
          prevRight = drawX + tw;
        }
        ctx.restore();
      }

      // =====================================================================
      // LAYER 4（绝对最顶层 · 100% 永不被云雾或山峰遮挡）：
      // 1) 主题青绿「累计总量」数据曲线（2D & 3D 全程锐利清晰）
      // 2) 朱砂赤金橙「增长幅度」数据曲线（仅在 3D「增长」模式显现）
      // =====================================================================
      const yHeroWorld = lerp(0, 0.46, camE);
      const yGrowthWorld = lerp(0, 0.56, camE);

      for (let i = 0; i < SAMPLES; i += 1) {
        const u = i / (SAMPLES - 1);
        const xWorld = lerp(-WORLD_HALF_X, WORLD_HALF_X, u);
        const ripple =
          lineRipple > 0
            ? Math.sin(u * 14 - shiverClock * 18) *
              lineRipple *
              Math.sin(u * Math.PI)
            : 0;
        const zMain = clamp(mainCurr[i] + ripple, 0.02, 1.05);
        const zGrowth = clamp(
          lerp(0.03, growthCurr[i], easeOutCubic(growthReveal)),
          0.02,
          0.85,
        );

        const pH = projectMountain(cam, xWorld, yHeroWorld, zMain);
        const pHB = projectMountain(cam, xWorld, yHeroWorld, 0);
        heroSXBuf[i] = toScreenX(pH.px);
        heroSYBuf[i] = toScreenY(pH.py);
        heroBaseSXBuf[i] = toScreenX(pHB.px);
        heroBaseSYBuf[i] = toScreenY(pHB.py);

        const pG = projectMountain(cam, xWorld, yGrowthWorld, zGrowth);
        const pGB = projectMountain(cam, xWorld, yGrowthWorld, 0);
        growthSXBuf[i] = toScreenX(pG.px);
        growthSYBuf[i] = toScreenY(pG.py);
        growthBaseSXBuf[i] = toScreenX(pGB.px);
        growthBaseSYBuf[i] = toScreenY(pGB.py);
      }

      // 4.1 2D「曲线」态单一主线的轻透主题微光（切入 3D 时平滑退隐）
      if (camE < 0.96) {
        const areaAlpha = (1 - camE) * (dark ? 0.14 : 0.09);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(heroSXBuf[0], heroSYBuf[0]);
        for (let i = 1; i < SAMPLES; i += 1) {
          ctx.lineTo(heroSXBuf[i], heroSYBuf[i]);
        }
        ctx.lineTo(heroBaseSXBuf[SAMPLES - 1], heroBaseSYBuf[SAMPLES - 1]);
        ctx.lineTo(heroBaseSXBuf[0], heroBaseSYBuf[0]);
        ctx.closePath();
        const areaGrad = ctx.createLinearGradient(0, padTop, 0, H - padBottom);
        areaGrad.addColorStop(
          0,
          `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},${areaAlpha.toFixed(3)})`,
        );
        areaGrad.addColorStop(
          1,
          `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},0)`,
        );
        ctx.fillStyle = areaGrad;
        ctx.fill();
        ctx.restore();
      }

      // 4.2 累计总量主曲线（带精致护底描边，在任意深浅山峰前都 100% 锐利零遮挡）
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(heroSXBuf[0], heroSYBuf[0]);
      for (let i = 1; i < SAMPLES; i += 1) {
        ctx.lineTo(heroSXBuf[i], heroSYBuf[i]);
      }
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (camE > 0.08) {
        // 柔和护读外描边，令主曲线在深墨山崖或白云前皆清晰锋利
        ctx.strokeStyle = dark
          ? `rgba(12, 16, 18, ${(0.72 * camE).toFixed(3)})`
          : `rgba(255, 255, 255, ${(0.88 * camE).toFixed(3)})`;
        ctx.lineWidth = 4.6;
        ctx.stroke();
      }
      ctx.shadowColor = `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},${(0.45 * camE).toFixed(3)})`;
      ctx.shadowBlur = 8 * camE;
      ctx.strokeStyle = dark
        ? `rgb(${Math.min(255, accentRgb[0] + 45)},${Math.min(255, accentRgb[1] + 32)},${Math.min(255, accentRgb[2] + 30)})`
        : `rgb(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]})`;
      ctx.lineWidth = lerp(2.2, 2.75, camE);
      ctx.stroke();
      ctx.restore();

      // 4.3 增长幅度曲线（严格仅在 3D「增长」模式下绘制，同样位于最顶层零遮挡！）
      if (growthReveal > 0.01) {
        ctx.save();
        ctx.globalAlpha = growthReveal;
        // 极淡的暖橙流光垂幕，凸显增长波峰高度
        ctx.beginPath();
        ctx.moveTo(growthSXBuf[0], growthSYBuf[0]);
        for (let i = 1; i < SAMPLES; i += 1) {
          ctx.lineTo(growthSXBuf[i], growthSYBuf[i]);
        }
        ctx.lineTo(growthBaseSXBuf[SAMPLES - 1], growthBaseSYBuf[SAMPLES - 1]);
        ctx.lineTo(growthBaseSXBuf[0], growthBaseSYBuf[0]);
        ctx.closePath();
        const gArea = ctx.createLinearGradient(0, padTop + 20, 0, H - padBottom);
        gArea.addColorStop(
          0,
          `rgba(${growthRgb[0]},${growthRgb[1]},${growthRgb[2]},${dark ? 0.24 : 0.16})`,
        );
        gArea.addColorStop(1, 'rgba(238, 86, 42, 0)');
        ctx.fillStyle = gArea;
        ctx.fill();

        // 清晰护读描边 + 朱砂赤金主线
        ctx.beginPath();
        ctx.moveTo(growthSXBuf[0], growthSYBuf[0]);
        for (let i = 1; i < SAMPLES; i += 1) {
          ctx.lineTo(growthSXBuf[i], growthSYBuf[i]);
        }
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = dark
          ? 'rgba(12, 16, 18, 0.72)'
          : 'rgba(255, 255, 255, 0.9)';
        ctx.lineWidth = 4.4;
        ctx.stroke();

        ctx.shadowColor = `rgba(${growthRgb[0]},${growthRgb[1]},${growthRgb[2]},0.55)`;
        ctx.shadowBlur = 9;
        ctx.strokeStyle = dark
          ? `rgb(${Math.min(255, growthRgb[0] + 18)},${Math.min(255, growthRgb[1] + 24)},${Math.min(255, growthRgb[2] + 22)})`
          : `rgb(${growthRgb[0]},${growthRgb[1]},${growthRgb[2]})`;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }

      // 4.4 Scrub 垂直导引光柱与高亮数据圆点（同样位于最顶层）
      const lastPointIdx = Math.max(1, totalPts - 1);
      const shownIdx = scrubRef.current ?? lastPointIdx;
      const uShown = clamp01(shownIdx / lastPointIdx);
      const samplePos = uShown * (SAMPLES - 1);
      const sLo = Math.floor(samplePos);
      const sHi = Math.min(SAMPLES - 1, Math.ceil(samplePos));
      const sFrac = samplePos - sLo;

      const heroDotX = lerp(heroSXBuf[sLo], heroSXBuf[sHi], sFrac);
      const heroDotY = lerp(heroSYBuf[sLo], heroSYBuf[sHi], sFrac);
      const heroFootX = lerp(heroBaseSXBuf[sLo], heroBaseSXBuf[sHi], sFrac);
      const heroFootY = lerp(heroBaseSYBuf[sLo], heroBaseSYBuf[sHi], sFrac);

      const growthDotX = lerp(growthSXBuf[sLo], growthSXBuf[sHi], sFrac);
      const growthDotY = lerp(growthSYBuf[sLo], growthSYBuf[sHi], sFrac);
      const growthFootX = lerp(growthBaseSXBuf[sLo], growthBaseSXBuf[sHi], sFrac);
      const growthFootY = lerp(growthBaseSYBuf[sLo], growthBaseSYBuf[sHi], sFrac);

      if (scrubRef.current !== null) {
        ctx.save();
        if (camE > 0.25) {
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(heroDotX, heroDotY);
          ctx.lineTo(heroFootX, heroFootY);
          ctx.strokeStyle = `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},0.78)`;
          ctx.lineWidth = 1.3;
          ctx.stroke();

          if (growthReveal > 0.1) {
            ctx.beginPath();
            ctx.moveTo(growthDotX, growthDotY);
            ctx.lineTo(growthFootX, growthFootY);
            ctx.strokeStyle = `rgba(${growthRgb[0]},${growthRgb[1]},${growthRgb[2]},${(0.82 * growthReveal).toFixed(3)})`;
            ctx.lineWidth = 1.3;
            ctx.stroke();
          }
        } else {
          ctx.beginPath();
          ctx.moveTo(heroDotX, padTop * 0.5);
          ctx.lineTo(heroDotX, H - padBottom);
          ctx.strokeStyle = `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},0.42)`;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        ctx.restore();
      }

      const drawDot = (
        dx: number,
        dy: number,
        rgb: [number, number, number],
        radius: number,
        alpha = 1,
      ) => {
        if (alpha <= 0.01) return;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(dx, dy, radius + 3.4, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.28)`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(dx, dy, radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = cardBg;
        ctx.stroke();
        ctx.restore();
      };

      drawDot(
        heroDotX,
        heroDotY,
        accentRgb,
        scrubRef.current !== null ? 4.4 : 3.6,
        1,
      );
      if (growthReveal > 0.05) {
        drawDot(
          growthDotX,
          growthDotY,
          growthRgb,
          scrubRef.current !== null ? 4.1 : 3.4,
          growthReveal,
        );
      }

      if (scrubRef.current !== null) {
        const half = tipW / 2;
        const anchorX = heroDotX;
        const anchorY =
          growthReveal > 0.5 ? Math.min(heroDotY, growthDotY) : heroDotY;
        const cx = clamp(anchorX, half + 4, Math.max(half + 4, W - half - 4));
        const ty = Math.max(40, anchorY - 14);
        tip.style.transform = `translate(${(cx - half).toFixed(1)}px,${ty.toFixed(1)}px) translateY(-100%)`;
        tip.style.setProperty('--arrow', `${(anchorX - cx + half).toFixed(1)}px`);
      }
    };

    const tick = (now: number) => {
      raf = 0;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      let moving = false;

      if (tMorph !== targetMorph) {
        const step = reduced ? 1 : (dt * 1000) / MORPH_DURATION_MS;
        tMorph =
          targetMorph > tMorph
            ? Math.min(targetMorph, tMorph + step)
            : Math.max(targetMorph, tMorph - step);
        shiverClock += dt;
        moving = true;
      }

      const kOrbit = reduced ? 1 : 1 - Math.exp(-dt * 12);
      dYaw += (dYawGoal - dYaw) * kOrbit;
      dElev += (dElevGoal - dElev) * kOrbit;
      if (
        Math.abs(dYawGoal - dYaw) > 1e-4 ||
        Math.abs(dElevGoal - dElev) > 1e-4
      ) {
        moving = true;
      } else {
        dYaw = dYawGoal;
        dElev = dElevGoal;
      }

      if (dataMorphT < 1) {
        dataMorphT = reduced
          ? 1
          : Math.min(1, dataMorphT + (dt * 1000) / DATA_MORPH_MS);
        const eased = easeOutQuart(dataMorphT);
        for (let i = 0; i < SAMPLES; i += 1) {
          mainCurr[i] = lerp(mainFrom[i], mainGoal[i], eased);
          growthCurr[i] = lerp(growthFrom[i], growthGoal[i], eased);
        }
        moving = true;
      }

      // 3D「增长」模式且画布在视口可见且页面未隐藏时，以轻盈 ~30fps 演化纯白物理流云
      const fluidActive =
        !reduced &&
        isInView &&
        !document.hidden &&
        (targetMorph === 1 || tMorph > 0.05);

      if (fluidActive) {
        fluidAccum += dt;
        if (fluidAccum >= 0.032) {
          const eng = ensureFluid();
          eng.step(fluidAccum, dYaw, dElev);
          eng.flushTexture(isDarkRef.current, dYaw, dElev);
          fluidAccum = 0;
          draw();
        } else if (moving) {
          draw();
        }
        raf = requestAnimationFrame(tick);
      } else {
        draw();
        if (moving) {
          raf = requestAnimationFrame(tick);
        }
      }
    };

    const kick = () => {
      if (raf) return;
      lastTs = performance.now();
      raf = requestAnimationFrame(tick);
    };

    const relayout = () => {
      const rect = stage.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.max(256, Math.round(rect.height || 276));
      if (!w) return;
      W = w;
      H = h;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      font = '400 11px ' + (getComputedStyle(stage).fontFamily || 'sans-serif');
      draw();
    };

    const pickScrubIndex = (clientX: number): number => {
      const rect = canvas.getBoundingClientRect();
      const lx = clientX - rect.left;
      const lastPt = Math.max(0, pointCountRef.current - 1);
      if (lastPt === 0) return 0;

      let bestI = 0;
      let bestDist = Infinity;
      for (let i = 0; i < SAMPLES; i += 1) {
        const d = Math.abs(heroSXBuf[i] - lx);
        if (d < bestDist) {
          bestDist = d;
          bestI = i;
        }
      }
      return clamp((bestI / (SAMPLES - 1)) * lastPt, 0, lastPt);
    };

    let drag: {
      id: number;
      startX: number;
      startY: number;
      yaw0: number;
      elev0: number;
      orbiting: boolean;
      canOrbit: boolean;
    } | null = null;
    let lastPtrX = 0;
    let lastPtrY = 0;
    let hasLastPtr = false;

    const onDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const canOrbit = targetMorph === 1;
      drag = {
        id: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        yaw0: dYawGoal,
        elev0: dElevGoal,
        orbiting: false,
        canOrbit,
      };
      if (canOrbit) {
        try {
          canvas.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
      } else {
        const idx = pickScrubIndex(ev.clientX);
        onScrubTickRef.current(idx);
        onScrubChangeRef.current(idx);
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (targetMorph === 1 && W > 0 && H > 0) {
        const rect = canvas.getBoundingClientRect();
        const nx = (ev.clientX - rect.left) / W;
        const ny = (ev.clientY - rect.top) / H;
        if (hasLastPtr && fluid) {
          fluid.injectPointerStir(nx, ny, nx - lastPtrX, ny - lastPtrY);
        }
        lastPtrX = nx;
        lastPtrY = ny;
        hasLastPtr = true;
      }

      if (drag && drag.canOrbit && ev.pointerId === drag.id) {
        const dx = ev.clientX - drag.startX;
        const dy = ev.clientY - drag.startY;
        if (drag.orbiting || Math.hypot(dx, dy) > 4) {
          drag.orbiting = true;
          dYawGoal = clamp(
            drag.yaw0 + dx * 0.006,
            MOUNTAIN_YAW_RANGE[0] - MOUNTAIN_YAW_3D,
            MOUNTAIN_YAW_RANGE[1] - MOUNTAIN_YAW_3D,
          );
          dElevGoal = clamp(
            drag.elev0 + dy * 0.0042,
            MOUNTAIN_ELEV_RANGE[0] - MOUNTAIN_ELEV_3D,
            MOUNTAIN_ELEV_RANGE[1] - MOUNTAIN_ELEV_3D,
          );
          canvas.style.cursor = 'grabbing';
          if (scrubRef.current !== null) {
            onScrubChangeRef.current(null);
          }
          kick();
          return;
        }
      }

      if (ev.pointerType === 'mouse' || (drag && !drag.canOrbit)) {
        const idx = pickScrubIndex(ev.clientX);
        onScrubTickRef.current(idx);
        onScrubChangeRef.current(idx);
        canvas.style.cursor = targetMorph === 1 ? 'grab' : 'crosshair';
      }
    };

    const onUp = (ev: PointerEvent) => {
      if (!drag || ev.pointerId !== drag.id) return;
      const wasOrbit = drag.orbiting;
      drag = null;
      if (canvas.hasPointerCapture(ev.pointerId)) {
        canvas.releasePointerCapture(ev.pointerId);
      }
      canvas.style.cursor = targetMorph === 1 ? 'grab' : 'crosshair';
      if (!wasOrbit && ev.pointerType !== 'mouse') {
        const idx = pickScrubIndex(ev.clientX);
        onScrubTickRef.current(idx);
        onScrubChangeRef.current(idx);
      }
    };

    const onLeave = () => {
      hasLastPtr = false;
      if (drag && drag.orbiting) return;
      onScrubChangeRef.current(null);
    };

    const onCancel = () => {
      drag = null;
      hasLastPtr = false;
      canvas.style.cursor = targetMorph === 1 ? 'grab' : 'crosshair';
    };

    const onDblClick = () => {
      if (targetMorph !== 1) return;
      dYawGoal = 0;
      dElevGoal = 0;
      kick();
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      const lastPt = Math.max(0, pointCountRef.current - 1);
      if (ev.key === 'Escape') {
        onScrubChangeRef.current(null);
        return;
      }
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      const origin = scrubRef.current ?? lastPt;
      const next = clamp(origin + (ev.key === 'ArrowRight' ? 1 : -1), 0, lastPt);
      onScrubTickRef.current(next);
      onScrubChangeRef.current(next >= lastPt ? null : next);
    };

    const onBlur = () => {
      onScrubChangeRef.current(null);
    };

    let io: IntersectionObserver | null = null;
    if ('IntersectionObserver' in window) {
      io = new IntersectionObserver(
        ([entry]) => {
          isInView = entry.isIntersecting;
          if (isInView && targetMorph === 1) kick();
        },
        { threshold: 0.05 },
      );
      io.observe(stage);
    }

    const onVisibility = () => {
      if (!document.hidden && isInView && targetMorph === 1) kick();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const ro = new ResizeObserver(() => relayout());
    ro.observe(stage);

    const onReduce = () => {
      reduced = reduceMq.matches;
      kick();
    };
    reduceMq.addEventListener('change', onReduce);

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('dblclick', onDblClick);
    canvas.addEventListener('keydown', onKeyDown);
    canvas.addEventListener('blur', onBlur);

    engineRef.current = {
      syncTarget: () => {
        const nextTarget = modeRef.current === 'terrain' ? 1 : 0;
        if (nextTarget !== targetMorph) {
          targetMorph = nextTarget;
          if (nextTarget === 0) {
            dYawGoal = 0;
            dElevGoal = 0;
          } else {
            ensureFluid().flushTexture(isDarkRef.current);
            if (reduced) tMorph = 1;
          }
          canvas.style.cursor = nextTarget === 1 ? 'grab' : 'crosshair';
          kick();
        }
      },
      updateData: (
        nextMain: TrendCurve,
        nextGrowth: TrendCurve,
        animate: boolean,
      ) => {
        mainFrom.set(mainCurr);
        growthFrom.set(growthCurr);
        sampleCurveNormalized(nextMain, mainGoal, 0.1, 0.92);
        sampleCurveNormalized(nextGrowth, growthGoal, 0.04, 0.68);
        if (!animate || reduced) {
          mainCurr.set(mainGoal);
          growthCurr.set(growthGoal);
          dataMorphT = 1;
          draw();
        } else {
          dataMorphT = 0;
          kick();
        }
      },
      redraw: () => {
        if (fluid) {
          fluid.flushTexture(isDarkRef.current, dYaw, dElev);
        }
        draw();
      },
      syncTipWidth: (w: number) => {
        tipW = w;
        draw();
      },
    };

    relayout();
    canvas.style.cursor = targetMorph === 1 ? 'grab' : 'crosshair';
    if (targetMorph === 1) {
      ensureFluid();
      kick();
    }

    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      io?.disconnect();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      reduceMq.removeEventListener('change', onReduce);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('dblclick', onDblClick);
      canvas.removeEventListener('keydown', onKeyDown);
      canvas.removeEventListener('blur', onBlur);
      engineRef.current = null;
      fluid = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isGrowthMode = mode === 'terrain';

  return (
    <div
      ref={stageRef}
      className="relative min-h-[272px] w-full flex-1 select-none overflow-hidden rounded-xl"
      data-testid="token-mountain-stage"
      data-mode={mode}
    >
      <canvas
        ref={canvasRef}
        className="block size-full outline-none touch-none"
        tabIndex={0}
        role="img"
        aria-label={ariaLabel}
      />

      {/* 浮动读数标牌：2D 曲线仅累计总量；3D 增长同步累计总量 + 增长幅度 */}
      <div
        ref={tipRef}
        className={`rag-skyline__tip ${scrubIndex !== null ? 'is-on' : ''}`}
        role="tooltip"
        aria-hidden={scrubIndex === null}
      >
        {scrubIndex !== null ? (
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1">
              <span
                className="inline-block size-2 rounded-full"
                style={{ backgroundColor: accentColor }}
              />
              <b>{activeValueLabel}</b>
            </span>
            {isGrowthMode ? (
              <span
                className="inline-flex items-center gap-1"
                style={{ color: growthColor }}
              >
                <span
                  className="inline-block size-2 rounded-full"
                  style={{ backgroundColor: growthColor }}
                />
                <b>{activeGrowthLabel}</b>
              </span>
            ) : null}
            <span className="rag-skyline__tip-meta">{activePeriodLabel}</span>
          </div>
        ) : (
          <span>&nbsp;</span>
        )}
        <i className="rag-skyline__tip-arrow" aria-hidden="true" />
      </div>
    </div>
  );
}
