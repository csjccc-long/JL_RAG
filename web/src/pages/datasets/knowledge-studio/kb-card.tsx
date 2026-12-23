import { cn } from '@/lib/utils';
import { MoreButton } from '@/components/more-button';
import { SharedBadge } from '@/components/shared-badge';
import { useNavigatePage } from '@/hooks/logic-hooks/navigate-hooks';
import { IDataset } from '@/interfaces/database/dataset';
import { requestDatasetBeeTransition } from '@/layouts/components/dataset-bee-transition';
import { ArrowLeftRight, Crown } from 'lucide-react';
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
import { ChessPieceThumb } from './chess-thumb';
import { KnowledgeThumb } from './thumb';

export type KnowledgeCardProps = {
  dataset: IDataset;
  accent?: boolean;
  staggerIndex?: number;
  /** 是否为离线演示实体（不执行跳转） */
  isDemo?: boolean;
  /** 当前实体绑定的棋子模型路径（用于展示侧 45° 真实雕塑照片） */
  chessModelUrl?: string;
  /** 当前序号与总数 */
  entityIndex?: number;
  entityTotal?: number;
  /** 是否处于棋子轮播平铺态 */
  carouselActive?: boolean;
  /** 点击切换知识库实体按钮回调 */
  onToggleCarousel?: () => void;
} & Pick<ReturnType<typeof useRenameDataset>, 'showDatasetRenameModal'>;

export function KnowledgeCard({
  dataset,
  accent = false,
  staggerIndex = 0,
  isDemo = false,
  chessModelUrl,
  entityIndex = 0,
  entityTotal = 1,
  carouselActive = false,
  onToggleCarousel,
  showDatasetRenameModal,
}: KnowledgeCardProps) {
  const { t, i18n } = useTranslation();
  const { navigateToDataset } = useNavigatePage();
  const openDataset = navigateToDataset(dataset.id);
  const ready = dataset.status === '1';

  const triggerOpen = useCallback(
    (originX?: number, originY?: number) => {
      if (isDemo) return;
      const started = requestDatasetBeeTransition({
        commit: openDataset,
        originX,
        originY,
      });
      if (!started) {
        openDataset();
      }
    },
    [isDemo, openDataset],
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

  const handleSwitchClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      onToggleCarousel?.();
    },
    [onToggleCarousel],
  );

  const glyphCount = Math.min(
    5,
    Math.max(1, Math.ceil(countOf(dataset.document_count) / 8)),
  );

  return (
    <article
      className={cn('ks-kb ks-kb--single group', carouselActive && 'is-flattened')}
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
        {!isDemo && (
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
        )}
      </div>

      <div className={cn('ks-kb__thumb', accent && 'ks-kb__thumb--accent')}>
        {chessModelUrl ? (
          <ChessPieceThumb modelUrl={chessModelUrl} alt={`${dataset.name} 棋子侧45度视图`} />
        ) : (
          <KnowledgeThumb count={glyphCount} accent={accent} />
        )}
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

      {onToggleCarousel && (
        <div className="ks-kb__switch-bar">
          <span className="ks-kb__entity-meta">
            <Crown size={12} />
            实体 {entityIndex + 1} / {Math.max(1, entityTotal)}
          </span>
          <button
            type="button"
            className={cn(
              'ks-kb__switch-btn',
              carouselActive && 'is-active',
            )}
            onClick={handleSwitchClick}
          >
            <ArrowLeftRight size={13} />
            {carouselActive ? '放下棋子' : '切换知识库'}
          </button>
        </div>
      )}
    </article>
  );
}