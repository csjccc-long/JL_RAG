/**
 * Lightweight bridge syncing the cross-route MemoryHelixTransition overlay
 * with the persistent MemoryHelixBackground & UI entrance inside /memory.
 */

export type MemoryTransitionPhase = 'idle' | 'covering' | 'forming' | 'revealing';

interface HelixClockSnapshot {
  elapsed: number;
  spinY: number;
  accentColor: string;
  recordedAt: number;
}

let currentPhase: MemoryTransitionPhase = 'idle';
let clockSnapshot: HelixClockSnapshot = {
  elapsed: 0,
  spinY: 0,
  accentColor: '#c3976c',
  recordedAt: 0,
};

const listeners = new Set<(phase: MemoryTransitionPhase) => void>();

export function getMemoryTransitionPhase(): MemoryTransitionPhase {
  return currentPhase;
}

export function setMemoryTransitionPhase(phase: MemoryTransitionPhase): void {
  if (currentPhase === phase) return;
  currentPhase = phase;
  listeners.forEach((fn) => fn(phase));
}

export function subscribeMemoryTransitionPhase(
  fn: (phase: MemoryTransitionPhase) => void,
): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function recordHelixClock(
  elapsed: number,
  spinY: number,
  accentColor: string,
): void {
  clockSnapshot = {
    elapsed,
    spinY,
    accentColor,
    recordedAt: performance.now(),
  };
}

export function getHelixClock(): HelixClockSnapshot {
  return clockSnapshot;
}
