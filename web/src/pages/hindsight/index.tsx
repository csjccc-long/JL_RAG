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

import { OrbitalNav } from '@/components/orbital-tab';
import { StarKey } from '@/components/orbital-universe';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { RAGFlowSelect } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  useCreateBank,
  useDeleteBank,
  useHindsightBanks,
  useHindsightStatus,
} from '@/hooks/use-hindsight-request';
import { Plus, Trash2 } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import GovernanceTab from './components/governance-tab';
import KnowledgeTab from './components/knowledge-tab';
import MemoriesTab from './components/memories-tab';
import OverviewTab from './components/overview-tab';
import ReflectTab from './components/reflect-tab';

const TABS = [
  { value: 'overview', labelKey: 'hindsight.tabOverview' },
  { value: 'memories', labelKey: 'hindsight.tabMemories' },
  { value: 'reflect', labelKey: 'hindsight.tabReflect' },
  { value: 'knowledge', labelKey: 'hindsight.tabKnowledge' },
  { value: 'governance', labelKey: 'hindsight.tabGovernance' },
];

/**
 * Hindsight memory console.
 *
 * Everything here is opt-in: the assistant only talks to Hindsight when a
 * session explicitly selects the mode, so this page is a management surface
 * rather than a default part of the chat path.
 */
const HindsightPage = () => {
  const { t } = useTranslation();
  const { data: status, isLoading } = useHindsightStatus();
  const { data: banks } = useHindsightBanks();
  const createBank = useCreateBank();
  const deleteBank = useDeleteBank();
  const [pickedBank, setPickedBank] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [newBankId, setNewBankId] = useState('');
  const [newBankName, setNewBankName] = useState('');
  // The tabs are driven by state so a click on a neighbouring star in one
  // module's sky can open that module's tab.
  const [tab, setTab] = useState('overview');

  const switchTab = useCallback(
    (next: string) => {
      if (next === tab) return;
      setTab(next);
    },
    [tab],
  );
  const gotoModule = useCallback((key: StarKey) => switchTab(key), [switchTab]);

  // Work mode keeps one bank per project (work-<hash>), so the console has to
  // let the reader pick which one to inspect. The configured bank stays the
  // default until something else is chosen.
  const defaultBank = status?.bank || 'ragflow';
  const bank = pickedBank || defaultBank;
  const bankOptions = [
    { label: `${defaultBank}（默认库）`, value: defaultBank },
    ...(banks ?? [])
      .map((item) => {
        const id = item.bank_id || item.id || item.name || '';
        const displayName =
          item.name && item.name !== id ? `${item.name} (${id})` : id;
        return { id, label: displayName };
      })
      .filter((item) => item.id && item.id !== defaultBank)
      .map((item) => ({ label: item.label, value: item.id })),
  ];

  const handleCreateBank = () => {
    const cleanId = newBankId.trim().replace(/\s+/g, '-');
    if (!cleanId) return;
    createBank.mutate(
      {
        bank_id: cleanId,
        name: newBankName.trim() || cleanId,
      },
      {
        onSuccess: () => {
          setPickedBank(cleanId);
          setNewBankId('');
          setNewBankName('');
          setCreateOpen(false);
        },
      },
    );
  };

  return (
    <section className="flex h-full flex-col p-5">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-medium text-text-primary">
            {t('hindsight.title')}
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-text-secondary">
            {t('hindsight.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs text-text-secondary">
              {t('hindsight.bank')}
            </span>
            <RAGFlowSelect
              value={bank}
              onChange={(value) => setPickedBank(String(value))}
              options={bankOptions}
              triggerClassName="h-8 w-56 text-xs"
              triggerTestId="hindsight-bank"
              optionTestIdPrefix="hindsight-bank-option"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1 px-2.5 text-xs"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="size-3.5" />
              <span>新建分库</span>
            </Button>
            {bank !== defaultBank && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="h-8 w-8 text-text-secondary hover:text-destructive"
                title={`删除分库 ${bank}`}
                disabled={deleteBank.isPending}
                onClick={() => {
                  if (window.confirm(`确定要删除记忆分库「${bank}」及其所有记忆吗？`)) {
                    deleteBank.mutate(bank, {
                      onSuccess: () => setPickedBank(defaultBank),
                    });
                  }
                }}
              >
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </div>
          <span className="text-xs text-text-secondary">
            {t('hindsight.statusTitle')}
          </span>
          {isLoading ? (
            <Badge variant="secondary">{t('hindsight.loading')}</Badge>
          ) : (
            <Badge
              variant={
                status?.enabled && status?.healthy === false
                  ? 'destructive'
                  : status?.enabled
                    ? 'success'
                    : 'secondary'
              }
            >
              {!status?.enabled
                ? t('hindsight.statusDisabled')
                : status?.healthy === false
                  ? t('hindsight.statusOffline')
                  : t('hindsight.statusOnline')}
            </Badge>
          )}
        </div>
      </header>

      {!isLoading && !status?.enabled && (
        <Card className="mb-4">
          <CardContent className="pt-6 text-sm text-text-secondary">
            {t('hindsight.disabledHint')}
          </CardContent>
        </Card>
      )}

      <Tabs
        value={tab}
        onValueChange={switchTab}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabsList className="w-fit">
          {TABS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {t(tab.labelKey)}
            </TabsTrigger>
          ))}
        </TabsList>

        <div className="relative min-h-0 flex-1 overflow-hidden pt-3">
          <OrbitalNav.Provider value={gotoModule}>
            <TabsContent value="overview" className="mt-0 h-full">
              <OverviewTab status={status} bank={bank} />
            </TabsContent>
            <TabsContent value="memories" className="mt-0 h-full">
              <MemoriesTab bank={bank} />
            </TabsContent>
            <TabsContent value="reflect" className="mt-0 h-full">
              <ReflectTab bank={bank} />
            </TabsContent>
            <TabsContent value="knowledge" className="mt-0 h-full">
              <KnowledgeTab bank={bank} />
            </TabsContent>
            <TabsContent value="governance" className="mt-0 h-full">
              <GovernanceTab bank={bank} />
            </TabsContent>
          </OrbitalNav.Provider>
        </div>
      </Tabs>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">新建长期记忆分库</DialogTitle>
            <DialogDescription className="text-xs">
              按项目、业务线或主题拆分独立记忆库（Bank），检索更快且互不干扰；建好后可在「对话设置」中为不同助手绑定对应分库。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-text-primary">
                分库标识（Bank ID）
              </label>
              <Input
                value={newBankId}
                onChange={(e) => setNewBankId(e.target.value)}
                placeholder="例如：project-alpha / finance-erp / personal"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateBank();
                }}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-text-primary">
                显示名称（可选）
              </label>
              <Input
                value={newBankName}
                onChange={(e) => setNewBankName(e.target.value)}
                placeholder="例如：星河计划项目记忆库"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateBank();
                }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreateOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={createBank.isPending || !newBankId.trim()}
              onClick={handleCreateBank}
            >
              创建并切换
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};

export default HindsightPage;