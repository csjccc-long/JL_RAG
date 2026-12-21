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
import { buildOwnersFilter } from '@/utils/list-filter-util';
import { pick } from 'lodash';
import { Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useFetchSearchList, useRenameSearch } from './hooks';
import { SearchCard } from './search-card';
import SearchEntrance from './search-entrance';

export default function SearchList() {
  // const { data } = useFetchFlowList();
  const { t } = useTranslate('search');
  const { t: tc } = useTranslate('common');
  const { navigateToSearch } = useNavigatePage();
  const [enteringSearch, setEnteringSearch] = useState(false);
  const enterTimerRef = useRef<number>();

  useEffect(
    () => () => {
      if (enterTimerRef.current) window.clearTimeout(enterTimerRef.current);
    },
    [],
  );

  // 点击具体搜索卡片时：先让 3D 立体方柱升起遮挡页面完成过渡，再跳转至具体搜索页
  const handleEnterSearch = useCallback(
    (id: string) => {
      if (enteringSearch) return;
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduceMotion) {
        navigateToSearch(id)();
        return;
      }
      setEnteringSearch(true);
      enterTimerRef.current = window.setTimeout(() => {
        navigateToSearch(id)();
      }, 540);
    },
    [enteringSearch, navigateToSearch],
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

  return (
    <div className="relative size-full min-w-0">
      <SearchEntrance rising={enteringSearch} />
      <div className="search-wave-shell relative z-20 size-full min-w-0 flex flex-col">
        {/* 顶部幽灵波浪起伏帽檐：对应最上面一排未出现键帽的起伏轮廓，并持续柔和上下起伏 */}
        <div className="search-wave-shell__crest" aria-hidden="true">
          <svg
            className="search-wave-shell__svg"
            viewBox="0 0 1440 54"
            preserveAspectRatio="none"
          >
            <path
              className="search-wave-shell__fill"
              d="M0,54 L0,34 C45,34 62,10 120,10 C178,10 195,34 240,34 C285,34 302,10 360,10 C418,10 435,34 480,34 C525,34 542,10 600,10 C658,10 675,34 720,34 C765,34 782,10 840,10 C898,10 915,34 960,34 C1005,34 1022,10 1080,10 C1138,10 1155,34 1200,34 C1245,34 1262,10 1320,10 C1378,10 1395,34 1440,34 L1440,54 Z"
            />
            <path
              className="search-wave-shell__stroke"
              d="M0,34 C45,34 62,10 120,10 C178,10 195,34 240,34 C285,34 302,10 360,10 C418,10 435,34 480,34 C525,34 542,10 600,10 C658,10 675,34 720,34 C765,34 782,10 840,10 C898,10 915,34 960,34 C1005,34 1022,10 1080,10 C1138,10 1155,34 1200,34 C1245,34 1262,10 1320,10 C1378,10 1395,34 1440,34"
            />
          </svg>
        </div>

        <div className="search-wave-shell__body flex-1 min-h-0 flex flex-col">
          {list?.data?.search_apps?.length || searchString ? (
            <article
              className="size-full min-w-0 flex flex-col"
              data-testid="search-list"
            >
              <header className="relative z-20 mb-4 min-w-0 px-6 pt-5">
                <ListFilterBar
                  icon="searches"
                  title={t('searchApps')}
                  searchString={searchString}
                  onSearchChange={handleInputChange}
                  value={filterValue}
                  onChange={handleFilterSubmit}
                  filters={owners}
                >
                  <Button
                    data-testid="create-search"
                    onClick={() => openCreateModalFun()}
                  >
                    <Plus className="size-[1em]" />
                    {t('createSearch')}
                  </Button>
                </ListFilterBar>
              </header>

              {list?.data?.search_apps?.length ? (
                <>
                  <CardContainer className="relative z-20 flex-1 overflow-auto px-6">
                    {list?.data.search_apps.map((x) => {
                      return (
                        <MosaicReveal key={x.id}>
                          <SearchCard
                            data={x}
                            onEnterSearch={handleEnterSearch}
                            showSearchRenameModal={() => {
                              showSearchRenameModal(x);
                            }}
                          />
                        </MosaicReveal>
                      );
                    })}
                  </CardContainer>

                  <footer className="relative z-20 mt-4 px-6 pb-5">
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
