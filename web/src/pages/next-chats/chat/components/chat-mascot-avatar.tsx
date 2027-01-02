import { cn } from '@/lib/utils';
import { memo, useEffect, useId, useRef } from 'react';
import './chat-mascot-avatar.css';

/* -------------------------------------------------------------------------- */
/* 16 款参考图同源「密集粒子矩阵 + 周围空气渐变 + 白色胶囊眼」聊天对话形象        */
/* 统一通过 /chat-mascots-atlas.webp（4×4 高清透明精灵图集）渲染底体，           */
/* 零运行时 Canvas 计算开销，叠加轻量 SVG 实现自然眨眼与球面视线张望。            */
/* -------------------------------------------------------------------------- */

export type MascotCharacter =
  | 'ops'
  | 'sales'
  | 'research'
  | 'support'
  | 'inbox'
  | 'finance'
  | 'legal'
  | 'hiring'
  | 'travel'
  | 'data'
  | 'design'
  | 'billing'
  | 'lightbulb'
  | 'cloud'
  | 'octopus'
  | 'ghost'
  | 'spade'
  | 'crescent';

export const MASCOT_CHARACTERS: readonly MascotCharacter[] = [
  'ops',
  'sales',
  'research',
  'support',
  'inbox',
  'finance',
  'legal',
  'hiring',
  'travel',
  'data',
  'design',
  'billing',
  'lightbulb',
  'cloud',
  'octopus',
  'ghost',
  'spade',
  'crescent',
];

const CHARACTERS = MASCOT_CHARACTERS;
const ATLAS_URL = '/chat-mascots-atlas.webp?v=6';
const FLUFFY_ATLAS_URL = '/agent-fluffy-mascots-atlas.webp?v=1';
const ATLAS_COLS = 5;
const ATLAS_ROWS = 4;

export type MascotVariant = 'particles' | 'fluffy';

/** 协作交互原生表情态：直接驱动双眼形状/视线与公仔本体微姿态 */
export type MascotExpression =
  | 'idle'
  | 'alert'
  | 'thinking'
  | 'speaking'
  | 'listening'
  | 'happy';

interface FaceSpec {
  /** 精灵图集网格坐标 (col: 0..3, row: 0..3) */
  col: number;
  row: number;
  /** 眼睛中心 X（0..100 viewBox，精确采样自参考原图并做防越界校准） */
  cx: number;
  /** 眼睛中心 Y（0..100 viewBox） */
  cy: number;
  /** 两眼中心半间距（viewBox 单位） */
  halfGap: number;
  /** 白色胶囊眼宽度（viewBox 单位） */
  eyeW: number;
  /** 白色胶囊眼高度（viewBox 单位） */
  eyeH: number;
  /** 眼部微倾角（度），还原参考图俏皮朝向 */
  tiltDeg: number;
  /** 允许的最大左右/上下视线张望幅度（确保偏侧眼角色永不越界） */
  maxShiftX: number;
  maxShiftY: number;
}

