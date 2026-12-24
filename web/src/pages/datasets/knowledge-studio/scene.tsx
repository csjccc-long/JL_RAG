import { useIsDarkTheme } from '@/components/theme-provider';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ChessFxAnchor,
  ChessFxOverlay,
  ChessPieceKind,
} from './chess-fx';
import {
  BakedDropTrajectory,
  BakedToppleTrajectory,
  bakeChessDropTrajectory,
  bakeChessToppleTrajectory,
  HandInspectPose,
  sampleChessDropPose,
  sampleChessTopplePose,
  sampleHandPickupPose,
  sampleHandPutdownPose,
} from './chess-physics';
import {
  CrownCrystalTheme,
  GlacierWebGLEngine,
  PillarFrameState,
} from './glacier-webgl';
import { createCamera } from './model';

const VIEW_W = 1440;
const VIEW_H = 900;

/** 保持与知识库展厅一致的稳态透视视角 */
const REST_CAM_OPTS = {
  focal: 1700,
  originX: 720,
  originY: 666,
  tilt: (31 * Math.PI) / 180,
  eye: 7.6,
  yaw: (-10 * Math.PI) / 180,
};

const CAMERA = createCamera(REST_CAM_OPTS);
const WALL_Z = 24.4;
const TILE = 1.6;
/** 等待路由切换与 GLB 缓冲首帧稳定后启动刚体物理散落入场 */
const INTRO_START_DELAY_MS = 220;

interface ChessPieceSpec {
  key: string;
  /** 地板坐标格索引（可支持半格交错，形成三排纵深视觉层次） */
  ix: number;
  iz: number;
  /** 最终站立高度（世界单位） */
  targetHeight: number;
  /** 底座宽度缩放系数 */
  sizeScale?: number;
  /** 散落波次：0 = 最前排先落，1 = 中排次落，2 = 最远后排后落 */
  waveIndex: number;
  /** 同波次内的列索引 (0..2) */
  colIndex: number;
  /** 随机种子 */
  seed: number;
  /** 雕刻雕塑 GLB 路径 */
  modelUrl: string;
  /** 棋子专属手绘特效类型 */
  pieceKind: ChessPieceKind;
  /** 特效锚点高度比例 */
  fxYRatio: number;
  fxOffsetX?: number;
  fxOffsetZ?: number;
  /** 棋子默认水平朝向偏航角 (rad)，如马反过来面向屏幕为 Math.PI */
  baseYaw?: number;
  /** Hover 时王冠/铠甲双色水晶通透晕染主题 */
  crownTheme?: CrownCrystalTheme;
  crownStartY?: number;
  crownEndY?: number;
}

/**
 * 9 枚国际象棋雕塑的三排纵深阵型：
 * - 第 1 波（前排 iz=5，最近先落）：王后、国王、马
 * - 第 2 波（中排 iz=7，次落）：士兵、车、象
 * - 第 3 波（后排 iz=8.2，最后向后落定，横向错半格填补空隙）：3 枚新增雕塑棋子
 */
