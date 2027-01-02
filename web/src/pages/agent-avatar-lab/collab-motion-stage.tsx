import {
  ChatMascotAvatar,
  type MascotCharacter,
  type MascotExpression,
  type MascotVariant,
} from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import {
  BellRing,
  FileText,
  MessageCircleMore,
  Play,
  RotateCcw,
  Send,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import './collab-motion-stage.css';

export type StoryPhase =
  | 'idle'
  | 'alert'
  | 'thinking'
  | 'fold_plane'
  | 'fly_plane'
  | 'unfold_paper'
  | 'received';

interface CollabMotionStageProps {
  senderId: MascotCharacter;
  receiverId: MascotCharacter;
  senderName: string;
  receiverName: string;
  variant: MascotVariant;
  darkCanvas: boolean;
}

const PHASE_STEPS: readonly {
  id: StoryPhase;
  label: string;
  desc: string;
}[] = [
  { id: 'idle', label: '0. 待命', desc: '双角色自然呼吸与视线跟随' },
  { id: 'alert', label: '1. 任务输入 (!)', desc: '黑白纯色感叹号覆盖头像右上边缘，角色惊喜弹跳睁大双眼' },
  { id: 'thinking', label: '2. 思考气泡 (...)', desc: '极简黑白思考气泡，三点上下错开来回起伏，微眯思索' },
  { id: 'fold_plane', label: '3. 折纸成飞机', desc: '任务纸张实时折出折痕并收拢变成黑白极简纸飞机' },
  { id: 'fly_plane', label: '4. 纸飞机飞行', desc: '纸飞机沿优雅抛物线滑翔并拉出黑白虚线轨迹，接收者侧目迎接' },
  { id: 'unfold_paper', label: '5. 展开变回纸 & 倾听阅读', desc: '抵达目标后舒展还原为任务纸，接收者歪头贴近专注倾听阅读' },
  { id: 'received', label: '6. 接收确认开工', desc: '接收者开心笑眼确认，浮起黑白思考气泡接力开工' },
];

/** 极简黑白纯色感叹号（贴近并覆盖头像右上角一部分，零高光、零渐变） */
function FlatAlertExclamation({ darkCanvas }: { darkCanvas: boolean }) {
  const fill = darkCanvas ? '#F5F5F5' : '#111111';
  return (
    <div className="cms-alert-badge">
      <div className="cms-alert-badge__inner">
        <svg
          width="34"
          height="46"
          viewBox="0 0 34 46"
          fill="none"
          style={{
            filter: darkCanvas
              ? 'drop-shadow(0 4px 8px rgba(0, 0, 0, 0.5))'
              : 'drop-shadow(0 4px 8px rgba(0, 0, 0, 0.16))',
          }}
        >
          <rect x="12" y="4" width="10" height="24" rx="5" fill={fill} />
          <circle cx="17" cy="38" r="5.2" fill={fill} />
        </svg>
      </div>
    </div>
  );
}

/** 简约大气黑白纯色思考气泡（内部三点上下错开来回波浪） */
function MinimalThinkingBubble() {
  return (
    <div className="cms-think-bubble">
      <div className="cms-think-bubble__pill">
        <span className="cms-think-bubble__dot cms-think-bubble__dot--1" />
        <span className="cms-think-bubble__dot cms-think-bubble__dot--2" />
        <span className="cms-think-bubble__dot cms-think-bubble__dot--3" />
      </div>
    </div>
  );
}

/* ==================== PAPER <-> PAPER-PLANE MORPH & FLIGHT ENGINE ==================== */

type Pt = readonly [number, number];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOutBack = (t: number) => {
  const c1 = 1.45;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/**
 * 将插值后的多边形顶点转换为带圆角倒角的平滑 SVG Path，
 * 让纸张与纸飞机的轮廓都圆润柔和，契合整体软萌画风。
 */
function lerpRoundedPath(a: readonly Pt[], b: readonly Pt[], t: number, radius = 4.2): string {
  const pts: [number, number][] = a.map((p, i) => [
    lerp(p[0], b[i][0], t),
    lerp(p[1], b[i][1], t),
  ]);
  const n = pts.length;
  if (n < 3) return '';

  const cmds: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];

    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const len1 = Math.hypot(v1x, v1y) || 0.001;
    const len2 = Math.hypot(v2x, v2y) || 0.001;
    const r = Math.min(radius, len1 * 0.36, len2 * 0.36);

    const p1x = curr[0] + (v1x / len1) * r;
    const p1y = curr[1] + (v1y / len1) * r;
    const p2x = curr[0] + (v2x / len2) * r;
    const p2y = curr[1] + (v2y / len2) * r;

    if (i === 0) {
      cmds.push(`M ${p1x.toFixed(1)} ${p1y.toFixed(1)}`);
    } else {
      cmds.push(`L ${p1x.toFixed(1)} ${p1y.toFixed(1)}`);
    }
    cmds.push(`Q ${curr[0].toFixed(1)} ${curr[1].toFixed(1)} ${p2x.toFixed(1)} ${p2y.toFixed(1)}`);
  }
  cmds.push('Z');
  return cmds.join(' ');
}

