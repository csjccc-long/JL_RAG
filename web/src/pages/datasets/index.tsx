import { FilterButton } from '@/components/list-filter-bar';
import { FilterPopover } from '@/components/list-filter-bar/filter-popover';
import { RenameDialog } from '@/components/rename-dialog';
import { Button } from '@/components/ui/button';
import { RAGFlowPagination } from '@/components/ui/ragflow-pagination';
import { Spin } from '@/components/ui/spin';
import { useGoToPreviousPageOnEmpty } from '@/hooks/logic-hooks';
import { useNavigatePage } from '@/hooks/logic-hooks/navigate-hooks';
import { useFetchNextKnowledgeListByPage } from '@/hooks/use-knowledge-request';
import { IDataset } from '@/interfaces/database/dataset';
import { useQueryClient } from '@tanstack/react-query';
import { pick } from 'lodash';
import {
  ChevronLeft,
  ChevronRight,
  Crown,
  Database,
  Plus,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { DatasetCreatingDialog } from './dataset-creating-dialog';
import { useSaveKnowledge } from './hooks';
import { countOf, toTimestamp } from './knowledge-studio/format';
import { KnowledgeCard } from './knowledge-studio/kb-card';
import { OverviewCard } from './knowledge-studio/overview-card';
import {
  CHESS_MODEL_URLS,
  CHESS_PIECE_COUNT,
  CHESS_PIECE_LABELS,
  KnowledgeHall,
} from './knowledge-studio/scene';
import { StatusBoardCard } from './knowledge-studio/status-board-card';
import { useRenameDataset } from './use-rename-dataset';
import { useSelectOwners } from './use-select-owners';
import './knowledge-studio/studio.css';

/** 离线无后端数据时的示例知识库实体，保证单实体卡片与棋子轮播完整可体验 */
const DEMO_DATASETS: IDataset[] = [
  {
    id: 'demo-kb-finance-01',
    name: '金流财务与风控知识库',
    status: '1',
    document_count: 38,
    chunk_count: 1420,
    embedding_model_name: 'bge-large-zh-v1.5',
    nickname: '财务风控组',
    update_time: Date.now() - 1000 * 60 * 18,
  } as unknown as IDataset,
  {
    id: 'demo-kb-erp-02',
    name: 'ERP 供应链与仓储制度库',
    status: '1',
    document_count: 24,
    chunk_count: 896,
    embedding_model_name: 'text-embedding-3-large',
    nickname: '供应链中心',
    update_time: Date.now() - 1000 * 60 * 95,
  } as unknown as IDataset,
  {
    id: 'demo-kb-tax-03',
    name: '企业税务合规与审计指南',
    status: '1',
    document_count: 19,
    chunk_count: 642,
    embedding_model_name: 'bge-m3',
    nickname: '合规法务部',
    update_time: Date.now() - 1000 * 60 * 240,
  } as unknown as IDataset,
];

export default function Datasets() {
  const { t } = useTranslation();
  const {
    visible,
    hideModal,
    showModal,
    onCreateOk,
    loading: creatingLoading,
  } = useSaveKnowledge();

  const {
    kbs,
    total_datasets,
    pagination,
    setPagination,
    handleInputChange,
    searchString,
    filterValue,
    handleFilterSubmit,
    loading,
    refetch,
  } = useFetchNextKnowledgeListByPage();

  const owners = useSelectOwners();

  const {
    datasetRenameLoading,
    initialDatasetName,
    onDatasetRenameOk,
    datasetRenameVisible,
    hideDatasetRenameModal,
    showDatasetRenameModal,
  } = useRenameDataset();

  const handlePageChange = useCallback(
    (page: number, pageSize?: number) => {
      setPagination({ page, pageSize });
    },
    [setPagination],
  );
  useGoToPreviousPageOnEmpty(kbs?.length, loading);

  const handleRefresh = useCallback(() => {
    refetch();
  }, [refetch]);

  const { navigateToDataset } = useNavigatePage();
  const [toppleActive, setToppleActive] = useState(false);
  const toppleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toppleTimerRef.current !== null) {
        window.clearTimeout(toppleTimerRef.current);
      }
    };
  }, []);

  const handleCreate = useCallback(
    (_droppedFiles?: File[]) => {
      showModal();
    },
    [showModal],
  );

  const [searchUrl, setSearchUrl] = useSearchParams();
  const isCreate = searchUrl.get('isCreate') === 'true';
  const queryClient = useQueryClient();
  useEffect(() => {
    if (isCreate) {
      queryClient.invalidateQueries({ queryKey: ['tenantInfo'] });
      showModal();
      searchUrl.delete('isCreate');
      setSearchUrl(searchUrl);
    }
  }, [isCreate, showModal, searchUrl, setSearchUrl, queryClient]);

  const datasets = useMemo(() => kbs ?? [], [kbs]);
  const isDemoMode = !loading && datasets.length === 0 && !searchString;
  const displayDatasets = useMemo(
    () => (datasets.length > 0 ? datasets : isDemoMode ? DEMO_DATASETS : []),
    [datasets, isDemoMode],
  );

  // 当前聚焦展示的唯一知识库实体索引 & 棋子轮播状态
  const [activeEntityIdx, setActiveEntityIdx] = useState(0);
  const [carouselActive, setCarouselActive] = useState(false);
  const [carouselSwapCount, setCarouselSwapCount] = useState(0);
  // 初始化即随机打乱 9 枚棋子映射顺序，每一枚棋子代表一个知识库实体（卡片侧 45° 照片与轮播主角 1:1 同步）
  const [pieceOrder, setPieceOrder] = useState<number[]>(() => {
    const arr = Array.from({ length: CHESS_PIECE_COUNT }, (_, i) => i);
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  });

  const safeEntityIdx =
    displayDatasets.length > 0 ? activeEntityIdx % displayDatasets.length : 0;
  const activeDataset = displayDatasets[safeEntityIdx];
  const focusedPieceIndex = pieceOrder[safeEntityIdx % pieceOrder.length] ?? 0;

  const handleToggleCarousel = useCallback(() => {
    setCarouselActive((prev) => {
      if (!prev) {
        // 首次进入棋子轮播：洗牌随机挑选一枚棋子作为起始主角，每一枚代表一个知识库实体
        const shuffled = Array.from({ length: CHESS_PIECE_COUNT }, (_, i) => i);
        for (let i = shuffled.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = shuffled[i];
          shuffled[i] = shuffled[j];
          shuffled[j] = tmp;
        }
        setPieceOrder(shuffled);
        setCarouselSwapCount(0);
        return true;
      }
      return false;
    });
  }, []);

  const handleStepCarousel = useCallback(
    (delta: number) => {
      if (displayDatasets.length <= 1) return;
      setActiveEntityIdx(
        (prev) => (prev + delta + displayDatasets.length) % displayDatasets.length,
      );
      setCarouselSwapCount((c) => c + 1);
    },
    [displayDatasets.length],
  );

  // 支持键盘左右方向键轮播棋子、ESC 放下棋子退出轮播
  useEffect(() => {
    if (!carouselActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleStepCarousel(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStepCarousel(-1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setCarouselActive(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [carouselActive, handleStepCarousel]);

  const handleEnterDataset = useCallback(
    (dataset: IDataset) => {
      if (toppleActive) return;
      setCarouselActive(false);
      setToppleActive(true);
      if (toppleTimerRef.current !== null) {
        window.clearTimeout(toppleTimerRef.current);
      }
      if (isDemoMode) {
        // 演示模式下完整展示 1.75s 从中心推倒全部棋子的物理动画后自动复位
        toppleTimerRef.current = window.setTimeout(() => {
          setToppleActive(false);
          toppleTimerRef.current = null;
        }, 1750);
      } else {
        // 真实知识库：中心推倒物理动画高潮处平滑进入知识库详情页
        toppleTimerRef.current = window.setTimeout(() => {
          navigateToDataset(dataset.id)();
          toppleTimerRef.current = null;
        }, 1050);
      }
    },
    [isDemoMode, navigateToDataset, toppleActive],
  );

  const totals = useMemo(() => {
    return displayDatasets.reduce(
      (result, dataset) => ({
        documents: result.documents + countOf(dataset.document_count),
        chunks: result.chunks + countOf(dataset.chunk_count),
      }),
      { documents: 0, chunks: 0 },
    );
  }, [displayDatasets]);

  const recentDatasets = useMemo(
    () =>
      [...displayDatasets]
        .sort(
          (left, right) =>
            (toTimestamp(right.update_time) ?? 0) -
            (toTimestamp(left.update_time) ?? 0),
        )
        .slice(0, 3),
    [displayDatasets],
  );

  const maxDocuments = useMemo(
    () =>
      displayDatasets.reduce(
        (total, dataset) => Math.max(total, countOf(dataset.document_count)),
        0,
      ),
    [displayDatasets],
  );

  const accentDatasetId = activeDataset?.id;

  const hallLabel = displayDatasets.length
    ? t('datasetStudio.hallLabel', { count: maxDocuments })
    : t('datasetStudio.hallLabelEmpty');

  const ownerFilter = filterValue?.owner;
  const ownerCount = Array.isArray(ownerFilter) ? ownerFilter.length : 0;
  const showFilter = owners.length > 0;

  return (
    <>
      <article className="ks-page" data-testid="datasets-list">
        <header className="ks-header">
          <div className="ks-search">
            <Search className="ks-search__icon" />
            <input
              className="ks-search__input"
              type="search"
              value={searchString}
              onChange={handleInputChange}
              placeholder={t('datasetStudio.searchPlaceholder')}
              aria-label={t('datasetStudio.searchPlaceholder')}
            />
            {showFilter && (
              <FilterPopover
                value={filterValue}
                onChange={handleFilterSubmit}
                filters={owners}
              >
                <FilterButton
                  variant="ghost"
                  size="icon"
                  count={ownerCount}
                  className="ks-search__filter"
                />
              </FilterPopover>
            )}
          </div>

          <div className="ks-actions">
            <Button
              variant="outline"
              size="icon"
              className="ks-refresh"
              onClick={handleRefresh}
              aria-label={t('datasetStudio.refresh')}
              title={t('datasetStudio.refresh')}
            >
              <RotateCw className={loading ? 'animate-spin' : undefined} />
            </Button>
            <div className="ks-actions__create-wrap">
              <Button className="ks-actions__create" onClick={handleCreate}>
                <Plus className="size-[1em]" />
                {t('knowledgeList.createKnowledgeBase')}
              </Button>
            </div>
          </div>
        </header>

        <div className="ks-backdrop" aria-hidden="true">
          <KnowledgeHall
            label={hallLabel}
            carouselActive={carouselActive}
            focusedPieceIndex={focusedPieceIndex}
            carouselSwapCount={carouselSwapCount}
            toppleActive={toppleActive}
          />
        </div>
        <div className="ks-stage" />

        {carouselActive && !toppleActive && activeDataset && (
          <div className="ks-carousel-dock" role="region" aria-label="棋子知识库轮播控制">
            <button
              type="button"
              className="ks-carousel-dock__btn"
              onClick={() => handleStepCarousel(-1)}
            >
              <ChevronLeft size={14} />
              上一枚
            </button>
            <div className="ks-carousel-dock__info">
              <Crown size={14} />
              <span>{activeDataset.name}</span>
              <span className="ks-carousel-dock__count">
                {CHESS_PIECE_LABELS[focusedPieceIndex] ?? '雕塑棋子'} ·{' '}
                {safeEntityIdx + 1}/{displayDatasets.length}
              </span>
            </div>
            <button
              type="button"
              className="ks-carousel-dock__btn"
              onClick={() => handleStepCarousel(1)}
            >
              下一枚
              <ChevronRight size={14} />
            </button>
            <button
              type="button"
              className="ks-carousel-dock__btn ks-carousel-dock__btn--exit"
              onClick={() => setCarouselActive(false)}
            >
              <X size={13} />
              放下棋子
            </button>
          </div>
        )}

        {loading && !displayDatasets.length ? (
          <div className="ks-cards ks-cards--center">
            <div className="ks-empty">
              <div className="ks-loading">
                <Spin size="large" />
              </div>
            </div>
          </div>
        ) : activeDataset ? (
          <div
            className={`ks-cards ks-cards--dock${carouselActive || toppleActive ? ' ks-cards--carousel' : ''}`}
          >
            {/* 左边两张卡片：左下角运行状态看板 + 当前唯一知识库实例卡片 */}
            <div className="ks-cards__left">
              <StatusBoardCard
                activeDataset={activeDataset}
                total={total_datasets || displayDatasets.length}
                connected={!isDemoMode}
                flattened={carouselActive || toppleActive}
                staggerIndex={0}
              />

              <KnowledgeCard
                key={activeDataset.id}
                dataset={activeDataset}
                accent={activeDataset.id === accentDatasetId}
                isDemo={isDemoMode}
                chessModelUrl={CHESS_MODEL_URLS[focusedPieceIndex]}
                entityIndex={safeEntityIdx}
                entityTotal={displayDatasets.length}
                carouselActive={carouselActive}
                flattened={carouselActive || toppleActive}
                onToggleCarousel={handleToggleCarousel}
                onEnterDataset={handleEnterDataset}
                showDatasetRenameModal={showDatasetRenameModal}
                staggerIndex={1}
              />
            </div>

            {/* 右边大看板卡片：直接拖拽文件新建知识库 + 各知识库切块进度 + 总览统计 */}
            <OverviewCard
              total={total_datasets || displayDatasets.length}
              documents={totals.documents}
              chunks={totals.chunks}
              recent={recentDatasets}
              onCreate={handleCreate}
              flattened={carouselActive || toppleActive}
              staggerIndex={2}
            />
          </div>
        ) : (
          <div className="ks-cards ks-cards--center">
            <div className="ks-empty">
              <span className="ks-empty__icon">
                <Database />
              </span>
              <h2 className="ks-empty__title">
                {searchString
                  ? t('datasetStudio.noResultTitle')
                  : t('datasetStudio.emptyTitle')}
              </h2>
              <p className="ks-empty__hint">
                {searchString
                  ? t('datasetStudio.noResultHint')
                  : t('datasetStudio.emptyHint')}
              </p>
              {!searchString && (
                <Button className="ks-empty__action" onClick={handleCreate}>
                  <Plus className="size-[1em]" />
                  {t('knowledgeList.createKnowledgeBase')}
                </Button>
              )}
            </div>
          </div>
        )}

        {datasets.length > 0 && (
          <footer className="ks-footer">
            <RAGFlowPagination
              {...pick(pagination, 'current', 'pageSize')}
              total={total_datasets}
              onChange={handlePageChange}
            />
          </footer>
        )}
      </article>

      {visible && (
        <DatasetCreatingDialog
          hideModal={hideModal}
          onOk={onCreateOk}
          loading={creatingLoading}
        ></DatasetCreatingDialog>
      )}
      {datasetRenameVisible && (
        <RenameDialog
          hideModal={hideDatasetRenameModal}
          onOk={onDatasetRenameOk}
          initialName={initialDatasetName}
          loading={datasetRenameLoading}
        ></RenameDialog>
      )}
    </>
  );
}