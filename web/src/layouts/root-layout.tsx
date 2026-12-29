import { lazy, Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { cn } from '@/lib/utils';
import { Routes } from '@/routes';
import { AgentWaterTransition } from './components/agent-water-transition';
import { Header } from './components/header';
import { SearchGhostTransition } from './components/search-ghost-transition';
import { SearchPaperBurnTransition } from './components/search-paper-burn-transition';
import {
  subscribeDatasetBeeActive,
  subscribeHomePetalActive,
  subscribeMemoryHelixActive,
} from './components/transition-bridges';
import './root-layout.css';

// 按路由懒加载重型 Three.js 全屏过场：避免全站首屏强制加载 785KB three.js 与常驻 3 个全屏 WebGL 上下文
const LazyHomePetalTransition = lazy(() =>
  import('./components/home-petal-transition').then((m) => ({
    default: m.HomePetalTransition,
  })),
);
const LazyDatasetBeeTransition = lazy(() =>
  import('./components/dataset-bee-transition').then((m) => ({
    default: m.DatasetBeeTransition,
  })),
);
const LazyMemoryHelixTransition = lazy(() =>
  import('./components/memory-helix-transition').then((m) => ({
    default: m.MemoryHelixTransition,
  })),
);

export function RootLayoutContainer({ children }: React.PropsWithChildren) {
  const { pathname } = useLocation();
  const isHome = pathname === Routes.Root || pathname === Routes.Home;
  const isDatasets = pathname === Routes.Datasets;
  const isMemories = pathname === Routes.Memories;
  const isFloatingHeader = pathname === Routes.Root || isDatasets;
  const headerVeilVariant = isDatasets ? 'datasets' : undefined;

  const [petalPlaying, setPetalPlaying] = useState(false);
  const [beePlaying, setBeePlaying] = useState(false);
  const [helixPlaying, setHelixPlaying] = useState(false);

  useEffect(() => subscribeHomePetalActive(setPetalPlaying), []);
  useEffect(() => subscribeDatasetBeeActive(setBeePlaying), []);
  useEffect(() => subscribeMemoryHelixActive(setHelixPlaying), []);

  const mountHomePetal = isHome || petalPlaying;
  const mountDatasetBee = isDatasets || beePlaying;
  const mountMemoryHelix = isMemories || helixPlaying;

  return (
    <div
      className={cn(
        'size-full min-w-0 grid grid-flow-col grid-cols-1',
        isFloatingHeader ? 'relative grid-rows-[1fr]' : 'grid-rows-[auto_1fr]',
      )}
    >
      {headerVeilVariant && (
        <div
          aria-hidden="true"
          className={cn('root-nav-veil', `root-nav-veil--${headerVeilVariant}`)}
        />
      )}

      <Header
        className={cn(
          'px-5 py-4',
          isFloatingHeader && 'absolute inset-x-0 top-0 z-40',
        )}
      />

      <main className="size-full min-w-0 overflow-hidden">{children}</main>
      <Suspense fallback={null}>
        {mountHomePetal && <LazyHomePetalTransition />}
        {mountDatasetBee && <LazyDatasetBeeTransition />}
        {mountMemoryHelix && <LazyMemoryHelixTransition />}
      </Suspense>
      <AgentWaterTransition />
      <SearchGhostTransition />
      <SearchPaperBurnTransition />
    </div>
  );
}

export default function RootLayout() {
  return (
    <RootLayoutContainer>
      <Outlet />
    </RootLayoutContainer>
  );
}