const FACE_SPECS: Record<MascotCharacter, FaceSpec> = {
  // Row 0
  ops: { col: 0, row: 0, cx: 50.5, cy: 52.0, halfGap: 9.9, eyeW: 10.6, eyeH: 17.5, tiltDeg: 0, maxShiftX: 6.0, maxShiftY: 5.0 },
  sales: { col: 1, row: 0, cx: 36.5, cy: 54.0, halfGap: 7.6, eyeW: 8.6, eyeH: 15.6, tiltDeg: -6.5, maxShiftX: 4.0, maxShiftY: 4.2 },
  research: { col: 2, row: 0, cx: 34.5, cy: 52.5, halfGap: 7.9, eyeW: 9.2, eyeH: 17.0, tiltDeg: -8.5, maxShiftX: 3.8, maxShiftY: 4.2 },
  support: { col: 3, row: 0, cx: 50.0, cy: 47.5, halfGap: 11.8, eyeW: 10.6, eyeH: 18.8, tiltDeg: 0, maxShiftX: 6.2, maxShiftY: 5.2 },
  // Row 1
  inbox: { col: 0, row: 1, cx: 50.0, cy: 36.5, halfGap: 8.8, eyeW: 9.0, eyeH: 16.4, tiltDeg: 0, maxShiftX: 5.2, maxShiftY: 4.5 },
  finance: { col: 1, row: 1, cx: 36.5, cy: 42.5, halfGap: 7.1, eyeW: 8.2, eyeH: 14.8, tiltDeg: -14.0, maxShiftX: 4.2, maxShiftY: 4.2 },
  legal: { col: 2, row: 1, cx: 33.5, cy: 47.5, halfGap: 6.9, eyeW: 8.1, eyeH: 15.6, tiltDeg: -14.5, maxShiftX: 3.6, maxShiftY: 4.2 },
  hiring: { col: 3, row: 1, cx: 34.5, cy: 50.5, halfGap: 6.6, eyeW: 8.1, eyeH: 13.9, tiltDeg: -13.5, maxShiftX: 4.2, maxShiftY: 3.6 },
  // Row 2
  travel: { col: 0, row: 2, cx: 50.0, cy: 47.5, halfGap: 9.4, eyeW: 8.6, eyeH: 15.6, tiltDeg: 0, maxShiftX: 5.4, maxShiftY: 4.6 },
  data: { col: 1, row: 2, cx: 40.5, cy: 37.5, halfGap: 7.6, eyeW: 8.1, eyeH: 14.9, tiltDeg: -9.0, maxShiftX: 4.4, maxShiftY: 4.4 },
  design: { col: 2, row: 2, cx: 35.5, cy: 42.0, halfGap: 7.5, eyeW: 8.2, eyeH: 15.4, tiltDeg: -13.5, maxShiftX: 4.0, maxShiftY: 4.2 },
  billing: { col: 3, row: 2, cx: 41.5, cy: 57.5, halfGap: 7.2, eyeW: 7.8, eyeH: 14.2, tiltDeg: -9.5, maxShiftX: 3.8, maxShiftY: 3.6 },
  // Row 3
  lightbulb: { col: 0, row: 3, cx: 49.6, cy: 39.2, halfGap: 8.8, eyeW: 7.8, eyeH: 14.4, tiltDeg: 0, maxShiftX: 4.8, maxShiftY: 4.4 },
  cloud: { col: 1, row: 3, cx: 51.0, cy: 53.0, halfGap: 8.8, eyeW: 8.4, eyeH: 15.4, tiltDeg: 0, maxShiftX: 5.5, maxShiftY: 4.2 },
  octopus: { col: 2, row: 3, cx: 50.0, cy: 48.0, halfGap: 9.8, eyeW: 8.6, eyeH: 15.3, tiltDeg: 0, maxShiftX: 5.2, maxShiftY: 4.4 },
  ghost: { col: 3, row: 3, cx: 50.0, cy: 43.0, halfGap: 9.8, eyeW: 9.2, eyeH: 16.0, tiltDeg: 0, maxShiftX: 5.0, maxShiftY: 4.6 },
  // Col 4
  spade: { col: 4, row: 0, cx: 50.0, cy: 48.5, halfGap: 9.4, eyeW: 8.8, eyeH: 15.8, tiltDeg: 0, maxShiftX: 5.2, maxShiftY: 4.4 },
  crescent: { col: 4, row: 1, cx: 34.5, cy: 54.0, halfGap: 7.4, eyeW: 8.0, eyeH: 14.8, tiltDeg: -12.0, maxShiftX: 3.8, maxShiftY: 3.8 },
};

const PALETTE_HEX: Record<MascotCharacter, readonly [string, string, string]> = {
  ops: ['#EC2C4E', '#FF86B2', '#FFBACE'],
  sales: ['#EE1C94', '#C65CF8', '#FF84D6'],
  research: ['#06985C', '#34DC8E', '#78F2B6'],
  support: ['#1260FF', '#3AB8FF', '#76DAFF'],
  inbox: ['#7A3EFF', '#9884FF', '#9CD6FF'],
  finance: ['#FA5C14', '#FFB822', '#FFE060'],
  legal: ['#1462FF', '#40C0FF', '#82E2FF'],
  hiring: ['#7240FF', '#949AFF', '#A4D6FF'],
  travel: ['#EA5818', '#FFAE34', '#FFE28A'],
  data: ['#EC3056', '#FF80A6', '#FFB6CE'],
  design: ['#F0188A', '#D660F6', '#FF92DA'],
  billing: ['#FC860A', '#FFCC22', '#FFF484'],
  lightbulb: ['#FA9210', '#FFD430', '#FFF6A2'],
  cloud: ['#227CFF', '#9866FF', '#70E0FF'],
  octopus: ['#049AC6', '#2CE4D2', '#92F8F0'],
  ghost: ['#766CFF', '#BAA4FF', '#BAE4FF'],
  spade: ['#1C34EC', '#6C56FF', '#38CEFF'],
  crescent: ['#FC9812', '#FFD63A', '#FFF49E'],
};

