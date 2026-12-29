import { useIsDarkTheme } from '@/components/theme-provider';
import authorizationUtil from '@/utils/authorization-util';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  evaluatePetalPoints,
  pointsToSmoothSvgPath,
  STATE1_PETAL_CENTROIDS,
  STATE2_MOBIUS,
  STATE3_MOBIUS,
} from './knowledge-boot-geometry';

const BOOT_STORAGE_KEY = 'zhiliurag:login-boot-played';
const FONT_FAMILY = 'KnowledgePoppins';
const DESIGN_FPS = 60;
const TOTAL_FRAMES = 420; // 7.00s @ 60fps
const PREFIX_TEXT = 'Kn';
const SUFFIX_TEXT = 'wledge';

const SVG_VB = 240;
const SVG_CENTER = SVG_VB / 2;
const SVG_RADIUS = 104;
const VISIBLE_RADIUS_FRAC = SVG_RADIUS / SVG_VB; // 0.4333
const VISIBLE_DIAMETER_FRAC = (SVG_RADIUS * 2) / SVG_VB; // 0.8667

const IMPACT_TICKS = [
  { ang: -162, len: 13 },
  { ang: -144, len: 10 },
  { ang: -18, len: 13 },
  { ang: -36, len: 10 },
] as const;

let poppinsFontPromise: Promise<void> | null = null;

function ensurePoppinsFontLoaded(): Promise<void> {
  if (typeof window === 'undefined' || typeof FontFace === 'undefined') {
    return Promise.resolve();
  }
  if (!poppinsFontPromise) {
    poppinsFontPromise = (async () => {
      try {
        const base = (import.meta.env.VITE_BASE_URL || '/').replace(/\/+$/, '');
        const fontUrl = `${base}/fonts/Poppins-Bold.woff2`;
        const face = new FontFace(
          FONT_FAMILY,
          `url(${fontUrl}) format('woff2')`,
          {
            weight: '700',
            style: 'normal',
            display: 'block',
          },
        );
        const loaded = await Promise.race([
          face.load(),
          new Promise<null>((resolve) =>
            window.setTimeout(() => resolve(null), 800),
          ),
        ]);
        if (loaded) {
          document.fonts.add(loaded);
          await Promise.race([
            document.fonts.ready,
            new Promise<void>((resolve) => window.setTimeout(resolve, 250)),
          ]);
        }
      } catch {
        // Gracefully fall back to system geometric sans-serif if offline asset fails
      }
    })();
  }
  return poppinsFontPromise;
}

/**
 * Determine whether the Knowledge boot splash should play when entering the login screen.
 * - Plays once per browser session on first visit to login when unauthenticated.
 * - Supports `?boot=1` (force replay) and `?boot=0` (skip) query flags.
 * - Respects `prefers-reduced-motion: reduce`.
 */
export function shouldPlayLoginBootSplash(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const bootParam = params.get('boot');
    if (bootParam === '0' || bootParam === 'false') return false;
    if (bootParam === '1' || bootParam === 'true') return true;

    if (authorizationUtil.getAuthorization()) return false;

    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return false;
    }

    return sessionStorage.getItem(BOOT_STORAGE_KEY) !== '1';
  } catch {
    return false;
  }
}

export function markLoginBootSplashPlayed(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(BOOT_STORAGE_KEY, '1');
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

// ============================================================================
// Pure deterministic math primitives matching the finalized Remotion animation
// ============================================================================
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const sampleX = (t: number) =>
    ((1 - 3 * x2 + 3 * x1) * t + (3 * x2 - 6 * x1)) * t * t + 3 * x1 * t;
  const sampleY = (t: number) =>
    ((1 - 3 * y2 + 3 * y1) * t + (3 * y2 - 6 * y1)) * t * t + 3 * y1 * t;
  const sampleDX = (t: number) =>
    (3 * (1 - 3 * x2 + 3 * x1) * t + 2 * (3 * x2 - 6 * x1)) * t + 3 * x1;

  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const dx = sampleDX(t);
      if (Math.abs(dx) < 1e-6) break;
      t -= (sampleX(t) - x) / dx;
    }
    return sampleY(clamp01(t));
  };
}

function interp(
  val: number,
  inA: number,
  inB: number,
  outA: number,
  outB: number,
  ease?: (t: number) => number,
): number {
  let t = clamp01((val - inA) / (inB - inA));
  if (ease) t = ease(t);
  return lerp(outA, outB, t);
}

function evalSpring(
  frame: number,
  fps: number,
  {
    damping = 14,
    stiffness = 170,
    mass = 1,
  }: { damping?: number; stiffness?: number; mass?: number },
): number {
  if (frame <= 0) return 0;
  const t = frame / fps;
  const w0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const env = Math.exp(-zeta * w0 * t);
    return 1 - env * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
  }
  const env = Math.exp(-w0 * t);
  return 1 - env * (1 + w0 * t);
}

function evalGravityArc(
  u: number,
  yStart: number,
  yEnd: number,
  peakLiftAboveHighest: number,
): number {
  const t = clamp01(u);
  const yTop = Math.min(yStart, yEnd) - peakLiftAboveHighest;
  const h1 = Math.max(1, yStart - yTop);
  const h2 = Math.max(1, yEnd - yTop);
  const s1 = Math.sqrt(h1);
  const s2 = Math.sqrt(h2);
  const tPeak = s1 / (s1 + s2);
  if (t <= tPeak) {
    const r = (tPeak - t) / Math.max(1e-4, tPeak);
    return yTop + h1 * r * r;
  }
  const r = (t - tPeak) / Math.max(1e-4, 1 - tPeak);
  return yTop + h2 * r * r;
}