const RAW_CHESS_SPECS: ChessPieceSpec[] = [
  // 第 1 波：前排（最近）
  {
    key: 'glacier-1-0',
    ix: -5.0,
    iz: 5.0,
    targetHeight: 2.95,
    waveIndex: 0,
    colIndex: 0,
    seed: 14.8,
    modelUrl: '/pillars/pillar-4.glb',
    pieceKind: 'queen',
    fxYRatio: 0.96,
    crownTheme: 'platinum',
    crownStartY: 0.62,
  },
  {
    key: 'glacier-1-1',
    ix: -2.0,
    iz: 5.0,
    targetHeight: 2.8,
    waveIndex: 0,
    colIndex: 1,
    seed: 18.5,
    modelUrl: '/pillars/pillar-5.glb',
    pieceKind: 'king',
    fxYRatio: 0.06,
    crownTheme: 'crimsonGold',
    crownStartY: 0.72,
  },
  {
    key: 'glacier-1-2',
    ix: 1.0,
    iz: 5.0,
    targetHeight: 2.45,
    waveIndex: 0,
    colIndex: 2,
    seed: 22.2,
    modelUrl: '/pillars/pillar-6.glb',
    pieceKind: 'knight',
    fxYRatio: 0.7,
    fxOffsetX: -0.14,
    baseYaw: Math.PI,
    crownTheme: 'starlightCosmos',
    crownStartY: 0.24,
  },

  // 第 2 波：中排（向后递进）
  {
    key: 'glacier-0-0',
    ix: -5.0,
    iz: 7.0,
    targetHeight: 3.1,
    waveIndex: 1,
    colIndex: 0,
    seed: 3.7,
    modelUrl: '/pillars/pillar-1.glb',
    pieceKind: 'pawn',
    fxYRatio: 0.43,
    crownTheme: 'sapphireCyan',
    crownStartY: 0.215,
    crownEndY: 0.712,
  },
  {
    key: 'glacier-0-1',
    ix: -2.0,
    iz: 7.0,
    targetHeight: 2.55,
    sizeScale: 0.78,
    waveIndex: 1,
    colIndex: 1,
    seed: 7.4,
    modelUrl: '/pillars/pillar-2.glb',
    pieceKind: 'rook',
    fxYRatio: 0.88,
    fxOffsetX: 0.04,
    crownTheme: 'emeraldGold',
    crownStartY: 0.848,
  },
  {
    key: 'glacier-0-2',
    ix: 1.0,
    iz: 7.0,
    targetHeight: 2.95,
    waveIndex: 1,
    colIndex: 2,
    seed: 11.1,
    modelUrl: '/pillars/pillar-3.glb',
    pieceKind: 'bishop',
    fxYRatio: 0.86,
    fxOffsetX: 0.04,
    crownTheme: 'citrineAmber',
    crownStartY: 0.655,
  },

  // 第 3 波：最远后排（最后向后落定，横向错半格形成清晰层次）
  {
    key: 'glacier-2-0',
    ix: -6.6,
    iz: 8.2,
    targetHeight: 2.65,
    sizeScale: 0.92,
    waveIndex: 2,
    colIndex: 0,
    seed: 26.9,
    modelUrl: '/pillars/pillar-7.glb',
    pieceKind: 'bishop',
    fxYRatio: 0.86,
    fxOffsetX: 0.02,
    crownTheme: 'peacockTeal',
    crownStartY: 0.29,
  },
  {
    key: 'glacier-2-1',
    ix: -3.5,
    iz: 8.2,
    targetHeight: 2.75,
    sizeScale: 0.92,
    waveIndex: 2,
    colIndex: 1,
    seed: 31.3,
    modelUrl: '/pillars/pillar-8.glb',
    pieceKind: 'rook',
    fxYRatio: 0.88,
    crownTheme: 'rubyCrimson',
    crownStartY: 0.595,
  },
  {
    key: 'glacier-2-2',
    ix: -0.4,
    iz: 8.2,
    targetHeight: 2.65,
    sizeScale: 0.92,
    waveIndex: 2,
    colIndex: 2,
    seed: 35.7,
    modelUrl: '/pillars/pillar-9.glb',
    pieceKind: 'knight',
    fxYRatio: 0.78,
    crownTheme: 'roseQuartzGold',
    crownStartY: 0.635,
  },
];

interface ResolvedChessCell extends ChessPieceSpec {
  finalX: number;
  finalZ: number;
  finalSize: number;
  trajectory: BakedDropTrajectory;
  toppleTrajectory: BakedToppleTrajectory;
}

