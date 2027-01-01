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

import { Button } from '@/components/ui/button';
import { useFetchUserInfo } from '@/hooks/use-user-setting-request';
import { Settings } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ISearchAppDetailProps,
  useFetchSearchDetail,
} from '../next-searches/hooks';
import { useCheckSettings } from './hooks';
import './index.less';
import { SearchHistorySidebar } from './search-history-sidebar';
import SearchHome from './search-home';
import { SearchSetting } from './search-setting';
import SearchingPage from './searching';
import {
  ISearchHistoryRecord,
  useSearchHistory,
} from './use-search-history';

export default function SearchPage() {
  const [isSearching, setIsSearching] = useState(false);
  const { data: SearchData } = useFetchSearchDetail();

  const [openSetting, setOpenSetting] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [activeRecordId, setActiveRecordId] = useState<string | undefined>();
  const [activeQuery, setActiveQuery] = useState('');
  const [replayToken, setReplayToken] = useState(0);
  const activeRecordIdRef = useRef<string | undefined>();
  activeRecordIdRef.current = activeRecordId;

  const { data: userInfo } = useFetchUserInfo();
  const { openSetting: checkOpenSetting } = useCheckSettings(
    SearchData as ISearchAppDetailProps,
  );
  const { records, saveRecord, deleteRecord, clearAllRecords } =
    useSearchHistory(SearchData?.id);

  useEffect(() => {
    setOpenSetting(checkOpenSetting);
  }, [checkOpenSetting]);

  useEffect(() => {
    if (isSearching) {
      setOpenSetting(false);
    }
  }, [isSearching]);

  const handleSearchExecuted = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      if (!trimmed) return;
      setActiveQuery(trimmed);
      const saved = await saveRecord({
        query: trimmed,
        summary_enabled: Boolean(SearchData?.search_config?.summary),
      });
      if (saved?.id) {
        setActiveRecordId(saved.id);
      }
    },
    [SearchData?.search_config?.summary, saveRecord],
  );

  const handleSearchSettled = useCallback(
    async (payload: {
      query: string;
      total: number;
      answer?: string;
      summaryEnabled: boolean;
    }) => {
      const saved = await saveRecord({
        id: activeRecordIdRef.current,
        query: payload.query,
        total_chunks: payload.total,
        summary_answer: payload.answer,
        summary_enabled: payload.summaryEnabled,
      });
      if (saved?.id) {
        setActiveRecordId(saved.id);
      }
    },
    [saveRecord],
  );

  const handleSelectHistory = useCallback((record: ISearchHistoryRecord) => {
    setActiveRecordId(record.id);
    setActiveQuery(record.query);
    setSearchText(record.query);
    setReplayToken((n) => n + 1);
    setIsSearching(true);
  }, []);

  const handleNewSearch = useCallback(() => {
    setActiveRecordId(undefined);
    setActiveQuery('');
    setSearchText('');
    setIsSearching(false);
  }, []);

  const handleDeleteHistory = useCallback(
    (recordId: string) => {
      if (activeRecordIdRef.current === recordId) {
        setActiveRecordId(undefined);
      }
      deleteRecord(recordId);
    },
    [deleteRecord],
  );

  const handleClearAllHistory = useCallback(() => {
    setActiveRecordId(undefined);
    clearAllRecords();
  }, [clearAllRecords]);

  return (
    <section
      className="search-detail-viewport size-full flex-1 relative px-4 pb-4 pt-3 flex justify-center overflow-hidden"
      data-testid="search-detail"
    >
      <div className="search-detail-shell relative z-20 flex w-full max-w-[1480px] min-w-0 overflow-hidden rounded-[24px]">
        <SearchHistorySidebar
          records={records}
          activeRecordId={activeRecordId}
          activeQuery={activeQuery}
          collapsed={historyCollapsed}
          onToggleCollapse={() => setHistoryCollapsed((v) => !v)}
          onNewSearch={handleNewSearch}
          onSelectRecord={handleSelectHistory}
          onDeleteRecord={handleDeleteHistory}
          onClearAll={handleClearAllHistory}
        />

        <div className="relative flex-1 min-w-0 overflow-y-auto">
          {!isSearching && (
            <div className="h-full">
              <SearchHome
                setIsSearching={setIsSearching}
                isSearching={isSearching}
                searchText={searchText}
                setSearchText={setSearchText}
                userInfo={userInfo}
                canSearch={!checkOpenSetting}
                searchData={SearchData as ISearchAppDetailProps}
              />
            </div>
          )}
          {isSearching && (
            <div className="animate-fade-in-up h-full">
              <SearchingPage
                setIsSearching={setIsSearching}
                searchText={searchText}
                replayToken={replayToken}
                setSearchText={setSearchText}
                data={SearchData as ISearchAppDetailProps}
                onSearchExecuted={handleSearchExecuted}
                onSearchSettled={handleSearchSettled}
              />
            </div>
          )}

          <Button
            variant="transparent"
            aria-label="Search settings"
            className="search-detail-settings-btn absolute right-5 top-5 z-30 h-10 w-10 rounded-full p-0"
            onClick={() => setOpenSetting(!openSetting)}
          >
            <Settings className="size-[18px] transition-transform duration-300" />
          </Button>
        </div>

        {openSetting && (
          <div className="search-detail-drawer shrink-0 border-l border-border-default/60">
            <SearchSetting
              open={openSetting}
              setOpen={setOpenSetting}
              data={SearchData as ISearchAppDetailProps}
            />
          </div>
        )}
      </div>
    </section>
  );
}