/** 供会话切换过场等组件读取对应角色配色 */
export function getMascotPaletteHex(kind: MascotCharacter): readonly string[] {
  const [a, b, c] = PALETTE_HEX[kind];
  return [a, b, c, '#FFFFFF'];
}

// 从头像左下角斜向右上方扇形喷发，避开侧栏左侧与顶部 overflow-auto 边界裁剪，让礼花完整喜庆绽放
const CONFETTI_PIECES = [
  { dx: 12, dy: -26, rot: 140, color: '#FFD166', w: 6, h: 3.4, r: 1, delay: 0 },
  { dx: 26, dy: -22, rot: -115, color: '#FF5E7E', w: 4.8, h: 4.8, r: 99, delay: 0.02 },
  { dx: 38, dy: -16, rot: 210, color: '#38BDF8', w: 6.2, h: 3.2, r: 1, delay: 0.03 },
  { dx: 44, dy: -4, rot: -95, color: '#34D399', w: 5.5, h: 3.4, r: 1, delay: 0.04 },
  { dx: 18, dy: -14, rot: 165, color: '#A78BFA', w: 4.4, h: 4.4, r: 99, delay: 0.01 },
  { dx: 32, dy: -28, rot: -220, color: '#FB923C', w: 6.5, h: 3.2, r: 1, delay: 0.05 },
  { dx: 48, dy: -12, rot: 145, color: '#F472B6', w: 4.6, h: 4.6, r: 99, delay: 0.06 },
  { dx: 24, dy: -4, rot: -170, color: '#FDE047', w: 4.4, h: 4.4, r: 99, delay: 0.02 },
  { dx: 36, dy: 6, rot: 125, color: '#2DD4BF', w: 5.4, h: 3.0, r: 1, delay: 0.05 },
  { dx: 8, dy: -18, rot: -150, color: '#F87171', w: 5.0, h: 3.0, r: 1, delay: 0.03 },
  { dx: 52, dy: -22, rot: 195, color: '#60A5FA', w: 5.2, h: 3.0, r: 1, delay: 0.07 },
  { dx: 20, dy: 8, rot: -130, color: '#C084FC', w: 4.2, h: 4.2, r: 99, delay: 0.04 },
];

const clamp = (v: number, lo: number, hi: number) =>
  v < lo ? lo : v > hi ? hi : v;

function isReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** 根据稳定种子获取确定性映射的 18 款形象标识，供卡片同源色氛围渲染使用 */
export function getMascotCharacterForSeed(seed?: string): MascotCharacter {
  const h = hashSeed(seed || 'ops');
  return CHARACTERS[h % CHARACTERS.length];
}

export interface ChatMascotAvatarProps {
  /** 稳定种子（conversationId 或 dialogId），确定性映射到 18 款形象之一 */
  seed?: string;
  /** 可选显式指定角色 */
  character?: MascotCharacter;
  /** 视觉质感：particles（聊天粒子矩阵） | fluffy（智能体 3D 毛绒立体渲染） */
  variant?: MascotVariant;
  /** CSS 像素尺寸 */
  size?: number;
  /** 可选自定义图片 URL */
  customAvatar?: string | null;
  /** 思考/流式输出时加快灵动张望节奏 */
  thinking?: boolean;
  /** 是否显示在线/思考状态圆点 */
  showStatus?: boolean;
  /** 触发左下角庆祝礼花 */
  celebrate?: boolean;
  /** 是否启用球面弹簧视线跟随与自然眨眼动画 */
  animateEyes?: boolean;
  /** 原生表情态（覆盖/强化视线方向、眨眼与本体姿态） */
  expression?: MascotExpression;
  className?: string;
}

