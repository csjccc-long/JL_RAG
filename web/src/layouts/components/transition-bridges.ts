import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Routes } from '@/routes';

export type HomePetalTransitionRequest = {
  targetPath: string;
  commit: () => void;
};

export interface DatasetBeeTransitionRequest {
  commit: () => void;
  originX?: number;
  originY?: number;
}

export interface MemoryHelixTransitionRequest {
  commit: () => void;
  accentColor?: string;
  stageRect?: { left: number; top: number; width: number; height: number };
}

type Listener<T> = (req: T) => boolean;
type ActiveStateListener = (active: boolean) => void;

let homePetalListener: Listener<HomePetalTransitionRequest> | null = null;
let datasetBeeListener: Listener<DatasetBeeTransitionRequest> | null = null;
let memoryHelixListener: Listener<MemoryHelixTransitionRequest> | null = null;

const activeStateSubs = {
  homePetal: new Set<ActiveStateListener>(),
  datasetBee: new Set<ActiveStateListener>(),
  memoryHelix: new Set<ActiveStateListener>(),
};

export function registerHomePetalListener(
  fn: Listener<HomePetalTransitionRequest> | null,
) {
  homePetalListener = fn;
}

export function notifyHomePetalActive(active: boolean) {
  activeStateSubs.homePetal.forEach((cb) => cb(active));
}

export function subscribeHomePetalActive(cb: ActiveStateListener) {
  activeStateSubs.homePetal.add(cb);
  return () => {
    activeStateSubs.homePetal.delete(cb);
  };
}

export function requestHomePetalTransition(
  req: HomePetalTransitionRequest,
): boolean {
  if (!homePetalListener) return false;
  return homePetalListener(req);
}

export function registerDatasetBeeListener(
  fn: Listener<DatasetBeeTransitionRequest> | null,
) {
  datasetBeeListener = fn;
}

export function notifyDatasetBeeActive(active: boolean) {
  activeStateSubs.datasetBee.forEach((cb) => cb(active));
}

export function subscribeDatasetBeeActive(cb: ActiveStateListener) {
  activeStateSubs.datasetBee.add(cb);
  return () => {
    activeStateSubs.datasetBee.delete(cb);
  };
}

export function requestDatasetBeeTransition(
  req: DatasetBeeTransitionRequest,
): boolean {
  if (!datasetBeeListener) return false;
  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) return false;
  return datasetBeeListener(req);
}

export function registerMemoryHelixListener(
  fn: Listener<MemoryHelixTransitionRequest> | null,
) {
  memoryHelixListener = fn;
}

export function notifyMemoryHelixActive(active: boolean) {
  activeStateSubs.memoryHelix.forEach((cb) => cb(active));
}

export function subscribeMemoryHelixActive(cb: ActiveStateListener) {
  activeStateSubs.memoryHelix.add(cb);
  return () => {
    activeStateSubs.memoryHelix.delete(cb);
  };
}

export function requestMemoryHelixTransition(
  req: MemoryHelixTransitionRequest,
): boolean {
  if (!memoryHelixListener) return false;
  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) return false;
  return memoryHelixListener(req);
}

export function useHomeAwareNavigate() {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  return useCallback(
    (targetPath: string) => {
      if (!targetPath || targetPath === pathname) return;
      const isLeavingHome =
        (pathname === Routes.Root || pathname === Routes.Home) &&
        targetPath !== Routes.Root &&
        targetPath !== Routes.Home;

      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (isLeavingHome && !reduced) {
        const started = requestHomePetalTransition({
          targetPath,
          commit: () => navigate(targetPath),
        });
        if (started) return;
      }
      navigate(targetPath);
    },
    [navigate, pathname],
  );
}
