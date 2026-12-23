import { useEffect, useMemo, useRef } from 'react';
import {
  ChatMascotAvatar,
  MASCOT_CHARACTERS,
  MascotCharacter,
} from './chat-mascot-avatar';
import './chat-mascot-transition.css';

interface ChatMascotTransitionProps {
  /** Seed changes when navigating into a specific chat so every entry gets a fresh random arrangement */
  entryKey: string;
  onComplete: () => void;
}

interface MascotNodeSpec {
  id: number;
  character: MascotCharacter;
  /** Center X/Y in viewport px */
  x: number;
  y: number;
  /** Mascot size in px */
  size: number;
  /** Radial distance from viewport center (px) */
  dist: number;
  /** Normalized radial distance 0..1 */
  distNorm: number;
  /** Pop-in start time (seconds) */
  popDelay: number;
  /** Playful resting tilt angle (deg) */
  tilt: number;
  /** True for the single large hero mascot at exact screen center */
  isCenterHero: boolean;
}

interface DissolveParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  spin: number;
  angle: number;
  kind: 'dot' | 'spark' | 'pill';
}

/** Signature glossy 3D clay palettes for each of the 11 mascots */
const MASCOT_PALETTES: Record<MascotCharacter, readonly string[]> = {
  navigator: ['#FF6B78', '#FF4D62', '#FFB3BA', '#FFFFFF'],
  chatting: ['#5CA8FF', '#3B82F6', '#93C5FD', '#FFFFFF'],
  ideation: ['#FDE047', '#F59E0B', '#FEF08A', '#FFFFFF'],
  listening: ['#34D399', '#14B8A6', '#5EEAD4', '#FFFFFF'],
  thinking: ['#A78BFA', '#8B5CF6', '#DDD6FE', '#FFFFFF'],
  assistant: ['#FB923C', '#F97316', '#FED7AA', '#FFFFFF'],
  'ai-magic': ['#F472B6', '#EC4899', '#FBCFE8', '#FFFFFF'],
  exploring: ['#4ADE80', '#22C55E', '#BBF7D0', '#FFFFFF'],
  ghost: ['#E2E8F0', '#CBD5E1', '#F8FAFC', '#FFFFFF'],
  cat: ['#FB7185', '#F97316', '#FECDD3', '#FFFFFF'],
  circle: ['#F5F0E6', '#E5DCCB', '#FFFBEB', '#FFFFFF'],
};

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Juicy damped-spring elastic bounce curve (0 -> ~1.34 overshoot -> 0.90 -> 1.04 -> 1.00)
 * Gives every mascot an unmistakable dynamic rubbery clay pop!
 */
function evalElasticBounce(t: number, overshoot = 1.0): number {
  const x = clamp01(t);
  if (x === 0) return 0;
  if (x === 1) return 1;
  const decay = Math.exp(-6.2 * x);
  const osc = Math.cos(x * Math.PI * 3.15);
  return 1 - decay * osc * (1 + 0.34 * overshoot * Math.sin(x * Math.PI));
}

function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Full-screen entrance transition when entering a specific Chat conversation (`/chat/:id`):
 * 1) A random 3D clay mascot pops into the center with a dynamic elastic squash-and-stretch bounce
 * 2) Random mascots radially burst & bounce outward in dense hex rings to fill the entire viewport
 * 3) While outer rings finish filling, the center simultaneously begins dissolving outward into
 *    colorful mascot-matched particles, unveiling the real chat workspace from the center out!
 */
