import { useEffect, useRef, useState } from 'react';
import { GhostKeycap } from '@/pages/next-searches/ghost-keycap';
import { markSearchClothHandedOff } from '@/pages/next-searches/search-ghost-bridge';
import './search-ghost-transition.css';

/**
 * 跨路由「原页面当作一块布收缩 → 正中心幽灵键帽」转场层：
 * 挂载于 RootLayout，当从其他页面点击导航栏进入 RAG 搜索页时，
 * 直接将当前页面的 <main> 容器施加布料褶皱坍缩动画，并在正中心凝结成
 * 亮模式白色 GHOST 或暗模式黑色 SHADOW 幽灵键帽，随后无感切入搜索页。
 */

export interface SearchGhostTransitionRequest {
  commit: () => void;
}

type TransitionListener = (req: SearchGhostTransitionRequest) => boolean;

let activeListener: TransitionListener | null = null;

export function requestSearchGhostTransition(
  req: SearchGhostTransitionRequest,
): boolean {
  if (!activeListener) return false;
  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) return false;
  return activeListener(req);
}

function detectIsDark(): boolean {
  if (typeof document !== 'undefined') {
    if (document.documentElement.classList.contains('dark')) return true;
    if (document.documentElement.classList.contains('light')) return false;
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function'
  ) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

export function SearchGhostTransition() {
  const [active, setActive] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'contract' | 'handoff'>('idle');
  const [variant, setVariant] = useState<'ghost' | 'shadow'>('ghost');
  const timersRef = useRef<number[]>([]);
  const runningRef = useRef(false);

  useEffect(() => {
    const clearTimers = () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };

    const cleanupMainAttr = () => {
      const mainEl = document.querySelector('main');
      if (mainEl) {
        mainEl.removeAttribute('data-search-cloth');
      }
    };

    const listener: TransitionListener = (req) => {
      if (runningRef.current) return false;
      runningRef.current = true;
      clearTimers();

      const dark = detectIsDark();
      setVariant(dark ? 'shadow' : 'ghost');
      setActive(true);
      setPhase('contract');

      // 直接将原页面 <main> 当作一块布向中心收缩变形
      const mainEl = document.querySelector('main');
      if (mainEl) {
        mainEl.setAttribute('data-search-cloth', 'contracting');
      }

      // 620ms 时布料已完全收缩到中心并形成幽灵键帽，无感切换路由到 /next-searches
      const tCommit = window.setTimeout(() => {
        markSearchClothHandedOff(dark ? 'dark' : 'light');
        cleanupMainAttr();
        req.commit();
        setPhase('handoff');
      }, 620);

      // 760ms 时淡出并卸载转场遮罩，控制权完全交给 SearchEntrance
      const tEnd = window.setTimeout(() => {
        setActive(false);
        setPhase('idle');
        runningRef.current = false;
      }, 780);

      timersRef.current.push(tCommit, tEnd);
      return true;
    };

    activeListener = listener;
    return () => {
      if (activeListener === listener) {
        activeListener = null;
      }
      clearTimers();
      cleanupMainAttr();
      runningRef.current = false;
    };
  }, []);

  if (!active) return null;

  return (
    <div
      data-testid="search-ghost-transition"
      data-phase={phase}
      data-variant={variant}
      aria-hidden="true"
      className={`search-ghost-tx search-ghost-tx--${variant} search-ghost-tx--${phase}`}
    >
      <div className="search-ghost-tx__backdrop" />
      <div className="search-ghost-tx__cloth">
        <div className="search-ghost-tx__folds" />
        <div className="search-ghost-tx__sheen" />
      </div>
      <div className="search-ghost-tx__keycap">
        <GhostKeycap variant={variant} />
      </div>
    </div>
  );
}