export const ChatMascotAvatar = memo(function ChatMascotAvatar({
  seed = 'ops',
  character,
  variant = 'particles',
  size = 36,
  customAvatar,
  thinking = false,
  showStatus = false,
  celebrate = false,
  animateEyes = true,
  expression = 'idle',
  className,
}: ChatMascotAvatarProps) {
  const h = hashSeed(seed || 'ops');
  const kind = character ?? CHARACTERS[h % CHARACTERS.length];
  const spec = FACE_SPECS[kind];
  const isFluffy = variant === 'fluffy';
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const eyeGradId = `fluffy-eye-grad-${uid}`;

  const boxRef = useRef<HTMLSpanElement>(null);
  const eyeRefs = useRef<(SVGGElement | null)[]>([]);
  const thinkingRef = useRef(thinking);
  thinkingRef.current = thinking;
  const expressionRef = useRef<MascotExpression>(expression);
  expressionRef.current = expression;
  const specRef = useRef(spec);
  specRef.current = spec;

  useEffect(() => {
    if (customAvatar || !animateEyes) return;
    const el = boxRef.current;
    if (!el) return;

    const still = isReducedMotion();
    const state = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };
    const jitter = (h % 1000) / 1000;

    let raf = 0;
    let prev = 0;
    let blinkStart = 0;
    let nextBlink = performance.now() + 1400 + jitter * 2600;
    let glanceTimer = 0;
    let pointerActive = false;

    const draw = (now: number) => {
      const s = specRef.current;

      let lid = 1;
      if (!still) {
        if (now > nextBlink) {
          blinkStart = now;
          const baseGap = thinkingRef.current ? 1900 : 2600;
          nextBlink = now + baseGap + Math.random() * 3200;
        }
        const since = now - blinkStart;
        if (since < 160) {
          lid = 1 - 0.92 * Math.sin((since / 160) * Math.PI);
        }
      }

      const rad = (s.tiltDeg * Math.PI) / 180;
      const cosT = Math.cos(rad);
      const sinT = Math.sin(rad);

      const shiftX = state.x * s.maxShiftX;
      const shiftY = state.y * s.maxShiftY;
      const expr = expressionRef.current;

      // 表情对双眼形变与倾斜的细粒度调制
      let exprSx = 1;
      let exprSy = 1;
      let exprTilt = 0;
      if (expr === 'alert') {
        // 收到任务惊喜睁大眼睛，向上看感叹号
        exprSx = 1.14;
        exprSy = 1.24;
      } else if (expr === 'thinking') {
        // 思索时双眼略微眯起，专注望向气泡
        exprSx = 1.04;
        exprSy = 0.72;
      } else if (expr === 'speaking') {
        // 对着纸杯喊话：眼睛随说话节奏轻快微弹
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.015);
        exprSx = 1.06 + pulse * 0.06;
        exprSy = 0.84 + pulse * 0.14;
      } else if (expr === 'listening') {
        // 侧耳倾听：双眼微眯聚焦左侧纸杯，神情专注认真
        exprSx = 1.06;
        exprSy = 0.76;
      } else if (expr === 'happy') {
        // 开心完成：弯弯笑眼感
        exprSx = 1.18;
        exprSy = 0.54;
      }

      for (let i = 0; i < 2; i += 1) {
        const g = eyeRefs.current[i];
        if (!g) continue;
        const side = i === 0 ? -1 : 1;
        const baseX = s.cx + side * s.halfGap * cosT;
        const baseY = s.cy + side * s.halfGap * sinT;

        if (expr === 'listening') {
          // 倾听时外侧眼略微上扬，内侧眼专注微压，增强侧耳神态
          exprTilt = side === -1 ? -6 : 4;
        } else if (expr === 'happy') {
          exprTilt = side * -10;
        } else {
          exprTilt = 0;
        }

        // 轻微球面近大远小透视（保持纯白胶囊饱满度）
        const depth = clamp(1 - Math.abs(state.x) * 0.14 + side * state.x * 0.08, 0.8, 1.06);
        const px = baseX + shiftX;
        const py = baseY + shiftY;
        const sx = clamp(depth * exprSx, 0.75, 1.28);
        const syScale = clamp(depth * lid * exprSy, 0.08, 1.32);

        g.setAttribute(
          'transform',
          `translate(${px.toFixed(2)} ${py.toFixed(2)}) rotate(${(s.tiltDeg + exprTilt).toFixed(1)}) scale(${sx.toFixed(3)} ${syScale.toFixed(3)})`,
        );
      }
    };

    const pickRandomGlance = () => {
      if (still) return;
      if (!pointerActive) {
        if (thinkingRef.current) {
          const angle = Math.random() * Math.PI * 2;
          const mag = 0.45 + Math.random() * 0.45;
          state.tx = Math.cos(angle) * mag;
          state.ty = Math.sin(angle) * mag * 0.75;
        } else if (Math.random() < 0.36) {
          state.tx = 0;
          state.ty = 0;
        } else {
          const angle = Math.random() * Math.PI * 2;
          const mag = 0.25 + Math.random() * 0.42;
          state.tx = Math.cos(angle) * mag;
          state.ty = Math.sin(angle) * mag * 0.7;
        }
      }
      const nextMs = thinkingRef.current
        ? 950 + Math.random() * 1200
        : 1800 + Math.random() * 2400;
      glanceTimer = window.setTimeout(pickRandomGlance, nextMs);
    };

    let clearPointerTimer = 0;
    const onPointerMove = (e: PointerEvent) => {
      if (still || document.hidden) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > 340) return;

      pointerActive = true;
      const strength = Math.min(1, dist / 200) * 0.85;
      const inv = dist > 1 ? 1 / dist : 0;
      state.tx = dx * inv * strength;
      state.ty = dy * inv * strength * 0.8;

      window.clearTimeout(clearPointerTimer);
      clearPointerTimer = window.setTimeout(() => {
        pointerActive = false;
      }, 1500);
    };

    const tick = (now: number) => {
      if (document.hidden) {
        prev = now;
        raf = window.requestAnimationFrame(tick);
        return;
      }
      const dt = prev ? Math.min(0.05, (now - prev) / 1000) : 0.016;
      prev = now;

      if (!still) {
        const expr = expressionRef.current;
        if (expr === 'alert') {
          state.tx = 0;
          state.ty = -0.82;
        } else if (expr === 'thinking') {
          state.tx = 0.56 + 0.24 * Math.sin(now * 0.0024);
          state.ty = -0.58 + 0.12 * Math.cos(now * 0.0031);
        } else if (expr === 'speaking') {
          state.tx = 0.78;
          state.ty = 0.12 + 0.1 * Math.sin(now * 0.012);
        } else if (expr === 'listening') {
          state.tx = -0.82;
          state.ty = 0.1 + 0.08 * Math.sin(now * 0.0055);
        } else if (expr === 'happy') {
          state.tx = 0;
          state.ty = -0.18;
        }

        const stiffness = expr === 'alert' ? 220 : 135;
        const damping = 16;
        state.vx += ((state.tx - state.x) * stiffness - state.vx * damping) * dt;
        state.vy += ((state.ty - state.y) * stiffness - state.vy * damping) * dt;
        state.x = clamp(state.x + state.vx * dt, -1, 1);
        state.y = clamp(state.y + state.vy * dt, -1, 1);
      }

      draw(now);
      raf = window.requestAnimationFrame(tick);
    };

    draw(performance.now());
    if (!still) {
      glanceTimer = window.setTimeout(pickRandomGlance, 700 + jitter * 1400);
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      raf = window.requestAnimationFrame(tick);
    }

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(glanceTimer);
      window.clearTimeout(clearPointerTimer);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, [customAvatar, animateEyes, h]);

  if (customAvatar) {
    return (
      <span
        className={cn(
          'chat-mascot',
          thinking && 'chat-mascot--thinking',
          className,
        )}
        style={{ width: size, height: size }}
      >
        <img
          src={customAvatar}
          alt="assistant avatar"
          className="size-full rounded-full object-cover"
          loading="lazy"
          decoding="async"
        />
        {showStatus && <span className="chat-mascot__status" aria-hidden />}
      </span>
    );
  }

  const eyeRx = spec.eyeW * 0.5;
  const rad = (spec.tiltDeg * Math.PI) / 180;
  const cosT = Math.cos(rad);
  const sinT = Math.sin(rad);
  const initLeftX = spec.cx - spec.halfGap * cosT;
  const initLeftY = spec.cy - spec.halfGap * sinT;
  const initRightX = spec.cx + spec.halfGap * cosT;
  const initRightY = spec.cy + spec.halfGap * sinT;

  const bgPosX = `${((spec.col / (ATLAS_COLS - 1)) * 100).toFixed(4)}%`;
  const bgPosY = `${((spec.row / (ATLAS_ROWS - 1)) * 100).toFixed(4)}%`;
  const atlasSrc = isFluffy ? FLUFFY_ATLAS_URL : ATLAS_URL;

  return (
    <span
      ref={boxRef}
      data-mascot={kind}
      data-mascot-variant={variant}
      className={cn(
        'chat-mascot',
        isFluffy && 'chat-mascot--fluffy',
        thinking && 'chat-mascot--thinking',
        celebrate && 'chat-mascot--celebrate',
        expression !== 'idle' && `chat-mascot--expr-${expression}`,
        className,
      )}
      style={{ width: size, height: size }}
    >
      <span
        aria-hidden="true"
        className="chat-mascot__sprite pointer-events-none select-none"
        style={{
          backgroundImage: `url(${atlasSrc})`,
          backgroundPosition: `${bgPosX} ${bgPosY}`,
        }}
      />

      <svg
        className="chat-mascot__eyes-svg"
        viewBox="0 0 100 100"
        fill="none"
        aria-hidden="true"
      >
        {isFluffy && (
          <defs>
            <linearGradient id={eyeGradId} x1="20%" y1="10%" x2="82%" y2="95%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="68%" stopColor="#F5F8FD" />
              <stop offset="100%" stopColor="#DFE8F6" />
            </linearGradient>
          </defs>
        )}
        <g
          className={cn(
            'chat-mascot__face',
            isFluffy && 'chat-mascot__face--fluffy',
          )}
        >
          <g
            ref={(el) => {
              eyeRefs.current[0] = el;
            }}
            transform={`translate(${initLeftX.toFixed(2)} ${initLeftY.toFixed(2)}) rotate(${spec.tiltDeg.toFixed(1)})`}
          >
            <rect
              x={-spec.eyeW / 2}
              y={-spec.eyeH / 2}
              width={spec.eyeW}
              height={spec.eyeH}
              rx={eyeRx}
              ry={eyeRx}
              fill={isFluffy ? `url(#${eyeGradId})` : '#FFFFFF'}
            />
            {isFluffy && (
              <ellipse
                cx={-spec.eyeW * 0.14}
                cy={-spec.eyeH * 0.24}
                rx={spec.eyeW * 0.22}
                ry={spec.eyeH * 0.14}
                fill="#FFFFFF"
                opacity="0.92"
              />
            )}
          </g>
          <g
            ref={(el) => {
              eyeRefs.current[1] = el;
            }}
            transform={`translate(${initRightX.toFixed(2)} ${initRightY.toFixed(2)}) rotate(${spec.tiltDeg.toFixed(1)})`}
          >
            <rect
              x={-spec.eyeW / 2}
              y={-spec.eyeH / 2}
              width={spec.eyeW}
              height={spec.eyeH}
              rx={eyeRx}
              ry={eyeRx}
              fill={isFluffy ? `url(#${eyeGradId})` : '#FFFFFF'}
            />
            {isFluffy && (
              <ellipse
                cx={-spec.eyeW * 0.14}
                cy={-spec.eyeH * 0.24}
                rx={spec.eyeW * 0.22}
                ry={spec.eyeH * 0.14}
                fill="#FFFFFF"
                opacity="0.92"
              />
            )}
          </g>
        </g>
      </svg>

      {showStatus && <span className="chat-mascot__status" aria-hidden />}

      {celebrate && (
        <span className="chat-mascot__confetti" aria-hidden>
          <span className="chat-mascot__confetti-flash" />
          {CONFETTI_PIECES.map((p, i) => (
            <span
              key={i}
              className="chat-mascot__confetti-piece"
              style={
                {
                  '--cf-dx': `${p.dx}px`,
                  '--cf-dy': `${p.dy}px`,
                  '--cf-rot': `${p.rot}deg`,
                  '--cf-c': p.color,
                  '--cf-w': `${p.w}px`,
                  '--cf-h': `${p.h}px`,
                  '--cf-r': `${p.r}px`,
                  '--cf-delay': `${p.delay}s`,
                } as React.CSSProperties
              }
            />
          ))}
        </span>
      )}
    </span>
  );
});

ChatMascotAvatar.displayName = 'ChatMascotAvatar';
