import { Outlet, useLocation } from 'react-router';
import { cn } from '@/lib/utils';
import { Routes } from '@/routes';
import { AgentWaterTransition } from './components/agent-water-transition';
import { DatasetBeeTransition } from './components/dataset-bee-transition';
import { Header } from './components/header';
import { HomePetalTransition } from './components/home-petal-transition';
import { MemoryHelixTransition } from './components/memory-helix-transition';
import { SearchGhostTransition } from './components/search-ghost-transition';
import { SearchPaperBurnTransition } from './components/search-paper-burn-transition';
import './root-layout.css';

export function RootLayoutContainer({ children }: React.PropsWithChildren) {
  const { pathname } = useLocation();
  // Full-bleed canvases (home poster, knowledge studio hall) extend to the
  // very top edge behind a floating header; datasets adds a progressive blur +
  // atmospheric veil so the transition stays soft in both light and dark modes.
  const isHome = pathname === Routes.Root;
  const isDatasets = pathname === Routes.Datasets;
  const isFloatingHeader = isHome || isDatasets;
  const headerVeilVariant = isDatasets ? 'datasets' : undefined;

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
      <HomePetalTransition />
      <DatasetBeeTransition />
      <AgentWaterTransition />
      <MemoryHelixTransition />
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
