import { cn } from '@/lib/utils';
import { memo, useEffect, useId, useRef } from 'react';
import './chat-mascot-avatar.css';

/* -------------------------------------------------------------------------- */
/* 11 3D Glossy Clay Mascot Characters (matching reference sheet, no bg)      */
/* -------------------------------------------------------------------------- */

export type MascotCharacter =
  | 'navigator'
  | 'chatting'
  | 'ideation'
  | 'listening'
  | 'thinking'
  | 'assistant'
  | 'ai-magic'
  | 'exploring'
  | 'ghost'
  | 'cat'
  | 'circle';

export const MASCOT_CHARACTERS: readonly MascotCharacter[] = [
  'chatting',
  'ideation',
  'assistant',
  'cat',
  'listening',
  'thinking',
  'ai-magic',
  'exploring',
  'navigator',
  'ghost',
  'circle',
];
const CHARACTERS = MASCOT_CHARACTERS;

interface FaceSpec {
  /** Face center X in 0..100 viewBox */
  cx: number;
  /** Face center Y in 0..100 viewBox */
  cy: number;
  /** Virtual sphere radius for 3D spherical eye foreshortening */
  sphereR: number;
  /** Half-gap between eyes as fraction of sphereR */
  gap: number;
  /** Base eye pill dimensions in viewBox units */
  eyeW: number;
  eyeH: number;
  eyeR: number;
  /** Eye & mouth fill/stroke color */
  eyeColor: string;
  /** Mouth variant */
  mouth: 'smile' | 'open' | 'cat' | 'tiny';
  /** Mouth vertical offset below cy */
  mouthDy: number;
}

const FACE_SPECS: Record<MascotCharacter, FaceSpec> = {
  navigator: {
    cx: 43,
    cy: 50,
    sphereR: 26,
    gap: 0.25,
    eyeW: 5.2,
    eyeH: 9.2,
    eyeR: 2.6,
    eyeColor: '#FFFFFF',
    mouth: 'smile',
    mouthDy: 8.2,
  },
  chatting: {
    cx: 50,
    cy: 45,
    sphereR: 32,
    gap: 0.24,
    eyeW: 6.2,
    eyeH: 10.6,
    eyeR: 3.1,
    eyeColor: '#FFFFFF',
    mouth: 'smile',
    mouthDy: 9.5,
  },
  ideation: {
    cx: 50,
    cy: 40,
    sphereR: 29,
    gap: 0.25,
    eyeW: 5.8,
    eyeH: 10.2,
    eyeR: 2.9,
    eyeColor: '#FFFFFF',
    mouth: 'open',
    mouthDy: 9.2,
  },
  listening: {
    cx: 50,
    cy: 54,
    sphereR: 27,
    gap: 0.24,
    eyeW: 5.8,
    eyeH: 9.0,
    eyeR: 2.9,
    eyeColor: '#FFFFFF',
    mouth: 'smile',
    mouthDy: 8.5,
  },
  thinking: {
    cx: 52,
    cy: 46,
    sphereR: 28,
    gap: 0.24,
    eyeW: 5.6,
    eyeH: 9.8,
    eyeR: 2.8,
    eyeColor: '#FFFFFF',
    mouth: 'tiny',
    mouthDy: 8.4,
  },
  assistant: {
    cx: 50,
    cy: 50,
    sphereR: 30,
    gap: 0.24,
    eyeW: 6.0,
    eyeH: 10.0,
    eyeR: 3.0,
    eyeColor: '#FFFFFF',
    mouth: 'smile',
    mouthDy: 9.0,
  },
  'ai-magic': {
    cx: 50,
    cy: 50,
    sphereR: 26,
    gap: 0.25,
    eyeW: 5.4,
    eyeH: 9.2,
    eyeR: 2.7,
    eyeColor: '#FFFFFF',
    mouth: 'open',
    mouthDy: 8.2,
  },
  exploring: {
    cx: 44,
    cy: 44,
    sphereR: 25,
    gap: 0.25,
    eyeW: 5.4,
    eyeH: 9.4,
    eyeR: 2.7,
    eyeColor: '#FFFFFF',
    mouth: 'smile',
    mouthDy: 8.2,
  },
  ghost: {
    cx: 50,
    cy: 46,
    sphereR: 29,
    gap: 0.25,
    eyeW: 6.0,
    eyeH: 10.6,
    eyeR: 3.0,
    eyeColor: '#FFFFFF',
    mouth: 'smile',
    mouthDy: 9.4,
  },
  cat: {
    cx: 50,
    cy: 55,
    sphereR: 30,
    gap: 0.27,
    eyeW: 5.8,
    eyeH: 9.6,
    eyeR: 2.9,
    eyeColor: '#FFFFFF',
    mouth: 'cat',
    mouthDy: 7.4,
  },
  circle: {
    cx: 50,
    cy: 49,
    sphereR: 34,
    gap: 0.23,
    eyeW: 6.6,
    eyeH: 11.4,
    eyeR: 3.3,
    eyeColor: '#FFFFFF',
    mouth: 'smile',
    mouthDy: 10.0,
  },
};