/** 仅采样飞机尾部后面一小段轨迹，作为轻盈短拖尾虚线 */
function sampleTrailSegmentPath(uHead: number, span = 0.24, samples = 10): string {
  const uEnd = clamp01(uHead - 0.04);
  const uStart = clamp01(uEnd - span);
  if (uEnd - uStart < 0.015) return '';
  const parts: string[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const u = lerp(uStart, uEnd, i / samples);
    const p = cubicBezier(u);
    parts.push(`${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
  }
  return parts.join(' ');
}

/**
 * 局部坐标系 (-28..28, -22..22) 内的 3 块纯色折面：
 * - 上翼面（主白面）
 * - 下翼面（浅灰折面，体现基本体积感）
 * - 中脊机腹（深灰折面，折叠时显露，展开成纸时收平）
 */
const PAPER_TOP: readonly Pt[] = [
  [-20, -24],
  [20, -24],
  [20, 0],
  [-20, 0],
];
const PLANE_TOP: readonly Pt[] = [
  [-24, -13],
  [28, 0],
  [-12, 1],
  [-19, -5],
];

const PAPER_BOT: readonly Pt[] = [
  [-20, 0],
  [20, 0],
  [20, 24],
  [-20, 24],
];
const PLANE_BOT: readonly Pt[] = [
  [-12, 1],
  [28, 0],
  [-22, 16],
  [-15, 7],
];

const PAPER_KEEL: readonly Pt[] = [
  [-16, 0],
  [16, 0],
  [-16, 0],
];
const PLANE_KEEL: readonly Pt[] = [
  [-19, -1],
  [28, 0],
  [-13, 13],
];

// 三次贝塞尔飞行轨迹：从发起者头像中心起飞(142, 138) -> 弧顶攀升 -> 直接飞落到接收者头像上(538, 138)
const FLIGHT_P0: Pt = [142, 138];
const FLIGHT_P1: Pt = [245, 36];
const FLIGHT_P2: Pt = [435, 36];
const FLIGHT_P3: Pt = [538, 138];

function cubicBezier(u: number): { x: number; y: number; angleDeg: number } {
  const t = clamp01(u);
  const mt = 1 - t;
  const x =
    mt * mt * mt * FLIGHT_P0[0] +
    3 * mt * mt * t * FLIGHT_P1[0] +
    3 * mt * t * t * FLIGHT_P2[0] +
    t * t * t * FLIGHT_P3[0];
  const y =
    mt * mt * mt * FLIGHT_P0[1] +
    3 * mt * mt * t * FLIGHT_P1[1] +
    3 * mt * t * t * FLIGHT_P2[1] +
    t * t * t * FLIGHT_P3[1];
  const dx =
    3 * mt * mt * (FLIGHT_P1[0] - FLIGHT_P0[0]) +
    6 * mt * t * (FLIGHT_P2[0] - FLIGHT_P1[0]) +
    3 * t * t * (FLIGHT_P3[0] - FLIGHT_P2[0]);
  const dy =
    3 * mt * mt * (FLIGHT_P1[1] - FLIGHT_P0[1]) +
    6 * mt * t * (FLIGHT_P2[1] - FLIGHT_P1[1]) +
    3 * t * t * (FLIGHT_P3[1] - FLIGHT_P2[1]);
  return { x, y, angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI };
}

export function CollabMotionStage({
  senderId,
  receiverId,
  senderName,
  receiverName,
  variant,
  darkCanvas,
}: CollabMotionStageProps) {
  const [phase, setPhase] = useState<StoryPhase>('fly_plane');
  const [isPlaying, setIsPlaying] = useState(false);
  const [playKey, setPlayKey] = useState(0);
  const timersRef = useRef<number[]>([]);

  // 60fps SVG Morph & Flight Refs
  const craftGroupRef = useRef<SVGGElement>(null);
  const topPolyRef = useRef<SVGPathElement>(null);
  const botPolyRef = useRef<SVGPathElement>(null);
  const keelPolyRef = useRef<SVGPathElement>(null);
  const creaseLineRef = useRef<SVGLineElement>(null);
  const textLinesRef = useRef<SVGGElement>(null);
  const trailPathRef = useRef<SVGPathElement>(null);

  const phaseRef = useRef<StoryPhase>(phase);
  phaseRef.current = phase;

  const animRef = useRef<{
    prevPhase: StoryPhase;
    phaseStart: number;
  }>({
    prevPhase: 'idle',
    phaseStart: performance.now(),
  });

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    timersRef.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  // 60fps 变形与飞行引擎：纸张折成飞机 -> 切线抛物线滑翔 -> 展开还原成纸
  useEffect(() => {
    let raf = 0;

    const tick = (now: number) => {
      raf = window.requestAnimationFrame(tick);
      const st = animRef.current;
      const curPhase = phaseRef.current;

      if (curPhase !== st.prevPhase) {
        st.prevPhase = curPhase;
        st.phaseStart = now;
      }

      const elapsed = (now - st.phaseStart) / 1000;
      const showCraft =
        curPhase === 'fold_plane' ||
        curPhase === 'fly_plane' ||
        curPhase === 'unfold_paper';

      if (!showCraft) {
        if (craftGroupRef.current) craftGroupRef.current.style.opacity = '0';
        if (trailPathRef.current) trailPathRef.current.style.opacity = '0';
        return;
      }

      let x = FLIGHT_P0[0];
      let y = FLIGHT_P0[1];
      let angle = 0;
      let scale = 1;
      let morph = 0; // 0 = 平整的纸, 1 = 折好的纸飞机
      let trailProgress = 0;
      let trailOpacity = 0;

      if (curPhase === 'fold_plane') {
        // 0.0~0.35s 纸张轻盈弹出 -> 0.35~1.05s 实时折叠成纸飞机 -> 之后微微蓄力漂浮
        const appear = clamp01(elapsed / 0.32);
        scale = 0.4 + 0.6 * easeOutBack(appear);
        const foldU = clamp01((elapsed - 0.32) / 0.72);
        morph = easeInOutCubic(foldU);
        const hover = elapsed > 1.05 ? Math.sin((elapsed - 1.05) * 4.2) * 2.5 : 0;
        x = FLIGHT_P0[0];
        y = FLIGHT_P0[1] - 4 * morph + hover;
        angle = lerp(-4, -14, morph);
      } else if (curPhase === 'fly_plane') {
        // 1.35s 完整飞行，若单步停留则循环优雅滑翔展示
        const loopDur = 1.65;
        const rawU = (elapsed % (loopDur + 0.45)) / loopDur;
        const u = easeInOutCubic(clamp01(rawU));
        const pos = cubicBezier(u);
        x = pos.x;
        y = pos.y;
        angle = pos.angleDeg;
        morph = 1;
        scale = 0.96 + 0.08 * Math.sin(u * Math.PI);
        trailProgress = u;
        trailOpacity = rawU > 1 ? Math.max(0, 1 - (rawU - 1) * 4) : 0.72;
      } else if (curPhase === 'unfold_paper') {
        // 抵达目标位置(446, 134)：0.0~0.75s 从纸飞机优雅舒展变回一张纸，随后柔和悬浮供阅读
        const unfoldU = clamp01(elapsed / 0.76);
        morph = 1 - easeInOutCubic(unfoldU);
        const bob = elapsed > 0.76 ? Math.sin((elapsed - 0.76) * 2.6) * 2.2 : 0;
        x = FLIGHT_P3[0];
        y = FLIGHT_P3[1] + bob;
        angle = lerp(18, 0, easeInOutCubic(unfoldU));
        scale = 0.95 + 0.05 * easeInOutCubic(unfoldU);
        trailProgress = 1;
        trailOpacity = Math.max(0, 0.55 - elapsed * 0.65);
      }

      if (craftGroupRef.current) {
        craftGroupRef.current.style.opacity = '1';
        craftGroupRef.current.setAttribute(
          'transform',
          `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angle.toFixed(1)}) scale(${scale.toFixed(3)})`,
        );
      }
      if (topPolyRef.current) {
        topPolyRef.current.setAttribute('d', lerpRoundedPath(PAPER_TOP, PLANE_TOP, morph, 5.2));
      }
      if (botPolyRef.current) {
        botPolyRef.current.setAttribute('d', lerpRoundedPath(PAPER_BOT, PLANE_BOT, morph, 5.2));
      }
      if (keelPolyRef.current) {
        keelPolyRef.current.setAttribute('d', lerpRoundedPath(PAPER_KEEL, PLANE_KEEL, morph, 3.6));
        keelPolyRef.current.style.opacity = morph > 0.08 ? String(clamp01((morph - 0.08) * 1.4)) : '0';
      }
      if (creaseLineRef.current) {
        creaseLineRef.current.setAttribute('x1', lerp(-17, -16, morph).toFixed(1));
        creaseLineRef.current.setAttribute('y1', '0');
        creaseLineRef.current.setAttribute('x2', lerp(17, 23, morph).toFixed(1));
        creaseLineRef.current.setAttribute('y2', '0');
        creaseLineRef.current.style.opacity = (0.18 + 0.55 * morph).toFixed(2);
      }
      if (textLinesRef.current) {
        // 展开为纸时显现极简任务文字横线，折叠为飞机时渐隐
        const textOp = clamp01(1 - morph * 2.2);
        textLinesRef.current.style.opacity = textOp.toFixed(2);
      }
      if (trailPathRef.current) {
        // 仅在飞行阶段显示紧贴机尾的短虚线拖尾
        if (curPhase === 'fly_plane' && trailOpacity > 0.02) {
          const segD = sampleTrailSegmentPath(trailProgress, 0.24, 10);
          trailPathRef.current.setAttribute('d', segD);
          trailPathRef.current.style.opacity = segD ? trailOpacity.toFixed(2) : '0';
        } else {
          trailPathRef.current.setAttribute('d', '');
          trailPathRef.current.style.opacity = '0';
        }
      }
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const jumpToPhase = useCallback(
    (next: StoryPhase) => {
      clearTimers();
      setIsPlaying(false);
      animRef.current.prevPhase = 'idle';
      animRef.current.phaseStart = performance.now();
      setPhase(next);
      setPlayKey((k) => k + 1);
    },
    [clearTimers],
  );

  const playFullSequence = useCallback(() => {
    clearTimers();
    setIsPlaying(true);
    animRef.current.prevPhase = 'idle';
    setPlayKey((k) => k + 1);

    const timeline: [number, StoryPhase][] = [
      [0, 'alert'],
      [1150, 'thinking'],
      [2900, 'fold_plane'],
      [4250, 'fly_plane'],
      [5850, 'unfold_paper'],
      [8200, 'received'],
    ];
    for (const [delay, p] of timeline) {
      const id = window.setTimeout(() => {
        setPhase(p);
        if (p === 'received') setIsPlaying(false);
      }, delay);
      timersRef.current.push(id);
    }
  }, [clearTimers]);

  // 配套原生表情联动
  const senderExpr: MascotExpression =
    phase === 'alert'
      ? 'alert'
      : phase === 'thinking'
        ? 'thinking'
        : phase === 'fold_plane' || phase === 'fly_plane'
          ? 'speaking'
          : 'idle';

  const receiverExpr: MascotExpression =
    phase === 'fly_plane' || phase === 'unfold_paper'
      ? 'listening'
      : phase === 'received'
        ? 'happy'
        : 'idle';

  const activePhaseMeta = PHASE_STEPS.find((s) => s.id === phase) ?? PHASE_STEPS[0];

  // 全黑白纯色阶（无彩色、无渐变、无高光）
  const paperMain = darkCanvas ? '#F5F5F5' : '#FFFFFF';
  const paperShade = darkCanvas ? '#D4D4D8' : '#E4E4E7';
  const paperKeel = darkCanvas ? '#71717A' : '#A1A1AA';
  const paperStroke = darkCanvas ? '#27272A' : '#18181B';
  const textLineStroke = darkCanvas ? '#52525B' : '#71717A';
  const trailStroke = darkCanvas ? '#A1A1AA' : '#52525B';

  const surfaceCls = darkCanvas
    ? 'cms-stage--dark bg-[#111622] border-white/10 text-slate-100'
    : 'bg-white border-slate-200/90 text-slate-900 shadow-sm';
  const mutedCls = darkCanvas ? 'text-slate-400' : 'text-slate-500';

  return (
    <section className={`mb-10 rounded-3xl border p-6 transition-colors ${surfaceCls}`}>
      {/* Header & Play Controls */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex h-6 w-6 items-center justify-center rounded-lg ${
                darkCanvas ? 'bg-white/10 text-white' : 'bg-black/5 text-black'
              }`}
            >
              <Send className="h-3.5 w-3.5" />
            </span>
            <h2 className="text-lg font-bold tracking-tight">
              协作流式动效 & 表情联动剧场（全黑白极简 · 折纸飞机传信）
            </h2>
          </div>
          <p className={`mt-1 text-xs ${mutedCls}`}>
            当前阶段：
            <strong className={darkCanvas ? 'text-white' : 'text-black'}>
              {activePhaseMeta.label}
            </strong>{' '}
            — {activePhaseMeta.desc}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={playFullSequence}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition active:scale-95 ${
              darkCanvas
                ? 'bg-white text-black hover:bg-neutral-200'
                : 'bg-black text-white hover:bg-neutral-800'
            }`}
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {isPlaying ? '正在连播全剧情...' : '一键连播完整剧情'}
          </button>
          <button
            type="button"
            onClick={() => jumpToPhase('idle')}
            className={`inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              darkCanvas
                ? 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置
          </button>
        </div>
      </div>

      {/* Step Selector Pills */}
      <div className="mb-6 flex flex-wrap gap-2">
        {PHASE_STEPS.map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => jumpToPhase(st.id)}
            className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
              phase === st.id
                ? darkCanvas
                  ? 'bg-white text-black'
                  : 'bg-black text-white'
                : darkCanvas
                  ? 'bg-white/5 text-slate-300 hover:bg-white/10'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {st.label}
          </button>
        ))}
      </div>

      {/* Main Animation Theater */}
      <div
        className={`relative mx-auto flex h-[280px] w-full max-w-[760px] items-center justify-center overflow-hidden rounded-2xl border ${
          darkCanvas
            ? 'border-white/10 bg-[#0d111a]'
            : 'border-slate-200/80 bg-[#f8fafc]'
        }`}
      >
        <div className="relative h-[260px] w-[680px] shrink-0">
          {/* SVG Layer: Monochrome Flight Trail + Real-time Paper <-> Paper-Plane Vertex Morph */}
          <svg
            className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible"
            viewBox="0 0 680 260"
            fill="none"
          >
            {/* 仅紧随飞机尾部的极简黑白短虚线拖尾 */}
            <path
              ref={trailPathRef}
              d=""
              stroke={trailStroke}
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray="4 6"
              style={{ opacity: 0 }}
            />

            {/* 圆润黑白纯色 纸张 <-> 纸飞机 实时几何变形体（无尖锐硬角、零高光） */}
            <g
              ref={craftGroupRef}
              style={{
                opacity: 0,
                filter: darkCanvas
                  ? 'drop-shadow(0 8px 14px rgba(0, 0, 0, 0.5))'
                  : 'drop-shadow(0 6px 10px rgba(0, 0, 0, 0.12))',
              }}
            >
              {/* 下翼面 / 下半纸面 */}
              <path
                ref={botPolyRef}
                d=""
                fill={paperShade}
                stroke={paperStroke}
                strokeWidth="1.2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {/* 中脊机腹（折叠成飞机时显现体积感） */}
              <path
                ref={keelPolyRef}
                d=""
                fill={paperKeel}
                stroke={paperStroke}
                strokeWidth="1.1"
                strokeLinejoin="round"
                strokeLinecap="round"
                style={{ opacity: 0 }}
              />
              {/* 上翼面 / 上半纸面 */}
              <path
                ref={topPolyRef}
                d=""
                fill={paperMain}
                stroke={paperStroke}
                strokeWidth="1.2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {/* 中央折痕线 */}
              <line
                ref={creaseLineRef}
                x1="-20"
                y1="0"
                x2="20"
                y2="0"
                stroke={paperStroke}
                strokeWidth="1.1"
                strokeLinecap="round"
              />
              {/* 展开成纸时显现的极简任务文本行 */}
              <g ref={textLinesRef} stroke={textLineStroke} strokeWidth="2" strokeLinecap="round">
                <line x1="-12" y1="-13" x2="11" y2="-13" />
                <line x1="-12" y1="-5" x2="13" y2="-5" />
                <line x1="-12" y1="6" x2="8" y2="6" />
                <line x1="-12" y1="14" x2="4" y2="14" />
              </g>
            </g>
          </svg>

          {/* Left Agent: Sender */}
          <div
            className="absolute flex flex-col items-center"
            style={{ left: 86, top: 88, width: 112 }}
          >
            <div className="relative flex h-[108px] w-[108px] items-center justify-center">
              <ChatMascotAvatar
                key={`sender-${senderId}-${phase === 'alert' ? playKey : 'steady'}`}
                character={senderId}
                variant={variant}
                size={96}
                expression={senderExpr}
                thinking={phase === 'thinking'}
                showStatus={phase !== 'idle'}
              />
              {phase === 'alert' && (
                <FlatAlertExclamation key={`alert-${playKey}`} darkCanvas={darkCanvas} />
              )}
              {phase === 'thinking' && (
                <MinimalThinkingBubble key={`think-s-${playKey}`} />
              )}
            </div>
            <div className="mt-1 text-center">
              <div className="text-xs font-semibold">{senderName}</div>
              <div className={`text-[10px] ${mutedCls}`}>
                {phase === 'alert'
                  ? '! 收到任务'
                  : phase === 'thinking'
                    ? '... 深度思索中'
                    : phase === 'fold_plane'
                      ? '折纸成飞机…'
                      : phase === 'fly_plane'
                        ? '放飞任务纸飞机'
                        : '发起者 · 待命'}
              </div>
            </div>
          </div>

          {/* Right Agent: Receiver */}
          <div
            className="absolute flex flex-col items-center"
            style={{ left: 482, top: 88, width: 112 }}
          >
            <div className="relative flex h-[108px] w-[108px] items-center justify-center">
              {(phase === 'fly_plane' || phase === 'unfold_paper') && (
                <div
                  className={`cms-listen-note absolute -top-6 left-1/2 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    darkCanvas ? 'bg-white text-black' : 'bg-black text-white'
                  }`}
                >
                  <FileText className="mr-1 inline h-3 w-3" />
                  {phase === 'fly_plane' ? '迎接接收…' : '展开阅读中…'}
                </div>
              )}
              <ChatMascotAvatar
                key={`receiver-${receiverId}-${phase === 'received' ? playKey : 'steady'}`}
                character={receiverId}
                variant={variant}
                size={96}
                expression={receiverExpr}
                thinking={phase === 'received'}
                showStatus={phase === 'unfold_paper' || phase === 'received'}
              />
              {phase === 'received' && (
                <MinimalThinkingBubble key={`think-r-${playKey}`} />
              )}
            </div>
            <div className="mt-1 text-center">
              <div className="text-xs font-semibold">{receiverName}</div>
              <div className={`text-[10px] ${mutedCls}`}>
                {phase === 'fly_plane'
                  ? '侧目迎接纸飞机'
                  : phase === 'unfold_paper'
                    ? '歪头贴近阅读任务纸'
                    : phase === 'received'
                      ? '确认收到 · 开始执行'
                      : '被调用者 · 待命'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Monochrome Expression Legend */}
      <div className={`mt-4 flex flex-wrap items-center justify-center gap-5 text-[11px] ${mutedCls}`}>
        <span className="inline-flex items-center gap-1.5">
          <BellRing className="h-3.5 w-3.5" />
          纯黑白感叹号叠加头像 + 惊叹弹跳
        </span>
        <span className="inline-flex items-center gap-1.5">
          <MessageCircleMore className="h-3.5 w-3.5" />
          纯黑白极简气泡 + 三点错峰上下波浪
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Send className="h-3.5 w-3.5" />
          纸张实时折成纸飞机 → 虚线弧线滑翔
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5" />
          抵达展开变回纸 + 歪头阅读 → 笑眼接力
        </span>
      </div>
    </section>
  );
}
