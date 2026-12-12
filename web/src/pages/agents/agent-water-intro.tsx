import { useEffect, useRef } from 'react';

import './agent-water-intro.css';

/* Full-screen fluid physics entrance for the Agents page:
   1. Rising phase (0% -> 90% viewport height):
      Water rises directly from the bottom of the viewport container with organic surging
      waves, wall reflections, and card-edge splashes (no overhead pouring streams).
   2. Peak & Drain phase (90% -> 10% viewport height):
      At 90% full, notifies the 3D dragonfly (`window.__agentWaterBridge`) to enter from
      the top-left and skim across the water. Water recedes smoothly down to 10% while
      each emerging item card sheds top liquid films, side-wall runoff trickles, and
      surface-tension pendant drops that drip into the pool below.
   3. Living resting pool (10%):
      Never freezes flat — stays continuously gently sloshing with soft traveling swells,
      and reacts in real time to the dragonfly skimming overhead (wake ripples & splashes)
      as well as gentle pointer brushes. */

export type AgentWaterBridge = {
  fillRatio: number;
  phase: 'rising' | 'peak_hold' | 'draining' | 'resting';
  peakReached: boolean;
  getSurfaceY: (screenX: number) => number;
  /** Called each frame by AgentDragonfly to create realistic downwash wake ripples & tail-dip ("蜻蜓点水") rings. */
  disturbFromDragonfly: (
    screenX: number,
    screenY: number,
    vx: number,
    vy: number,
    downwash?: number,
    tailDip?: boolean,
  ) => void;
};

declare global {
  interface Window {
    __agentWaterBridge?: AgentWaterBridge;
  }
}

type Obstacle = {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  radius: number;
  isCard: boolean;
};

type SplashDrop = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  life: number;
  maxLife: number;
  fromDrip?: boolean;
};

type SideTrickle = {
  x: number;
  y: number;
  vy: number;
  length: number;
  width: number;
  maxBottom: number;
  alpha: number;
};

type PendantDrop = {
  ratio: number;
  growth: number;
  growSpeed: number;
  maxR: number;
  detached: boolean;
};

type CardFluidState = {
  wasSubmergedTop: boolean;
  wasSubmergedBottom: boolean;
  topFilm: number;
  meniscus: number;
  pendantDrops: PendantDrop[];
  trickleCooldown: number;
};

type SurfaceRipple = {
  x: number;
  depthOffset: number;
  radius: number;
  maxRadius: number;
  speed: number;
  aspect: number;
  strength: number;
  age: number;
  maxAge: number;
  hasSecondRing: boolean;
};

const COLS = 150;
const GRAVITY = 1950;
const START_FILL = 0.7;
const PEAK_FILL = 0.9;
const REST_FILL = 0.1;
const MAX_RIPPLES = 8;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function parseLiquidColor(): {
  rgb: [number, number, number];
  highlight: [number, number, number];
  shade: [number, number, number];
  isDark: boolean;
} {
  const isDark = document.documentElement.classList.contains('dark');
  const card = document.querySelector<HTMLElement>('.liquid-agent');
  if (card) {
    const tmp = document.createElement('span');
    tmp.style.color = getComputedStyle(card).getPropertyValue('--liquid-fill').trim() || '';
    if (tmp.style.color) {
      document.body.appendChild(tmp);
      const computed = getComputedStyle(tmp).color;
      tmp.remove();
      const match = computed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (match) {
        const r = Number(match[1]);
        const g = Number(match[2]);
        const b = Number(match[3]);
        return {
          rgb: [r, g, b],
          highlight: [Math.min(255, r + 14), Math.min(255, g + 14), Math.min(255, b + 14)],
          shade: [Math.max(0, r - 28), Math.max(0, g - 26), Math.max(0, b - 20)],
          isDark,
        };
      }
    }
  }
  if (isDark) {
    return {
      rgb: [244, 244, 245],
      highlight: [255, 255, 255],
      shade: [208, 210, 218],
      isDark: true,
    };
  }
  return {
    rgb: [226, 228, 234],
    highlight: [248, 249, 252],
    shade: [192, 196, 206],
    isDark: false,
  };
}