const PILLAR_CELLS: ResolvedChessCell[] = RAW_CHESS_SPECS.map((spec) => {
  const finalX = (spec.ix + 0.5) * TILE;
  const finalZ = 8 + (spec.iz + 0.5) * TILE;
  const finalSize = TILE * 0.98 * (spec.sizeScale ?? 1);
  const trajectory = bakeChessDropTrajectory({
    finalX,
    finalZ,
    size: finalSize,
    height: spec.targetHeight,
    waveIndex: spec.waveIndex,
    colIndex: spec.colIndex,
    seed: spec.seed,
  });
  const toppleTrajectory = bakeChessToppleTrajectory({
    finalX,
    finalZ,
    size: finalSize,
    height: spec.targetHeight,
    seed: spec.seed,
  });
  return {
    ...spec,
    finalX,
    finalZ,
    finalSize,
    trajectory,
    toppleTrajectory,
  };
});

/** 全部 9 枚棋子完成物理散落并稳稳静止的总时长（秒） */
const PIECE_SETTLE_SEC = Math.max(
  ...PILLAR_CELLS.map((c) => c.trajectory.delaySec + c.trajectory.durationSec),
);

const TILE_FLIP_DUR_SEC = 0.56;
/** 全视野最远地板砖翻面完成的最晚时刻估算，确保入场 rAF 完整驱动全屏翻面 */
const BOARD_SETTLE_SEC =
  Math.max(...PILLAR_CELLS.map((c) => c.trajectory.firstImpactSec)) + 1.05 + TILE_FLIP_DUR_SEC;

const TOTAL_INTRO_SEC = Math.max(PIECE_SETTLE_SEC, BOARD_SETTLE_SEC);

const FLOOR_LINES_X = Array.from({ length: 21 }, (_, index) => (index - 10) * TILE);
const FLOOR_LINES_Z = Array.from({ length: 11 }, (_, index) => 8 + index * TILE);

export const CHESS_PIECE_COUNT = PILLAR_CELLS.length;

export const CHESS_MODEL_URLS = PILLAR_CELLS.map((c) => c.modelUrl);

export const CHESS_PIECE_LABELS = [
  '白玉王后 · Queen',
  '鎏金国王 · King',
  '跃影骑士 · Knight',
  '冰晶士兵 · Pawn',
  '翡翠城堡 · Rook',
  '光棱主教 · Bishop',
  '圣殿石塔 · Citadel',
  '冠冕卫士 · Sovereign',
  '皇庭权冠 · Crown',
];

export interface KnowledgeHallProps {
  label?: string;
  /** 是否进入棋子轮播模式（地板与周围棋子消失，主角棋子人手拿起靠近屏幕） */
  carouselActive?: boolean;
  /** 当前轮播聚焦的棋子索引 (0..8) */
  focusedPieceIndex?: number;
  /** 轮播切换计数（>0 表示轮播内部切换棋子，0 表示首次从地板拿起） */
  carouselSwapCount?: number;
  /** 是否正在执行进入具体知识库的「从中心向外推倒全部棋子」刚体物理动画 */
  toppleActive?: boolean;
}

