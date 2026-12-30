/*
 * Cumulative Token card with 2D curve -> 3D Ink-Wash Teal & Gold Mountain transition.
 *
 * - "曲线" (Curve / 2D): clean single theme-colored cumulative token line.
 * - "增长" (Growth / 3D): single line shivers into layered ink-wash teal & gold
 *   wave mountains with perspective camera tilt; the vermilion-gold growth
 *   amplitude line emerges exclusively in this 3D Growth mode.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Segmented, SegmentedValue } from '@/components/ui/segmented';
import { IDataset } from '@/interfaces/database/dataset';

import { useDashboardChartColors } from '../use-dashboard-chart-colors';
import {
  accumulateTokensByBucket,
  DashboardBucket,
  DashboardBucketType,
  formatBucketLabel,
  formatCompactNumber,
  formatExactNumber,
} from '../utils';
import { playScrubTick } from './dashboard-sound';
import { RollingNumber } from './rolling-number';
import { curve } from './trend-geometry';
import { TrendInkHoverWash } from './trend-ink-hover-wash';
import { TrendMountainStage } from './trend-mountain-stage';

type TokenTrendCardProps = {
  knowledgeBases: IDataset[];
};

type TrendMode = 'line' | 'terrain';

const TrendModes: TrendMode[] = ['line', 'terrain'];

const PlotWidth = 100;
const PlotHeight = 40;
const PlotPad = 4;
/** 传统水墨青绿金碧中的朱砂赤金橙：仅在「增长」3D 模式显现，与金色山水清晰区分 */
const GROWTH_LINE_COLOR = '#EA582A';

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

const mix = (from: number, to: number, at: number) =>
  from + (to - from) * at;

const GranularityOptions = [
  {
    value: DashboardBucket.Week,
    labelKey: 'setting.dashboard.granularity.week',
  },
  {
    value: DashboardBucket.Month,
    labelKey: 'setting.dashboard.granularity.month',
  },
  {
    value: DashboardBucket.Year,
    labelKey: 'setting.dashboard.granularity.year',
  },
];

