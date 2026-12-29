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

import { PromptInput } from '@/components/ai-prompt-input';
import Spotlight from '@/components/spotlight';
import message from '@/components/ui/message';
import { IUserInfo } from '@/interfaces/database/user-setting';
import { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { ISearchAppDetailProps } from '../next-searches/hooks';
import './index.less';
import { FluidGhostKeyboard } from './fluid-ghost-keyboard';
import { RAGFlowLogo } from './ragflow-logo';
import { useSummarySettings } from './use-summary-settings';

export default function SearchHome({
  isSearching,
  setIsSearching,
  searchText,
  setSearchText,
  userInfo,
  canSearch,
  showEmbedLogo,
  searchData,
}: {
  isSearching: boolean;
  setIsSearching: Dispatch<SetStateAction<boolean>>;
  searchText: string;
  setSearchText: Dispatch<SetStateAction<string>>;
  userInfo?: IUserInfo;
  canSearch?: boolean;
  showEmbedLogo?: boolean;
  searchData?: ISearchAppDetailProps;
}) {
  const { t } = useTranslation();
  const {
    enabled: summaryEnabled,
    modelId,
    effort,
    updating,
    setEnabled,
    setModel,
    setEffort,
  } = useSummarySettings(searchData);

  const guardSearch = () => {
    if (canSearch === false) {
      message.warning(t('search.chooseDataset'));
      return false;
    }
    return true;
  };

  const handleSubmit = () => {
    if (!guardSearch() || !searchText.trim()) return;
    setIsSearching(!isSearching);
  };

  return (
    <section className="search-home-stage relative w-full min-h-full flex flex-col justify-start items-center px-6 pt-7 pb-8 overflow-visible">
      <div className="relative z-10 w-full max-w-[1020px] flex flex-col items-center overflow-visible">
        <div className="mb-4 min-h-[40px] flex items-center">
          <RAGFlowLogo showEmbedIcon={showEmbedLogo} />
        </div>

        <div className="search-home-panel relative w-full max-w-[780px] overflow-hidden rounded-[22px] px-8 py-6">
          {!isSearching && <Spotlight className="z-0 dark:opacity-[0.14]" />}
          <div className="relative z-10 flex flex-col items-center w-full">
            {!isSearching && (
              <div className="mb-5 flex flex-col items-center text-center min-h-[66px] justify-center">
                <span className="search-home-badge mb-2 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-medium tracking-wide">
                  <span>👋</span>
                  <span>{t('search.hiThere')}</span>
                </span>
                <h2 className="search-home-heading text-2xl font-semibold tracking-tight min-h-[32px]">
                  {userInfo
                    ? `${t('search.welcomeBack')}, ${userInfo.nickname}`
                    : '\u00A0'}
                </h2>
              </div>
            )}

            <div className="w-full max-w-[620px] min-h-[112px]">
              <PromptInput
                value={searchText}
                onChange={(next) => {
                  if (!guardSearch()) return;
                  setSearchText(next);
                }}
                onSubmit={handleSubmit}
                placeholder={t('search.searchGreeting')}
                showChips={summaryEnabled}
                summaryEnabled={summaryEnabled}
                onSummaryToggle={setEnabled}
                modelValue={modelId}
                onModelChange={setModel}
                effortValue={effort}
                onEffortChange={setEffort}
                chipsDisabled={updating}
                testId="search-home-input"
              />
            </div>
          </div>
        </div>

        {/* 上方俯视立体梯形客制化流体幽灵键盘，实时响应输入框敲击 */}
        {!isSearching && (
          <FluidGhostKeyboard
            value={searchText}
            onChange={(next) => {
              if (!guardSearch()) return;
              setSearchText(next);
            }}
            onSubmit={handleSubmit}
          />
        )}
      </div>
    </section>
  );
}
