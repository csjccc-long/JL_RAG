import { useEffect, useState } from 'react';
import { Outlet } from 'react-router';
import { MemoryHelixBackground } from './memory-helix-background';
import {
  MemoryTransitionPhase,
  getMemoryTransitionPhase,
  subscribeMemoryTransitionPhase,
} from './memory-helix-bridge';
import { SideBar } from './sidebar';
import './memory-detail.css';

export default function MemoryDetailWrapper() {
  const [phase, setPhase] = useState<MemoryTransitionPhase>(() =>
    getMemoryTransitionPhase(),
  );

  useEffect(() => {
    setPhase(getMemoryTransitionPhase());
    return subscribeMemoryTransitionPhase(setPhase);
  }, []);

  const transitionAttr =
    phase === 'covering' || phase === 'forming'
      ? 'hidden'
      : phase === 'revealing'
        ? 'reveal'
        : 'idle';

  return (
    <div className="memd-shell size-full min-w-0 flex flex-col overflow-hidden">
      <section
        className="memd-stage size-full min-w-0 flex flex-col"
        data-transition={transitionAttr}
      >
        <MemoryHelixBackground className="z-[1]" />
        <div className="memd-stage__veil" aria-hidden="true" />

        <div className="memd-workspace">
          <div className="memd-sidebar-slot">
            <SideBar />
          </div>
          <div className="memd-main">
            <Outlet />
          </div>
        </div>
      </section>
    </div>
  );
}
