import { Outlet, useLocation } from 'react-router';
import { cn } from '@/lib/utils';
import { Routes } from '@/routes';
import { AgentDragonflyTransition } from './components/agent-dragonfly-transition';
import { DatasetBeeTransition } from './components/dataset-bee-transition';
import { Header } from './components/header';
import { HomePetalTransition } from './components/home-petal-transition';
import './root-layout.css';

export function RootLayoutContainer({ children }: React.PropsWithChildren) {
  const { pathname } = useLocation();
  // Full-bleed canvases (home poster, knowledge studio hall, obsidian memory
  // stage) extend to the very top edge behind a floating header; datasets and
  // memories add a progressive blur + atmospheric veil so the transition stays
  // soft in both light and dark modes.
  const isHome = pathname === Routes.Root;
  const isDatasets = pathname === Routes.Datasets;
  const isMemories = pathname === Routes.Memories;
  const isFloatingHeader = isHome || isDatasets || isMemories;
  const headerVeilVariant = isDatasets
    ? 'datasets'
    : isMemories
      ? 'memories'
      : undefined;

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
      <AgentDragonflyTransition />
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
