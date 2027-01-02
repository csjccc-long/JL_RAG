import dayjs from 'dayjs';
import { motion } from 'framer-motion';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Layers,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useIsDarkTheme } from '@/components/theme-provider';
import { IDataset } from '@/interfaces/database/dataset';
import { Routes } from '@/routes';

import {
  countKnowledgeBasesByBucket,
  DashboardBucket,
  formatDeltaPercent,
  formatExactNumber,
  getDeltaPercent,
} from '../utils';
import { DeltaBadge } from './delta-badge';
import { RollingNumber } from './rolling-number';

type KnowledgeUpdatesCardProps = {
  knowledgeBases: IDataset[];
  onExpandedChange?: (expanded: boolean) => void;
};

type CapsuleBar = {
  key: string;
  label: string;
  value: number;
  heightPct: number;
  sharePct: number;
  variant: 'striped' | 'deep' | 'medium' | 'mint';
};

// 展开时带弹性过冲与利落回弹；缩回时延展翼与柱状图完全同曲线平滑收拢
const EXPAND_SPRING = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 19,
  mass: 0.92,
};

const COLLAPSE_TRANSITION = {
  duration: 0.34,
  ease: [0.32, 0.72, 0, 1] as const,
};

const TOTAL_MONTHS = 12;

export function KnowledgeUpdatesCard({
  knowledgeBases,
  onExpandedChange,
}: KnowledgeUpdatesCardProps) {
  const { t, i18n } = useTranslation();
  const isDark = useIsDarkTheme();
  const navigate = useNavigate();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');

  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    onExpandedChange?.(expanded);
  }, [expanded, onExpandedChange]);
  // 控制外壳溢出与右下角直角的生命周期：展开立即开启，缩回等待动画彻底完成再关闭，避免提前裁剪
  const [wingActive, setWingActive] = useState(false);
  const barCount = expanded ? 8 : 5;
  const maxStart = TOTAL_MONTHS - barCount;

  // 当前轮播窗口起点（默认停在最新月份，即最右侧）
  const [windowStart, setWindowStart] = useState(TOTAL_MONTHS - 5);

  useEffect(() => {
    setWindowStart((prev) => Math.max(0, Math.min(prev, maxStart)));
  }, [maxStart]);

  const createdThisYear = useMemo(
    () =>
      knowledgeBases.filter(
        (kb) => dayjs(kb.create_time).year() === dayjs().year(),
      ).length,
    [knowledgeBases],
  );

  const createdLastYear = useMemo(
    () =>
      knowledgeBases.filter(
        (kb) => dayjs(kb.create_time).year() === dayjs().year() - 1,
      ).length,
    [knowledgeBases],
  );

  const deltaPercent = getDeltaPercent(createdThisYear, createdLastYear);
  const deltaLabel = formatDeltaPercent(deltaPercent);

  // 完整 12 个月的数据，支持左右轮播浏览任意月份
  const allMonthBars = useMemo<CapsuleBar[]>(() => {
    const monthly = countKnowledgeBasesByBucket(
      knowledgeBases,
      DashboardBucket.Month,
      TOTAL_MONTHS,
    );
    const maxVal = Math.max(1, ...monthly.map((p) => p.value));
    const totalAll = monthly.reduce((s, p) => s + p.value, 0);
    const isZeroAll = totalAll === 0;

    let peakIndex = 0;
    monthly.forEach((p, idx) => {
      if (p.value >= monthly[peakIndex].value) peakIndex = idx;
    });

    const variants: CapsuleBar['variant'][] = [
      'striped',
      'medium',
      'mint',
      'striped',
      'medium',
      'mint',
      'striped',
      'medium',
      'mint',
      'striped',
      'deep',
      'striped',
    ];

    return monthly.map((p, idx) => {
      const ratio = p.value / maxVal;
      const heightPct = isZeroAll
        ? 16
        : Math.max(18, Math.round(18 + ratio * 76));
      return {
        key: `${p.start.year()}-${p.start.month() + 1}`,
        label: t('setting.dashboard.axis.month', {
          month: p.start.month() + 1,
        }),
        value: p.value,
        heightPct,
        sharePct: 0,
        variant:
          !isZeroAll && idx === peakIndex
            ? 'deep'
            : variants[idx % variants.length],
      };
    });
  }, [knowledgeBases, t]);

  // 当前可见窗口切片并严格按当前窗口真实数据计算占比与柱体高度（保证柱高、标签、气泡 100% 对应）
  const safeStart = Math.max(0, Math.min(windowStart, maxStart));
  const bars = useMemo<CapsuleBar[]>(() => {
    const slice = allMonthBars.slice(safeStart, safeStart + barCount);
    const sumVal = slice.reduce((s, b) => s + b.value, 0);
    const windowMax = Math.max(1, ...slice.map((b) => b.value));
    const isWindowEmpty = sumVal === 0;
    return slice.map((b) => {
      const sharePct = sumVal > 0 ? Math.round((b.value / sumVal) * 100) : 0;
      const heightPct = isWindowEmpty
        ? 14
        : b.value === 0
          ? 12
          : Math.max(26, Math.round(24 + (b.value / windowMax) * 70));
      return {
        ...b,
        heightPct,
        sharePct,
      };
    });
  }, [allMonthBars, safeStart, barCount]);

  const peakIdx = useMemo(() => {
    let best = 0;
    bars.forEach((b, idx) => {
      if (b.value > bars[best].value || (b.value === bars[best].value && idx > best)) {
        best = idx;
      }
    });
    return best;
  }, [bars]);

  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const activeIdx =
    hoveredIdx !== null && hoveredIdx < bars.length ? hoveredIdx : peakIdx;

  const canPrev = safeStart > 0;
  const canNext = safeStart < maxStart;

  const slideBy = (delta: number) => {
    setHoveredIdx(null);
    setWindowStart((prev) =>
      Math.max(0, Math.min(maxStart, prev + delta)),
    );
  };

  const getCapsuleStyle = (variant: CapsuleBar['variant']) => {
    if (variant === 'striped') return undefined;
    if (variant === 'deep') {
      return {
        background: isDark
          ? 'linear-gradient(180deg, #00e0d5 0%, #00a39a 100%)'
          : 'linear-gradient(180deg, #009c94 0%, #007872 100%)',
      };
    }
    if (variant === 'medium') {
      return {
        background: isDark
          ? 'linear-gradient(180deg, #00beb4 0%, #008b84 100%)'
          : 'linear-gradient(180deg, #00beb4 0%, #00a299 100%)',
      };
    }
    return {
      background: isDark
        ? 'linear-gradient(180deg, #64e4dc 0%, #2ebfb7 100%)'
        : 'linear-gradient(180deg, #7be3dc 0%, #52cfc7 100%)',
    };
  };

  const cardBg = isDark ? '#14171a' : 'var(--bg-base)';
  const cardBorder = isDark
    ? 'rgba(255, 255, 255, 0.08)'
    : 'rgba(15, 23, 42, 0.07)';

  const thumbWidthPct = (barCount / TOTAL_MONTHS) * 100;
  const thumbLeftPct = (safeStart / TOTAL_MONTHS) * 100;

  const wingTransition = expanded ? EXPAND_SPRING : COLLAPSE_TRANSITION;

  return (
    <article
      className={`dash-glass-card relative col-span-12 flex flex-col justify-between p-5 lg:col-span-3 ${
        wingActive ? 'z-30 !overflow-visible lg:!rounded-br-none' : 'z-10'
      }`}
    >
      {/* 向右侧空缺区域带弹簧回弹展开、并与柱状图完全同步平滑缩回的 L 形延展翼 */}
      <motion.div
        aria-hidden="true"
        initial={false}
        animate={{
          scaleX: expanded ? 1 : 0,
        }}
        transition={wingTransition}
        onAnimationComplete={() => {
          if (!expanded) {
            setWingActive(false);
          }
        }}
        className="pointer-events-none absolute -bottom-[1px] left-[calc(100%-1px)] hidden origin-left rounded-r-[22px] lg:block"
        style={{
          top: 'calc(44% + 14px)',
          width: 'calc(46% + 6px)',
          background: cardBg,
          borderTop: `1px solid ${cardBorder}`,
          borderRight: `1px solid ${cardBorder}`,
          borderBottom: `1px solid ${cardBorder}`,
          boxShadow: isDark
            ? '14px 12px 28px -18px rgba(0, 0, 0, 0.55)'
            : '12px 10px 26px -18px rgba(15, 23, 42, 0.1)',
          visibility: wingActive ? 'visible' : 'hidden',
        }}
      >
        {/* 主卡右边与延展翼顶边交界处的平滑内凹圆角填充 */}
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          className="pointer-events-none absolute -top-[18px] left-0"
          aria-hidden="true"
        >
          <path d="M 0 0 L 0 18 L 18 18 A 18 18 0 0 1 0 0 Z" fill={cardBg} />
          <path
            d="M 0.5 0 A 17.5 17.5 0 0 0 18 17.5"
            fill="none"
            stroke={cardBorder}
            strokeWidth="1"
          />
        </svg>
      </motion.div>

      {/* 顶栏：标题 + 向右展开按钮 */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="dash-icon-pill shrink-0">
            <Layers className="size-4" />
          </span>
          <span className="truncate text-sm font-semibold text-text-primary">
            {t('setting.dashboard.bar.title')}
          </span>
        </div>

        <motion.button
          type="button"
          whileTap={{ scale: 0.9 }}
          onClick={() => {
            setHoveredIdx(null);
            setExpanded((prev) => {
              const next = !prev;
              if (next) {
                setWingActive(true);
                setWindowStart((cur) => Math.min(cur, TOTAL_MONTHS - 8));
              }
              return next;
            });
          }}
          aria-expanded={expanded}
          aria-label={
            expanded
              ? isZh
                ? '收起扩展视图'
                : 'Collapse'
              : isZh
                ? '向右展开更多月份'
                : 'Expand to fill gap'
          }
          title={
            expanded
              ? isZh
                ? '收起'
                : 'Collapse'
              : isZh
                ? '向右展开更多月份'
                : 'Expand'
          }
          className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full border transition-colors ${
            expanded
              ? 'border-[rgb(var(--accent-primary))] bg-[rgb(var(--accent-primary))]/12 text-[rgb(var(--accent-primary))]'
              : 'border-border-button bg-bg-base/60 text-text-secondary hover:border-[rgb(var(--accent-primary))] hover:text-text-primary'
          }`}
        >
          {expanded ? (
            <Minimize2 className="size-3.5" />
          ) : (
            <Maximize2 className="size-3.5" />
          )}
        </motion.button>
      </div>

      <div className="relative z-10 mt-3.5 flex items-end justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-semibold tracking-tight tabular-nums text-text-primary">
              <RollingNumber
                value={formatExactNumber(createdThisYear)}
                delay={0.08}
              />
            </span>
            {deltaLabel && (
              <DeltaBadge
                value={deltaLabel}
                isPositive={(deltaPercent ?? 0) >= 0}
              />
            )}
          </div>
          <span className="text-xs text-text-secondary">
            {t('setting.dashboard.bar.total', { value: knowledgeBases.length })}
          </span>
        </div>

        <button
          type="button"
          onClick={() => navigate(Routes.Datasets)}
          className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border-button bg-bg-base/60 px-2 py-0.5 text-[11px] font-medium text-text-secondary transition-colors hover:border-[rgb(var(--accent-primary))] hover:text-text-primary"
        >
          <span>{isZh ? '全部' : 'All'}</span>
          <ArrowUpRight className="size-3" />
        </button>
      </div>

      {/* 主题青斜纹 + 实色胶囊柱状图（展开时弹簧回弹，缩回时与延展翼完全同曲线同步收拢） */}
      <motion.div
        animate={{
          width: expanded ? 'calc(146% + 6px)' : '100%',
        }}
        transition={wingTransition}
        className={`relative z-20 mt-3 flex flex-1 flex-col justify-end ${
          expanded ? 'max-lg:!w-full' : ''
        }`}
      >
        <div
          className={`relative grid h-[142px] items-end pt-9 ${
            expanded ? 'gap-1.5' : 'gap-2.5'
          }`}
          style={{
            gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))`,
          }}
          onPointerLeave={() => setHoveredIdx(null)}
        >
          {bars.map((bar, idx) => {
            const isActive = idx === activeIdx;
            const isDimmed = hoveredIdx !== null && !isActive;

            return (
              <div
                key={bar.key}
                className="relative flex h-full cursor-pointer flex-col items-center justify-end"
                onPointerEnter={() => setHoveredIdx(idx)}
              >
                {/* 柱体容器：气泡直接锚定在当前柱体正上方，彻底消除 layoutId 与 translate 冲突导致的漂移错位 */}
                <div
                  className="relative w-full"
                  style={{ height: `${bar.heightPct}%` }}
                >
                  {isActive && (
                    <motion.div
                      key={`tip-${bar.key}`}
                      initial={{ opacity: 0, y: 4, scale: 0.92 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                      className="pointer-events-none absolute bottom-[calc(100%+6px)] left-0 right-0 z-20 flex flex-col items-center"
                    >
                      <span
                        className={`whitespace-nowrap rounded-full border border-[rgb(var(--accent-primary))]/30 bg-bg-base px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-text-primary shadow-[0_6px_16px_-4px_rgba(0,190,180,0.32)] ${
                          idx === 0
                            ? 'translate-x-2'
                            : idx === bars.length - 1
                              ? '-translate-x-2'
                              : ''
                        }`}
                      >
                        {bar.value > 0
                          ? `${bar.value} · ${bar.sharePct}%`
                          : '0'}
                      </span>
                      <span className="h-1.5 w-0.5 rounded-full bg-[rgb(var(--accent-primary))]" />
                    </motion.div>
                  )}

                  <motion.div
                    initial={{ scaleY: 0, opacity: 0.35 }}
                    animate={{
                      scaleY: isActive && hoveredIdx !== null ? 1.06 : 1,
                      opacity: isDimmed ? 0.52 : 1,
                    }}
                    transition={{
                      scaleY: {
                        type: 'spring',
                        stiffness: 360,
                        damping: 20,
                        delay: hoveredIdx !== null ? 0 : idx * 0.035,
                      },
                      opacity: { duration: 0.18 },
                    }}
                    className={`size-full origin-bottom rounded-full transition-shadow duration-200 ${
                      bar.variant === 'striped' ? 'dash-capsule-striped' : ''
                    }`}
                    style={{
                      ...getCapsuleStyle(bar.variant),
                      boxShadow: isActive
                        ? '0 10px 22px -6px rgba(0, 190, 180, 0.45)'
                        : undefined,
                    }}
                    title={`${bar.label}: ${bar.value} (${bar.sharePct}%)`}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* 月份轴标签 */}
        <div
          className={`mt-2 grid text-center ${
            expanded ? 'gap-1' : 'gap-2.5'
          }`}
          style={{
            gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))`,
          }}
        >
          {bars.map((bar, idx) => (
            <span
              key={bar.key}
              className={`whitespace-nowrap text-[10px] tabular-nums transition-colors ${
                idx === activeIdx
                  ? 'font-semibold text-[rgb(var(--accent-primary))]'
                  : 'text-text-secondary'
              }`}
            >
              {bar.label}
            </span>
          ))}
        </div>

        {/* 未展示月份轮播控制条：左右步进按钮 + 弹簧滑动进度轨 */}
        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            disabled={!canPrev}
            onClick={() => slideBy(-1)}
            aria-label={isZh ? '查看更早月份' : 'Previous month'}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border-button bg-bg-base/80 text-text-secondary transition-colors hover:border-[rgb(var(--accent-primary))] hover:text-[rgb(var(--accent-primary))] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronLeft className="size-3" />
          </button>

          <div
            className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-text-primary/[0.08]"
            aria-hidden="true"
          >
            <motion.span
              className="absolute inset-y-0 rounded-full bg-[rgb(var(--accent-primary))]"
              animate={{
                left: `${thumbLeftPct}%`,
                width: `${thumbWidthPct}%`,
              }}
              transition={{
                type: 'spring',
                stiffness: 380,
                damping: 26,
              }}
            />
          </div>

          <button
            type="button"
            disabled={!canNext}
            onClick={() => slideBy(1)}
            aria-label={isZh ? '查看更近月份' : 'Next month'}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border-button bg-bg-base/80 text-text-secondary transition-colors hover:border-[rgb(var(--accent-primary))] hover:text-[rgb(var(--accent-primary))] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronRight className="size-3" />
          </button>
        </div>
      </motion.div>
    </article>
  );
}
