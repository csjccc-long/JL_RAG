import dayjs from 'dayjs';
import { Activity } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { CardContent, CardHeader } from '@/components/ui/card';
import { IDataset } from '@/interfaces/database/dataset';

import type { DashboardTotals } from '../utils';
import {
  formatDeltaPercent,
  formatExactNumber,
  getDeltaPercent,
} from '../utils';
import { ActivityHeatmap } from './activity-heatmap';
import { DeltaBadge } from './delta-badge';
import { RollingNumber } from './rolling-number';

type ContributionCardProps = {
  knowledgeBases: IDataset[];
  totals: DashboardTotals;
};

export function ContributionCard({
  knowledgeBases,
}: ContributionCardProps) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');

  const createdThisYear = useMemo(
    () =>
      knowledgeBases.filter(
        (knowledgeBase) =>
          dayjs(knowledgeBase.create_time).year() === dayjs().year(),
      ).length,
    [knowledgeBases],
  );

  const createdLastYear = useMemo(
    () =>
      knowledgeBases.filter(
        (knowledgeBase) =>
          dayjs(knowledgeBase.create_time).year() === dayjs().year() - 1,
      ).length,
    [knowledgeBases],
  );

  const deltaPercent = getDeltaPercent(createdThisYear, createdLastYear);
  const deltaLabel = formatDeltaPercent(deltaPercent);

  const legends = useMemo(
    () => [
      { label: isZh ? '低' : 'Low', color: 'rgb(var(--accent-primary) / 22%)' },
      { label: isZh ? '中' : 'Medium', color: 'rgb(var(--accent-primary) / 52%)' },
      { label: isZh ? '高' : 'High', color: 'rgb(var(--accent-primary) / 84%)' },
      { label: isZh ? '满载' : 'Peak', color: '#008c85' },
    ],
    [isZh],
  );

  return (
    <article className="dash-glass-card col-span-12 flex flex-col lg:col-span-6 xl:col-span-7">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 p-5 pb-2">
        <div className="flex items-center gap-2.5">
          <span className="dash-icon-pill">
            <Activity className="size-4" />
          </span>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-text-primary">
                {t('setting.dashboard.contribution.title')}
              </span>
              <span className="text-sm font-semibold tabular-nums text-[rgb(var(--accent-primary))]">
                <RollingNumber value={formatExactNumber(createdThisYear)} delay={0.16} />
              </span>
              {deltaLabel && (
                <DeltaBadge
                  value={deltaLabel}
                  isPositive={(deltaPercent ?? 0) >= 0}
                />
              )}
            </div>
            <span className="text-[11px] text-text-secondary">
              {t('setting.dashboard.contribution.newThisYear', {
                value: createdThisYear,
              })}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-text-secondary">
          {legends.map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-2 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              {item.label}
            </span>
          ))}
        </div>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col justify-center p-5 pt-2">
        <ActivityHeatmap knowledgeBases={knowledgeBases} />
      </CardContent>
    </article>
  );
}
