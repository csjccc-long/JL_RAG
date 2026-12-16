import { cn } from '@/lib/utils';
import { MoreButton } from '@/components/more-button';
import { SharedBadge } from '@/components/shared-badge';
import { useNavigatePage } from '@/hooks/logic-hooks/navigate-hooks';
import { IDataset } from '@/interfaces/database/dataset';
import { requestDatasetBeeTransition } from '@/layouts/components/dataset-bee-transition';
import { CSSProperties, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { DatasetDropdown } from '../dataset-dropdown';
import { useRenameDataset } from '../use-rename-dataset';
import {
  countOf,
  formatCount,
  formatDatasetCode,
  formatEmbeddingModel,
  formatRelativeTime,
} from './format';
import { KnowledgeThumb } from './thumb';

export type KnowledgeCardProps = {
  dataset: IDataset;
  accent?: boolean;
  staggerIndex?: number;
} & Pick<ReturnType<typeof useRenameDataset>, 'showDatasetRenameModal'>;

export function KnowledgeCard({
  dataset,
  accent = false,
  staggerIndex = 0,
  showDatasetRenameModal,
}: KnowledgeCardProps) {
  const { t, i18n } = useTranslation();
  const { navigateToDataset } = useNavigatePage();
  const openDataset = navigateToDataset(dataset.id);
  const ready = dataset.status === '1';

  const triggerOpen = useCallback(
    (originX?: number, originY?: number) => {
      const started = requestDatasetBeeTransition({
        commit: openDataset,
        originX,
        originY,
      });
      if (!started) {
        openDataset();
      }
    },
    [openDataset],
  );

  const handleOpen = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      triggerOpen(event.clientX, event.clientY);
    },
    [triggerOpen],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        triggerOpen(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5);
      }
    },
    [triggerOpen],
  );

  const handleMoreClick = useCallback((event: React.MouseEvent) => {
    event.stopPropagation();
  }, []);

  const handleMoreKeyDown = useCallback((event: React.KeyboardEvent) => {
    event.stopPropagation();
  }, []);

  const glyphCount = Math.min(
    5,
    Math.max(1, Math.ceil(countOf(dataset.document_count) / 8)),
  );

  return (
    <article
      className="ks-kb group"
      style={
        { '--ks-card-idx': Math.min(staggerIndex, 12) } as CSSProperties
      }
      role="button"
      tabIndex={0}
      aria-label={dataset.name}
      onClick={handleOpen}
      onKeyDown={handleKeyDown}
    >
      <div className="ks-kb__head">
        <h3 className="ks-kb__title" title={dataset.name}>
          {dataset.name}
        </h3>
        <span
          className={cn(
            'ks-kb__badge',
            ready ? 'ks-kb__badge--ready' : 'ks-kb__badge--idle',
          )}
        >
          <span className="ks-kb__dot" />
          {ready ? t('datasetStudio.ready') : t('datasetStudio.idle')}
        </span>
        <span
          className="ks-kb__more"
          onClick={handleMoreClick}
          onKeyDown={handleMoreKeyDown}
        >
          <DatasetDropdown
            dataset={dataset}
            showDatasetRenameModal={showDatasetRenameModal}
          >
            <MoreButton className="opacity-100" />
          </DatasetDropdown>
        </span>
      </div>

      <div className={cn('ks-kb__thumb', accent && 'ks-kb__thumb--accent')}>
        <KnowledgeThumb count={glyphCount} accent={accent} />
      </div>

      <div className="ks-kb__code">
        <span>{formatDatasetCode(dataset.id)}</span>
        <SharedBadge>{dataset.nickname}</SharedBadge>
      </div>

      <div className="ks-kb__stats">
        <div className="ks-kb__stat">
          <span className="ks-kb__stat-label">
            {t('datasetStudio.documents')}
          </span>
          <span className="ks-kb__stat-value">
            {formatCount(dataset.document_count, i18n.language)}
          </span>
        </div>
        <div className="ks-kb__stat">
          <span className="ks-kb__stat-label">{t('datasetStudio.chunks')}</span>
          <span className="ks-kb__stat-value">
            {formatCount(dataset.chunk_count, i18n.language)}
          </span>
        </div>
        <div className="ks-kb__stat">
          <span className="ks-kb__stat-label">
            {t('datasetStudio.embeddingModel')}
          </span>
          <span className="ks-kb__stat-value">
            {formatEmbeddingModel(dataset.embedding_model_name) ||
              formatEmbeddingModel(dataset.embedding_model) ||
              '—'}
          </span>
        </div>
        <div className="ks-kb__stat">
          <span className="ks-kb__stat-label">
            {t('datasetStudio.updatedAt')}
          </span>
          <span className="ks-kb__stat-value">
            {formatRelativeTime(dataset.update_time) || '—'}
          </span>
        </div>
      </div>
    </article>
  );
}