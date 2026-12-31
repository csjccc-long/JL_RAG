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

import SvgIcon from '@/components/svg-icon';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useFetchLangfuseConfig } from '@/hooks/use-user-setting-request';
import { Routes } from '@/routes';
import { ExternalLink, Eye, Settings2 } from 'lucide-react';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { LangfuseConfigurationDialog } from './langfuse-configuration-dialog';
import { useSaveLangfuseConfiguration } from './use-save-langfuse-configuration';

export function LangfuseCard() {
  const {
    saveLangfuseConfigurationOk,
    showSaveLangfuseConfigurationModal,
    hideSaveLangfuseConfigurationModal,
    saveLangfuseConfigurationVisible,
    loading,
  } = useSaveLangfuseConfiguration();
  const { t } = useTranslation();
  const { data } = useFetchLangfuseConfig();
  const navigate = useNavigate();

  const handleOpenInApp = useCallback(() => {
    navigate(`${Routes.UserSetting}${Routes.Langfuse}`);
  }, [navigate]);

  const handleOpenExternal = useCallback(() => {
    const base = (data?.host || 'https://cloud.langfuse.com').replace(/\/+$/, '');
    const target = data?.project_id ? `${base}/project/${data.project_id}` : base;
    window.open(target, '_blank', 'noopener,noreferrer');
  }, [data?.host, data?.project_id]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex justify-between">
          <div className="flex items-center gap-4">
            <SvgIcon name={'langfuse'} width={24} height={24}></SvgIcon>
            Langfuse
          </div>
          <div className="flex gap-2 items-center">
            {data && (
              <>
                <Button variant={'outline'} size={'sm'} onClick={handleOpenInApp}>
                  <Eye /> 站内观测
                </Button>
                <Button
                  variant={'ghost'}
                  size={'sm'}
                  title="打开外部 Langfuse 控制台"
                  onClick={handleOpenExternal}
                >
                  <ExternalLink className="size-3.5" />
                </Button>
              </>
            )}
            <Button size={'sm'} onClick={showSaveLangfuseConfigurationModal}>
              <Settings2 />
              {t('setting.configuration')}
            </Button>
          </div>
        </CardTitle>
        <CardDescription>{t('setting.langfuseDescription')}</CardDescription>
      </CardHeader>
      {saveLangfuseConfigurationVisible && (
        <LangfuseConfigurationDialog
          hideModal={hideSaveLangfuseConfigurationModal}
          onOk={saveLangfuseConfigurationOk}
          loading={loading}
        ></LangfuseConfigurationDialog>
      )}
    </Card>
  );
}
