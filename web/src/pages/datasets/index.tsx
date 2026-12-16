import { FilterButton } from '@/components/list-filter-bar';
import { FilterPopover } from '@/components/list-filter-bar/filter-popover';
import { RenameDialog } from '@/components/rename-dialog';
import { Button } from '@/components/ui/button';
import { RAGFlowPagination } from '@/components/ui/ragflow-pagination';
import { Spin } from '@/components/ui/spin';
import { useGoToPreviousPageOnEmpty } from '@/hooks/logic-hooks';
import { useFetchNextKnowledgeListByPage } from '@/hooks/use-knowledge-request';
import { useQueryClient } from '@tanstack/react-query';
import { pick } from 'lodash';
import { Database, Plus, RotateCw, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { DatasetCreatingDialog } from './dataset-creating-dialog';
import { useSaveKnowledge } from './hooks';
import { countOf, formatRelativeTime, toTimestamp } from './knowledge-studio/format';
import { KnowledgeCard } from './knowledge-studio/kb-card';
import { DatasetMelliBee } from './knowledge-studio/melli-bee';
import { OverviewCard } from './knowledge-studio/overview-card';
import { KnowledgeHall } from './knowledge-studio/scene';
import { useRenameDataset } from './use-rename-dataset';
import { useSelectOwners } from './use-select-owners';
import './knowledge-studio/studio.css';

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

  const handleCreate = useCallback(() => {
    showModal();
  }, [showModal]);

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

  const latestUpdate = useMemo(
    () =>
      datasets.reduce(
        (latest, dataset) => Math.max(latest, toTimestamp(dataset.update_time) ?? 0),
        0,
      ),
    [datasets],
  );

  const maxDocuments = useMemo(
    () =>
      datasets.reduce(
        (total, dataset) => Math.max(total, countOf(dataset.document_count)),
        0,
      ),
    [datasets],
  );

  const totals = useMemo(() => {
    const hasWholeCollection = datasets.length >= (total_datasets ?? 0);
    if (!hasWholeCollection) {
      return { documents: undefined, chunks: undefined };
    }
    return datasets.reduce(
      (result, dataset) => ({
        documents: (result.documents ?? 0) + countOf(dataset.document_count),
        chunks: (result.chunks ?? 0) + countOf(dataset.chunk_count),
      }),
      { documents: 0, chunks: 0 } as {
        documents?: number;
        chunks?: number;
      },
    );
  }, [datasets, total_datasets]);

  const recentDatasets = useMemo(
    () =>
      [...datasets]
        .sort(
          (left, right) =>
            (toTimestamp(right.update_time) ?? 0) -
            (toTimestamp(left.update_time) ?? 0),
        )
        .slice(0, 3),
    [datasets],
  );

  const accentDatasetId = useMemo(() => {
    if (datasets.length < 2) {
      return undefined;
    }
    return datasets.reduce((accent, dataset) =>
      countOf(dataset.document_count) > countOf(accent.document_count)
        ? dataset
        : accent,
    ).id;
  }, [datasets]);

  const subtitle = total_datasets
    ? t('datasetStudio.subtitle', {
        count: total_datasets,
        time: formatRelativeTime(latestUpdate),
      })
    : t('datasetStudio.subtitleEmpty');

  const hallLabel = datasets.length
    ? t('datasetStudio.hallLabel', { count: maxDocuments })
    : t('datasetStudio.hallLabelEmpty');

  const ownerFilter = filterValue?.owner;
  const ownerCount = Array.isArray(ownerFilter) ? ownerFilter.length : 0;
  const showFilter = owners.length > 0;

  return (
    <>
      <article className="ks-page" data-testid="datasets-list">
        <header className="ks-header">
          <div className="ks-brand">
            <span className="ks-brand__mark">
              <Database />
            </span>
            <div className="ks-brand__text">
              <h1 className="ks-brand__title">{t('header.dataset')}</h1>
              <p className="ks-brand__subtitle">{subtitle}</p>
            </div>
          </div>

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
          <KnowledgeHall label={hallLabel} />
        </div>
        <div className="ks-stage" />

        {loading && !datasets.length ? (
          <div className="ks-cards ks-cards--center">
            <div className="ks-empty">
              <div className="ks-loading">
                <Spin size="large" />
              </div>
            </div>
          </div>
        ) : datasets.length ? (
          <div className="ks-cards">
            {datasets.map((dataset, index) => (
              <KnowledgeCard
                key={dataset.id}
                dataset={dataset}
                accent={dataset.id === accentDatasetId}
                showDatasetRenameModal={showDatasetRenameModal}
                staggerIndex={index}
              />
            ))}
            <OverviewCard
              total={total_datasets ?? 0}
              documents={totals.documents}
              chunks={totals.chunks}
              recent={recentDatasets}
              onCreate={handleCreate}
              staggerIndex={datasets.length}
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

      <DatasetMelliBee />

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