export function KnowledgeHall({
  carouselActive = false,
  focusedPieceIndex = 0,
  carouselSwapCount = 0,
  toppleActive = false,
}: KnowledgeHallProps) {
  const uid = useId().replace(/:/g, '');
  const isDark = useIsDarkTheme();
  const hallRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GlacierWebGLEngine | null>(null);

  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const [elapsedSec, setElapsedSec] = useState<number>(() =>
    reducedMotion ? TOTAL_INTRO_SEC : 0,
  );
  const [toppleSec, setToppleSec] = useState<number>(0);

  // 进入具体知识库时：驱动从中心开始向外推倒全部 9 枚棋子的 60fps 刚体物理动画
  useEffect(() => {
    if (!toppleActive) {
      setToppleSec(0);
      return;
    }
    const startedAt = performance.now();
    let rafId = 0;
    const step = (now: number) => {
      const t = (now - startedAt) * 0.001;
      setToppleSec(t);
      if (t < 1.85) {
        rafId = window.requestAnimationFrame(step);
      }
    };
    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [toppleActive]);

  // 棋子轮播「人手拿起 → 靠近屏幕展示 → 人手放下」实时物理状态
  const [carouselFrame, setCarouselFrame] = useState<{
    phase: 'idle' | 'active' | 'putdown';
    pieceIdx: number;
    bgVis: number;
    pose: HandInspectPose | null;
  }>({
    phase: 'idle',
    pieceIdx: -1,
    bgVis: 1,
    pose: null,
  });

  const carouselStateRef = useRef<{
    phase: 'idle' | 'active' | 'putdown';
    pieceIdx: number;
    startedAt: number;
    fromSwap: boolean;
    bgVis: number;
    lastPose: HandInspectPose | null;
    putdownStart: HandInspectPose | null;
  }>({
    phase: 'idle',
    pieceIdx: -1,
    startedAt: 0,
    fromSwap: false,
    bgVis: 1,
    lastPose: null,
    putdownStart: null,
  });

  // 响应 carouselActive / focusedPieceIndex / carouselSwapCount 切换
  useEffect(() => {
    const st = carouselStateRef.current;
    const now = performance.now();
    if (carouselActive) {
      const safeIdx = ((focusedPieceIndex % PILLAR_CELLS.length) + PILLAR_CELLS.length) % PILLAR_CELLS.length;
      const isSwap = st.phase === 'active' && carouselSwapCount > 0;
      st.phase = 'active';
      st.pieceIdx = safeIdx;
      st.startedAt = now;
      st.fromSwap = isSwap;
    } else if (st.phase === 'active') {
      st.phase = 'putdown';
      st.startedAt = now;
      const cell = PILLAR_CELLS[st.pieceIdx] ?? PILLAR_CELLS[0];
      st.putdownStart =
        st.lastPose ??
        sampleHandPickupPose(cell.finalX, cell.finalZ, 1.2, false);
    }
  }, [carouselActive, focusedPieceIndex, carouselSwapCount]);

  // 驱动棋子拿起 / 悬浮展示 / 放下的 60fps 物理动画循环
  useEffect(() => {
    if (!carouselActive && carouselStateRef.current.phase === 'idle') {
      return;
    }
    let rafId = 0;
    let lastNow = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) * 0.001));
      lastNow = now;
      const st = carouselStateRef.current;

      if (st.phase === 'active') {
        const cell = PILLAR_CELLS[st.pieceIdx] ?? PILLAR_CELLS[0];
        const t = (now - st.startedAt) * 0.001;
        const pose = sampleHandPickupPose(cell.finalX, cell.finalZ, t, st.fromSwap);
        st.lastPose = pose;
        st.bgVis = Math.max(0, st.bgVis - dt / 0.42);
        setCarouselFrame({
          phase: 'active',
          pieceIdx: st.pieceIdx,
          bgVis: st.bgVis,
          pose,
        });
        rafId = window.requestAnimationFrame(tick);
      } else if (st.phase === 'putdown') {
        const cell = PILLAR_CELLS[st.pieceIdx] ?? PILLAR_CELLS[0];
        const t = (now - st.startedAt) * 0.001;
        const startPose =
          st.putdownStart ??
          sampleHandPickupPose(cell.finalX, cell.finalZ, 1.2, false);
        const { pose, done } = sampleHandPutdownPose(
          cell.finalX,
          cell.finalZ,
          t,
          startPose,
        );
        st.lastPose = pose;
        st.bgVis = Math.min(1, st.bgVis + dt / 0.48);
        if (done && st.bgVis >= 0.995) {
          st.phase = 'idle';
          st.pieceIdx = -1;
          st.bgVis = 1;
          st.lastPose = null;
          st.putdownStart = null;
          setCarouselFrame({
            phase: 'idle',
            pieceIdx: -1,
            bgVis: 1,
            pose: null,
          });
          return;
        }
        setCarouselFrame({
          phase: 'putdown',
          pieceIdx: st.pieceIdx,
          bgVis: st.bgVis,
          pose,
        });
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [carouselActive, focusedPieceIndex, carouselSwapCount]);

  // 入场刚体物理散落驱动：前排 → 中排 → 后排依次抛落、弹跳、滑行与重底阻尼回正
  useEffect(() => {
    if (reducedMotion) {
      setElapsedSec(TOTAL_INTRO_SEC);
      return;
    }

    const startedAt = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const t = Math.max(0, (now - startedAt - INTRO_START_DELAY_MS) * 0.001);
      if (t >= TOTAL_INTRO_SEC) {
        setElapsedSec(TOTAL_INTRO_SEC);
        return;
      }
      setElapsedSec(t);
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [reducedMotion]);

  // 初始化 Three.js WebGL 渲染引擎（9 枚国际象棋雕塑 + 实时 3D 刚体旋转 + Hover 水晶晕染）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new GlacierWebGLEngine(
      canvas,
      PILLAR_CELLS.map((c) => ({
        seed: c.seed,
        targetHeight: c.targetHeight,
        modelUrl: c.modelUrl,
        crownTheme: c.crownTheme,
        crownStartY: c.crownStartY,
        crownEndY: c.crownEndY,
        dropTrigger: {
          x: c.finalX,
          z: c.finalZ,
          impactSec: c.trajectory.firstImpactSec,
        },
      })),
    );
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // 按当前帧物理时间采样 9 枚棋子的 3D 位置、欧拉旋转、触地冲击与透明度（推倒转场 / 轮播聚焦态自动接管）
  const pillarStates = useMemo<PillarFrameState[]>(
    () =>
      PILLAR_CELLS.map((cell, idx) => {
        const baseYaw = cell.baseYaw ?? 0;

        if (toppleActive) {
          const tp = sampleChessTopplePose(
            cell.toppleTrajectory,
            toppleSec,
            cell.finalX,
            cell.finalZ,
          );
          return {
            cx: tp.x,
            cz: tp.z,
            size: cell.finalSize,
            baseY: tp.y,
            height: cell.targetHeight,
            opacity: tp.opacity,
            carveProgress: 1,
            rotX: tp.rotX,
            rotY: tp.rotY,
            rotZ: tp.rotZ,
            impactFlash: tp.impactFlash,
          };
        }

        const dropPose = sampleChessDropPose(cell.trajectory, elapsedSec);

        if (carouselFrame.phase !== 'idle') {
          if (idx === carouselFrame.pieceIdx && carouselFrame.pose) {
            const hp = carouselFrame.pose;
            return {
              cx: hp.x,
              cz: hp.z,
              size: cell.finalSize * hp.scaleBoost,
              baseY: hp.y,
              height: cell.targetHeight * hp.scaleBoost,
              opacity: 1,
              carveProgress: 1,
              rotX: hp.rotX,
              rotY: hp.rotY + baseYaw,
              rotZ: hp.rotZ,
              impactFlash: hp.impactFlash,
            };
          }
          // 周围其余 8 枚棋子随地板一起优雅淡出消失
          const fade = carouselFrame.bgVis;
          return {
            cx: dropPose.x,
            cz: dropPose.z + (1 - fade) * 1.1,
            size: cell.finalSize,
            baseY: dropPose.y - (1 - fade) * 0.45,
            height: cell.targetHeight,
            opacity: dropPose.opacity * fade,
            carveProgress: 1,
            rotX: dropPose.rotX,
            rotY: dropPose.rotY + baseYaw,
            rotZ: dropPose.rotZ,
            impactFlash: 0,
          };
        }

        return {
          cx: dropPose.x,
          cz: dropPose.z,
          size: cell.finalSize,
          baseY: dropPose.y,
          height: cell.targetHeight,
          opacity: dropPose.opacity,
          carveProgress: 1,
          rotX: dropPose.rotX,
          rotY: dropPose.rotY + baseYaw,
          rotZ: dropPose.rotZ,
          impactFlash: dropPose.impactFlash,
        };
      }),
    [carouselFrame, elapsedSec, toppleActive, toppleSec],
  );

  // 轮播模式下自动点亮当前主角棋子的双色水晶晕染，退出轮播时恢复由鼠标悬停控制
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (carouselFrame.phase === 'active' && carouselFrame.pieceIdx >= 0) {
      engine.setHoveredIndex(carouselFrame.pieceIdx);
    } else if (carouselFrame.phase === 'idle') {
      engine.setHoveredIndex(-1);
    }
  }, [carouselFrame.phase, carouselFrame.pieceIdx]);

  const chessFxAnchors = useMemo<ChessFxAnchor[]>(
    () =>
      PILLAR_CELLS.map((cell, idx) => {
        const st = pillarStates[idx];
        const pose = sampleChessDropPose(cell.trajectory, elapsedSec);
        return {
          key: cell.key,
          kind: cell.pieceKind,
          wx: st.cx + (cell.fxOffsetX ?? 0) * st.size,
          wy: st.baseY + st.height * cell.fxYRatio,
          wz: st.cz + (cell.fxOffsetZ ?? 0) * st.size,
          baseX: st.cx,
          baseY: st.baseY,
          baseZ: st.cz,
          pillarSize: st.size,
          pillarHeight: st.height,
          // 物理完全落定且非轮播过渡期才允许 Hover 触发手绘特效
          carveProgress: pose.settled && carouselFrame.phase === 'idle' ? 1 : 0,
          opacity: st.opacity,
          phase: idx * 0.73,
        };
      }),
    [carouselFrame.phase, elapsedSec, pillarStates],
  );

  const handleHoverKeyChange = useCallback(
    (hoveredKey: string | null) => {
      if (carouselFrame.phase !== 'idle') return;
      const engine = engineRef.current;
      if (!engine) return;
      const idx = hoveredKey
        ? PILLAR_CELLS.findIndex((c) => c.key === hoveredKey)
        : -1;
      engine.setHoveredIndex(idx);
    },
    [carouselFrame.phase],
  );

  // 每帧同步 9 枚棋子的刚体姿态与地板透明度到 WebGL
  useEffect(() => {
    const host = hallRef.current;
    if (!host) return;

    const renderFrame = () => {
      const engine = engineRef.current;
      if (!engine) return;
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      engine.setIntroElapsed(elapsedSec);
      engine.setFloorOpacity(carouselFrame.bgVis);
      engine.render(rect.width, rect.height, VIEW_W, VIEW_H, CAMERA, pillarStates, isDark);
    };

    renderFrame();
    const ro = new ResizeObserver(renderFrame);
    ro.observe(host);
    return () => ro.disconnect();
  }, [carouselFrame.bgVis, elapsedSec, isDark, pillarStates]);

  // 背景墙面与地平线投影
  const wallBase = CAMERA.project(0, 0, WALL_Z).y;
  const floorClipPts = `0,${wallBase.toFixed(1)} ${VIEW_W},${wallBase.toFixed(1)} ${VIEW_W},${VIEW_H + 2000} 0,${VIEW_H + 2000}`;
  const wallPolyPts = `0,-2000 ${VIEW_W},-2000 ${VIEW_W},${(wallBase + 1).toFixed(1)} 0,${(wallBase + 1).toFixed(1)}`;
  const hazePolyPts = `0,${wallBase.toFixed(1)} ${VIEW_W},${wallBase.toFixed(1)} ${VIEW_W},${(wallBase + 22).toFixed(1)} 0,${(wallBase + 22).toFixed(1)}`;

  const ids = {
    wall: 'ks-wall-' + uid,
    floor: 'ks-floor-grad-' + uid,
    floorGlow: 'ks-floor-glow-' + uid,
    haze: 'ks-haze-' + uid,
    clip: 'ks-floor-clip-' + uid,
    vignette: 'ks-vignette-' + uid,
  };

  return (
    <div className="ks-hall" ref={hallRef} role="presentation">
      {/* 底层 SVG：展厅墙面与地板透视网格 */}
      <svg
        className="ks-hall__svg ks-scene"
        viewBox={'0 0 ' + VIEW_W + ' ' + VIEW_H}
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient id={ids.wall} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ks-hall-wall-top)" />
            <stop offset="100%" stopColor="var(--ks-hall-wall)" />
          </linearGradient>
          <linearGradient id={ids.floor} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ks-hall-floor-far)" />
            <stop offset="45%" stopColor="var(--ks-hall-floor)" />
            <stop offset="100%" stopColor="var(--ks-hall-floor-near)" />
          </linearGradient>
          <radialGradient id={ids.floorGlow} cx="50%" cy="54%" r="48%">
            <stop offset="0%" stopColor="var(--ks-hall-floor-sheen)" stopOpacity="0.22" />
            <stop offset="65%" stopColor="var(--ks-hall-floor-sheen)" stopOpacity="0.06" />
            <stop offset="100%" stopColor="var(--ks-hall-floor-sheen)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={ids.haze} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--ks-hall-haze)" stopOpacity="0.85" />
            <stop offset="100%" stopColor="var(--ks-hall-haze)" stopOpacity="0" />
          </linearGradient>
          <radialGradient id={ids.vignette} cx="50%" cy="42%" r="82%">
            <stop offset="58%" stopColor="#000000" stopOpacity="0" />
            <stop offset="100%" stopColor="var(--ks-hall-vignette)" stopOpacity="0.18" />
          </radialGradient>
          <clipPath id={ids.clip}>
            <polygon points={floorClipPts} />
          </clipPath>
        </defs>

        <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill={'url(#' + ids.floor + ')'} />
        <rect
          x="0"
          y="0"
          width={VIEW_W}
          height={VIEW_H}
          clipPath={'url(#' + ids.clip + ')'}
          fill={'url(#' + ids.floorGlow + ')'}
        />

        {/* 展厅地板透视网格（轮播模式下与全息地板一同淡隐） */}
        <g
          clipPath={'url(#' + ids.clip + ')'}
          fill="none"
          strokeLinecap="round"
          opacity={carouselFrame.bgVis}
        >
          {FLOOR_LINES_Z.map((lineZ) => {
            const left = CAMERA.project(-60, 0, lineZ);
            const right = CAMERA.project(60, 0, lineZ);
            return (
              <line
                key={'floor-z-' + lineZ}
                x1={left.x}
                y1={left.y}
                x2={right.x}
                y2={right.y}
                stroke="var(--ks-hall-line)"
                strokeWidth={lineZ > 20 ? 0.95 : 1.25}
                opacity={Math.max(0.1, 0.42 - (lineZ - 9.6) / 44)}
              />
            );
          })}
          {FLOOR_LINES_X.map((lineX) => {
            const far = CAMERA.project(lineX, 0, WALL_Z);
            const near = CAMERA.project(lineX, 0, 9.4);
            return (
              <line
                key={'floor-x-' + lineX}
                x1={far.x}
                y1={far.y}
                x2={near.x}
                y2={near.y}
                stroke="var(--ks-hall-line)"
                strokeWidth="1.3"
                opacity="0.48"
              />
            );
          })}
        </g>

        <g>
          <polygon points={wallPolyPts} fill={'url(#' + ids.wall + ')'} />
          <line
            x1="0"
            y1={wallBase - 0.6}
            x2={VIEW_W}
            y2={wallBase - 0.6}
            stroke="var(--ks-hall-baseboard)"
            strokeWidth="1.6"
            opacity="0.55"
          />
          <polygon points={hazePolyPts} fill={'url(#' + ids.haze + ')'} opacity="0.92" />
        </g>

        <rect
          x="0"
          y="0"
          width={VIEW_W}
          height={VIEW_H}
          fill={'url(#' + ids.vignette + ')'}
          pointerEvents="none"
        />
      </svg>

      {/* 中层高清 Canvas：9 枚 3D 国际象棋雕塑刚体物理散落与 Hover 水晶晕染 */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          zIndex: 1,
        }}
      />

      {/* 上层 2D 矢量手绘赛璐璐特效：9 枚棋子 Hover 动效 */}
      <ChessFxOverlay
        camera={CAMERA}
        viewW={VIEW_W}
        viewH={VIEW_H}
        anchors={chessFxAnchors}
        isDark={isDark}
        onHoverKeyChange={handleHoverKeyChange}
      />
    </div>
  );
}