const CONFETTI_PIECES = [
  { tx: '-20px', ty: '-22px', rot: '-210deg', w: '6px', h: '3px', r: '1.5px', c: '#FF5E7E', delay: '0s' },
  { tx: '-11px', ty: '-30px', rot: '185deg', w: '4.5px', h: '4.5px', r: '999px', c: '#FBBF24', delay: '0.02s' },
  { tx: '2px', ty: '-34px', rot: '-160deg', w: '6.5px', h: '3px', r: '1.5px', c: '#38BDF8', delay: '0.01s' },
  { tx: '14px', ty: '-28px', rot: '220deg', w: '5px', h: '5px', r: '1.5px', c: '#34D399', delay: '0.04s' },
  { tx: '24px', ty: '-18px', rot: '-190deg', w: '6px', h: '3px', r: '1.5px', c: '#A78BFA', delay: '0.03s' },
  { tx: '-24px', ty: '-10px', rot: '165deg', w: '4px', h: '4px', r: '999px', c: '#FB923C', delay: '0.05s' },
  { tx: '-16px', ty: '-16px', rot: '-240deg', w: '5.5px', h: '2.8px', r: '1.4px', c: '#F472B6', delay: '0.06s' },
  { tx: '10px', ty: '-14px', rot: '195deg', w: '4px', h: '4px', r: '999px', c: '#FDE047', delay: '0.05s' },
  { tx: '20px', ty: '-6px', rot: '-150deg', w: '5.5px', h: '2.8px', r: '1.4px', c: '#2DD4BF', delay: '0.07s' },
  { tx: '-6px', ty: '-24px', rot: '250deg', w: '5px', h: '2.8px', r: '1.4px', c: '#60A5FA', delay: '0.03s' },
  { tx: '-22px', ty: '2px', rot: '-130deg', w: '4.5px', h: '2.8px', r: '1.4px', c: '#C084FC', delay: '0.06s' },
  { tx: '6px', ty: '-22px', rot: '175deg', w: '4px', h: '4px', r: '999px', c: '#FB7185', delay: '0.08s' },
] as const;

const TILT = 56;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const isReducedMotion = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export interface ChatMascotAvatarProps {
  /** Stable seed (conversationId or dialogId) — deterministically picks one of the 11 3D mascots */
  seed?: string;
  /** Optional explicit character override */
  character?: MascotCharacter;
  /** Edge size in CSS px */
  size?: number;
  /** Optional custom image URL */
  customAvatar?: string | null;
  /** Faster curious glancing while assistant is thinking/streaming */
  thinking?: boolean;
  /** Shows live emerald/amber status dot */
  showStatus?: boolean;
  /** Fires a festive celebration confetti burst at the bottom-left corner */
  celebrate?: boolean;
  /** Enables spherical eye tracking & blinking rAF loop (set false for dense transition overlays) */
  animateEyes?: boolean;
  className?: string;
}

/**
 * 3D Clay / Glossy Mascot Avatar with transparent background and spherical-surface
 * spring eye-tracking: autonomous random glancing (随机张望), natural sinusoidal
 * blinking (眨眼), and subtle cursor awareness — written directly to SVG DOM
 * with zero per-frame React re-renders.
 */
