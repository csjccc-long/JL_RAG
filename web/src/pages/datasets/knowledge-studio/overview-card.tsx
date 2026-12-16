import { IDataset } from '@/interfaces/database/dataset';
import { ArrowRight, Check, Database, Layers, Plus } from 'lucide-react';
import { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { countOf, formatCount, formatRelativeTime } from './format';

interface OverviewCardProps {
  total: number;
  documents?: number;
  chunks?: number;
  recent: IDataset[];
  onCreate: () => void;
  staggerIndex?: number;
}

export function OverviewCard({
  total,
  documents,
  chunks,
  recent,
  onCreate,
  staggerIndex = 0,
}: OverviewCardProps) {
  const { t, i18n } = useTranslation();
  const formatTotal = (value?: number) =>
    typeof value === 'number' ? formatCount(value, i18n.language) : '—';

  return (
    <section
      className="ks-overview"
      style={
        { '--ks-card-idx': Math.min(staggerIndex, 12) } as CSSProperties
      }
    >
      <header className="ks-overview__head">
        <h2 className="ks-overview__title">
          <Layers className="ks-overview__icon" />
          {t('datasetStudio.overview')}
        </h2>
        <span className="ks-overview__count">
          {t('datasetStudio.overviewCount', { count: total })}
        </span>
      </header>

      <div className="ks-overview__body">
        <button type="button" className="ks-create" onClick={onCreate}>
          <span className="ks-create__icon">
            <Plus />
          </span>
          <span className="ks-create__title">
            {t('datasetStudio.createTitle')}
          </span>
          <span className="ks-create__hint">
            {t('datasetStudio.createHint')}
          </span>
          <span className="ks-create__cta">
            {t('datasetStudio.createAction')}
            <ArrowRight size={12} />
          </span>
        </button>

        <div className="ks-recent">
          <span className="ks-recent__label">{t('datasetStudio.recent')}</span>
          {recent.length ? (
            recent.map((dataset) => (
              <div className="ks-recent__item" key={dataset.id}>
                <span className="ks-recent__glyph">
                  <Database />
                </span>
                <span className="ks-recent__text">
                  <span className="ks-recent__name">{dataset.name}</span>
                  <span className="ks-recent__meta">
                    {t('datasetStudio.recentMeta', {
                      count: countOf(dataset.document_count),
                      time: formatRelativeTime(dataset.update_time),
                    })}
                  </span>
                </span>
                <Check className="ks-recent__check" />
              </div>
            ))
          ) : (
            <span className="ks-recent__meta">
              {t('datasetStudio.recentEmpty')}
            </span>
          )}
        </div>
      </div>

      <div className="ks-overview__totals">
        <div className="ks-total">
          <span className="ks-total__value">{formatTotal(total)}</span>
          <span className="ks-total__label">
            {t('datasetStudio.totalKnowledgeBases')}
          </span>
        </div>
        <div className="ks-total">
          <span className="ks-total__value">{formatTotal(documents)}</span>
          <span className="ks-total__label">
            {t('datasetStudio.totalDocuments')}
          </span>
        </div>
        <div className="ks-total">
          <span className="ks-total__value">{formatTotal(chunks)}</span>
          <span className="ks-total__label">
            {t('datasetStudio.totalChunks')}
          </span>
        </div>
      </div>
    </section>
  );
}