// Precomputed easing curves (identical to KnowledgeBoot.tsx)
const EASE_SPIN_TO_SPHERE = cubicBezier(0.42, 0.0, 0.16, 1.0);
const EASE_SPIN_BLOOM = cubicBezier(0.32, 0.0, 0.14, 1.0);
const EASE_TILT_TO_2 = cubicBezier(0.42, 0.0, 0.32, 1.0);
const EASE_TILT_TO_3 = cubicBezier(0.34, 0.0, 0.22, 1.0);
const EASE_BLOOM_UNWIND = cubicBezier(0.28, 0.0, 0.18, 1.0);
const EASE_PREWARP_IN = cubicBezier(0.38, 0.0, 0.22, 1.0);
const EASE_PREWARP_OUT = cubicBezier(0.32, 0.0, 0.22, 1.0);
const EASE_SQUASH = cubicBezier(0.45, 0.0, 0.2, 1.0);
const EASE_LEAP_X = cubicBezier(0.26, 0.04, 0.34, 1.0);
const EASE_LEAP_SIZE = cubicBezier(0.22, 0.1, 0.28, 1.0);
const EASE_LEAP_ROLL = cubicBezier(0.38, 0.0, 0.62, 1.0);
const EASE_HOP_X = cubicBezier(0.3, 0.02, 0.34, 1.0);
const EASE_HOP_ROLL = cubicBezier(0.25, 0.1, 0.25, 1.0);
const EASE_IMPACT_TICK = cubicBezier(0.16, 0.86, 0.28, 1.0);
const EASE_BLOOM_RING = cubicBezier(0.16, 0.85, 0.28, 1.0);

interface CharMetric {
  char: string;
  left: number;
  width: number;
  center: number;
}

interface StageLayout {
  stageW: number;
  stageH: number;
  fontSize: number;
  heroBoxDiameter: number;
  ballVisibleDiameter: number;
  bloomVisibleDiameter: number;
  ballBoxDiameter: number;
  bloomBoxDiameter: number;
  prefixChars: CharMetric[];
  suffixChars: CharMetric[];
  prefixTotalW: number;
  baseSlotWidth: number;
  bloomExtraPerSide: number;
  wordLeftX: number;
  nIdx: number;
  nCenterX: number;
  oCenterX: number;
  wordCenterY: number;
  baselineY: number;
  xHeight: number;
  nTopY: number;
  oBallCenterY: number;
  oBloomCenterY: number;
}

function computeStageLayout(
  viewportW: number,
  viewportH: number,
  measureCtx: CanvasRenderingContext2D | null,
): StageLayout {
  const stageW = Math.min(viewportW * 0.88, 1520);
  const stageH = Math.min(viewportH * 0.84, 880);

  const fontSize = Math.max(
    48,
    Math.min(184, Math.round(Math.min(stageW * 0.122, stageH * 0.23))),
  );
  const ballVisibleDiameter = fontSize * 0.62;
  const bloomVisibleDiameter = fontSize * 0.82;
  const ballBoxDiameter = Math.round(
    ballVisibleDiameter / VISIBLE_DIAMETER_FRAC,
  );
  const bloomBoxDiameter = Math.round(
    bloomVisibleDiameter / VISIBLE_DIAMETER_FRAC,
  );
  const heroBoxDiameter = Math.max(
    180,
    Math.min(480, Math.round(Math.min(stageW, stageH) * 0.54)),
  );

  const trackingPx = -0.015 * fontSize;
  const measureStr = (str: string): number => {
    if (!str) return 0;
    if (measureCtx) {
      measureCtx.font = `700 ${fontSize}px "${FONT_FAMILY}", "Inter", system-ui, -apple-system, sans-serif`;
      const raw = measureCtx.measureText(str).width;
      return Math.max(0, raw + Math.max(0, str.length - 1) * trackingPx);
    }
    return str.length * fontSize * 0.62;
  };

  const prefixChars: CharMetric[] = PREFIX_TEXT.split('').map((char, idx) => {
    const prevW = measureStr(PREFIX_TEXT.slice(0, idx));
    const currW = measureStr(PREFIX_TEXT.slice(0, idx + 1));
    return {
      char,
      left: prevW,
      width: currW - prevW,
      center: prevW + (currW - prevW) * 0.5,
    };
  });
  const prefixTotalW = measureStr(PREFIX_TEXT);

  const oMeasureW = measureStr('o');
  const baseSlotWidth = Math.max(oMeasureW * 1.08, ballVisibleDiameter * 1.24);
  const bloomSlotTarget = bloomVisibleDiameter * 1.18;
  const bloomExtraPerSide = Math.max(
    0,
    (bloomSlotTarget - baseSlotWidth) * 0.5,
  );

  const suffixChars: CharMetric[] = SUFFIX_TEXT.split('').map((char, idx) => {
    const prevW = measureStr(SUFFIX_TEXT.slice(0, idx));
    const currW = measureStr(SUFFIX_TEXT.slice(0, idx + 1));
    return {
      char,
      left: prevW,
      width: currW - prevW,
      center: prevW + (currW - prevW) * 0.5,
    };
  });
  const suffixTotalW = measureStr(SUFFIX_TEXT);

  const totalWordWidth = prefixTotalW + baseSlotWidth + suffixTotalW;
  const wordLeftX = -totalWordWidth / 2;

  const nIdx = Math.max(
    0,
    prefixChars.findIndex((c) => c.char.toLowerCase() === 'n'),
  );
  const nChar = prefixChars[nIdx];
  const nCenterX = wordLeftX + (nChar ? nChar.center : prefixTotalW * 0.75);
  const oCenterX = wordLeftX + prefixTotalW + baseSlotWidth * 0.5;

  const wordCenterY = Math.round(stageH * 0.04);
  const baselineY = wordCenterY + fontSize * 0.352;
  const xHeight = fontSize * 0.545;
  const nTopY = baselineY - xHeight;
  const oBallCenterY = baselineY - ballVisibleDiameter * 0.485;
  const oBloomCenterY = baselineY - xHeight * 0.53;

  return {
    stageW,
    stageH,
    fontSize,
    heroBoxDiameter,
    ballVisibleDiameter,
    bloomVisibleDiameter,
    ballBoxDiameter,
    bloomBoxDiameter,
    prefixChars,
    suffixChars,
    prefixTotalW,
    baseSlotWidth,
    bloomExtraPerSide,
    wordLeftX,
    nIdx,
    nCenterX,
    oCenterX,
    wordCenterY,
    baselineY,
    xHeight,
    nTopY,
    oBallCenterY,
    oBloomCenterY,
  };
}

