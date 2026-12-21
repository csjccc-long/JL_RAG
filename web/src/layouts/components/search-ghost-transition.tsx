import { useEffect, useRef, useState } from 'react';
import './search-ghost-transition.css';

/**
 * 跨路由搜索转场层（已更新为与最新刷新入场动画 100% 统一）：
 * 当从其他页面点击导航栏进入 RAG 搜索页时，先将原页面 <main> 柔和收拢淡出，
 * 随后立即切入 /next-searches 并完整触发最新版 Verlet 立体布料垂落 → 白灰柔光表情 →
 * 高清幽灵键帽现身 → 背景键帽按压打拼音的全新刷新动画（不再使用旧版 2D 折布跳过入场）。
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

export function SearchGhostTransition() {
  const [active, setActive] = useState(false);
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
      setActive(true);

      // 原页面柔和向中心微缩淡出，随后立刻交接给搜索页最新的 Verlet 立体布料刷新动画
      const mainEl = document.querySelector('main');
      if (mainEl) {
        mainEl.setAttribute('data-search-cloth', 'contracting');
      }

      const tCommit = window.setTimeout(() => {
        cleanupMainAttr();
        req.commit();
      }, 220);

      const tEnd = window.setTimeout(() => {
        setActive(false);
        runningRef.current = false;
      }, 320);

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
      aria-hidden="true"
      className="search-ghost-tx-fade"
    />
  );
}
