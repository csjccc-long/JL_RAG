/*
 *  Copyright 2026 The InfiniFlow Authors. All Rights Reserved.
 *
 *  Licensed under the Apache License, Version 2.0 (the "License");
 *  you may not use this file except in compliance with the License.
 *  You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 *  Unless required by applicable law or agreed to in writing, software
 *  distributed under the License is distributed on an "AS IS" BASIS,
 *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *  See the License for the specific language governing permissions and
 *  limitations under the License.
 */

import { HumanoidParticleField } from '@/components/humanoid-particle-field';
import '@/components/memory-drawer/memory-drawer.css';
import MemorySky from '@/components/memory-sky';
import ScrollExpand from '@/components/scroll-expand';
import { useIsDarkTheme } from '@/components/theme-provider';
import { Button } from '@/components/ui/button';
import { Spin } from '@/components/ui/spin';
import {
  useConsolidate,
  useHindsightStats,
} from '@/hooks/use-hindsight-request';
import { HindsightStatus } from '@/interfaces/database/hindsight';
import { formatTime, prettyJson } from '@/utils/hindsight-util';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

type OverviewTabProps = {
  status?: HindsightStatus;
  bank: string;
};

/**
 * The overview draws the engine as a small universe rather than a wall of
 * cards: the numbers a reader came for are still here, but they wait in the
 * drawer on the right edge until the pointer asks for them.
 */
const OverviewTab = ({ status, bank }: OverviewTabProps) => {
  const { t } = useTranslation();
  const { data: stats, isLoading } = useHindsightStats(bank);
  const consolidate = useConsolidate(bank);
  // Both dark and light themes render the sculpted humanoid particle bust.
  const isDark = useIsDarkTheme();
  const [activeCard, setActiveCard] = useState<string | null>(null);

  const rows: { label: string; value: string; wide?: boolean }[] = [
    { label: t('hindsight.backend'), value: status?.backend || '-' },
    { label: t('hindsight.bank'), value: status?.bank || '-' },
    { label: t('hindsight.dbPath'), value: status?.db_path || '-', wide: true },
    {
      label: t('hindsight.vectorBackend'),
      value: status?.vector_backend || '-',
    },
    { label: t('hindsight.vectorIndex'), value: status?.vector_index || '-' },
    { label: t('hindsight.budget'), value: status?.budget || '-' },
    {
      label: t('hindsight.maxTokens'),
      value: String(status?.max_tokens ?? '-'),
    },
    { label: t('hindsight.topK'), value: String(status?.top_k ?? '-') },
    {
      label: t('hindsight.retainAsync'),
      value: status?.retain_async ? t('hindsight.yes') : t('hindsight.no'),
    },
    {
      label: t('hindsight.preferObservations'),
      value: status?.prefer_observations ? t('hindsight.yes') : t('hindsight.no'),
    },
    {
      label: t('hindsight.defense'),
      value: status?.defense ? t('hindsight.yes') : t('hindsight.no'),
    },
    {
      label: t('hindsight.consolidateAfter'),
      value: String(status?.consolidate_after ?? '-'),
    },
    {
      label: t('hindsight.chunkChars'),
      value: String(status?.chunk_chars ?? '-'),
    },
  ];

  const statEntries =
    stats && typeof stats === 'object' && !Array.isArray(stats)
      ? Object.entries(stats as Record<string, unknown>).filter(
          ([, val]) =>
            typeof val === 'number' ||
            (typeof val === 'string' && val.length <= 28),
        )
      : [];

  const handleConsolidate = useCallback(() => {
    consolidate.mutate();
  }, [consolidate]);

  const cards = [
    {
      key: 'config',
      label: t('hindsight.configTitle'),
      subtitle: status?.backend ? `${status.backend} · ${status.bank || bank}` : undefined,
    },
    {
      key: 'stats',
      label: t('hindsight.statsTitle'),
      subtitle: status?.enabled ? t('hindsight.consolidate') : undefined,
    },
  ];

  return (
    <MemorySky className={isDark ? undefined : 'memory-sky--ink'}>
      <ScrollExpand
        media={<HumanoidParticleField className="memory-sky__field" isDark={isDark} />}
        accent="overview"
        cards={cards}
        activeCardKey={activeCard}
        onSelectCard={setActiveCard}
      >
        <section
          className="memory-drawer__section"
          style={{ display: activeCard === 'config' ? 'grid' : 'none' }}
        >
          <h2 className="memory-drawer__title">{t('hindsight.configTitle')}</h2>
          <p className="memory-drawer__note">{t('hindsight.configHint')}</p>
          <dl className="memory-drawer__rows">
            {rows.map((row) => (
              <div
                key={row.label}
                className={
                  row.wide ? 'min-w-0 memory-drawer__row--wide' : 'min-w-0'
                }
              >
                <dt className="memory-drawer__label">{row.label}</dt>
                <dd className="memory-drawer__value" title={row.value}>
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
          {status?.error && (
            <p className="memory-drawer__error">{status.error}</p>
          )}
        </section>

        <section
          className="memory-drawer__section"
          style={{ display: activeCard === 'stats' ? 'grid' : 'none' }}
        >
          <div className="memory-drawer__section-head">
            <h2 className="memory-drawer__title">{t('hindsight.statsTitle')}</h2>
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={handleConsolidate}
              disabled={consolidate.isPending || !status?.enabled}
            >
              {t('hindsight.consolidate')}
            </Button>
          </div>
          <p className="memory-drawer__note">{t('hindsight.statsHint')}</p>
          {isLoading ? (
            <Spin />
          ) : (
            <div className="grid gap-3">
              {statEntries.length > 0 && (
                <div className="se-kpi-grid">
                  {statEntries.slice(0, 8).map(([key, val]) => (
                    <div key={key} className="se-kpi-card">
                      <span className="truncate text-[11px] font-medium text-text-secondary">
                        {key.replace(/_/g, ' ')}
                      </span>
                      <span className="truncate text-base font-semibold text-text-primary">
                        {String(val)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {stats &&
              (!Array.isArray(stats) || stats.length > 0) &&
              (typeof stats !== 'object' || Object.keys(stats).length > 0) ? (
                <pre className="memory-drawer__stats">{prettyJson(stats)}</pre>
              ) : (
                <div className="se-empty-box">{t('hindsight.empty')}</div>
              )}
            </div>
          )}
          {status && (
            <p className="memory-drawer__note">
              {t('hindsight.healthCheckedAt', {
                time: formatTime(Date.now()),
              })}
            </p>
          )}
        </section>
      </ScrollExpand>
    </MemorySky>
  );
};

export default OverviewTab;