export interface KnowledgeBootSplashProps {
  /** Called right as the splash starts its smooth exit fade so the login UI can rise into view */
  onRevealLogin: () => void;
  /** Called after the splash overlay finishes fading out completely */
  onComplete: () => void;
}

const STATIC_LETTER_KEYS = [
  ...PREFIX_TEXT.split('').map((char, i) => ({
    key: `p-${i}`,
    char,
    isPrefix: true,
    idx: i,
    order: i,
  })),
  ...SUFFIX_TEXT.split('').map((char, i) => ({
    key: `s-${i}`,
    char,
    isPrefix: false,
    idx: i,
    order: PREFIX_TEXT.length + i,
  })),
];

export const KnowledgeBootSplash: React.FC<KnowledgeBootSplashProps> = ({
  onRevealLogin,
  onComplete,
}) => {
  const isDark = useIsDarkTheme();
  const [exiting, setExiting] = useState(false);
  const [skipVisible, setSkipVisible] = useState(false);

  const exitingRef = useRef(false);
  const onRevealRef = useRef(onRevealLogin);
  const onCompleteRef = useRef(onComplete);
  onRevealRef.current = onRevealLogin;
  onCompleteRef.current = onComplete;

  // Direct DOM refs driven at 60/120fps via requestAnimationFrame (zero per-frame React re-renders)
  const stageRef = useRef<HTMLDivElement | null>(null);
  const logoWrapRef = useRef<HTMLDivElement | null>(null);
  const logoSvgRef = useRef<SVGSVGElement | null>(null);
  const petalGroupRefs = useRef<(SVGGElement | null)[]>([]);
  const petalPathRefs = useRef<(SVGPathElement | null)[]>([]);
  const groundShadowRef = useRef<HTMLDivElement | null>(null);
  const wordmarkWrapRef = useRef<HTMLDivElement | null>(null);
  const letterRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const nShadowRef = useRef<HTMLDivElement | null>(null);
  const impactSvgRef = useRef<SVGSVGElement | null>(null);
  const impactLineRefs = useRef<(SVGLineElement | null)[]>([]);
  const bloomRingRef = useRef<HTMLDivElement | null>(null);

  const triggerExit = useCallback(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    markLoginBootSplashPlayed();
    setExiting(true);
    onRevealRef.current();
    window.setTimeout(() => {
      onCompleteRef.current();
    }, 680);
  }, []);

  // Allow instant skip via Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        triggerExit();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    const skipTimer = window.setTimeout(() => setSkipVisible(true), 450);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.clearTimeout(skipTimer);
    };
  }, [triggerExit]);

  // Main requestAnimationFrame vector animation loop
  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    let startTime: number | null = null;
    const canvas = document.createElement('canvas');
    const measureCtx = canvas.getContext('2d');
    let layout = computeStageLayout(
      window.innerWidth,
      window.innerHeight,
      measureCtx,
    );

    const refreshLayout = () => {
      layout = computeStageLayout(
        window.innerWidth,
        window.innerHeight,
        measureCtx,
      );
    };

    const renderFrame = (df: number) => {
      // Stage soft arrival [0..14]
      const stageNode = stageRef.current;
      if (stageNode) {
        const openSpring = evalSpring(df, DESIGN_FPS, {
          damping: 20,
          stiffness: 185,
          mass: 0.9,
        });
        const stageScale = lerp(0.95, 1, openSpring);
        const stageOp = interp(df, 0, 12, 0, 1);
        stageNode.style.opacity = stageOp.toFixed(4);
        stageNode.style.transform = `scale(${stageScale.toFixed(4)})`;
      }

      // 1) Compact motion-masked spin -> exact State 3 -> bloom back to State 1
      const spinToSphere = interp(
        df,
        86,
        206,
        0,
        720 + STATE3_MOBIUS.spinOffsetDeg,
        EASE_SPIN_TO_SPHERE,
      );
      const spinBloom = interp(
        df,
        336,
        400,
        0,
        360 - STATE3_MOBIUS.spinOffsetDeg,
        EASE_SPIN_BLOOM,
      );
      const spinDeg = spinToSphere + spinBloom;

      const pTiltTo2 = interp(df, 92, 144, 0, 1, EASE_TILT_TO_2);
      const pTiltTo3 = interp(df, 138, 188, 0, 1, EASE_TILT_TO_3);
      const pBloomUnwind = interp(df, 340, 390, 0, 1, EASE_BLOOM_UNWIND);

      let tiltX = 0;
      let tiltY = 0;
      let gamma = 1.0;
      let warpScale = 1.0;

      if (df < 138) {
        tiltX = lerp(0, STATE2_MOBIUS.tiltX, pTiltTo2);
        tiltY = lerp(0, STATE2_MOBIUS.tiltY, pTiltTo2);
        gamma = lerp(1.0, STATE2_MOBIUS.gamma, pTiltTo2);
        warpScale = lerp(1.0, STATE2_MOBIUS.scale, pTiltTo2);
      } else if (df < 336) {
        const baseTiltX = lerp(0, STATE2_MOBIUS.tiltX, pTiltTo2);
        const baseTiltY = lerp(0, STATE2_MOBIUS.tiltY, pTiltTo2);
        const baseGamma = lerp(1.0, STATE2_MOBIUS.gamma, pTiltTo2);
        const baseScale = lerp(1.0, STATE2_MOBIUS.scale, pTiltTo2);

        tiltX = lerp(baseTiltX, STATE3_MOBIUS.tiltX, pTiltTo3);
        tiltY = lerp(baseTiltY, STATE3_MOBIUS.tiltY, pTiltTo3);
        gamma = lerp(baseGamma, STATE3_MOBIUS.gamma, pTiltTo3);
        warpScale = lerp(baseScale, STATE3_MOBIUS.scale, pTiltTo3);
      } else {
        tiltX = lerp(STATE3_MOBIUS.tiltX, 0, pBloomUnwind);
        tiltY = lerp(STATE3_MOBIUS.tiltY, 0, pBloomUnwind);
        gamma = lerp(STATE3_MOBIUS.gamma, 1.0, pBloomUnwind);
        warpScale = lerp(STATE3_MOBIUS.scale, 1.0, pBloomUnwind);
      }

      const foldSwirlPulse = Math.sin(interp(df, 136, 188, 0, Math.PI)) * 0.26;
      const bloomSwirlPulse =
        -Math.sin(interp(df, 340, 388, 0, Math.PI)) * 0.22;
      const swirl = foldSwirlPulse + bloomSwirlPulse;

      const prewarpIn3 = interp(df, 132, 186, 0, 1, EASE_PREWARP_IN);
      const prewarpOut3 = interp(df, 338, 378, 0, 1, EASE_PREWARP_OUT);
      const prewarpBlendToImg3 = Math.max(0, prewarpIn3 - prewarpOut3);

      const shadowPresenceIn = interp(df, 192, 208, 0, 1);
      const shadowPresenceOut = interp(df, 336, 366, 0, 1);
      const shadowPresence = Math.max(0, shadowPresenceIn - shadowPresenceOut);

      const bloomGrow =
        df >= 340
          ? evalSpring(df - 340, DESIGN_FPS, {
              damping: 14.5,
              stiffness: 135,
              mass: 0.92,
            })
          : 0;

      // 2) Letter 'n' squash & rebound upon impact at df = 274
      let nScaleX = 1;
      let nScaleY = 1;
      if (df >= 274 && df < 284) {
        const u = (df - 274) / 10;
        const c = Math.sin(u * Math.PI);
        nScaleY = 1 - c * 0.26;
        nScaleX = 1 + c * 0.14;
      } else if (df >= 284 && df < 320) {
        const elapsed = df - 284;
        const osc = Math.exp(-elapsed * 0.14) * Math.sin(elapsed * 0.38);
        nScaleY = 1 + osc * 0.125;
        nScaleX = 1 - osc * 0.075;
      }
      const nCurrentTopY = layout.baselineY - layout.xHeight * nScaleY;

      // 3) Direct ball physics -> hit 'n' -> gentle hop into 'o' -> bloom
      const yStart = 0;
      const yTouchN =
        layout.nTopY - layout.ballBoxDiameter * VISIBLE_RADIUS_FRAC + 2;

      let logoX = 0;
      let logoY = yStart;
      let currentBoxDiameter = layout.heroBoxDiameter;
      let squashX = 1;
      let squashY = 1;
      let ballRollDeg = 0;
      let ballAirTiltOffsetX = 0;
      let ballAirTiltOffsetY = 0;
      let groundShadowX = 0;
      let groundShadowY = layout.heroBoxDiameter * VISIBLE_RADIUS_FRAC + 18;
      let groundShadowScaleX = 1;
      let groundShadowOpacity = 0;
      let groundShadowBlur = 14;
      let nContactShadowOpacity = 0;

      if (df < 208) {
        groundShadowOpacity = shadowPresence * 0.18;
        groundShadowScaleX = 0.85 + shadowPresence * 0.15;
      } else if (df < 220) {
        const sq =
          df < 218
            ? interp(df, 208, 218, 0, 1, EASE_SQUASH)
            : interp(df, 218, 220, 1, 0.88);
        squashX = 1 + sq * 0.16;
        squashY = 1 - sq * 0.15;
        logoY =
          yStart + sq * layout.heroBoxDiameter * VISIBLE_RADIUS_FRAC * 0.15;
        groundShadowOpacity = 0.18 + sq * 0.1;
        groundShadowScaleX = 1 + sq * 0.18;
        groundShadowBlur = 14 - sq * 4;
      } else if (df < 274) {
        const u = (df - 220) / 54;
        const xEase = EASE_LEAP_X(u);
        const sizeEase = EASE_LEAP_SIZE(u);

        logoX = lerp(0, layout.nCenterX, xEase);
        currentBoxDiameter = lerp(
          layout.heroBoxDiameter,
          layout.ballBoxDiameter,
          sizeEase,
        );

        const launchStretch = Math.exp(-u * 6.5) * 0.16;
        const fallStretch = Math.pow(Math.max(0, (u - 0.56) / 0.44), 2) * 0.1;
        const stretchAmt = launchStretch + fallStretch;
        squashX = 1 - stretchAmt * 0.72;
        squashY = 1 + stretchAmt;

        const yTouchNStretched =
          layout.nTopY - layout.ballBoxDiameter * VISIBLE_RADIUS_FRAC * 1.1 + 2;
        logoY = evalGravityArc(
          u,
          yStart,
          yTouchNStretched,
          layout.stageH * 0.25,
        );

        ballRollDeg =
          u < 0.48
            ? lerp(0, -32, EASE_LEAP_ROLL(u / 0.48))
            : lerp(-32, 12, EASE_LEAP_ROLL((u - 0.48) / 0.52));
        ballAirTiltOffsetX = -Math.sin(u * Math.PI) * 0.045;
        ballAirTiltOffsetY = -Math.sin(u * Math.PI) * 0.055;

        const floorY = lerp(
          layout.heroBoxDiameter * VISIBLE_RADIUS_FRAC + 18,
          layout.baselineY + 10,
          sizeEase,
        );
        const altitude = Math.max(
          0,
          floorY - (logoY + currentBoxDiameter * VISIBLE_RADIUS_FRAC),
        );
        const altNorm = clamp01(altitude / (layout.stageH * 0.45));
        groundShadowX = logoX;
        groundShadowY = floorY;
        groundShadowOpacity =
          lerp(0.18, 0.03, altNorm) * (1 - clamp01((u - 0.78) / 0.22));
        groundShadowScaleX =
          lerp(0.9, 0.44, altNorm) *
          (currentBoxDiameter / layout.heroBoxDiameter) *
          1.3;
        groundShadowBlur = lerp(12, 28, altNorm);
      } else if (df < 284) {
        const u = (df - 274) / 10;
        const sinkCurve = Math.sin(u * Math.PI);
        logoX = lerp(layout.nCenterX, layout.nCenterX + 4, u);
        currentBoxDiameter = layout.ballBoxDiameter;
        squashX = 1 + sinkCurve * 0.22;
        squashY = 1 - sinkCurve * 0.21;
        logoY =
          nCurrentTopY -
          layout.ballBoxDiameter * VISIBLE_RADIUS_FRAC * squashY +
          3;
        ballRollDeg = lerp(12, 22, u);
        nContactShadowOpacity = sinkCurve * 0.28;
        groundShadowOpacity = 0;
      } else if (df < 318) {
        const u = (df - 284) / 34;
        const xEase = EASE_HOP_X(u);
        logoX = lerp(layout.nCenterX + 4, layout.oCenterX, xEase);
        currentBoxDiameter = layout.ballBoxDiameter;
        logoY = evalGravityArc(
          u,
          yTouchN,
          layout.oBallCenterY,
          layout.fontSize * 0.42,
        );

        const hopStretch = Math.sin(u * Math.PI) * 0.07;
        const preLandStretch = Math.pow(Math.max(0, (u - 0.7) / 0.3), 2) * 0.06;
        squashX = 1 - (hopStretch + preLandStretch) * 0.65;
        squashY = 1 + (hopStretch + preLandStretch);

        ballRollDeg = lerp(22, 0, EASE_HOP_ROLL(u));
        ballAirTiltOffsetX = Math.sin(u * Math.PI) * 0.03;

        const floorY = layout.baselineY + 6;
        const altitude = Math.max(
          0,
          floorY - (logoY + currentBoxDiameter * VISIBLE_RADIUS_FRAC),
        );
        const altNorm = clamp01(altitude / layout.fontSize);
        groundShadowX = logoX;
        groundShadowY = floorY;
        groundShadowOpacity = lerp(0.2, 0.04, altNorm);
        groundShadowScaleX = lerp(0.34, 0.18, altNorm);
        groundShadowBlur = lerp(7, 18, altNorm);
      } else {
        logoX = layout.oCenterX;
        logoY = lerp(layout.oBallCenterY, layout.oBloomCenterY, bloomGrow);
        currentBoxDiameter = lerp(
          layout.ballBoxDiameter,
          layout.bloomBoxDiameter,
          bloomGrow,
        );
        ballRollDeg = 0;

        const landElapsed = Math.max(0, df - 318);
        const landDamp =
          Math.exp(-landElapsed * 0.19) * Math.sin(landElapsed * 0.46);
        const settleSquash = df < 338 ? landDamp * 0.13 : 0;

        squashX = 1 + settleSquash;
        squashY = 1 - settleSquash * 0.92;

        groundShadowX = logoX;
        groundShadowY = layout.baselineY + 6;
        groundShadowOpacity = shadowPresence * 0.18;
        groundShadowScaleX = 0.34 * (1 + settleSquash * 0.5);
        groundShadowBlur = 8;
      }

      // 4) Update Logo Container & 6 Precision Bezier Petals
      const logoWrap = logoWrapRef.current;
      const logoSvg = logoSvgRef.current;
      if (logoWrap && logoSvg) {
        const diamStr = `${currentBoxDiameter.toFixed(2)}px`;
        logoWrap.style.width = diamStr;
        logoWrap.style.height = diamStr;
        logoWrap.style.transform = `translate(-50%, -50%) translate(${logoX.toFixed(2)}px, ${logoY.toFixed(2)}px) scale(${squashX.toFixed(4)}, ${squashY.toFixed(4)})`;
        logoSvg.setAttribute('width', currentBoxDiameter.toFixed(2));
        logoSvg.setAttribute('height', currentBoxDiameter.toFixed(2));
      }

      const isEntering = df < 86;
      for (let k = 0; k < 6; k++) {
        const gEl = petalGroupRefs.current[k];
        const pathEl = petalPathRefs.current[k];
        if (!gEl || !pathEl) continue;

        const enterStartDf = 10 + k * 9;
        const petalOp = interp(df, enterStartDf, enterStartDf + 6, 0, 1);
        if (petalOp <= 0.001) {
          gEl.style.display = 'none';
          continue;
        }
        gEl.style.display = '';
        gEl.setAttribute('opacity', petalOp.toFixed(3));

        const pts = evaluatePetalPoints(k, {
          spinDeg,
          tiltX: tiltX + ballAirTiltOffsetX,
          tiltY: tiltY + ballAirTiltOffsetY,
          gamma,
          swirl,
          scale: warpScale,
          prewarpBlendToImg3,
          ballRollDeg,
        });
        pathEl.setAttribute(
          'd',
          pointsToSmoothSvgPath(pts, SVG_CENTER, SVG_CENTER, SVG_RADIUS),
        );

        if (isEntering) {
          const enterSp = evalSpring(df - enterStartDf, DESIGN_FPS, {
            damping: 15.5,
            stiffness: 205,
            mass: 0.8,
          });
          const pScale = lerp(0.28, 1, enterSp);
          const pRot = lerp(-8, 0, enterSp);
          const [pcxNorm, pcyNorm] = STATE1_PETAL_CENTROIDS[k];
          const pcx = SVG_CENTER + pcxNorm * SVG_RADIUS;
          const pcy = SVG_CENTER + pcyNorm * SVG_RADIUS;
          gEl.setAttribute(
            'transform',
            `translate(${pcx.toFixed(2)}, ${pcy.toFixed(2)}) rotate(${pRot.toFixed(2)}) scale(${pScale.toFixed(4)}) translate(${(-pcx).toFixed(2)}, ${(-pcy).toFixed(2)})`,
          );
        } else if (gEl.hasAttribute('transform')) {
          gEl.removeAttribute('transform');
        }
      }

      // 5) Update Ground Shadow
      const shadowNode = groundShadowRef.current;
      if (shadowNode) {
        if (groundShadowOpacity > 0.004) {
          shadowNode.style.display = '';
          shadowNode.style.width = `${(layout.heroBoxDiameter * 0.64).toFixed(1)}px`;
          shadowNode.style.height = `${(layout.heroBoxDiameter * 0.095).toFixed(1)}px`;
          shadowNode.style.opacity = groundShadowOpacity.toFixed(4);
          shadowNode.style.filter = `blur(${groundShadowBlur.toFixed(1)}px)`;
          shadowNode.style.transform = `translate(-50%, -50%) translate(${groundShadowX.toFixed(2)}px, ${groundShadowY.toFixed(2)}px) scaleX(${groundShadowScaleX.toFixed(3)})`;
        } else {
          shadowNode.style.display = 'none';
        }
      }

      // 6) Update Wordmark "Kn   wledge"
      const wordWrap = wordmarkWrapRef.current;
      const showWordmark = df >= 220;
      if (wordWrap) {
        wordWrap.style.display = showWordmark ? '' : 'none';
      }

      if (showWordmark) {
        const bloomShift = layout.bloomExtraPerSide * bloomGrow;
        const impactShock =
          df >= 274 && df < 296
            ? Math.exp(-(df - 274) * 0.22) * Math.sin((df - 274) * 0.8) * 2.2
            : 0;
        const topY = layout.wordCenterY - layout.fontSize * 0.5;
        const originY = (layout.baselineY - topY).toFixed(1);

        for (let i = 0; i < STATIC_LETTER_KEYS.length; i++) {
          const span = letterRefs.current[i];
          if (!span) continue;
          const meta = STATIC_LETTER_KEYS[i];
          const metric = meta.isPrefix
            ? layout.prefixChars[meta.idx]
            : layout.suffixChars[meta.idx];
          if (!metric) continue;

          const startDf = 220 + meta.order * 1.6;
          const charSp = evalSpring(df - startDf, DESIGN_FPS, {
            damping: 14.5,
            stiffness: 225,
            mass: 0.72,
          });
          const charOp = interp(df, startDf, startDf + 6, 0, 1);
          const slideX = lerp(layout.stageW * 0.32, 0, charSp);
          const skewX =
            charSp < 0.7
              ? lerp(-9, 1.5, charSp / 0.7)
              : lerp(1.5, 0, clamp01((charSp - 0.7) / 0.3));
          const enterScale = lerp(0.86, 1, charSp);

          const isN = meta.isPrefix && meta.idx === layout.nIdx;
          const isNearN =
            (meta.isPrefix && Math.abs(meta.idx - layout.nIdx) === 1) ||
            (!meta.isPrefix && meta.idx === 0);

          const sx = isN ? nScaleX : 1;
          const sy = isN ? nScaleY : 1;
          const extraY = isNearN ? impactShock : 0;

          const baseX = meta.isPrefix
            ? layout.wordLeftX + metric.left - bloomShift
            : layout.wordLeftX +
              layout.prefixTotalW +
              layout.baseSlotWidth +
              metric.left +
              bloomShift;

          span.style.left = `${baseX.toFixed(2)}px`;
          span.style.top = `${topY.toFixed(2)}px`;
          span.style.width = `${Math.ceil(metric.width + 8)}px`;
          span.style.height = `${layout.fontSize}px`;
          span.style.lineHeight = `${layout.fontSize}px`;
          span.style.fontSize = `${layout.fontSize}px`;
          span.style.transformOrigin = `50% ${originY}px`;
          span.style.opacity = charOp.toFixed(4);
          span.style.transform = `translate(${slideX.toFixed(2)}px, ${extraY.toFixed(2)}px) skewX(${skewX.toFixed(2)}deg) scale(${(enterScale * sx).toFixed(4)}, ${(enterScale * sy).toFixed(4)})`;
        }

        // Contact AO shadow atop letter 'n'
        const nShadow = nShadowRef.current;
        if (nShadow) {
          if (nContactShadowOpacity > 0.005) {
            nShadow.style.display = '';
            nShadow.style.left = `${layout.nCenterX.toFixed(2)}px`;
            nShadow.style.top = `${(nCurrentTopY + 2).toFixed(2)}px`;
            nShadow.style.width = `${(layout.ballVisibleDiameter * 0.76).toFixed(1)}px`;
            nShadow.style.height = `${(layout.ballVisibleDiameter * 0.14).toFixed(1)}px`;
            nShadow.style.opacity = nContactShadowOpacity.toFixed(4);
          } else {
            nShadow.style.display = 'none';
          }
        }

        // Minimalist side-burst impact ticks at ball/'n' contact plane
        const impactSvg = impactSvgRef.current;
        const impactOp =
          df < 277
            ? interp(df, 274, 277, 0, 0.48)
            : interp(df, 277, 288, 0.48, 0);
        if (impactSvg) {
          if (impactOp > 0.01) {
            const tickP = interp(df, 274, 288, 0, 1, EASE_IMPACT_TICK);
            const wSvg = layout.ballVisibleDiameter * 2.4;
            const hSvg = layout.ballVisibleDiameter * 1.2;
            impactSvg.style.display = '';
            impactSvg.setAttribute('width', wSvg.toFixed(1));
            impactSvg.setAttribute('height', hSvg.toFixed(1));
            impactSvg.style.left = `${(layout.nCenterX - wSvg * 0.5).toFixed(1)}px`;
            impactSvg.style.top = `${(nCurrentTopY - hSvg * 0.5).toFixed(1)}px`;
            for (let tIdx = 0; tIdx < IMPACT_TICKS.length; tIdx++) {
              const ln = impactLineRefs.current[tIdx];
              if (!ln) continue;
              const tick = IMPACT_TICKS[tIdx];
              const rad = (tick.ang * Math.PI) / 180;
              const r0 = lerp(44, 76, tickP);
              const r1 = r0 + lerp(tick.len, 3, tickP);
              ln.setAttribute('x1', (Math.cos(rad) * r0).toFixed(1));
              ln.setAttribute('y1', (Math.sin(rad) * r0).toFixed(1));
              ln.setAttribute('x2', (Math.cos(rad) * r1).toFixed(1));
              ln.setAttribute('y2', (Math.sin(rad) * r1).toFixed(1));
              ln.setAttribute('opacity', impactOp.toFixed(3));
            }
          } else {
            impactSvg.style.display = 'none';
          }
        }
      }

      // 7) Bloom ripple ring as flower opens larger inside 'o'
      const ringNode = bloomRingRef.current;
      if (ringNode) {
        const ringOp =
          df < 382
            ? interp(df, 374, 382, 0, 0.24)
            : interp(df, 382, 412, 0.24, 0);
        if (ringOp > 0.005) {
          const ringP = interp(df, 374, 412, 0, 1, EASE_BLOOM_RING);
          const sz = layout.bloomVisibleDiameter * lerp(0.95, 1.8, ringP);
          ringNode.style.display = '';
          ringNode.style.width = `${sz.toFixed(1)}px`;
          ringNode.style.height = `${sz.toFixed(1)}px`;
          ringNode.style.opacity = ringOp.toFixed(4);
          ringNode.style.transform = `translate(-50%, -50%) translate(${layout.oCenterX.toFixed(2)}px, ${layout.oBloomCenterY.toFixed(2)}px)`;
        } else {
          ringNode.style.display = 'none';
        }
      }
    };

    const tick = (now: number) => {
      if (cancelled) return;
      if (startTime === null) startTime = now;
      const df = ((now - startTime) / 1000) * DESIGN_FPS;
      renderFrame(Math.min(df, TOTAL_FRAMES));

      if (df < TOTAL_FRAMES && !exitingRef.current) {
        rafId = window.requestAnimationFrame(tick);
      } else if (!exitingRef.current) {
        triggerExit();
      }
    };

    window.addEventListener('resize', refreshLayout);
    // Wait for local Poppins Bold before first measurement & launch
    void ensurePoppinsFontLoaded().then(() => {
      if (cancelled) return;
      refreshLayout();
      renderFrame(0);
      rafId = window.requestAnimationFrame(tick);
    });

    return () => {
      cancelled = true;
      window.removeEventListener('resize', refreshLayout);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [triggerExit]);

  const palette = useMemo(
    () =>
      isDark
        ? {
            bg: '#0b0a12',
            ambient:
              'radial-gradient(62% 54% at 50% 42%, rgba(128, 255, 248, 0.08) 0%, rgba(128, 255, 248, 0.015) 48%, transparent 74%)',
            ink: '#FFFFFF',
            shadow: 'rgba(0, 0, 0, 0.72)',
            ring: 'rgba(255, 255, 255, 0.36)',
            skipBg: 'rgba(255, 255, 255, 0.07)',
            skipBorder: 'rgba(255, 255, 255, 0.14)',
            skipText: 'rgba(255, 255, 255, 0.65)',
          }
        : {
            bg: '#FFFFFF',
            ambient:
              'radial-gradient(62% 54% at 50% 42%, rgba(15, 23, 42, 0.035) 0%, transparent 72%)',
            ink: '#0B0C0F',
            shadow: 'rgba(11, 14, 22, 0.28)',
            ring: 'rgba(11, 12, 15, 0.24)',
            skipBg: 'rgba(15, 23, 42, 0.045)',
            skipBorder: 'rgba(15, 23, 42, 0.10)',
            skipText: 'rgba(15, 23, 42, 0.56)',
          },
    [isDark],
  );

  return (
    <div
      data-testid="knowledge-boot-splash"
      aria-label="智流RAG 开机动画"
      onClick={triggerExit}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        backgroundColor: palette.bg,
        userSelect: 'none',
        cursor: 'pointer',
        opacity: exiting ? 0 : 1,
        transform: exiting ? 'scale(1.035)' : 'scale(1)',
        filter: exiting ? 'blur(6px)' : 'blur(0px)',
        transition:
          'opacity 620ms cubic-bezier(0.22, 1, 0.36, 1), transform 680ms cubic-bezier(0.22, 1, 0.36, 1), filter 560ms ease',
        pointerEvents: exiting ? 'none' : 'auto',
      }}
    >
      {/* Subtle atmospheric glow harmonizing with login spotlight */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          background: palette.ambient,
          pointerEvents: 'none',
        }}
      />

      {/* Centered animation stage */}
      <div
        ref={stageRef}
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: 0,
          willChange: 'transform, opacity',
        }}
      >
        {/* Dynamic ground shadow under the bouncing pure-graphic ball */}
        <div
          ref={groundShadowRef}
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            borderRadius: '50%',
            background: `radial-gradient(ellipse at center, ${palette.shadow} 0%, rgba(0,0,0,0) 72%)`,
            pointerEvents: 'none',
            display: 'none',
            zIndex: 1,
            willChange: 'transform, opacity',
          }}
        />

        {/* Wordmark "Kn   wledge" (missing 'o') popping in from the right */}
        <div
          ref={wordmarkWrapRef}
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: 0,
            height: 0,
            display: 'none',
            pointerEvents: 'none',
            zIndex: 2,
          }}
        >
          {STATIC_LETTER_KEYS.map((item, idx) => (
            <span
              key={item.key}
              ref={(el) => {
                letterRefs.current[idx] = el;
              }}
              style={{
                position: 'absolute',
                display: 'inline-block',
                fontFamily: `"${FONT_FAMILY}", "Inter", system-ui, -apple-system, sans-serif`,
                fontWeight: 700,
                letterSpacing: '-0.015em',
                color: palette.ink,
                willChange: 'transform, opacity',
              }}
            >
              {item.char}
            </span>
          ))}

          {/* Contact shadow atop 'n' arch at impact */}
          <div
            ref={nShadowRef}
            aria-hidden="true"
            style={{
              position: 'absolute',
              borderRadius: '50%',
              background: `radial-gradient(ellipse at center, ${palette.shadow} 0%, rgba(0,0,0,0) 75%)`,
              filter: 'blur(3px)',
              transform: 'translate(-50%, -50%)',
              display: 'none',
              pointerEvents: 'none',
            }}
          />

          {/* Subtle side-burst impact ticks at ball/'n' contact plane */}
          <svg
            ref={impactSvgRef}
            aria-hidden="true"
            viewBox="-110 -60 220 120"
            style={{
              position: 'absolute',
              overflow: 'visible',
              pointerEvents: 'none',
              display: 'none',
            }}
          >
            {IMPACT_TICKS.map((_, tIdx) => (
              <line
                key={tIdx}
                ref={(el) => {
                  impactLineRefs.current[tIdx] = el;
                }}
                stroke={palette.ink}
                strokeWidth="2.1"
                strokeLinecap="round"
                opacity="0"
              />
            ))}
          </svg>
        </div>

        {/* Bloom ripple ring as the flower opens inside 'o' */}
        <div
          ref={bloomRingRef}
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            borderRadius: '50%',
            border: `1.5px solid ${palette.ring}`,
            display: 'none',
            pointerEvents: 'none',
            zIndex: 3,
          }}
        />

        {/* Core Pure-Graphic 6-Petal Vector Logo */}
        <div
          ref={logoWrapRef}
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            zIndex: 4,
            pointerEvents: 'none',
            willChange: 'transform, width, height',
          }}
        >
          <svg
            ref={logoSvgRef}
            viewBox={`0 0 ${SVG_VB} ${SVG_VB}`}
            fill="none"
            style={{ overflow: 'visible', display: 'block' }}
          >
            {[0, 1, 2, 3, 4, 5].map((k) => (
              <g
                key={k}
                ref={(el) => {
                  petalGroupRefs.current[k] = el;
                }}
                style={{ display: 'none' }}
              >
                <path
                  ref={(el) => {
                    petalPathRefs.current[k] = el;
                  }}
                  fill={palette.ink}
                />
              </g>
            ))}
          </svg>
        </div>
      </div>

      {/* Discreet skip pill in the bottom-right corner */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          triggerExit();
        }}
        style={{
          position: 'fixed',
          right: 28,
          bottom: 24,
          zIndex: 10,
          padding: '6px 14px',
          borderRadius: 999,
          fontSize: 12,
          fontWeight: 500,
          letterSpacing: '0.04em',
          color: palette.skipText,
          backgroundColor: palette.skipBg,
          border: `1px solid ${palette.skipBorder}`,
          backdropFilter: 'blur(8px)',
          cursor: 'pointer',
          opacity: skipVisible && !exiting ? 0.85 : 0,
          transform:
            skipVisible && !exiting ? 'translateY(0)' : 'translateY(6px)',
          transition: 'opacity 320ms ease, transform 320ms ease',
        }}
      >
        跳过 · ESC
      </button>
    </div>
  );
};

export default KnowledgeBootSplash;
