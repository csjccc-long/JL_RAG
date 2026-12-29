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

import { CardContainer } from '@/components/card-container';
import { EmptyCardType } from '@/components/empty/constant';
import { EmptyAppCard } from '@/components/empty/empty';
import ListFilterBar from '@/components/list-filter-bar';
import { MosaicReveal } from '@/components/mosaic-reveal';
import { RenameDialog } from '@/components/rename-dialog';
import { Button } from '@/components/ui/button';
import { RAGFlowPagination } from '@/components/ui/ragflow-pagination';
import { useTranslate } from '@/hooks/common-hooks';
import { useGoToPreviousPageOnEmpty } from '@/hooks/logic-hooks';
import { useNavigatePage } from '@/hooks/logic-hooks/navigate-hooks';
import { requestSearchPaperBurnTransition } from '@/layouts/components/search-paper-burn-transition';
import { cn } from '@/lib/utils';
import { buildOwnersFilter } from '@/utils/list-filter-util';
import { pick } from 'lodash';
import { Plus, Sparkles } from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useFetchSearchList, useRenameSearch } from './hooks';
import { SearchCard } from './search-card';
import './search-entrance.css';

const SearchPokerIntro = lazy(() => import('./search-poker-intro'));

export default function SearchList() {
  // const { data } = useFetchFlowList();
  const { t } = useTranslate('search');
  const { t: tc } = useTranslate('common');
  const { navigateToSearch } = useNavigatePage();

  // 点击具体搜索卡片时：将整个界面当做一张纸从右下角点燃（含多点燃烧孔洞与手绘撞色火焰），烧穿露出具体搜索页
  const handleEnterSearch = useCallback(
    (id: string) => {
      const commit = () => navigateToSearch(id)();
      const started = requestSearchPaperBurnTransition({ commit });
      if (!started) {
        commit();
      }
    },
    [navigateToSearch],
  );
  // const [isEdit, setIsEdit] = useState(false);
  const {
    data: list,
    isLoading,
    pagination,
    searchString,
    handleInputChange,
    setPagination,
    refetch: refetchList,
    filterValue,
    handleFilterSubmit,
  } = useFetchSearchList();
  const owners = [
    buildOwnersFilter(list?.data?.search_apps ?? [], undefined, tc('owner')),
  ];
  const {
    openCreateModal,
    showSearchRenameModal,
    hideSearchRenameModal,
    searchRenameLoading,
    onSearchRenameOk,
    initialSearchName,
  } = useRenameSearch();

  // const handleSearchChange = (value: string) => {
  //   console.log(value);
  // };
  const onSearchRenameConfirm = (name: string) => {
    onSearchRenameOk(name, () => {
      refetchList();
    });
  };
  const openCreateModalFun = useCallback(() => {
    // setIsEdit(false);
    showSearchRenameModal();
  }, [showSearchRenameModal]);
  const handlePageChange = useCallback(
    (page: number, pageSize?: number) => {
      setPagination({ page, pageSize });
    },
    [setPagination],
  );
  useGoToPreviousPageOnEmpty(list?.data?.search_apps?.length, isLoading);

  const [searchUrl, setSearchUrl] = useSearchParams();
  const isCreate = searchUrl.get('isCreate') === 'true';
  useEffect(() => {
    if (isCreate) {
      openCreateModalFun();
      searchUrl.delete('isCreate');
      setSearchUrl(searchUrl);
    }
  }, [isCreate, openCreateModalFun, searchUrl, setSearchUrl]);

  const [introPhase, setIntroPhase] = useState<'intro' | 'landing' | 'done'>(
    () => {
      if (typeof window === 'undefined') return 'done';
      return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        ? 'done'
        : 'intro';
    },
  );
  const [landedIds, setLandedIds] = useState<Set<string>>(() => new Set());
  const [introReplayKey, setIntroReplayKey] = useState(0);

  const handleCardLanded = useCallback((searchId: string) => {
    setLandedIds((prev) => {
      if (prev.has(searchId)) return prev;
      const next = new Set(prev);
      next.add(searchId);
      return next;
    });
  }, []);

  const handleLandingStart = useCallback(() => {
    setIntroPhase((prev) => (prev === 'done' ? 'done' : 'landing'));
  }, []);

  const handleIntroComplete = useCallback(() => {
    setIntroPhase('done');
  }, []);

  const handleReplayIntro = useCallback(() => {
    setLandedIds(new Set());
    setIntroPhase('intro');
    setIntroReplayKey((k) => k + 1);
  }, []);

  const searchApps = list?.data?.search_apps ?? [];
  const searchIds = useMemo(() => searchApps.map((x) => x.id), [searchApps]);
  const showIntro = introPhase !== 'done' && !isLoading && !searchString;

  return (
    <div
      className={cn(
        'search-frame-viewport relative size-full min-w-0',
        showIntro
          ? `search-page-stage--${introPhase}`
          : 'search-page-stage--done',
      )}
    >
      {showIntro && (
        <Suspense fallback={null}>
          <SearchPokerIntro
            key={introReplayKey}
            searchIds={searchIds}
            onCardLanded={handleCardLanded}
            onLandingStart={handleLandingStart}
            onComplete={handleIntroComplete}
          />
        </Suspense>
      )}

      <div className="search-frame-shell relative size-full min-w-0">
        <div className="search-frame-inner relative size-full min-w-0 flex flex-col">
          {searchApps.length || searchString ? (
            <article
              className="relative z-20 size-full min-w-0 flex flex-col"
              data-testid="search-list"
            >
              <header className="search-page-header relative z-20 mb-4 min-w-0 px-6 pt-10">
                <ListFilterBar
                  icon="searches"
                  title={t('searchApps')}
                  searchString={searchString}
                  onSearchChange={handleInputChange}
                  value={filterValue}
                  onChange={handleFilterSubmit}
                  filters={owners}
                >
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={handleReplayIntro}
                      title="重播入场动画"
                      aria-label="重播入场动画"
                      data-testid="replay-search-intro"
                    >
                      <Sparkles className="size-4" />
                    </Button>
                    <Button
                      data-testid="create-search"
                      onClick={() => openCreateModalFun()}
                    >
                      <Plus className="size-[1em]" />
                      {t('createSearch')}
                    </Button>
                  </div>
                </ListFilterBar>
              </header>

              {searchApps.length ? (
                <>
                  <CardContainer className="relative z-20 flex-1 overflow-auto px-6">
                    {searchApps.map((x) => {
                      const isRevealed = !showIntro || landedIds.has(x.id);
                      return (
                        <div
                          key={x.id}
                          data-search-card-id={x.id}
                          className={cn(
                            'search-card-slot',
                            isRevealed
                              ? 'search-card-slot--revealed'
                              : 'search-card-slot--hidden',
                          )}
                        >
                          <MosaicReveal>
                            <SearchCard
                              data={x}
                              onEnterSearch={handleEnterSearch}
                              showSearchRenameModal={() => {
                                showSearchRenameModal(x);
                              }}
                            />
                          </MosaicReveal>
                        </div>
                      );
                    })}
                  </CardContainer>

                  <footer className="search-page-footer relative z-20 mt-4 px-6 pb-5">
                    <RAGFlowPagination
                      {...pick(pagination, 'current', 'pageSize')}
                      total={list?.data.total}
                      onChange={handlePageChange}
                    />
                  </footer>
                </>
              ) : (
                <div className="relative z-20 flex-1 flex items-center justify-center">
                  <EmptyAppCard
                    showIcon
                    size="large"
                    className="w-[480px] p-14"
                    isSearch
                    type={EmptyCardType.Search}
                    testId="search-empty-create"
                  />
                </div>
              )}
            </article>
          ) : (
            <article
              className="relative z-20 size-full flex items-center justify-center"
              data-testid="search-list"
            >
              <Button
                variant="ghost"
                size="icon"
                onClick={handleReplayIntro}
                title="重播入场动画"
                aria-label="重播入场动画"
                data-testid="replay-search-intro"
                className="search-page-header absolute right-6 top-6 z-30"
              >
                <Sparkles className="size-4" />
              </Button>
              <EmptyAppCard
                showIcon
                size="large"
                className="w-[480px] p-14"
                type={EmptyCardType.Search}
                onClick={() => openCreateModalFun()}
                testId="search-empty-create"
              />
            </article>
          )}
        </div>
      </div>
      {openCreateModal && (
        <RenameDialog
          hideModal={hideSearchRenameModal}
          onOk={onSearchRenameConfirm}
          initialName={initialSearchName}
          loading={searchRenameLoading}
          title={initialSearchName || t('createSearch')}
        ></RenameDialog>
      )}
    </div>
  );
}