export function TokenTrendCard({ knowledgeBases }: TokenTrendCardProps) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');
  const colors = useDashboardChartColors();

  const [granularity, setGranularity] = useState<DashboardBucketType>(
    DashboardBucket.Month,
  );
  const [scrub, setScrub] = useState<number | null>(null);
  const [mode, setMode] = useState<TrendMode>('line');
  const [cardHovered, setCardHovered] = useState(false);

  const points = useMemo(
    () => accumulateTokensByBucket(knowledgeBases, granularity),
    [knowledgeBases, granularity],
  );

  // 曲线 1：累计 Token 总量
  const series = useMemo(() => points.map((point) => point.total), [points]);
  // 曲线 2：各周期增长幅度（仅 3D「增长」模式出现）
  const growthSeries = useMemo(
    () => points.map((point) => Math.max(0, point.added)),
    [points],
  );

  const line = useMemo(
    () => curve(series, PlotWidth, PlotHeight, PlotPad),
    [series],
  );

  const growthLine = useMemo(
    () => curve(growthSeries, PlotWidth, PlotHeight, PlotPad),
    [growthSeries],
  );

  const labels = useMemo(
    () =>
      points.map((point) => formatBucketLabel(point.start, granularity, t)),
    [granularity, points, t],
  );

  const last = Math.max(0, series.length - 1);
  const isEmpty = series.length === 0 || series[last] === 0;

  // Scrub 刻度清脆音效
  const heard = useRef(-1);
  const tickFor = useCallback(
    (index: number) => {
      if (series.length === 0) return;
      const clamped = clamp(Math.round(index), 0, last);
      if (clamped === heard.current) return;
      heard.current = clamped;

      let lo = series[0];
      let hi = series[0];
      for (const value of series) {
        if (value < lo) lo = value;
        if (value > hi) hi = value;
      }

      playScrubTick(hi > lo ? (series[clamped] - lo) / (hi - lo) : 1);
    },
    [last, series],
  );

  const shown = scrub ?? last;
  const low = Math.floor(shown);
  const high = Math.min(last, Math.ceil(shown));
  const total =
    series.length > 0 ? mix(series[low], series[high], shown - low) : 0;
  const added =
    points.length > 0
      ? mix(points[low].added, points[high].added, shown - low)
      : 0;
  const growth = series.length > 0 ? total - series[0] : 0;

  const handleModeChange = useCallback((value: SegmentedValue) => {
    setMode(value as TrendMode);
  }, []);

  const handleGranularityChange = useCallback((value: SegmentedValue) => {
    heard.current = -1;
    setScrub(null);
    setGranularity(value as DashboardBucketType);
  }, []);

  const modeOptions = useMemo(
    () =>
      TrendModes.map((option) => ({
        value: option,
        label: t(`setting.dashboard.trend.mode.${option}`),
      })),
    [t],
  );

  const granularityOptions = useMemo(
    () =>
      GranularityOptions.map((option) => ({
        value: option.value,
        label: t(option.labelKey),
      })),
    [t],
  );

  const periodLabel =
    scrub === null || points.length === 0
      ? t(`setting.dashboard.trend.span.${granularity}`)
      : formatBucketLabel(points[Math.round(shown)].start, granularity, t);

  const exactTotalStr = formatExactNumber(Math.round(total));
  const periodGrowthStr = `+${formatCompactNumber(Math.round(added))}`;
  const isGrowthMode = mode === 'terrain';

  return (
    <Card
      as="article"
      data-testid="token-trend-card"
      onPointerEnter={() => setCardHovered(true)}
      onPointerLeave={() => setCardHovered(false)}
      className="dash-glass-card relative col-span-12 flex flex-col overflow-hidden border-0 bg-transparent shadow-none lg:col-span-7"
    >
      {/* 卡片专属 Hover 水墨晕染层：鼠标移入时自上而下顺宣纸自然洇开 */}
      <TrendInkHoverWash active={cardHovered} />

      <CardHeader className="relative z-10 flex flex-row flex-wrap items-start justify-between gap-3 p-4 pb-2">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-text-secondary">
            {t('setting.dashboard.trend.title')}
          </span>
          <span
            className="text-2xl font-medium tabular-nums text-text-primary"
            title={exactTotalStr}
          >
            {scrub === null ? (
              <RollingNumber value={exactTotalStr} delay={0.18} />
            ) : (
              exactTotalStr
            )}
          </span>

          {isGrowthMode ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block size-2 rounded-full"
                  style={{ backgroundColor: colors.accent }}
                />
                <span className="text-text-secondary">
                  {isZh ? '累计总量' : 'Cumulative'}
                </span>
                <span className="tabular-nums font-medium text-text-primary">
                  {scrub === null
                    ? (growth > 0 ? '+' : '') + formatCompactNumber(growth)
                    : formatCompactNumber(Math.round(total))}
                </span>
              </span>

              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block size-2 rounded-full"
                  style={{ backgroundColor: GROWTH_LINE_COLOR }}
                />
                <span className="text-text-secondary">
                  {isZh ? '增长幅度' : 'Growth'}
                </span>
                <span
                  className="tabular-nums font-medium"
                  style={{ color: GROWTH_LINE_COLOR }}
                >
                  {periodGrowthStr}
                </span>
              </span>

              <span className="text-text-secondary">{periodLabel}</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
              <span className="tabular-nums text-text-primary">
                {scrub === null
                  ? (growth > 0 ? '+' : '') + formatCompactNumber(growth)
                  : periodGrowthStr}
              </span>
              <span className="text-text-secondary">{periodLabel}</span>
            </div>
          )}

          {isGrowthMode ? (
            <span className="text-[11px] text-text-secondary">
              {isZh
                ? '拖拽旋转视角 · 双击复位'
                : 'Drag to orbit · Double-click to reset'}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            options={modeOptions}
            value={mode}
            onChange={handleModeChange}
            sizeType="sm"
          />
          <Segmented
            options={granularityOptions}
            value={granularity}
            onChange={handleGranularityChange}
            sizeType="sm"
          />
        </div>
      </CardHeader>

      <CardContent className="relative z-10 flex flex-1 flex-col gap-2 p-4 pt-1">
        {isEmpty ? (
          <p className="py-12 text-center text-xs text-text-secondary">
            {t('setting.dashboard.trend.empty')}
          </p>
        ) : (
          <TrendMountainStage
            curve2d={line}
            growthCurve2d={growthLine}
            mode={mode}
            scrubIndex={scrub}
            pointCount={points.length}
            labels={labels}
            activeValueLabel={exactTotalStr}
            activeGrowthLabel={periodGrowthStr}
            activePeriodLabel={periodLabel}
            accentColor={colors.accent}
            growthColor={GROWTH_LINE_COLOR}
            seriesKey={`${granularity}-${series.length}-${series[last]}`}
            onScrubChange={setScrub}
            onScrubTick={tickFor}
            ariaLabel={t('setting.dashboard.trend.title')}
          />
        )}
      </CardContent>
    </Card>
  );
}
