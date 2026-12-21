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
      }, 1120);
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
    <div className="search-frame-viewport relative size-full min-w-0">
      {/* 定义大容器的 SVG 裁切轮廓：上边沿呈圆角键帽顶盖起伏形状，精准补充最上面一排被裁剪键帽的顶部轮廓 */}
      <svg
        width="0"
        height="0"
        aria-hidden="true"
        className="absolute pointer-events-none"
      >
        <defs>
          <clipPath id="search-keycap-frame-clip" clipPathUnits="objectBoundingBox">
            <path
              id="search-keycap-frame-clip-path"
              d="M 0,0.072 Q 0,0.048 0.024,0.048 L 0.976,0.048 Q 1,0.048 1,0.072 L 1,0.976 Q 1,1 0.976,1 L 0.024,1 Q 0,1 0,0.976 Z"
            />
          </clipPath>
        </defs>
      </svg>

      {/* 大容器：将整片幽灵键帽背景与所有搜索内容一起稳稳框在内部；点击进入具体搜索时平滑收缩成矩形键盘容器 */}
      <div
        className={`search-frame-shell relative size-full min-w-0 ${enteringSearch ? 'is-shrinking-to-keyboard' : ''}`}
      >
        <div className="search-frame-inner relative size-full min-w-0 flex flex-col">
          <SearchEntrance rising={enteringSearch} />
          {list?.data?.search_apps?.length || searchString ? (
            <article
              className="relative z-20 size-full min-w-0 flex flex-col"
              data-testid="search-list"
            >
              <header className="relative z-20 mb-4 min-w-0 px-6 pt-10">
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

        {/* 与裁切轮廓 100% 重合的精致外框描边，突出「上边沿补全最顶排键帽形状」的画框边界感 */}
        <svg
          className="search-frame-outline"
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            id="search-frame-outline-path"
            d="M 0,72 Q 0,48 24,48 L 976,48 Q 1000,48 1000,72 L 1000,976 Q 1000,1000 976,1000 L 24,1000 Q 0,1000 0,976 Z"
          />
        </svg>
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