export function ChatMascotTransition({
  entryKey,
  onComplete,
}: ChatMascotTransitionProps) {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const nodeRefs = useRef<(HTMLDivElement | null)[]>([]);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  // Measure viewport once at mount and build dense hex-packed radial mascot field
  const { nodes, maxDist, winW, winH } = useMemo(() => {
    const w = typeof window !== 'undefined' ? Math.max(window.innerWidth, 360) : 1440;
    const h = typeof window !== 'undefined' ? Math.max(window.innerHeight, 360) : 900;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.hypot(cx, cy) + 84;

    const rng = makeRng(hashStr(`${entryKey}-${Date.now() % 99991}`));

    // Adaptive hex cell spacing so ~65-95 chunky 3D clay mascots richly blanket the viewport
    const stepX = Math.max(114, Math.min(148, Math.round(w / 10.5)));
    const stepY = Math.round(stepX * 0.86);
    const baseSize = Math.round(stepX * 0.96);

    const list: MascotNodeSpec[] = [];
    let idCounter = 0;

    // 1) Center Hero Mascot (appears FIRST at t = 0 with extra juicy bounce!)
    const heroChar =
      MASCOT_CHARACTERS[Math.floor(rng() * MASCOT_CHARACTERS.length)];
    list.push({
      id: idCounter++,
      character: heroChar,
      x: cx,
      y: cy,
      size: Math.round(baseSize * 1.24),
      dist: 0,
      distNorm: 0,
      popDelay: 0.0,
      tilt: (rng() - 0.5) * 14,
      isCenterHero: true,
    });

    // 2) Dense hex-packed surrounding mascots filling the entire screen from center to corners
    const colsHalf = Math.ceil(cx / stepX) + 1;
    const rowsHalf = Math.ceil(cy / stepY) + 1;

    for (let row = -rowsHalf; row <= rowsHalf; row += 1) {
      const rowShift = row % 2 !== 0 ? stepX * 0.5 : 0;
      for (let col = -colsHalf; col <= colsHalf; col += 1) {
        const jx = (rng() - 0.5) * stepX * 0.24;
        const jy = (rng() - 0.5) * stepY * 0.24;
        const x = cx + col * stepX + rowShift + jx;
        const y = cy + row * stepY + jy;

        // Skip center slot occupied by the hero mascot
        const d = Math.hypot(x - cx, y - cy);
        if (d < stepX * 0.62) continue;
        // Skip points far outside viewport
        if (
          x < -baseSize * 0.6 ||
          x > w + baseSize * 0.6 ||
          y < -baseSize * 0.6 ||
          y > h + baseSize * 0.6
        ) {
          continue;
        }

        const distNorm = clamp01(d / maxR);
        const char =
          MASCOT_CHARACTERS[Math.floor(rng() * MASCOT_CHARACTERS.length)];
        list.push({
          id: idCounter++,
          character: char,
          x,
          y,
          size: Math.round(baseSize * (0.88 + rng() * 0.24)),
          dist: d,
          distNorm,
          // Radial outward ripple starting right after center hero pops!
          popDelay: 0.14 + Math.pow(distNorm, 0.92) * 0.48 + (rng() - 0.5) * 0.045,
          tilt: (rng() - 0.5) * 24,
          isCenterHero: false,
        });
      }
    }

    return { nodes: list, maxDist: maxR, winW: w, winH: h };
  }, [entryKey]);

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      onCompleteRef.current();
      return;
    }

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas) {
      canvas.width = Math.round(winW * dpr);
      canvas.height = Math.round(winH * dpr);
    }

    const cx = winW * 0.5;
    const cy = winH * 0.5;

    // Timeline (seconds):
    // 0.00 - 0.34: Center hero pops with juicy elastic bounce
    // 0.14 - 0.78: Surrounding random mascots ripple outward & bounce to fill the entire screen
    // 0.50 - 1.38: While outer edges finish filling, center begins dissolving outward into particles!
    // 1.38 - 1.72: Remaining outer particles drift & fade cleanly -> unmount!
    const DISSOLVE_START = 0.5;
    const DISSOLVE_DURATION = 0.88;
    const TOTAL_DURATION = 1.72;

    const dissolvedAt = new Float32Array(nodes.length).fill(-1);
    const particles: DissolveParticle[] = [];
    const rng = makeRng(hashStr(`particles-${entryKey}`));

    const spawnParticlesForNode = (node: MascotNodeSpec) => {
      const palette = MASCOT_PALETTES[node.character];
      const count = node.isCenterHero ? 26 : 13;
      const baseAngle = Math.atan2(node.y - cy, node.x - cx);

      for (let i = 0; i < count; i += 1) {
        const spreadAngle = node.isCenterHero
          ? rng() * Math.PI * 2
          : baseAngle + (rng() - 0.5) * 2.1;
        const speed = (node.isCenterHero ? 150 : 95) + rng() * 190;
        const offsetR = rng() * node.size * 0.36;
        const offsetA = rng() * Math.PI * 2;
        const roll = rng();
        particles.push({
          x: node.x + Math.cos(offsetA) * offsetR,
          y: node.y + Math.sin(offsetA) * offsetR,
          vx: Math.cos(spreadAngle) * speed,
          vy: Math.sin(spreadAngle) * speed - 30 - rng() * 55,
          size: 3.4 + rng() * 5.8,
          color: palette[Math.floor(rng() * palette.length)],
          life: 0,
          maxLife: 0.44 + rng() * 0.34,
          spin: (rng() - 0.5) * 11,
          angle: rng() * Math.PI * 2,
          kind: roll < 0.62 ? 'dot' : roll < 0.86 ? 'pill' : 'spark',
        });
      }
    };

    let finished = false;
    const startMs = performance.now();
    let prevMs = startMs;
    let rafId = 0;

    const animate = (nowMs: number) => {
      if (finished) return;
      const elapsed = (nowMs - startMs) / 1000;
      const dt = Math.min(0.04, (nowMs - prevMs) / 1000);
      prevMs = nowMs;

      if (elapsed >= TOTAL_DURATION) {
        finished = true;
        onCompleteRef.current();
        return;
      }

      // Expanding center-outward dissolve wavefront radius
      const dissolveU = clamp01((elapsed - DISSOLVE_START) / DISSOLVE_DURATION);
      const dissolveEase =
        dissolveU * dissolveU * (3 - 2 * dissolveU) * 0.35 +
        (1 - Math.pow(1 - dissolveU, 2.2)) * 0.65;
      const dissolveRadius = dissolveEase * maxDist * 1.12;

      // Update backdrop radial dissolve mask (reveals real chat page from center outward!)
      const backdrop = backdropRef.current;
      if (backdrop) {
        if (elapsed < DISSOLVE_START) {
          backdrop.style.maskImage = 'none';
          backdrop.style.webkitMaskImage = 'none';
          backdrop.style.opacity = '0.96';
        } else {
          const innerR = Math.max(0, dissolveRadius - 95);
          const outerR = dissolveRadius + 65;
          const maskStr = `radial-gradient(circle at 50% 50%, transparent ${innerR.toFixed(1)}px, rgba(0,0,0,0.45) ${dissolveRadius.toFixed(1)}px, #000 ${outerR.toFixed(1)}px)`;
          backdrop.style.maskImage = maskStr;
          backdrop.style.webkitMaskImage = maskStr;
          const tailFade =
            dissolveU > 0.78 ? 1 - clamp01((dissolveU - 0.78) / 0.22) : 1;
          backdrop.style.opacity = `${(0.96 * tailFade).toFixed(3)}`;
        }
      }

      // Update each mascot node: elastic bounce pop-in -> hold -> particle dissolve when wavefront hits!
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        const el = nodeRefs.current[i];
        if (!el) continue;

        if (elapsed < node.popDelay) {
          el.style.opacity = '0';
          continue;
        }

        // Trigger particle dissolve the instant the center-outward wavefront crosses this mascot
        if (
          elapsed >= DISSOLVE_START &&
          dissolvedAt[i] < 0 &&
          node.dist <= dissolveRadius
        ) {
          dissolvedAt[i] = elapsed;
          spawnParticlesForNode(node);
        }

        const popAge = elapsed - node.popDelay;
        const popDur = node.isCenterHero ? 0.44 : 0.36;
        const popP = clamp01(popAge / popDur);
        const bounce = evalElasticBounce(popP, node.isCenterHero ? 1.25 : 0.95);

        // Dynamic squash-and-stretch during the first bounce impulse
        const squash =
          popP < 0.65
            ? Math.sin(popP * Math.PI * 3) * (1 - popP) * (node.isCenterHero ? 0.22 : 0.14)
            : 0;
        let sx = Math.max(0.01, bounce * (1 + squash));
        let sy = Math.max(0.01, bounce * (1 - squash * 0.85));
        let opacity = clamp01(popP * 4.5);
        let rot = node.tilt * bounce;
        let blur = 0;

        // Rapid particle-dissolve evaporation once crossed by the wavefront
        if (dissolvedAt[i] >= 0) {
          const dAge = elapsed - dissolvedAt[i];
          const dP = clamp01(dAge / 0.16);
          const shrink = 1 - dP * 0.42;
          sx *= shrink;
          sy *= shrink;
          opacity *= 1 - dP * dP;
          blur = dP * 4.5;
          rot += dP * (i % 2 === 0 ? 14 : -14);
        }

        el.style.opacity = `${opacity.toFixed(3)}`;
        el.style.filter = blur > 0.15 ? `blur(${blur.toFixed(1)}px)` : 'none';
        el.style.transform = `translate3d(${(node.x - node.size / 2).toFixed(1)}px, ${(node.y - node.size / 2).toFixed(1)}px, 0px) rotate(${rot.toFixed(1)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`;
      }

      // Render & step dissolving clay particles on high-DPI canvas
      if (ctx && canvas) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, winW, winH);

        for (let i = particles.length - 1; i >= 0; i -= 1) {
          const p = particles[i];
          p.life += dt;
          if (p.life >= p.maxLife) {
            particles.splice(i, 1);
            continue;
          }

          const drag = Math.exp(-3.1 * dt);
          p.vx *= drag;
          p.vy = p.vy * drag - 26 * dt; // subtle buoyant lift
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.angle += p.spin * dt;

          const t = p.life / p.maxLife;
          const alpha = (1 - t) * (1 - t * 0.55);
          const scale = 1 - t * 0.68;
          const sz = Math.max(0.8, p.size * scale);

          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.angle);
          ctx.fillStyle = p.color;

          if (p.kind === 'dot') {
            ctx.beginPath();
            ctx.arc(0, 0, sz, 0, Math.PI * 2);
            ctx.fill();
            // Tiny glossy highlight specular dot
            ctx.fillStyle = 'rgba(255,255,255,0.65)';
            ctx.beginPath();
            ctx.arc(-sz * 0.28, -sz * 0.28, sz * 0.3, 0, Math.PI * 2);
            ctx.fill();
          } else if (p.kind === 'pill') {
            ctx.beginPath();
            ctx.roundRect(-sz * 1.15, -sz * 0.5, sz * 2.3, sz, sz * 0.5);
            ctx.fill();
          } else {
            // 4-point clay sparkle
            ctx.beginPath();
            const rOut = sz * 1.35;
            const rIn = sz * 0.42;
            for (let k = 0; k < 8; k += 1) {
              const r = k % 2 === 0 ? rOut : rIn;
              const a = (k * Math.PI) / 4;
              if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
              else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
            }
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [entryKey, maxDist, nodes, winH, winW]);

  return (
    <div
      className="chat-mascot-tx-root"
      aria-hidden="true"
      data-testid="chat-mascot-transition"
    >
      <div ref={backdropRef} className="chat-mascot-tx-backdrop" />

      <div className="chat-mascot-tx-grid">
        {nodes.map((node, idx) => (
          <div
            key={node.id}
            ref={(el) => {
              nodeRefs.current[idx] = el;
            }}
            className="chat-mascot-tx-node"
            style={{
              width: node.size,
              height: node.size,
              zIndex: node.isCenterHero ? 30 : 10,
            }}
          >
            <ChatMascotAvatar
              character={node.character}
              size={node.size}
              animateEyes={false}
            />
          </div>
        ))}
      </div>

      <canvas ref={canvasRef} className="chat-mascot-tx-canvas" />
    </div>
  );
}
