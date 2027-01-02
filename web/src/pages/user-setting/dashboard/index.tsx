import dayjs from 'dayjs';
import {
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { ContributionCard } from './components/contribution-card';
import { DashboardHeader } from './components/dashboard-header';
import { FileStorageCard } from './components/file-storage-card';
import { KnightHeroCard } from './components/knight-hero-card';
import { KnowledgeUpdatesCard } from './components/knowledge-updates-card';
import { MetricsBentoGrid } from './components/metrics-bento-grid';
import { TokenDonutCard } from './components/token-donut-card';
import { TokenTrendCard } from './components/token-trend-card';
import './dashboard-glass.css';
import { useDashboardKnowledgeBases } from './hooks';
import { DashboardView, DashboardViewType } from './utils';

/**
 * 滚动区域懒加载容器：
 * 在卡片滚动进入视口前仅渲染轻盈占位骨架，进入视口后再真正挂载图表与入场动效。
 */
function LazyReveal({
  className,
  minHeight = 318,
  children,
}: {
  className: string;
  minHeight?: number;
  children: ReactNode;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          io.disconnect();
        }
      },
      { threshold: 0.08, rootMargin: '40px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  if (visible) {
    return <>{children}</>;
  }

  return (
    <div
      ref={hostRef}
      className={`${className} dash-glass-card flex animate-pulse flex-col justify-between p-5`}
      style={{ minHeight }}
      aria-busy="true"
    >
      <div className="flex items-center justify-between">
        <div className="h-4 w-28 rounded-full bg-bg-card" />
        <div className="h-6 w-20 rounded-full bg-bg-card" />
      </div>
      <div className="my-4 h-36 w-full rounded-xl bg-bg-card/70" />
      <div className="flex items-center justify-between">
        <div className="h-3 w-16 rounded-full bg-bg-card" />
        <div className="h-3 w-16 rounded-full bg-bg-card" />
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { knowledgeBases, totals } = useDashboardKnowledgeBases();
  const [view, setView] = useState<DashboardViewType>(DashboardView.Updated);
  const [leftCardExpanded, setLeftCardExpanded] = useState(false);

  const handleViewChange = useCallback((nextView: DashboardViewType) => {
    setView(nextView);
  }, []);

  const createdThisYear = useMemo(
    () =>
      knowledgeBases.filter(
        (kb) => dayjs(kb.create_time).year() === dayjs().year(),
      ).length,
    [knowledgeBases],
  );

  return (
    <section className="dash-canvas flex size-full flex-col gap-5 overflow-auto rounded-2xl p-4 sm:p-5">
      <DashboardHeader
        view={view}
        knowledgeBases={knowledgeBases}
        total={totals.knowledgeBases}
        onViewChange={handleViewChange}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 第一排：左侧胶囊统计 + 中心 LineWaves & 马棋子海报 + 右侧 3D/Flat 饼状图 */}
        <KnowledgeUpdatesCard
          knowledgeBases={knowledgeBases}
          onExpandedChange={setLeftCardExpanded}
        />
        <KnightHeroCard totals={totals} twinMode={leftCardExpanded} />
        <TokenDonutCard knowledgeBases={knowledgeBases} />

        {/* 第二排：左侧 2x2 业务指标卡（聊天/搜索/智能体/记忆） + 右侧宽幅活动热力图 */}
        <MetricsBentoGrid
          knowledgeBases={knowledgeBases}
          totals={totals}
          createdThisYear={createdThisYear}
        />
        <ContributionCard knowledgeBases={knowledgeBases} totals={totals} />

        {/* 第三排（滚动懒加载）：累计 Token 趋势 + 文件形状下凹堆叠存储卡片 */}
        <LazyReveal className="col-span-12 lg:col-span-7" minHeight={318}>
          <TokenTrendCard knowledgeBases={knowledgeBases} />
        </LazyReveal>
        <LazyReveal className="col-span-12 lg:col-span-5" minHeight={318}>
          <FileStorageCard knowledgeBases={knowledgeBases} />
        </LazyReveal>
      </div>
    </section>
  );
}