export function AgentWaterIntro() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let W = window.innerWidth;
    let H = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      W = Math.max(1, window.innerWidth);
      H = Math.max(1, window.innerHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    let palette = parseLiquidColor();
    const themeObserver = new MutationObserver(() => {
      palette = parseLiquidColor();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    const waveH = new Float32Array(COLS);
    const waveV = new Float32Array(COLS);
    const waveBackH = new Float32Array(COLS);
    const waveBackV = new Float32Array(COLS);
    const leftDeltas = new Float32Array(COLS);
    const rightDeltas = new Float32Array(COLS);

    const splashes: SplashDrop[] = [];
    const trickles: SideTrickle[] = [];
    const ripples: SurfaceRipple[] = [];
    const cardStates = new Map<string, CardFluidState>();

    const spawnSurfaceRipple = (
      x: number,
      strength: number,
      isTailDip: boolean,
      currentFillRatio: number,
    ) => {
      if (ripples.length >= MAX_RIPPLES) {
        ripples.shift();
      }
      const waterDepthPx = Math.max(18, H * currentFillRatio);
      const maxOffset = Math.min(26, waterDepthPx * 0.34);
      ripples.push({
        x: clamp(x, 18, W - 18),
        depthOffset: isTailDip
          ? Math.min(14, maxOffset * 0.55)
          : 7 + Math.random() * Math.max(4, maxOffset - 7),
        radius: isTailDip ? 7 : 10,
        maxRadius: isTailDip ? 108 + Math.random() * 24 : 74 + Math.random() * 24,
        speed: isTailDip ? 76 : 58,
        aspect: isTailDip ? 0.2 : 0.17,
        strength: clamp(strength, 0.32, 1.0),
        age: 0,
        maxAge: isTailDip ? 2.15 : 1.75,
        hasSecondRing: isTailDip,
      });
    };

    const injectWave = (px: number, impulse: number, radiusCols = 4, toBack = true) => {
      const col = clamp(Math.round((px / Math.max(1, W)) * (COLS - 1)), 0, COLS - 1);
      for (let i = -radiusCols; i <= radiusCols; i++) {
        const idx = col + i;
        if (idx < 0 || idx >= COLS) continue;
        const w = Math.cos((i / (radiusCols + 1)) * (Math.PI * 0.5));
        waveV[idx] += impulse * w;
        if (toBack) {
          waveBackV[idx] += impulse * w * 0.68;
        }
      }
    };

    const spawnSplash = (
      x: number,
      y: number,
      count: number,
      speedScale = 1,
      upwardBias = 1,
      fromDrip = false,
    ) => {
      if (splashes.length > 260) return;
      for (let i = 0; i < count; i++) {
        const angle = -Math.PI * (0.14 + Math.random() * 0.72);
        const speed = (130 + Math.random() * 300) * speedScale;
        splashes.push({
          x: x + (Math.random() - 0.5) * 18,
          y: y + (Math.random() - 0.5) * 6,
          vx: Math.cos(angle) * speed * (0.85 + Math.random() * 0.4),
          vy: Math.sin(angle) * speed * upwardBias - Math.random() * 80 * speedScale,
          r: fromDrip ? 2.2 + Math.random() * 2.8 : 2.6 + Math.random() * 5.2,
          alpha: 0.78 + Math.random() * 0.22,
          life: 0,
          maxLife: 0.52 + Math.random() * 0.7,
          fromDrip,
        });
      }
    };

    let cachedObstacles: Obstacle[] = [];
    let lastObstacleScan = -1;
    const scanObstacles = (nowSec: number) => {
      if (nowSec - lastObstacleScan < 0.12 && cachedObstacles.length > 0) {
        return cachedObstacles;
      }
      lastObstacleScan = nowSec;
      const list: Obstacle[] = [];
      const seen = new Set<Element>();

      const cards = document.querySelectorAll<HTMLElement>('.liquid-agent');
      cards.forEach((el, idx) => {
        if (seen.has(el)) return;
        seen.add(el);
        const r = el.getBoundingClientRect();
        if (r.width > 40 && r.height > 30 && r.bottom > 0 && r.top < H) {
          list.push({
            id: `card-${idx}-${Math.round(r.left)}-${Math.round(r.top)}`,
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
            radius: 18,
            isCard: true,
          });
        }
      });

      if (list.length === 0) {
        const fallbackCards = document.querySelectorAll<HTMLElement>(
          '[data-testid="agents-list"] .flex-1 > div, [data-testid="agents-list"] .rounded-xl',
        );
        fallbackCards.forEach((el, idx) => {
          if (seen.has(el)) return;
          const r = el.getBoundingClientRect();
          if (r.width > 180 && r.width < W * 0.72 && r.height > 90 && r.height < H * 0.65) {
            seen.add(el);
            list.push({
              id: `empty-${idx}`,
              left: r.left,
              top: r.top,
              right: r.right,
              bottom: r.bottom,
              width: r.width,
              height: r.height,
              radius: 16,
              isCard: true,
            });
          }
        });
      }

      cachedObstacles = list;
      return list;
    };

    let phase: 'rising' | 'peak_hold' | 'draining' | 'resting' = reduced ? 'resting' : 'rising';
    let fillRatio = reduced ? REST_FILL : START_FILL;
    let peakReached = reduced;
    let phaseTime = 0;
    let totalTime = 0;
    let rafId = 0;
    let lastNow = performance.now();

    const getSurfaceYAt = (px: number, baseWaterY: number) => {
      const f = clamp((px / Math.max(1, W)) * (COLS - 1), 0, COLS - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(COLS - 1, i0 + 1);
      const t = f - i0;
      const h = waveH[i0] * (1 - t) + waveH[i1] * t;
      return baseWaterY + h;
    };

    // Bridge for AgentDragonfly to query water level & generate sparse wake ripples when skimming overhead
    let lastFlyWakeTime = -1;
    let lastRippleTime = -10;
    let lastRippleX = -999;
    let lastTailDipTime = -10;
    const bridge: AgentWaterBridge = {
      fillRatio,
      phase,
      peakReached,
      getSurfaceY: (screenX: number) => getSurfaceYAt(screenX, H * (1 - fillRatio)),
      disturbFromDragonfly: (
        screenX: number,
        screenY: number,
        vx: number,
        vy: number,
        downwash = 0.6,
        tailDip = false,
      ) => {
        if (fillRatio <= 0.04) return;
        const baseWaterY = H * (1 - fillRatio);
        const surfY = getSurfaceYAt(screenX, baseWaterY);
        const speed = Math.hypot(vx, vy);
        const altitude = surfY - screenY; // positive = above water

        // 1) Crisp "蜻蜓点水" (tail-dip) contact: one poetic concentric ripple + delicate micro-droplets
        if (tailDip && totalTime - lastTailDipTime >= 0.65 && altitude < 110 && altitude > -45) {
          lastTailDipTime = totalTime;
          lastRippleTime = totalTime;
          lastRippleX = screenX;
          spawnSurfaceRipple(screenX, 0.92, true, fillRatio);
          injectWave(screenX, 8.5, 4, true);
          injectWave(screenX - 36, -4.6, 3, true);
          injectWave(screenX + 36, -4.6, 3, true);
          spawnSplash(screenX, surfY - 2, 3, 0.42, 0.9, true);
          return;
        }

        // Only disturb water when genuinely flying low within downwash range
        if (altitude > 175 || altitude < -45) return;

        const proximity = clamp(1 - Math.max(0, altitude) / 175, 0.0, 1.0);
        const effectiveWash = clamp(downwash, 0, 1) * proximity;
        if (effectiveWash < 0.06) return;

        // 2) Smooth, subtle 1D wave-crest depression from wing downwash
        const speedGain = clamp(speed / 460, 0.25, 1.25);
        const press = (1.15 + 1.85 * speedGain) * effectiveWash;
        injectWave(screenX, press, 4, true);
        injectWave(screenX - 42, -press * 0.48, 3, true);
        injectWave(screenX + 42, -press * 0.48, 3, true);

        // 3) Sparse expanding surface ripple rings ("不要太密集"):
        //    - During forward skimming: require >= 0.52s gap AND >= 115px horizontal spacing
        //    - During very low hover: gentle slow ring at most once every 1.25s
        const timeSinceRipple = totalTime - lastRippleTime;
        const distSinceRipple = Math.abs(screenX - lastRippleX);
        const canSkimRipple =
          speed > 95 &&
          effectiveWash > 0.22 &&
          timeSinceRipple >= 0.52 &&
          distSinceRipple >= 115;
        const canHoverRipple =
          speed <= 95 &&
          altitude < 85 &&
          effectiveWash > 0.28 &&
          timeSinceRipple >= 1.25;

        if (canSkimRipple || canHoverRipple) {
          lastRippleTime = totalTime;
          lastRippleX = screenX;
          const strength = clamp(0.42 + effectiveWash * 0.5, 0.4, 0.85);
          spawnSurfaceRipple(screenX, strength, false, fillRatio);
        }

        // 4) Occasional delicate skim droplets only when skimming very close to the water
        if (
          totalTime - lastFlyWakeTime > 0.28 &&
          altitude < 36 &&
          speed > 210 &&
          effectiveWash > 0.45
        ) {
          lastFlyWakeTime = totalTime;
          spawnSplash(screenX, surfY - 2, 1, 0.38 * speedGain, 0.8, true);
        }
      },
    };
    window.__agentWaterBridge = bridge;

    // Gentle pointer ripple interaction on the living water pool
    let lastMouseX = -999;
    let lastMouseY = -999;
    const onPointerMove = (e: PointerEvent) => {
      const baseWaterY = H * (1 - fillRatio);
      const surfY = getSurfaceYAt(e.clientX, baseWaterY);
      if (Math.abs(e.clientY - surfY) < 42 || e.clientY > surfY) {
        const vx = lastMouseX > -500 ? e.clientX - lastMouseX : 0;
        const vy = lastMouseY > -500 ? e.clientY - lastMouseY : 0;
        const mag = clamp(Math.hypot(vx, vy) * 0.45, 0, 16);
        if (mag > 1.8) {
          injectWave(e.clientX, mag * (vy >= 0 ? 0.85 : -0.65), 3, true);
          if (mag > 9) {
            spawnSplash(e.clientX, surfY, 2, 0.42, 0.75, true);
          }
        }
      }
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const stepWaves = (
      arrH: Float32Array,
      arrV: Float32Array,
      tension: number,
      damping: number,
      spread: number,
      maxAmp: number,
    ) => {
      for (let i = 0; i < COLS; i++) {
        const force = -tension * arrH[i] - damping * arrV[i];
        arrV[i] += force;
        arrH[i] += arrV[i];
        if (arrH[i] > maxAmp) {
          arrH[i] = maxAmp;
          arrV[i] *= 0.5;
        } else if (arrH[i] < -maxAmp) {
          arrH[i] = -maxAmp;
          arrV[i] *= 0.5;
        }
      }
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < COLS; i++) {
          if (i > 0) {
            leftDeltas[i] = spread * (arrH[i] - arrH[i - 1]);
            arrV[i - 1] += leftDeltas[i];
          }
          if (i < COLS - 1) {
            rightDeltas[i] = spread * (arrH[i] - arrH[i + 1]);
            arrV[i + 1] += rightDeltas[i];
          }
        }
        for (let i = 0; i < COLS; i++) {
          if (i > 0) arrH[i - 1] += leftDeltas[i];
          if (i < COLS - 1) arrH[i + 1] += rightDeltas[i];
        }
      }
      arrH[0] = arrH[1] * 0.94;
      arrH[COLS - 1] = arrH[COLS - 2] * 0.94;
    };

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      const dt = Math.min((now - lastNow) / 1000, 0.033);
      lastNow = now;
      totalTime += dt;
      phaseTime += dt;

      const obstacles = scanObstacles(totalTime);

      // --- 1. Advance water level: direct rise 0% -> 90% -> brief peak -> drain 90% -> 10% (living gentle slosh) ---
      if (phase === 'rising') {
        const riseSpeed = 0.44 + 0.14 * Math.sin(phaseTime * 2.6);
        fillRatio = Math.min(PEAK_FILL, fillRatio + riseSpeed * dt);

        // Organic surging swells & occasional edge splashes as water surges upward
        const surgeX = ((Math.sin(totalTime * 1.9) * 0.5 + 0.5) * 0.8 + 0.1) * W;
        injectWave(surgeX, Math.sin(totalTime * 5.2) * 3.2, 8, true);
        if (Math.random() < 0.28) {
          const rx = Math.random() * W;
          injectWave(rx, (Math.random() - 0.5) * 5.8, 5, true);
          const wy = getSurfaceYAt(rx, H * (1 - fillRatio));
          spawnSplash(rx, wy, 1, 0.65, 0.95, false);
        }

        // Splash ripples when rising water hits the underside of item cards
        const baseYNow = H * (1 - fillRatio);
        for (const obs of obstacles) {
          if (!obs.isCard) continue;
          const midX = obs.left + obs.width * 0.5;
          const sy = getSurfaceYAt(midX, baseYNow);
          if (Math.abs(sy - obs.bottom) < 12 && Math.random() < 0.45) {
            injectWave(obs.left, 4.2, 4, true);
            injectWave(obs.right, 4.2, 4, true);
            spawnSplash(obs.left, sy, 1, 0.6, 0.9, false);
            spawnSplash(obs.right, sy, 1, 0.6, 0.9, false);
          }
        }

        if (fillRatio >= PEAK_FILL) {
          phase = 'peak_hold';
          peakReached = true;
          phaseTime = 0;
        }
      } else if (phase === 'peak_hold') {
        // Hold briefly at 90% as the dragonfly swoops in from top-left over the full water
        const swayX = (0.5 + 0.35 * Math.sin(totalTime * 2.1)) * W;
        injectWave(swayX, Math.sin(totalTime * 4.0) * 1.8, 8, true);
        if (phaseTime >= 0.75) {
          phase = 'draining';
          phaseTime = 0;
        }
      } else if (phase === 'draining') {
        const remaining = fillRatio - REST_FILL;
        const drainRate = clamp(0.16 + remaining * 0.38, 0.14, 0.42);
        fillRatio = Math.max(REST_FILL, fillRatio - drainRate * dt);

        if (Math.random() < 0.18) {
          injectWave(Math.random() * W, (Math.random() - 0.5) * 2.8, 7, true);
        }

        if (fillRatio <= REST_FILL + 0.001) {
          fillRatio = REST_FILL;
          phase = 'resting';
          phaseTime = 0;
        }
      } else {
        // Resting 10% pool: NEVER flat — continuously softly sloshing with living multi-frequency swells
        if (!reduced) {
          const p1 = (0.5 + 0.42 * Math.sin(totalTime * 0.68)) * W;
          const p2 = (0.5 + 0.4 * Math.cos(totalTime * 0.47 + 1.4)) * W;
          injectWave(p1, Math.sin(totalTime * 1.85) * 0.48, 9, true);
          injectWave(p2, Math.cos(totalTime * 1.42) * 0.42, 8, true);
        }
      }

      // Sync bridge values for AgentDragonfly
      bridge.fillRatio = fillRatio;
      bridge.phase = phase;
      bridge.peakReached = peakReached;

      const baseWaterY = H * (1 - fillRatio);

      // --- 2. Draining emergence physics for every item card ---
      for (const obs of obstacles) {
        if (!obs.isCard) continue;
        let cs = cardStates.get(obs.id);
        if (!cs) {
          cs = {
            wasSubmergedTop: false,
            wasSubmergedBottom: false,
            topFilm: 0,
            meniscus: 0,
            pendantDrops: [],
            trickleCooldown: 0,
          };
          cardStates.set(obs.id, cs);
        }

        const midX = obs.left + obs.width * 0.5;
        const surfY = getSurfaceYAt(midX, baseWaterY);

        if (surfY < obs.top + 6) cs.wasSubmergedTop = true;
        if (surfY < obs.bottom - 10) cs.wasSubmergedBottom = true;

        // Card top breaks through receding surface
        if (phase === 'draining' && cs.wasSubmergedTop && surfY >= obs.top - 4) {
          if (cs.topFilm === 0 && cs.meniscus === 0) {
            cs.topFilm = 1.0;
            cs.meniscus = 1.0;
            injectWave(obs.left - 8, 9.5, 4, true);
            injectWave(obs.right + 8, 9.5, 4, true);
            injectWave(midX, -7.5, 5, false);
          }
        }

        // Water recedes past card bottom -> surface-tension pendant drops swell & detach
        if (
          phase === 'draining' &&
          cs.wasSubmergedBottom &&
          surfY > obs.bottom + 4 &&
          cs.pendantDrops.length === 0
        ) {
          const dropCount = 4 + Math.floor(Math.random() * 3);
          for (let d = 0; d < dropCount; d++) {
            const ratio = (d + 0.5 + (Math.random() - 0.5) * 0.45) / dropCount;
            cs.pendantDrops.push({
              ratio: clamp(ratio, 0.08, 0.92),
              growth: 0.15 + Math.random() * 0.3,
              growSpeed: 0.55 + Math.random() * 0.65,
              maxR: 4.0 + Math.random() * 3.4,
              detached: false,
            });
          }
          injectWave(midX, 6.5, 5, true);
        }

        if (cs.topFilm > 0.01) {
          cs.topFilm = Math.max(0, cs.topFilm - dt * 0.56);
          cs.meniscus = Math.max(0, cs.meniscus - dt * 1.7);
          cs.trickleCooldown -= dt;
          if (cs.trickleCooldown <= 0 && trickles.length < 48) {
            cs.trickleCooldown = 0.075 + Math.random() * 0.08;
            const onLeft = Math.random() > 0.5;
            trickles.push({
              x: onLeft ? obs.left + 2 : obs.right - 2,
              y: obs.top + 8,
              vy: 90 + Math.random() * 110,
              length: 14 + Math.random() * 22 * cs.topFilm,
              width: 3.5 + Math.random() * 3.2 * cs.topFilm,
              maxBottom: obs.bottom,
              alpha: 0.84 * cs.topFilm,
            });
          }
        }

        for (const pd of cs.pendantDrops) {
          if (pd.detached) continue;
          pd.growth += pd.growSpeed * dt;
          if (pd.growth >= 1.0) {
            pd.detached = true;
            const dx = obs.left + obs.width * pd.ratio;
            splashes.push({
              x: dx,
              y: obs.bottom + pd.maxR * 1.2,
              vx: (Math.random() - 0.5) * 18,
              vy: 35,
              r: pd.maxR,
              alpha: 0.94,
              life: 0,
              maxLife: 1.8,
              fromDrip: true,
            });
          }
        }
      }

      // --- 3. Update side-wall runoff trickles ---
      for (let i = trickles.length - 1; i >= 0; i--) {
        const tr = trickles[i];
        tr.vy += 420 * dt;
        tr.y += tr.vy * dt;
        const surfY = getSurfaceYAt(tr.x, baseWaterY);
        if (tr.y >= surfY) {
          injectWave(tr.x, 3.0, 2, false);
          trickles.splice(i, 1);
          continue;
        }
        if (tr.y >= tr.maxBottom) {
          splashes.push({
            x: tr.x,
            y: tr.maxBottom,
            vx: (Math.random() - 0.5) * 28,
            vy: tr.vy * 0.45,
            r: clamp(tr.width * 0.72, 2.4, 5.2),
            alpha: 0.9,
            life: 0,
            maxLife: 1.5,
            fromDrip: true,
          });
          trickles.splice(i, 1);
        }
      }

      // --- 4. Update airborne splash & drip particles ---
      for (let i = splashes.length - 1; i >= 0; i--) {
        const sp = splashes[i];
        sp.life += dt;
        sp.vy += GRAVITY * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;

        if (sp.x < sp.r) {
          sp.x = sp.r;
          sp.vx = Math.abs(sp.vx) * 0.55;
        } else if (sp.x > W - sp.r) {
          sp.x = W - sp.r;
          sp.vx = -Math.abs(sp.vx) * 0.55;
        }

        if (!sp.fromDrip && sp.vy > 0) {
          for (const obs of obstacles) {
            if (
              sp.x >= obs.left &&
              sp.x <= obs.right &&
              sp.y >= obs.top - sp.r &&
              sp.y <= obs.top + 18
            ) {
              sp.y = obs.top - sp.r;
              sp.vy = -sp.vy * 0.34;
              sp.vx += (sp.x < obs.left + obs.width * 0.5 ? -1 : 1) * (45 + Math.random() * 65);
              break;
            }
          }
        }

        const surfY = getSurfaceYAt(sp.x, baseWaterY);
        if (sp.y >= surfY) {
          injectWave(sp.x, clamp(sp.r * 1.4, 2.4, 10), 2, false);
          if (sp.fromDrip && sp.vy > 220) {
            spawnSplash(sp.x, surfY - 2, 2, 0.38, 0.85, false);
          }
          splashes.splice(i, 1);
          continue;
        }

        if (sp.life >= sp.maxLife || sp.y > H + 40) {
          splashes.splice(i, 1);
        }
      }

      // --- 4b. Advance expanding surface ripples ---
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rip = ripples[i];
        rip.age += dt;
        // Capillary-gravity wave expansion: crisp initial spread that gently decelerates
        const decel = Math.exp(-rip.age * 1.1);
        rip.radius = Math.min(rip.maxRadius, rip.radius + rip.speed * decel * dt);
        if (rip.age >= rip.maxAge) {
          ripples.splice(i, 1);
        }
      }

      // --- 5. Step shallow-water wave equations ---
      const maxWaveAmp =
        phase === 'rising' ? 38 : phase === 'draining' ? 32 : phase === 'peak_hold' ? 36 : 16;
      // Lower damping in resting state so the 10% pool stays continuously softly sloshing
      const damp = phase === 'resting' ? 0.015 : 0.028;
      stepWaves(waveH, waveV, 0.036, damp, 0.24, maxWaveAmp);
      stepWaves(waveBackH, waveBackV, 0.028, damp * 0.9, 0.22, maxWaveAmp * 0.9);

      // ==================== RENDER ====================
      ctx.clearRect(0, 0, W, H);
      const [r, g, b] = palette.rgb;
      const [hr, hg, hb] = palette.highlight;
      const [sr, sg, sb] = palette.shade;

      // Ambient gentle sine swell added on top in resting phase so the 10% surface visibly breathes
      const restSwell = (i: number, isBack: boolean) => {
        if (reduced) return 0;
        const u = i / (COLS - 1);
        const amp = phase === 'resting' ? 5.2 : 2.2;
        if (isBack) {
          return (
            Math.sin(u * Math.PI * 3.2 - totalTime * 1.45) * amp * 0.85 +
            Math.cos(u * Math.PI * 5.6 + totalTime * 1.05) * amp * 0.45
          );
        }
        return (
          Math.sin(u * Math.PI * 2.8 + totalTime * 1.75) * amp +
          Math.cos(u * Math.PI * 5.2 - totalTime * 1.25) * amp * 0.5
        );
      };

      if (fillRatio > 0.004) {
        // A) Back-layer parallax wave
        ctx.beginPath();
        ctx.moveTo(0, H);
        for (let i = 0; i < COLS; i++) {
          const x = (i / (COLS - 1)) * W;
          const y = baseWaterY - 6 + waveBackH[i] + restSwell(i, true);
          if (i === 0) ctx.lineTo(x, y);
          else {
            const px = ((i - 1) / (COLS - 1)) * W;
            const py = baseWaterY - 6 + waveBackH[i - 1] + restSwell(i - 1, true);
            ctx.quadraticCurveTo(px, py, (px + x) * 0.5, (py + y) * 0.5);
          }
        }
        ctx.lineTo(W, H);
        ctx.closePath();
        ctx.fillStyle = `rgba(${sr},${sg},${sb},${palette.isDark ? 0.36 : 0.42})`;
        ctx.fill();

        // B) Main liquid body
        ctx.beginPath();
        ctx.moveTo(0, H);
        for (let i = 0; i < COLS; i++) {
          const x = (i / (COLS - 1)) * W;
          const y = baseWaterY + waveH[i] + restSwell(i, false);
          if (i === 0) ctx.lineTo(x, y);
          else {
            const px = ((i - 1) / (COLS - 1)) * W;
            const py = baseWaterY + waveH[i - 1] + restSwell(i - 1, false);
            ctx.quadraticCurveTo(px, py, (px + x) * 0.5, (py + y) * 0.5);
          }
        }
        ctx.lineTo(W, H);
        ctx.closePath();

        const topAlpha = palette.isDark ? 0.86 : 0.88;
        const botAlpha = palette.isDark ? 0.94 : 0.95;
        const bodyGrad = ctx.createLinearGradient(0, Math.max(0, baseWaterY - 30), 0, H);
        bodyGrad.addColorStop(0, `rgba(${hr},${hg},${hb},${topAlpha})`);
        bodyGrad.addColorStop(0.14, `rgba(${r},${g},${b},${topAlpha + 0.04})`);
        bodyGrad.addColorStop(1, `rgba(${sr},${sg},${sb},${botAlpha})`);
        ctx.fillStyle = bodyGrad;
        ctx.fill();

        // B2) Expanding perspective water ripples clipped cleanly onto the water surface
        if (ripples.length > 0) {
          ctx.save();
          ctx.clip();
          for (const rip of ripples) {
            const p = clamp(rip.age / rip.maxAge, 0, 1);
            const fadeIn = clamp(rip.age / 0.14, 0, 1);
            const fadeOut = Math.pow(1 - p, 1.55);
            const alpha = fadeIn * fadeOut * rip.strength;
            if (alpha < 0.015) continue;

            const surfY = getSurfaceYAt(rip.x, baseWaterY);
            const ry = clamp(surfY + rip.depthOffset, baseWaterY + 3, H - 4);
            const rx = rip.radius;
            const rVert = Math.max(2.2, rx * rip.aspect);
            const lw = 1.75 * (1 - p * 0.45);

            // Subtle shadowed trough ring just below the bright crest for 3D liquid depth
            ctx.beginPath();
            ctx.ellipse(rip.x, ry + 1.4, rx, rVert, 0, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(${sr},${sg},${sb},${(alpha * (palette.isDark ? 0.34 : 0.46)).toFixed(3)})`;
            ctx.lineWidth = lw + 0.5;
            ctx.stroke();

            // Crisp luminous highlight crest ring
            ctx.beginPath();
            ctx.ellipse(rip.x, ry, rx, rVert, 0, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(${hr},${hg},${hb},${(alpha * (palette.isDark ? 0.78 : 0.85)).toFixed(3)})`;
            ctx.lineWidth = lw;
            ctx.stroke();

            // Single delicate concentric echo ring for tail-dip ("蜻蜓点水") events
            if (rip.hasSecondRing && rip.age > 0.18) {
              const rx2 = rx * 0.56;
              const rVert2 = Math.max(1.6, rx2 * rip.aspect);
              const alpha2 = alpha * 0.55 * clamp((rip.age - 0.18) / 0.16, 0, 1);
              ctx.beginPath();
              ctx.ellipse(rip.x, ry + 0.6, rx2, rVert2, 0, 0, Math.PI * 2);
              ctx.strokeStyle = `rgba(${hr},${hg},${hb},${(alpha2 * 0.8).toFixed(3)})`;
              ctx.lineWidth = Math.max(0.8, lw * 0.72);
              ctx.stroke();
            }
          }
          ctx.restore();
        }

        // C) Glossy meniscus highlight along wave crest
        ctx.beginPath();
        for (let i = 0; i < COLS; i++) {
          const x = (i / (COLS - 1)) * W;
          const y = baseWaterY + waveH[i] + restSwell(i, false);
          if (i === 0) ctx.moveTo(x, y);
          else {
            const px = ((i - 1) / (COLS - 1)) * W;
            const py = baseWaterY + waveH[i - 1] + restSwell(i - 1, false);
            ctx.quadraticCurveTo(px, py, (px + x) * 0.5, (py + y) * 0.5);
          }
        }
        ctx.strokeStyle = `rgba(${hr},${hg},${hb},0.92)`;
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }

      // D) Emerged card top liquid films & bottom pendant drops
      for (const obs of obstacles) {
        if (!obs.isCard) continue;
        const cs = cardStates.get(obs.id);
        if (!cs) continue;

        if (cs.topFilm > 0.02) {
          const filmH = 13 * cs.topFilm;
          ctx.fillStyle = `rgba(${r},${g},${b},${0.92 * cs.topFilm})`;
          ctx.beginPath();
          ctx.moveTo(obs.left + 8, obs.top + 2);
          ctx.quadraticCurveTo(
            obs.left + obs.width * 0.5,
            obs.top - filmH,
            obs.right - 8,
            obs.top + 2,
          );
          ctx.quadraticCurveTo(
            obs.right + 5,
            obs.top + 7,
            obs.right - 1,
            obs.top + 20 * cs.topFilm,
          );
          ctx.lineTo(obs.left + 1, obs.top + 20 * cs.topFilm);
          ctx.quadraticCurveTo(obs.left - 5, obs.top + 7, obs.left + 8, obs.top + 2);
          ctx.closePath();
          ctx.fill();
        }

        for (const pd of cs.pendantDrops) {
          if (pd.detached) continue;
          const dx = obs.left + obs.width * pd.ratio;
          const curR = pd.maxR * (0.35 + 0.65 * pd.growth);
          const neckLen = curR * (1.1 + 1.5 * pd.growth * pd.growth);
          ctx.fillStyle = `rgba(${r},${g},${b},0.94)`;
          ctx.beginPath();
          ctx.moveTo(dx - curR * 1.15, obs.bottom - 1);
          ctx.quadraticCurveTo(
            dx - curR * 0.35,
            obs.bottom + neckLen * 0.45,
            dx - curR,
            obs.bottom + neckLen,
          );
          ctx.arc(dx, obs.bottom + neckLen, curR, Math.PI, 0, true);
          ctx.quadraticCurveTo(
            dx + curR * 0.35,
            obs.bottom + neckLen * 0.45,
            dx + curR * 1.15,
            obs.bottom - 1,
          );
          ctx.closePath();
          ctx.fill();
        }
      }

      // E) Side-wall runoff trickles
      for (const tr of trickles) {
        ctx.fillStyle = `rgba(${r},${g},${b},${tr.alpha})`;
        ctx.beginPath();
        ctx.ellipse(tr.x, tr.y, tr.width * 0.55, tr.length * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // F) Airborne splashes & drips
      for (const sp of splashes) {
        const fade = clamp(1 - sp.life / sp.maxLife, 0, 1);
        const speed = Math.hypot(sp.vx, sp.vy);
        const stretch = clamp(1 + speed / 520, 1, 2.35);
        const angle = Math.atan2(sp.vy, sp.vx);

        ctx.save();
        ctx.translate(sp.x, sp.y);
        ctx.rotate(angle);
        ctx.fillStyle = `rgba(${hr},${hg},${hb},${sp.alpha * fade})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, sp.r * stretch, sp.r * (1 / Math.sqrt(stretch)), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      themeObserver.disconnect();
      if (window.__agentWaterBridge === bridge) {
        delete window.__agentWaterBridge;
      }
    };
  }, []);

  return (
    <div className="agent-water-intro" aria-hidden="true">
      <canvas className="agent-water-intro__canvas" ref={canvasRef} />
    </div>
  );
}