export const ChatMascotAvatar = memo(function ChatMascotAvatar({
  seed = 'chatting',
  character,
  size = 36,
  customAvatar,
  thinking = false,
  showStatus = false,
  celebrate = false,
  animateEyes = true,
  className,
}: ChatMascotAvatarProps) {
  const uid = useId().replace(/:/g, '');
  const h = hashSeed(seed || 'chatting');
  const kind = character ?? CHARACTERS[h % CHARACTERS.length];
  const spec = FACE_SPECS[kind];

  const boxRef = useRef<HTMLSpanElement>(null);
  const eyeRefs = useRef<(SVGGElement | null)[]>([]);
  const mouthRef = useRef<SVGGElement | null>(null);
  const thinkingRef = useRef(thinking);
  thinkingRef.current = thinking;
  const specRef = useRef(spec);
  specRef.current = spec;

  useEffect(() => {
    if (customAvatar || !animateEyes) return;
    const el = boxRef.current;
    if (!el) return;

    const still = isReducedMotion();
    /* One spring on the virtual sphere face point (x, y), matching Watcher physics */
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

      /* Natural 160ms sinusoidal blink squash */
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

      /* Spherical surface projection: yaw & pitch */
      const as = (v: number) => Math.asin(clamp(v, -0.88, 0.88));
      const yaw = as(state.x);
      const pitch = -as(state.y);
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const tilt = TILT * state.x * state.y;

      [-s.gap, s.gap].forEach((x0, i) => {
        const g = eyeRefs.current[i];
        if (!g) return;
        const z0 = Math.sqrt(Math.max(0.01, 1 - x0 * x0));
        const x1 = x0 * cy + z0 * sy;
        const z1 = -x0 * sy + z0 * cy;
        const y2 = -z1 * sp;
        const z2 = z1 * cp;

        /* Depth foreshortening on sphere rim */
        const near = clamp(z2, 0, 1);
        const k = 0.52 + 0.48 * near;
        const sx = k * (0.72 + 0.28 * near);

        /* Direct width/height/rx write so corners stay uniformly round during blink & turn */
        const w = s.eyeW * sx;
        const height = Math.max(0.7, s.eyeH * k * lid);
        const rx = Math.min(s.eyeR, w / 2, height / 2);

        const rect = g.firstElementChild as SVGRectElement | null;
        if (rect) {
          rect.setAttribute('x', (-w / 2).toFixed(2));
          rect.setAttribute('y', (-height / 2).toFixed(2));
          rect.setAttribute('width', w.toFixed(2));
          rect.setAttribute('height', height.toFixed(2));
          rect.setAttribute('rx', rx.toFixed(2));
        }

        const px = s.cx + x1 * s.sphereR;
        const py = s.cy + y2 * s.sphereR;
        g.setAttribute(
          'transform',
          `translate(${px.toFixed(2)} ${py.toFixed(2)}) rotate(${tilt.toFixed(2)})`,
        );
        g.style.opacity = z2 < 0.08 ? '0' : '1';
      });

      /* Mouth rides gently on the lower curve of the same virtual sphere */
      const mg = mouthRef.current;
      if (mg) {
        const mx = s.cx + sy * s.sphereR * 0.62;
        const my = s.cy + s.mouthDy - sp * s.sphereR * 0.58;
        mg.setAttribute(
          'transform',
          `translate(${mx.toFixed(2)} ${my.toFixed(2)}) rotate(${(tilt * 0.55).toFixed(2)})`,
        );
      }
    };

    /* Pause off-screen or in background tabs */
    let seen = true;
    const tick = (now: number) => {
      if (!seen || document.hidden) {
        raf = 0;
        prev = 0;
        return;
      }
      const dt = prev ? Math.min(2.5, (now - prev) / 16.67) : 1;
      prev = now;

      if (still) {
        state.x = 0;
        state.y = 0;
      } else {
        const springK = 0.068;
        const damping = 0.26;
        state.vx += ((state.tx - state.x) * springK - state.vx * damping) * dt;
        state.vy += ((state.ty - state.y) * springK - state.vy * damping) * dt;
        state.x += state.vx * dt;
        state.y += state.vy * dt;
      }

      draw(now);
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    const resume = () => {
      if (!raf && seen && !document.hidden) {
        raf = requestAnimationFrame(tick);
      }
    };
    const io = new IntersectionObserver(([entry]) => {
      seen = entry?.isIntersecting ?? true;
      resume();
    });
    io.observe(el);
    document.addEventListener('visibilitychange', resume);

    /* Autonomous random glancing (随机张望): looks in a random direction, holds, returns */
    const scheduleGlance = (initialDelayMs?: number) => {
      if (still) return;
      const delay =
        initialDelayMs ??
        (thinkingRef.current
          ? 700 + Math.random() * 900
          : 2200 + Math.random() * 3400);

      glanceTimer = window.setTimeout(() => {
        if (!pointerActive) {
          const angle = Math.random() * Math.PI * 2;
          const far = thinkingRef.current
            ? 0.42 + Math.random() * 0.24
            : 0.34 + Math.random() * 0.3;
          state.tx = Math.cos(angle) * far;
          state.ty = Math.sin(angle) * far * 0.72;

          const holdMs = thinkingRef.current
            ? 550 + Math.random() * 450
            : 750 + Math.random() * 650;

          glanceTimer = window.setTimeout(() => {
            if (!pointerActive) {
              /* 30% chance of a quick double-glance to another spot before centering */
              if (Math.random() < 0.3) {
                const a2 = angle + (Math.random() > 0.5 ? 1 : -1) * (1.2 + Math.random() * 1.4);
                const far2 = 0.28 + Math.random() * 0.28;
                state.tx = Math.cos(a2) * far2;
                state.ty = Math.sin(a2) * far2 * 0.65;
                glanceTimer = window.setTimeout(() => {
                  if (!pointerActive) {
                    state.tx = 0;
                    state.ty = 0;
                  }
                  scheduleGlance();
                }, 650 + Math.random() * 450);
                return;
              }
              state.tx = 0;
              state.ty = 0;
            }
            scheduleGlance();
          }, holdMs);
        } else {
          scheduleGlance();
        }
      }, delay);
    };

    scheduleGlance(900 + jitter * 2800);

    /* Subtle local pointer curiosity when hovering the conversation row or message */
    const frame =
      el.closest<HTMLElement>('[data-session-id], .group, li') ?? el;
    const onPointerMove = (e: PointerEvent) => {
      if (still) return;
      const f = frame.getBoundingClientRect();
      if (
        e.clientX < f.left ||
        e.clientX > f.right ||
        e.clientY < f.top ||
        e.clientY > f.bottom
      ) {
        if (pointerActive) {
          pointerActive = false;
          state.tx = 0;
          state.ty = 0;
        }
        return;
      }
      pointerActive = true;
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const reach = Math.max(48, Math.min(f.width, f.height) * 0.45);
      const far = Math.min(0.68, Math.tanh(d / reach) * 0.85);
      state.tx = (dx / d) * far;
      state.ty = (dy / d) * far;
    };
    const onPointerLeave = () => {
      if (pointerActive) {
        pointerActive = false;
        state.tx = 0;
        state.ty = 0;
      }
    };

    frame.addEventListener('pointermove', onPointerMove, { passive: true });
    frame.addEventListener('pointerleave', onPointerLeave, { passive: true });

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(glanceTimer);
      io.disconnect();
      document.removeEventListener('visibilitychange', resume);
      frame.removeEventListener('pointermove', onPointerMove);
      frame.removeEventListener('pointerleave', onPointerLeave);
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
          alt=""
          className="size-full rounded-full object-cover"
          draggable={false}
        />
        {showStatus && <span className="chat-mascot__status" aria-hidden />}
      </span>
    );
  }

  return (
    <span
      ref={boxRef}
      className={cn(
        'chat-mascot',
        thinking && 'chat-mascot--thinking',
        celebrate && 'chat-mascot--celebrate',
        className,
      )}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        className="chat-mascot__svg"
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          {/* Specular gloss highlight shared by puffy 3D clay shapes */}
          <linearGradient id={`gloss-${uid}`} x1="20%" y1="10%" x2="75%" y2="85%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.52" />
            <stop offset="42%" stopColor="#FFFFFF" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>

          {kind === 'navigator' && (
            <radialGradient id={`g-${uid}`} cx="32%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#FF8A95" />
              <stop offset="45%" stopColor="#FF5263" />
              <stop offset="100%" stopColor="#C9243C" />
            </radialGradient>
          )}
          {kind === 'chatting' && (
            <radialGradient id={`g-${uid}`} cx="32%" cy="22%" r="76%">
              <stop offset="0%" stopColor="#7DC2FF" />
              <stop offset="48%" stopColor="#3B8BFF" />
              <stop offset="100%" stopColor="#1D55CC" />
            </radialGradient>
          )}
          {kind === 'ideation' && (
            <>
              <radialGradient id={`g-${uid}`} cx="34%" cy="24%" r="72%">
                <stop offset="0%" stopColor="#FFF5A8" />
                <stop offset="46%" stopColor="#FFD24C" />
                <stop offset="100%" stopColor="#E08E18" />
              </radialGradient>
              <linearGradient id={`g2-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#F5B83D" />
                <stop offset="100%" stopColor="#B86B0A" />
              </linearGradient>
            </>
          )}
          {kind === 'listening' && (
            <>
              <radialGradient id={`g-${uid}`} cx="36%" cy="24%" r="72%">
                <stop offset="0%" stopColor="#84FAF2" />
                <stop offset="48%" stopColor="#2CD3C9" />
                <stop offset="100%" stopColor="#0E888C" />
              </radialGradient>
              <linearGradient id={`g2-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#6EE7DF" />
                <stop offset="100%" stopColor="#0D7A80" />
              </linearGradient>
            </>
          )}
          {kind === 'thinking' && (
            <radialGradient id={`g-${uid}`} cx="38%" cy="24%" r="74%">
              <stop offset="0%" stopColor="#D3B5FF" />
              <stop offset="50%" stopColor="#9A6BF2" />
              <stop offset="100%" stopColor="#6236B5" />
            </radialGradient>
          )}
          {kind === 'assistant' && (
            <radialGradient id={`g-${uid}`} cx="34%" cy="24%" r="74%">
              <stop offset="0%" stopColor="#FFB873" />
              <stop offset="50%" stopColor="#FF7E33" />
              <stop offset="100%" stopColor="#C9480C" />
            </radialGradient>
          )}
          {kind === 'ai-magic' && (
            <radialGradient id={`g-${uid}`} cx="36%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#FF9AD2" />
              <stop offset="50%" stopColor="#F5489D" />
              <stop offset="100%" stopColor="#B51B67" />
            </radialGradient>
          )}
          {kind === 'exploring' && (
            <>
              <radialGradient id={`g-${uid}`} cx="30%" cy="24%" r="75%">
                <stop offset="0%" stopColor="#86EFAC" />
                <stop offset="50%" stopColor="#2EB872" />
                <stop offset="100%" stopColor="#147346" />
              </radialGradient>
              <radialGradient id={`lens-${uid}`} cx="35%" cy="30%" r="70%">
                <stop offset="0%" stopColor="#425852" />
                <stop offset="58%" stopColor="#1E2D29" />
                <stop offset="100%" stopColor="#111C19" />
              </radialGradient>
            </>
          )}
          {kind === 'ghost' && (
            <radialGradient id={`g-${uid}`} cx="36%" cy="22%" r="78%">
              <stop offset="0%" stopColor="#E6EDF7" />
              <stop offset="52%" stopColor="#BAC7DC" />
              <stop offset="100%" stopColor="#8596B2" />
            </radialGradient>
          )}
          {kind === 'cat' && (
            <>
              <radialGradient id={`g-${uid}`} cx="36%" cy="28%" r="74%">
                <stop offset="0%" stopColor="#FFBC9E" />
                <stop offset="50%" stopColor="#FF8266" />
                <stop offset="100%" stopColor="#CF4C36" />
              </radialGradient>
              <linearGradient id={`ear-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FFDCD0" />
                <stop offset="100%" stopColor="#F59E8B" />
              </linearGradient>
            </>
          )}
          {kind === 'circle' && (
            <radialGradient id={`g-${uid}`} cx="34%" cy="24%" r="74%">
              <stop offset="0%" stopColor="#EFE7DB" />
              <stop offset="52%" stopColor="#CFC2AE" />
              <stop offset="100%" stopColor="#9C8D78" />
            </radialGradient>
          )}
        </defs>

        {/* ================= 3D CLAY CHARACTER BODIES (TRANSPARENT BG) ================= */}

        {kind === 'navigator' && (
          <>
            <path
              d="M21 17 C21 11.5 27.2 8.8 31.4 12.2 L82 52.5 C86.4 56 84.5 63.2 78.8 64.2 L55 68.5 L40.5 87.5 C36.8 92.2 29.2 90 28.6 84 L21 17 Z"
              fill={`url(#g-${uid})`}
            />
            <path
              d="M27 21 L72 56"
              stroke={`url(#gloss-${uid})`}
              strokeWidth="6"
              strokeLinecap="round"
            />
          </>
        )}

        {kind === 'chatting' && (
          <>
            <path
              d="M26 16 H74 C84.5 16 92 23.5 92 34 V56 C92 66.5 84.5 74 74 74 H43 L28.5 87 C25.8 89.4 21.5 87.4 22 83.8 L23.5 73.5 C14.8 72.2 8 64.8 8 56 V34 C8 23.5 15.5 16 26 16 Z"
              fill={`url(#g-${uid})`}
            />
            <path
              d="M22 24 H76"
              stroke={`url(#gloss-${uid})`}
              strokeWidth="5.5"
              strokeLinecap="round"
            />
          </>
        )}

        {kind === 'ideation' && (
          <>
            {/* Screw base */}
            <rect x="36" y="75" width="28" height="7" rx="3.5" fill={`url(#g2-${uid})`} />
            <rect x="40" y="84" width="20" height="7" rx="3.5" fill={`url(#g2-${uid})`} />
            {/* Glowing puffy bulb */}
            <path
              d="M50 8 C30 8 17 22 17 40 C17 52.5 24.5 61 31 67 C33.5 69.5 35 72 35.5 74 H64.5 C65 72 66.5 69.5 69 67 C75.5 61 83 52.5 83 40 C83 22 70 8 50 8 Z"
              fill={`url(#g-${uid})`}
            />
            <ellipse
              cx="36"
              cy="24"
              rx="10"
              ry="5.5"
              transform="rotate(-28 36 24)"
              fill="#FFFFFF"
              fillOpacity="0.46"
            />
          </>
        )}

        {kind === 'listening' && (
          <>
            {/* Headphone band */}
            <path
              d="M16 52 V45 C16 25 31 12 50 12 C69 12 84 25 84 45 V52"
              stroke={`url(#g2-${uid})`}
              strokeWidth="7.5"
              strokeLinecap="round"
              fill="none"
            />
            {/* Earcups */}
            <rect x="7" y="44" width="13" height="26" rx="6.5" fill={`url(#g2-${uid})`} />
            <rect x="80" y="44" width="13" height="26" rx="6.5" fill={`url(#g2-${uid})`} />
            {/* Capsule body */}
            <rect x="24" y="25" width="52" height="62" rx="26" fill={`url(#g-${uid})`} />
            <ellipse
              cx="42"
              cy="35"
              rx="10"
              ry="4.5"
              transform="rotate(-16 42 35)"
              fill="#FFFFFF"
              fillOpacity="0.42"
            />
          </>
        )}

        {kind === 'thinking' && (
          <>
            {/* Two glossy trailing thought dots */}
            <circle cx="29" cy="77.5" r="5.6" fill={`url(#g-${uid})`} />
            <circle cx="27.2" cy="75.8" r="1.8" fill="#FFFFFF" fillOpacity="0.45" />
            <circle cx="18.5" cy="88.5" r="3.4" fill={`url(#g-${uid})`} />
            {/* Pillowy multi-puff 3D thought cloud (plump lobes + rounded scalloped belly) */}
            <path
              d="M25 65.5 C14.5 65.5 8 58 8 49 C8 40.8 13.8 34.2 21.4 33 C23 22 32.5 14 44.5 14 C52.8 14 60 17.8 64.5 23.6 C68 21.8 72 21.4 76 22.6 C83.8 24.8 89 31.6 88.8 39.2 C92.8 42.6 95 47.4 94.5 52.8 C93.8 61.2 86.5 67 77.2 67 C73.2 67 69.8 66 66.8 64.5 C63 67.2 57.8 68.8 52 68.8 C46.4 68.8 41.4 67.2 37.8 64.8 C34 66.2 29.6 65.5 25 65.5 Z"
              fill={`url(#g-${uid})`}
            />
            {/* Soft puff highlights */}
            <ellipse
              cx="43"
              cy="22.5"
              rx="10.5"
              ry="4.8"
              transform="rotate(-12 43 22.5)"
              fill="#FFFFFF"
              fillOpacity="0.42"
            />
            <ellipse
              cx="74"
              cy="30"
              rx="6.5"
              ry="3.2"
              transform="rotate(14 74 30)"
              fill="#FFFFFF"
              fillOpacity="0.28"
            />
            <ellipse
              cx="20.5"
              cy="42"
              rx="5.5"
              ry="3"
              transform="rotate(-24 20.5 42)"
              fill="#FFFFFF"
              fillOpacity="0.26"
            />
          </>
        )}

        {kind === 'assistant' && (
          <>
            {/* Puffy 8-point rounded sun/star */}
            <path
              d="M50 7 C54 7 57.5 13 61.2 14.8 C65 16.6 71.5 14 75 17.5 C78.5 21 76 27.5 77.8 31.2 C79.6 35 86 38.5 86 42.5 C86 46.5 80.5 50 80.5 54 C80.5 58 86 61.5 84 65.5 C82 69.5 75.5 70 72.5 73.2 C69.5 76.4 69 83 65 85 C61 87 55 83.5 50 83.5 C45 83.5 39 87 35 85 C31 83 30.5 76.4 27.5 73.2 C24.5 70 18 69.5 16 65.5 C14 61.5 19.5 58 19.5 54 C19.5 50 14 46.5 14 42.5 C14 38.5 20.4 35 22.2 31.2 C24 27.5 21.5 21 25 17.5 C28.5 14 35 16.6 38.8 14.8 C42.5 13 46 7 50 7 Z"
              fill={`url(#g-${uid})`}
            />
            <ellipse
              cx="41"
              cy="26"
              rx="10"
              ry="4.5"
              transform="rotate(-18 41 26)"
              fill="#FFFFFF"
              fillOpacity="0.36"
            />
          </>
        )}

        {kind === 'ai-magic' && (
          <>
            {/* Puffy 4-point sparkle star */}
            <path
              d="M50 7 C55 7 59 31 66 37 C73 43 93 45 93 50 C93 55 73 57 66 63 C59 69 55 93 50 93 C45 93 41 69 34 63 C27 57 7 55 7 50 C7 45 27 43 34 37 C41 31 45 7 50 7 Z"
              fill={`url(#g-${uid})`}
            />
            <ellipse
              cx="45"
              cy="30"
              rx="4.5"
              ry="9"
              transform="rotate(-10 45 30)"
              fill="#FFFFFF"
              fillOpacity="0.4"
            />
          </>
        )}

        {kind === 'exploring' && (
          <>
            {/* Handle */}
            <path
              d="M65 65 L86 86"
              stroke={`url(#g-${uid})`}
              strokeWidth="13"
              strokeLinecap="round"
            />
            {/* Outer green ring */}
            <circle cx="44" cy="44" r="33" fill={`url(#g-${uid})`} />
            {/* Dark glossy lens */}
            <circle cx="44" cy="44" r="24" fill={`url(#lens-${uid})`} />
            <ellipse
              cx="34"
              cy="29"
              rx="8.5"
              ry="4"
              transform="rotate(-32 34 29)"
              fill="#FFFFFF"
              fillOpacity="0.3"
            />
          </>
        )}

        {kind === 'ghost' && (
          <>
            <path
              d="M50 10 C29 10 17 25 17 47 V78 C17 85 24.5 87.5 29.5 83.5 C33.5 80.2 37.5 80.5 41.5 84.5 C46 89 54 89 58.5 84.5 C62.5 80.5 66.5 80.2 70.5 83.5 C75.5 87.5 83 85 83 78 V47 C83 25 71 10 50 10 Z"
              fill={`url(#g-${uid})`}
            />
            <ellipse
              cx="38"
              cy="24"
              rx="10"
              ry="4.8"
              transform="rotate(-22 38 24)"
              fill="#FFFFFF"
              fillOpacity="0.7"
            />
          </>
        )}

        {kind === 'cat' && (
          <>
            {/* Whiskers */}
            <path
              d="M11 56 L22 58 M10 64 L22 63 M89 56 L78 58 M90 64 L78 63"
              stroke="#C94A34"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            {/* Cat head + ears */}
            <path
              d="M22 46 L19 20 C18.6 15.5 23.6 13 27 15.8 L41 27 C44 26.2 47 25.8 50 25.8 C53 25.8 56 26.2 59 27 L73 15.8 C76.4 13 81.4 15.5 81 20 L78 46 C83 51.5 85.5 58 85.5 63.5 C85.5 79 70 88 50 88 C30 88 14.5 79 14.5 63.5 C14.5 58 17 51.5 22 46 Z"
              fill={`url(#g-${uid})`}
            />
            {/* Inner ears */}
            <path d="M24 23 L35 31 L24 38 Z" fill={`url(#ear-${uid})`} />
            <path d="M76 23 L65 31 L76 38 Z" fill={`url(#ear-${uid})`} />
            <ellipse
              cx="45"
              cy="35"
              rx="11"
              ry="4"
              fill="#FFFFFF"
              fillOpacity="0.34"
            />
          </>
        )}

        {kind === 'circle' && (
          <>
            <circle cx="50" cy="50" r="40" fill={`url(#g-${uid})`} />
            <ellipse
              cx="36"
              cy="28"
              rx="12"
              ry="6"
              transform="rotate(-26 36 28)"
              fill="#FFFFFF"
              fillOpacity="0.72"
            />
          </>
        )}

        {/* ================= SPHERICAL TRACKED EYES & MOUTH ================= */}
        <g className="chat-mascot__face">
          {[0, 1].map((i) => (
            <g
              key={i}
              ref={(node) => {
                eyeRefs.current[i] = node;
              }}
              transform={`translate(${spec.cx + (i === 0 ? -1 : 1) * spec.gap * spec.sphereR} ${spec.cy})`}
            >
              <rect
                x={-spec.eyeW / 2}
                y={-spec.eyeH / 2}
                width={spec.eyeW}
                height={spec.eyeH}
                rx={spec.eyeR}
                fill={spec.eyeColor}
              />
            </g>
          ))}

          <g
            ref={mouthRef}
            transform={`translate(${spec.cx} ${spec.cy + spec.mouthDy})`}
          >
            {spec.mouth === 'smile' && (
              <path
                d="M-5.5 -1 C-3 3.6 3 3.6 5.5 -1"
                stroke={spec.eyeColor}
                strokeWidth="2.8"
                strokeLinecap="round"
                fill="none"
              />
            )}
            {spec.mouth === 'open' && (
              <path
                d="M-5.5 -2 H5.5 C5.5 3.6 -5.5 3.6 -5.5 -2 Z"
                fill={spec.eyeColor}
              />
            )}
            {spec.mouth === 'tiny' && (
              <path
                d="M-3.4 0.8 C-1.5 -1.4 1.5 -1.4 3.4 0.8"
                stroke={spec.eyeColor}
                strokeWidth="2.5"
                strokeLinecap="round"
                fill="none"
              />
            )}
            {spec.mouth === 'cat' && (
              <>
                <ellipse cx="0" cy="-2.2" rx="2.4" ry="1.6" fill={spec.eyeColor} />
                <path
                  d="M-6.2 1.2 C-4.2 4.2 -1 3.6 0 1.2 C1 3.6 4.2 4.2 6.2 1.2"
                  stroke={spec.eyeColor}
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  fill="none"
                />
              </>
            )}
          </g>
        </g>
      </svg>

      {showStatus && <span className="chat-mascot__status" aria-hidden />}

      {celebrate && (
        <span className="chat-mascot__confetti" aria-hidden="true">
          <span className="chat-mascot__confetti-flash" />
          {CONFETTI_PIECES.map((p, idx) => (
            <span
              key={idx}
              className="chat-mascot__confetti-piece"
              style={
                {
                  '--cf-tx': p.tx,
                  '--cf-ty': p.ty,
                  '--cf-rot': p.rot,
                  '--cf-w': p.w,
                  '--cf-h': p.h,
                  '--cf-r': p.r,
                  '--cf-c': p.c,
                  '--cf-delay': p.delay,
                } as React.CSSProperties
              }
            />
          ))}
        </span>
      )}
    </span>
  );
});
