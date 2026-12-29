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
import { Spin } from '@/components/ui/spin';
import { Textarea } from '@/components/ui/textarea';
import { useReflect } from '@/hooks/use-hindsight-request';
import { HindsightMemory } from '@/interfaces/database/hindsight';
import { asArray, formatTime, isRecord, memoryText } from '@/utils/hindsight-util';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import OrbitalTab, { OrbitalPanel } from '@/components/orbital-tab';
import DocumentEvidenceDialog from './document-evidence-dialog';

type ReflectTabProps = {
  bank: string;
};

const ReflectTab = ({ bank }: ReflectTabProps) => {
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const reflect = useReflect(bank);
  const [query, setQuery] = useState('');
  const [documentId, setDocumentId] = useState('');

  const result = reflect.data;
  const answer = useMemo(() => {
    if (!isRecord(result)) {
      return '';
    }
    return String(result.answer ?? result.text ?? result.response ?? '');
  }, [result]);

  const citations = useMemo<HindsightMemory[]>(() => {
    if (!isRecord(result)) {
      return [];
    }
    const facts = asArray<HindsightMemory>(result.facts, ['facts']);
    if (facts.length) {
      return facts;
    }
    return asArray<HindsightMemory>(result.memories, ['memories']);
  }, [result]);

  // citations are the ids the model actually used; facts also contains the
  // evidence it retrieved but did not cite, so the difference is worth showing.
  const citedIds = useMemo(() => {
    if (!isRecord(result) || !Array.isArray(result.citations)) {
      return new Set<string>();
    }
    return new Set(result.citations.map((id) => String(id)));
  }, [result]);

  const handleReflect = () => {
    if (!query.trim()) {
      return;
    }
    reflect.mutate({
      query: query.trim(),
      budget: 'low',
      max_tokens: 2048,
      include: { facts: true },
    });
  };

  const features = [
    { key: 'ask', label: t('hindsight.reflectTitle') },
    { key: 'answer', label: t('hindsight.reflectAnswer') },
  ];

  return (
    <>
      <OrbitalTab
        starKey="reflect"
        hint={t('hindsight.universeHint')}
        drawerLabel={t('hindsight.dataPanel')}
        features={features}
        customField={
          <HumanoidParticleField
            className="memory-sky__field"
            isDark={isDark}
            mode="reflect"
          />
        }
      >
        <OrbitalPanel id="ask">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t('hindsight.reflectTitle')}
          </CardTitle>
          <CardDescription>{t('hindsight.reflectHint')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="se-form-box">
            <Textarea
              rows={4}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('hindsight.reflectPlaceholder')}
            />
            <div className="flex justify-end">
              <Button
                onClick={handleReflect}
                disabled={reflect.isPending || !query.trim()}
              >
                {t('hindsight.reflectButton')}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
        </OrbitalPanel>

        <OrbitalPanel id="answer">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t('hindsight.reflectAnswer')}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          {reflect.isPending && <Spin />}
          {reflect.isError && (
            <p className="rounded-xl border border-state-error/30 bg-state-error/10 p-3 text-sm text-state-error">
              {(reflect.error as Error).message}
            </p>
          )}
          {!reflect.isPending && !answer && (
            <div className="se-empty-box">{t('hindsight.reflectEmpty')}</div>
          )}
          {answer && (
            <div className="se-item-card border-l-2 border-l-amber-500/80">
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text-primary">
                {answer}
              </p>
            </div>
          )}
          {citations.length > 0 && (
            <div className="grid gap-2.5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                  {t('hindsight.reflectCitations')} ({citations.length})
                </p>
                <p className="mt-1 text-xs text-text-secondary">
                  {t('hindsight.evidenceHint')}
                </p>
              </div>
              {citations.map((citation, index) => (
                <div
                  key={citation.id || index}
                  className="se-item-card grid gap-2 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500/15 px-1.5 font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-300">
                      {index + 1}
                    </span>
                    {citedIds.has(String(citation.id)) && (
                      <Badge variant="secondary">
                        {t('hindsight.citedBadge')}
                      </Badge>
                    )}
                    {citation.type ? (
                      <span className="rounded-full border border-border-default px-2 py-0.5 font-mono text-[10px] uppercase text-text-secondary">
                        {citation.type}
                      </span>
                    ) : null}
                  </div>
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text-primary/90">
                    {memoryText(citation) || '-'}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border-default/50 pt-2 text-xs text-text-secondary">
                    {citation.mentioned_at ? (
                      <span>
                        {t('hindsight.evidenceTime')}:{' '}
                        {formatTime(citation.mentioned_at)}
                      </span>
                    ) : null}
                    {citation.document_id ? (
                      <button
                        type="button"
                        className="rounded-md border border-border-default px-2 py-0.5 text-xs text-text-primary transition-colors hover:bg-bg-base"
                        onClick={() =>
                          setDocumentId(citation.document_id || '')
                        }
                      >
                        {t('hindsight.viewDocument')}: {citation.document_id}
                      </button>
                    ) : null}
                    {citation.tags?.length ? (
                      <span>
                        {t('hindsight.evidenceTags')}:{' '}
                        {citation.tags.join(', ')}
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
        </OrbitalPanel>
      </OrbitalTab>

      <DocumentEvidenceDialog
        bank={bank}
        documentId={documentId}
        open={!!documentId}
        onOpenChange={(open) => {
          if (!open) {
            setDocumentId('');
          }
        }}
      />
    </>
  );
};

export default ReflectTab;