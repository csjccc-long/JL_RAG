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

import { HumanoidParticleField } from '@/components/humanoid-particle-field';
import { useIsDarkTheme } from '@/components/theme-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Spin } from '@/components/ui/spin';
import {
  useCancelOperation,
  useCreateAlias,
  useCreateBank,
  useCreateDirective,
  useCreateWebhook,
  useDeleteAlias,
  useDeleteBank,
  useDeleteDirective,
  useDeleteWebhook,
  useHindsightAliases,
  useHindsightBanks,
  useHindsightDeliveries,
  useHindsightDirectives,
  useHindsightDocuments,
  useHindsightOperations,
  useHindsightWebhooks,
  useHindsightWorker,
  usePruneMemory,
  useRetryOperation,
  useRunMaintenance,
  useStartWorker,
  useTestWebhook,
  useToggleWebhook,
} from '@/hooks/use-hindsight-request';
import { formatTime, isRecord } from '@/utils/hindsight-util';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import OrbitalTab, { OrbitalPanel } from '@/components/orbital-tab';

type GovernanceTabProps = {
  bank: string;
};

const textOf = (record: Record<string, unknown>, ...keys: string[]) => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value) {
      return value;
    }
  }
  return '';
};

const WebhookDeliveries = ({
  bank,
  webhookId,
}: {
  bank: string;
  webhookId: string;
}) => {
  const { t } = useTranslation();
  const { data, isLoading } = useHindsightDeliveries(bank, webhookId);
  if (isLoading) {
    return <Spin />;
  }
  if (!data?.length) {
    return (
      <p className="mt-2 text-xs text-text-secondary">{t('hindsight.empty')}</p>
    );
  }
  return (
    <div className="mt-2 grid gap-1">
      {data.map((delivery) => (
        <p key={delivery.id} className="text-xs text-text-secondary">
          {[
            formatTime(delivery.created_at),
            delivery.event,
            delivery.status,
            delivery.attempts ? String(delivery.attempts) + 'x' : '',
            delivery.error,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      ))}
    </div>
  );
};

const GovernanceTab = ({ bank }: GovernanceTabProps) => {
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const { data: banks, isLoading: banksLoading } = useHindsightBanks();
  const { data: directives, isLoading: directivesLoading } =
    useHindsightDirectives(bank);
  const { data: documents, isLoading: documentsLoading } =
    useHindsightDocuments(bank);
  const { data: operations, isLoading: operationsLoading } =
    useHindsightOperations(bank);

  const createBank = useCreateBank();
  const deleteBank = useDeleteBank();
  const createDirective = useCreateDirective(bank);
  const deleteDirective = useDeleteDirective(bank);
  const cancelOperation = useCancelOperation(bank);
  const retryOperation = useRetryOperation(bank);
  const { data: aliases, isLoading: aliasesLoading } = useHindsightAliases(bank);
  const { data: webhooks, isLoading: webhooksLoading } =
    useHindsightWebhooks(bank);
  const { data: worker, isLoading: workerLoading } = useHindsightWorker();
  const createAlias = useCreateAlias(bank);
  const deleteAlias = useDeleteAlias(bank);
  const createWebhook = useCreateWebhook(bank);
  const deleteWebhook = useDeleteWebhook(bank);
  const toggleWebhook = useToggleWebhook(bank);
  const testWebhook = useTestWebhook(bank);
  const prune = usePruneMemory(bank);
  const maintenance = useRunMaintenance();
  const startWorker = useStartWorker();

  const [bankName, setBankName] = useState('');
  const [directive, setDirective] = useState('');
  const [alias, setAlias] = useState('');
  const [canonical, setCanonical] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookEvents, setWebhookEvents] = useState('');
  const [pruneDays, setPruneDays] = useState('90');
  const [openWebhook, setOpenWebhook] = useState('');

  const features = [
    { key: 'banks', label: t('hindsight.banksTitle') },
    { key: 'directives', label: t('hindsight.directivesTitle') },
    { key: 'documents', label: t('hindsight.documentsTitle') },
    { key: 'operations', label: t('hindsight.operationsTitle') },
    { key: 'queue', label: t('hindsight.queueTitle') },
    { key: 'aliases', label: t('hindsight.aliasesTitle') },
    { key: 'webhooks', label: t('hindsight.webhooksTitle') },
  ];

  return (
    <>
      <OrbitalTab
        starKey="governance"
        hint={t('hindsight.universeHint')}
        drawerLabel={t('hindsight.dataPanel')}
        features={features}
        customField={
          <HumanoidParticleField
            className="memory-sky__field"
            isDark={isDark}
            mode="governance"
          />
        }
      >
        <OrbitalPanel id="banks">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('hindsight.banksTitle')}</CardTitle>
          <CardDescription>{t('hindsight.banksHint')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="se-form-box">
            <div className="flex gap-2">
              <Input
                value={bankName}
                onChange={(event) => setBankName(event.target.value)}
                placeholder={t('hindsight.bankNamePlaceholder')}
              />
              <Button
                variant="outline"
                onClick={() =>
                  createBank.mutate(bankName.trim(), {
                    onSuccess: () => setBankName(''),
                  })
                }
                disabled={createBank.isPending || !bankName.trim()}
              >
                {t('hindsight.createBank')}
              </Button>
            </div>
          </div>
          {banksLoading ? (
            <Spin />
          ) : banks?.length ? (
            <div className="grid gap-2.5">
              {banks.map((item) => {
                const id = item.bank_id || item.id || item.name || '';
                return (
                  <div
                    key={id}
                    className="se-item-card flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 truncate font-medium text-text-primary">
                        <span className="truncate">{item.name || id}</span>
                        {id === bank && (
                          <Badge variant="secondary" className="shrink-0">
                            {t('hindsight.currentBank')}
                          </Badge>
                        )}
                      </p>
                      {item.mission && (
                        <p className="mt-1 truncate text-xs text-text-secondary">
                          {item.mission}
                        </p>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 shrink-0 px-2.5 text-xs text-state-error hover:text-state-error"
                      onClick={() => deleteBank.mutate(id)}
                      disabled={deleteBank.isPending || id === bank}
                    >
                      {t('hindsight.delete')}
                    </Button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="se-empty-box">{t('hindsight.empty')}</div>
          )}
        </CardContent>
      </Card>
        </OrbitalPanel>

        <OrbitalPanel id="directives">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t('hindsight.directivesTitle')}
          </CardTitle>
          <CardDescription>{t('hindsight.directivesHint')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="se-form-box">
            <div className="flex gap-2">
              <Input
                value={directive}
                onChange={(event) => setDirective(event.target.value)}
                placeholder={t('hindsight.directivePlaceholder')}
              />
              <Button
                variant="outline"
                onClick={() =>
                  createDirective.mutate(directive.trim(), {
                    onSuccess: () => setDirective(''),
                  })
                }
                disabled={createDirective.isPending || !directive.trim()}
              >
                {t('hindsight.addDirective')}
              </Button>
            </div>
          </div>
          {directivesLoading ? (
            <Spin />
          ) : directives?.length ? (
            <div className="grid gap-2.5">
              {directives.map((item) => (
                <div
                  key={item.id}
                  className="se-item-card flex items-start justify-between gap-3 text-sm"
                >
                  <p className="min-w-0 whitespace-pre-wrap break-words leading-relaxed text-text-primary">
                    {item.content || '-'}
                  </p>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 px-2.5 text-xs text-state-error hover:text-state-error"
                    onClick={() => deleteDirective.mutate(item.id)}
                    disabled={deleteDirective.isPending}
                  >
                    {t('hindsight.delete')}
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <div className="se-empty-box">{t('hindsight.empty')}</div>
          )}
        </CardContent>
      </Card>
        </OrbitalPanel>

        <OrbitalPanel id="documents">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t('hindsight.documentsTitle')}
          </CardTitle>
          <CardDescription>{t('hindsight.documentsHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          {documentsLoading ? (
            <Spin />
          ) : documents?.length ? (
            <div className="grid gap-2.5">
              {documents.map((document, index) => {
                const record = isRecord(document) ? document : {};
                const id =
                  textOf(record, 'id', 'document_id') || String(index);
                return (
                  <div
                    key={id}
                    className="se-item-card flex items-center justify-between gap-3 text-sm"
                  >
                    <span
                      className="min-w-0 truncate font-medium text-text-primary"
                      title={id}
                    >
                      {textOf(record, 'title', 'name') || id}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-text-secondary">
                      {formatTime(textOf(record, 'created_at', 'updated_at'))}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="se-empty-box">{t('hindsight.empty')}</div>
          )}
        </CardContent>
      </Card>
        </OrbitalPanel>

        <OrbitalPanel id="operations">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t('hindsight.operationsTitle')}
          </CardTitle>
          <CardDescription>{t('hindsight.operationsHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          {operationsLoading ? (
            <Spin />
          ) : operations?.length ? (
            <div className="grid gap-2.5">
              {operations.map((operation) => (
                <div
                  key={operation.id}
                  className="se-item-card flex flex-wrap items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs font-medium text-text-primary">
                      {operation.id}
                    </p>
                    <p className="mt-1 text-xs text-text-secondary">
                      {[
                        operation.kind ||
                          operation.operation_type ||
                          operation.type,
                        operation.status,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => cancelOperation.mutate(operation.id)}
                      disabled={cancelOperation.isPending}
                    >
                      {t('hindsight.cancelOperation')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => retryOperation.mutate(operation.id)}
                      disabled={retryOperation.isPending}
                    >
                      {t('hindsight.retryOperation')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="se-empty-box">{t('hindsight.empty')}</div>
          )}
        </CardContent>
      </Card>
        </OrbitalPanel>

        <OrbitalPanel id="queue">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('hindsight.queueTitle')}</CardTitle>
          <CardDescription>{t('hindsight.queueHint')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {workerLoading ? (
            <Spin />
          ) : (
            <div className="grid gap-3">
              <div className="se-kpi-grid">
                <div className="se-kpi-card">
                  <span className="text-[11px] font-medium text-text-secondary">
                    Queued
                  </span>
                  <span className="font-mono text-lg font-semibold text-amber-500">
                    {worker?.worker?.queued ?? 0}
                  </span>
                </div>
                <div className="se-kpi-card">
                  <span className="text-[11px] font-medium text-text-secondary">
                    Running
                  </span>
                  <span className="font-mono text-lg font-semibold text-sky-500">
                    {worker?.worker?.running ?? 0}
                  </span>
                </div>
                <div className="se-kpi-card">
                  <span className="text-[11px] font-medium text-text-secondary">
                    Done
                  </span>
                  <span className="font-mono text-lg font-semibold text-emerald-500">
                    {worker?.worker?.done ?? 0}
                  </span>
                </div>
                <div className="se-kpi-card">
                  <span className="text-[11px] font-medium text-text-secondary">
                    Failed
                  </span>
                  <span className="font-mono text-lg font-semibold text-rose-500">
                    {worker?.worker?.failed ?? 0}
                  </span>
                </div>
              </div>
              <div className="se-item-card grid gap-1 text-xs text-text-secondary">
                <p>
                  {t('hindsight.schedulerLastRun')}:{' '}
                  <span className="font-mono text-text-primary">
                    {formatTime(worker?.scheduler?.last_run) || '-'}
                  </span>
                </p>
                {!!worker?.scheduler?.last_error && (
                  <p className="break-words text-state-error">
                    {worker.scheduler.last_error}
                  </p>
                )}
              </div>
            </div>
          )}
          <div className="se-form-box">
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() => startWorker.mutate()}
                disabled={startWorker.isPending}
              >
                {t('hindsight.startWorker')}
              </Button>
              <Button
                variant="outline"
                onClick={() => maintenance.mutate()}
                disabled={maintenance.isPending}
              >
                {t('hindsight.runMaintenance')}
              </Button>
            </div>
            <div className="flex gap-2">
              <Input
                value={pruneDays}
                onChange={(event) => setPruneDays(event.target.value)}
                placeholder={t('hindsight.pruneDays')}
              />
              <Button
                variant="outline"
                onClick={() => prune.mutate(Number(pruneDays) || 90)}
                disabled={prune.isPending}
              >
                {t('hindsight.pruneButton')}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
        </OrbitalPanel>

        <OrbitalPanel id="aliases">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('hindsight.aliasesTitle')}</CardTitle>
          <CardDescription>{t('hindsight.aliasesHint')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="se-form-box">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Input
                value={alias}
                onChange={(event) => setAlias(event.target.value)}
                placeholder={t('hindsight.aliasPlaceholder')}
              />
              <Input
                value={canonical}
                onChange={(event) => setCanonical(event.target.value)}
                placeholder={t('hindsight.canonicalPlaceholder')}
              />
            </div>
            <div className="flex justify-end">
              <Button
                variant="outline"
                onClick={() =>
                  createAlias.mutate(
                    { alias: alias.trim(), canonical: canonical.trim() },
                    {
                      onSuccess: () => {
                        setAlias('');
                        setCanonical('');
                      },
                    },
                  )
                }
                disabled={
                  createAlias.isPending || !alias.trim() || !canonical.trim()
                }
              >
                {t('hindsight.addAlias')}
              </Button>
            </div>
          </div>
          {aliasesLoading ? (
            <Spin />
          ) : aliases?.length ? (
            <div className="grid gap-2.5">
              {aliases.map((item) => (
                <div
                  key={item.alias}
                  className="se-item-card flex items-center justify-between gap-3 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate rounded-md bg-bg-base px-2 py-0.5 font-mono text-xs text-text-primary">
                      {item.alias}
                    </span>
                    <span className="shrink-0 text-xs text-text-secondary">→</span>
                    <span className="truncate font-medium text-text-primary">
                      {item.canonical}
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 px-2.5 text-xs text-state-error hover:text-state-error"
                    onClick={() => deleteAlias.mutate(item.alias)}
                    disabled={deleteAlias.isPending}
                  >
                    {t('hindsight.delete')}
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <div className="se-empty-box">{t('hindsight.empty')}</div>
          )}
        </CardContent>
      </Card>
        </OrbitalPanel>

        <OrbitalPanel id="webhooks">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t('hindsight.webhooksTitle')}
          </CardTitle>
          <CardDescription>{t('hindsight.webhooksHint')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="se-form-box">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Input
                value={webhookUrl}
                onChange={(event) => setWebhookUrl(event.target.value)}
                placeholder={t('hindsight.webhookUrlPlaceholder')}
              />
              <Input
                value={webhookEvents}
                onChange={(event) => setWebhookEvents(event.target.value)}
                placeholder={t('hindsight.webhookEventsPlaceholder')}
              />
            </div>
            <div className="flex justify-end">
              <Button
                variant="outline"
                onClick={() =>
                  createWebhook.mutate(
                    {
                      url: webhookUrl.trim(),
                      events: webhookEvents
                        .split(',')
                        .map((event) => event.trim())
                        .filter(Boolean),
                    },
                    {
                      onSuccess: () => {
                        setWebhookUrl('');
                        setWebhookEvents('');
                      },
                    },
                  )
                }
                disabled={createWebhook.isPending || !webhookUrl.trim()}
              >
                {t('hindsight.addWebhook')}
              </Button>
            </div>
          </div>
          {webhooksLoading ? (
            <Spin />
          ) : webhooks?.length ? (
            <div className="grid gap-2.5">
              {webhooks.map((item) => (
                <div key={item.id} className="se-item-card grid gap-2.5 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate font-mono text-xs font-medium text-text-primary"
                        title={item.url}
                      >
                        {item.url}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                        <Badge
                          variant={item.active ? 'success' : 'secondary'}
                          className="h-5 px-2 text-[10px]"
                        >
                          {item.active
                            ? t('hindsight.active')
                            : t('hindsight.paused')}
                        </Badge>
                        <span>
                          {item.events?.length
                            ? item.events.join(', ')
                            : t('hindsight.allEvents')}
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1 border-t border-border-default/50 pt-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      onClick={() =>
                        setOpenWebhook(openWebhook === item.id ? '' : item.id)
                      }
                    >
                      {t('hindsight.deliveries')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => testWebhook.mutate(item.id)}
                      disabled={testWebhook.isPending}
                    >
                      {t('hindsight.testWebhook')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      onClick={() =>
                        toggleWebhook.mutate({
                          id: item.id,
                          active: !item.active,
                        })
                      }
                      disabled={toggleWebhook.isPending}
                    >
                      {item.active
                        ? t('hindsight.pause')
                        : t('hindsight.resume')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2.5 text-xs text-state-error hover:text-state-error"
                      onClick={() => deleteWebhook.mutate(item.id)}
                      disabled={deleteWebhook.isPending}
                    >
                      {t('hindsight.delete')}
                    </Button>
                  </div>
                  {openWebhook === item.id && (
                    <WebhookDeliveries bank={bank} webhookId={item.id} />
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="se-empty-box">{t('hindsight.empty')}</div>
          )}
        </CardContent>
      </Card>
        </OrbitalPanel>
      </OrbitalTab>
    </>
  );
};

export default GovernanceTab;