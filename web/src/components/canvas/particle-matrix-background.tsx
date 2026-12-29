import { useIsDarkTheme } from '@/components/theme-provider';
import { useStore } from '@xyflow/react';
import { useEffect, useRef } from 'react';

const BASE_GAP = 24;
const REPEL_RADIUS = 126;
const REPEL_RADIUS_SQ = REPEL_RADIUS * REPEL_RADIUS;
const MAX_DISPLACEMENT = 13;
const SPRING_LERP = 0.16;
const TWO_PI = Math.PI * 2;

const packGridKey = (colIdx: number, rowIdx: number) =>
  (colIdx + 32768) * 65536 + (rowIdx + 32768);

/**
 * 粒子矩阵交互背景（Hover 微散开 + 弹簧回弹）：
 * - 跟随 ReactFlow 视口平移与缩放自动对齐点阵密度；
 * - 鼠标悬停时周围半径内的粒子柔和向外微散开，并染上智流青蓝微光；
 * - 鼠标移开后平滑回弹归位，静止时自动停止动画帧以节省 CPU；
 * - 内部采用背景渐变缓存、整数坐标键、单次批处理静止点与缓存包围盒，高刷新率下 CPU < 1ms。
 */
export function ParticleMatrixBackground() {
  const isDark = useIsDarkTheme();
  const transform = useStore((s) => s.transform);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scheduleDrawRef = useRef<(() => void) | null>(null);
  const transformRef = useRef(transform);
  const isDarkRef = useRef(isDark);

  transformRef.current = transform;
  isDarkRef.current = isDark;

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let cachedRect = host.getBoundingClientRect();
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let rafId = 0;

    // 缓存背景径向渐变，避免每帧重复创建
    let cachedBgGrad: CanvasGradient | null = null;
    let cachedGradDark: boolean | null = null;
    let cachedGradW = 0;
    let cachedGradH = 0;

    const getBgGradient = (dark: boolean) => {
      if (
        cachedBgGrad &&
        cachedGradDark === dark &&
        cachedGradW === width &&
        cachedGradH === height
      ) {
        return cachedBgGrad;
      }
      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.08,
        10,
        width * 0.5,
        height * 0.45,
        Math.max(width, height) * 0.78,
      );
      if (dark) {
        grad.addColorStop(0, 'rgba(45, 212, 191, 0.055)');
        grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.0)');
        grad.addColorStop(1, 'rgba(9, 11, 15, 0.16)');
      } else {
        grad.addColorStop(0, 'rgba(0, 169, 157, 0.05)');
        grad.addColorStop(0.6, 'rgba(248, 250, 252, 0)');
        grad.addColorStop(1, 'rgba(148, 163, 184, 0.05)');
      }
      cachedBgGrad = grad;
      cachedGradDark = dark;
      cachedGradW = width;
      cachedGradH = height;
      return grad;
    };

    const pointer = { x: -9999, y: -9999, active: false };
    const particleState = new Map<
      number,
      { dx: number; dy: number; glow: number }
    >();
    const seenKeys = new Set<number>();
    const activeDots: Array<{ px: number; py: number; g: number }> = [];

    const resize = () => {
      cachedRect = host.getBoundingClientRect();
      width = Math.max(1, Math.floor(cachedRect.width));
      height = Math.max(1, Math.floor(cachedRect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      scheduleDraw();
    };

    const refreshRect = () => {
      cachedRect = host.getBoundingClientRect();
    };

    const draw = () => {
      rafId = 0;
      if (width <= 0 || height <= 0 || document.hidden) return;

      const [tx, ty, zoom] = transformRef.current;
      const dark = isDarkRef.current;

      let gap = BASE_GAP * zoom;
      while (gap < 18) gap *= 2;
      while (gap > 36) gap /= 2;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      ctx.fillStyle = getBgGradient(dark);
      ctx.fillRect(0, 0, width, height);

      const offsetX = ((tx % gap) + gap) % gap;
      const offsetY = ((ty % gap) + gap) % gap;

      const baseR = dark ? 148 : 100;
      const baseG = dark ? 163 : 116;
      const baseB = dark ? 184 : 139;
      const baseA = dark ? 0.22 : 0.28;

      const glowR = dark ? 45 : 0;
      const glowG = dark ? 212 : 169;
      const glowB = dark ? 191 : 157;
      const glowA = dark ? 0.92 : 0.85;

      let needsMoreFrames = false;
      seenKeys.clear();
      activeDots.length = 0;

      // 批处理所有静止普通粒子为单次 beginPath + fill（从 ~3600 次绘制降至 1 次）
      ctx.beginPath();
      ctx.fillStyle = `rgba(${baseR}, ${baseG}, ${baseB}, ${baseA})`;

      for (let gx = offsetX - gap; gx <= width + gap; gx += gap) {
        const colIdx = Math.round((gx - tx) / gap);
        for (let gy = offsetY - gap; gy <= height + gap; gy += gap) {
          const rowIdx = Math.round((gy - ty) / gap);
          const key = packGridKey(colIdx, rowIdx);

          let targetDx = 0;
          let targetDy = 0;
          let targetGlow = 0;

          if (!reducedMotion && pointer.active) {
            const vx = gx - pointer.x;
            const vy = gy - pointer.y;
            const distSq = vx * vx + vy * vy;
            if (distSq < REPEL_RADIUS_SQ) {
              const dist = Math.sqrt(distSq) || 0.001;
              const t = 1 - dist / REPEL_RADIUS;
              const ease = t * t * (3 - 2 * t);
              const push = MAX_DISPLACEMENT * ease;
              targetDx = (vx / dist) * push;
              targetDy = (vy / dist) * push;
              targetGlow = ease;
            }
          }

          let state = particleState.get(key);
          if (state || targetGlow > 0.001) {
            if (!state) {
              state = { dx: 0, dy: 0, glow: 0 };
              particleState.set(key, state);
            }
            seenKeys.add(key);

            state.dx += (targetDx - state.dx) * SPRING_LERP;
            state.dy += (targetDy - state.dy) * SPRING_LERP;
            state.glow += (targetGlow - state.glow) * SPRING_LERP;

            if (
              Math.abs(targetDx - state.dx) > 0.04 ||
              Math.abs(targetDy - state.dy) > 0.04 ||
              Math.abs(targetGlow - state.glow) > 0.008
            ) {
              needsMoreFrames = true;
            } else if (
              targetGlow === 0 &&
              Math.abs(state.dx) < 0.05 &&
              Math.abs(state.dy) < 0.05 &&
              state.glow < 0.01
            ) {
              particleState.delete(key);
              state = undefined;
            }
          }

          if (!state) {
            ctx.moveTo(gx + 1.15, gy);
            ctx.arc(gx, gy, 1.15, 0, TWO_PI);
          } else {
            activeDots.push({
              px: gx + state.dx,
              py: gy + state.dy,
              g: state.glow,
            });
          }
        }
      }
      ctx.fill();

      // 仅对鼠标半径内约 40~80 颗活跃扩散粒子逐颗绘制渐变色与柔和光晕
      const haloAlphaScale = dark ? 0.22 : 0.16;
      for (let i = 0; i < activeDots.length; i += 1) {
        const { px, py, g } = activeDots[i];
        const r = 1.15 + g * 1.05;
        const cr = Math.round(baseR + (glowR - baseR) * g);
        const cg = Math.round(baseG + (glowG - baseG) * g);
        const cb = Math.round(baseB + (glowB - baseB) * g);
        const ca = baseA + (glowA - baseA) * g;

        if (g > 0.14) {
          ctx.beginPath();
          ctx.arc(px, py, r + 2.4 * g, 0, TWO_PI);
          ctx.fillStyle = `rgba(${glowR}, ${glowG}, ${glowB}, ${(g * haloAlphaScale).toFixed(3)})`;
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(px, py, r, 0, TWO_PI);
        ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${ca.toFixed(3)})`;
        ctx.fill();
      }

      if (particleState.size > seenKeys.size + 64) {
        particleState.forEach((_, k) => {
          if (!seenKeys.has(k)) particleState.delete(k);
        });
      }

      ctx.restore();

      if (needsMoreFrames) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    const scheduleDraw = () => {
      if (!rafId && !document.hidden) {
        rafId = window.requestAnimationFrame(draw);
      }
    };
    scheduleDrawRef.current = scheduleDraw;

    const onPointerMove = (e: PointerEvent) => {
      const rect = cachedRect;
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (inside) {
        pointer.x = e.clientX - rect.left;
        pointer.y = e.clientY - rect.top;
        pointer.active = true;
        scheduleDraw();
      } else if (pointer.active) {
        pointer.active = false;
        pointer.x = -9999;
        pointer.y = -9999;
        scheduleDraw();
      }
    };

    const onPointerLeave = () => {
      if (pointer.active) {
        pointer.active = false;
        pointer.x = -9999;
        pointer.y = -9999;
        scheduleDraw();
      }
    };

    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('resize', refreshRect, { passive: true });
    window.addEventListener('scroll', refreshRect, { passive: true });
    host.addEventListener('pointerleave', onPointerLeave, { passive: true });

    return () => {
      scheduleDrawRef.current = null;
      ro.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', refreshRect);
      window.removeEventListener('scroll', refreshRect);
      host.removeEventListener('pointerleave', onPointerLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    scheduleDrawRef.current?.();
  }, [transform, isDark]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="agent-particle-matrix"
      className="pointer-events-none absolute inset-0 z-0 h-full w-full"
    />
  );
}
