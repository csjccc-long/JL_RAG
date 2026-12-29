import { cn } from '@/lib/utils';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { disposeWebGLRenderer } from '@/utils/three-dispose';
import {
  HELIX_CAM_FOV,
  HELIX_CAM_Y,
  HELIX_CAM_Z,
  HELIX_IDLE_SPIN_SPEED,
  createHelixRig,
} from './helix-sculpture';
import { getHelixClock } from './memory-helix-bridge';

interface MemoryHelixBackgroundProps {
  className?: string;
}

const easeOutCubic = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
const easeInOutCubic = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

/** Duration (s) of the direct-entry top-to-bottom rotating draw-in animation */
const DIRECT_LOAD_DURATION = 1.9;

/**
 * Persistent 3D twisted-helix sculpture backdrop for the memory detail stage.
 * - When arriving via MemoryHelixTransition, picks up the exact rotation phase
 *   for a seamless pixel-aligned handoff.
 * - When opened/reloaded directly, sequentially draws the brain-style wireframe
 *   tetrahedron strands from top to bottom while smoothly rotating & twisting.
 */
export function MemoryHelixBackground({ className }: MemoryHelixBackgroundProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof WebGLRenderingContext === 'undefined') return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(HELIX_CAM_FOV, 1, 0.1, 40);
    camera.position.set(0, HELIX_CAM_Y, HELIX_CAM_Z);
    camera.lookAt(0, 0, 0);

    const rig = createHelixRig({ withShards: false });
    scene.add(rig.group);

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const isDark = () =>
      typeof document !== 'undefined' &&
      document.documentElement.classList.contains('dark');
    let darkTarget = isDark() ? 1 : 0;
    let darkSmooth = darkTarget;

    const mo = new MutationObserver(() => {
      darkTarget = isDark() ? 1 : 0;
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    const pointerTarget = { x: 0, y: 0 };
    const pointerSmooth = { x: 0, y: 0 };
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerTarget.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerTarget.y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    };
    const onPointerLeave = () => {
      pointerTarget.x = 0;
      pointerTarget.y = 0;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });

    const snap = getHelixClock();
    const isFreshHandoff =
      snap.recordedAt > 0 && performance.now() - snap.recordedAt < 3500;
    let elapsed = isFreshHandoff ? snap.elapsed : 0;
    let spinY = isFreshHandoff ? snap.spinY : -1.45;
    let loadProgress = isFreshHandoff || reducedMotion ? 1 : 0;
    const accentColor = new THREE.Color(
      isFreshHandoff ? snap.accentColor : '#c3976c',
    );
    let lastNow = performance.now();
    let rafId = 0;

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;

      let grow = 1;
      let gather = 1;
      let twist = 1;

      if (!document.hidden && !reducedMotion) {
        const latest = getHelixClock();
        if (latest.recordedAt > 0 && now - latest.recordedAt < 120) {
          elapsed = latest.elapsed;
          spinY = latest.spinY;
          loadProgress = 1;
        } else {
          elapsed += dt;
          if (loadProgress < 1) {
            const prevEase = easeOutCubic(loadProgress);
            loadProgress = Math.min(1, loadProgress + dt / DIRECT_LOAD_DURATION);
            const nextEase = easeOutCubic(loadProgress);
            // Energetic smooth rotation during top-to-bottom sequential loading
            spinY += (nextEase - prevEase) * 2.55 + dt * HELIX_IDLE_SPIN_SPEED;
          } else {
            spinY += dt * HELIX_IDLE_SPIN_SPEED;
          }
        }
      }

      if (loadProgress < 1) {
        grow = easeOutCubic(loadProgress);
        gather = 0.72 + 0.28 * easeInOutCubic(loadProgress);
        twist = 0.32 + 0.68 * easeInOutCubic(loadProgress);
      }

      darkSmooth += (darkTarget - darkSmooth) * Math.min(1, dt * 6);
      pointerSmooth.x +=
        (pointerTarget.x - pointerSmooth.x) * Math.min(1, dt * 3.5);
      pointerSmooth.y +=
        (pointerTarget.y - pointerSmooth.y) * Math.min(1, dt * 3.5);

      rig.update({
        time: elapsed,
        spinY,
        tiltX: reducedMotion ? 0 : pointerSmooth.y * 0.055,
        tiltZ: reducedMotion ? 0 : -pointerSmooth.x * 0.035,
        gather,
        twist,
        grow,
        shardMix: 0,
        darkMode: darkSmooth,
        accentColor,
        opacity: 1,
      });

      renderer.render(scene, camera);

      if (!reducedMotion && !document.hidden) {
        rafId = requestAnimationFrame(renderFrame);
      } else {
        rafId = 0;
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!reducedMotion && !rafId) {
        lastNow = performance.now();
        rafId = requestAnimationFrame(renderFrame);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    renderFrame(performance.now());

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
      rig.dispose();
      disposeWebGLRenderer(renderer);
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden',
        className,
      )}
    />
  );
}
