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
import { MemoryCard } from '@/components/memory-card';
import { MemoryRiffleTray } from '@/components/memory-card/memory-riffle-tray';
import { useIsDarkTheme } from '@/components/theme-provider';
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
import { Textarea } from '@/components/ui/textarea';
import {
  useDeleteMemory,
  useHindsightMemories,
  useIngestFile,
  useRecall,
  useRetainMemory,
} from '@/hooks/use-hindsight-request';
import {
  HindsightIngestResult,
  HindsightMemory,
  RecalledMemory,
} from '@/interfaces/database/hindsight';
import { asArray, formatTime, memoryScore, memoryText } from '@/utils/hindsight-util';
import { Layers, LayoutGrid } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MemoryDetailDialog } from './memory-detail-dialog';

import OrbitalTab, { OrbitalPanel } from '@/components/orbital-tab';

type MemoriesTabProps = {
  bank: string;
};

const MemoriesTab = ({ bank }: MemoriesTabProps) => {
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const { data: memories, isLoading } = useHindsightMemories(bank);
  const retain = useRetainMemory(bank);
  const recall = useRecall(bank);
  const remove = useDeleteMemory(bank);
  const ingest = useIngestFile(bank);

  const [content, setContent] = useState('');
  const [tags, setTags] = useState('');
  const [documentId, setDocumentId] = useState('');
  const [query, setQuery] = useState('');
  const [recalled, setRecalled] = useState<RecalledMemory[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileTags, setFileTags] = useState('');
  const [preview, setPreview] = useState<HindsightIngestResult | null>(null);
  const [viewMode, setViewMode] = useState<'riffle' | 'grid'>('riffle');
  const [selectedMemory, setSelectedMemory] = useState<{
    memory: HindsightMemory;
    indexLabel: string;
  } | null>(null);

  const handleRetain = () => {
    if (!content.trim()) {
      return;
    }
    retain.mutate(
      {
        content: content.trim(),
        tags: tags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        documentId: documentId.trim() || undefined,
      },
      { onSuccess: () => setContent('') },
    );
  };

  const handleRecall = async () => {
    if (!query.trim()) {
      return;
    }
    const result = await recall.mutateAsync(query.trim());
    setRecalled(asArray<RecalledMemory>(result, ['memories', 'results', 'items']));
  };

  const features = [
    { key: 'retain', label: t('hindsight.retainTitle') },
    { key: 'recall', label: t('hindsight.recallTitle') },
    { key: 'ingest', label: t('hindsight.ingestTitle') },
    { key: 'memories', label: t('hindsight.memoriesTitle') },
  ];

  return (
    <>
      <OrbitalTab
        starKey="memories"
        hint={t('hindsight.universeHint')}
        drawerLabel={t('hindsight.dataPanel')}
        features={features}
        customField={
          <HumanoidParticleField
            className="memory-sky__field"
            isDark={isDark}
            mode="memories"
          />
        }
      >
      <div className="grid gap-4 xl:grid-cols-2">
        <OrbitalPanel id="retain">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t('hindsight.retainTitle')}
            </CardTitle>
            <CardDescription>{t('hindsight.retainHint')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="se-form-box">
              <Textarea
                value={content}
                onChange={(event) => setContent(event.target.value)}
                placeholder={t('hindsight.retainPlaceholder')}
                rows={4}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  value={tags}
                  onChange={(event) => setTags(event.target.value)}
                  placeholder={t('hindsight.retainTagsPlaceholder')}
                />
                <Input
                  value={documentId}
                  onChange={(event) => setDocumentId(event.target.value)}
                  placeholder={t('hindsight.retainDocumentPlaceholder')}
                />
              </div>
              <div className="flex justify-end">
                <Button
                  onClick={handleRetain}
                  disabled={retain.isPending || !content.trim()}
                >
                  {t('hindsight.retainButton')}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
        </OrbitalPanel>

        <OrbitalPanel id="recall">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t('hindsight.recallTitle')}
            </CardTitle>
            <CardDescription>{t('hindsight.recallHint')}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="se-form-box">
              <div className="flex gap-2">
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      handleRecall();
                    }
                  }}
                  placeholder={t('hindsight.recallPlaceholder')}
                />
                <Button
                  variant="outline"
                  onClick={handleRecall}
                  disabled={recall.isPending || !query.trim()}
                >
                  {t('hindsight.recallButton')}
                </Button>
              </div>
            </div>
            <div className="grid gap-2.5">
              {recall.isPending && <Spin />}
              {recalled?.length === 0 && (
                <div className="se-empty-box">{t('hindsight.recallEmpty')}</div>
              )}
              {recalled?.map((item, index) => (
                <div
                  key={item.id || index}
                  className="se-item-card grid gap-2 text-sm"
                >
                  <p className="whitespace-pre-wrap break-words leading-relaxed text-text-primary">
                    {memoryText(item) || '-'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                    {item.type && (
                      <span className="rounded-full border border-border-default px-2 py-0.5 font-mono text-[11px] uppercase">
                        {item.type}
                      </span>
                    )}
                    {memoryScore(item) !== undefined && (
                      <span className="font-mono text-[11px] text-text-secondary">
                        score {memoryScore(item)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
        </OrbitalPanel>
      </div>

        <OrbitalPanel id="ingest">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t('hindsight.ingestTitle')}
          </CardTitle>
          <CardDescription>{t('hindsight.ingestHint')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="se-form-box">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                type="file"
                accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.json,.html,.png,.jpg,.jpeg,.webp,.tif,.tiff"
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setPreview(null);
                }}
              />
              <Input
                value={fileTags}
                onChange={(event) => setFileTags(event.target.value)}
                placeholder={t('hindsight.retainTagsPlaceholder')}
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  file &&
                  ingest.mutate(
                    { file, tags: fileTags, dryRun: true },
                    { onSuccess: (result) => setPreview(result) },
                  )
                }
                disabled={ingest.isPending || !file}
              >
                {t('hindsight.ingestPreview')}
              </Button>
              <Button
                onClick={() =>
                  file &&
                  ingest.mutate(
                    { file, tags: fileTags },
                    { onSuccess: (result) => setPreview(result) },
                  )
                }
                disabled={ingest.isPending || !file}
              >
                {t('hindsight.ingestUpload')}
              </Button>
            </div>
          </div>
          {preview && (
            <div className="se-item-card grid gap-2 text-sm">
              <p className="font-medium text-text-primary">
                {t('hindsight.ingestResult', {
                  chunks: preview.chunks,
                  chars: preview.chars,
                })}
              </p>
              {preview.preview && (
                <pre className="max-h-48 overflow-auto rounded-lg bg-bg-base/70 p-3 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-text-secondary">
                  {preview.preview}
                </pre>
              )}
            </div>
          )}
        </CardContent>
      </Card>
        </OrbitalPanel>

        <OrbitalPanel id="memories">
      <Card>
        <CardHeader className="relative z-20 flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">
              {t('hindsight.memoriesTitle')}
              {memories?.length ? (
                <span className="ml-2 font-mono text-xs font-normal text-text-secondary">
                  ({memories.length})
                </span>
              ) : null}
            </CardTitle>
            <CardDescription>{t('hindsight.memoriesHint')}</CardDescription>
          </div>
          {memories?.length ? (
            <div className="relative z-20 inline-flex items-center rounded-lg border border-border-default/65 bg-bg-card/50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('riffle')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors ${
                  viewMode === 'riffle'
                    ? 'bg-accent-primary/14 font-medium text-accent-primary'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                <Layers className="size-3.5" />
                <span>3D 翻阅</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-accent-primary/14 font-medium text-accent-primary'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                <LayoutGrid className="size-3.5" />
                <span>平铺</span>
              </button>
            </div>
          ) : null}
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Spin />
          ) : memories?.length ? (
            viewMode === 'riffle' ? (
              <MemoryRiffleTray
                memories={memories}
                removeLabel={t('hindsight.delete')}
                onRemove={(memory) => remove.mutate(memory.id)}
                removePending={remove.isPending}
                onSelect={(memory, globalIdx) =>
                  setSelectedMemory({
                    memory,
                    indexLabel: `记忆${String(globalIdx + 1).padStart(2, '0')}`,
                  })
                }
              />
            ) : (
              <div className="se-memory-grid">
                {memories.map((memory, index) => {
                  const indexLabel = '记忆' + String(index + 1).padStart(2, '0');
                  return (
                    <MemoryCard
                      key={memory.id}
                      heading={indexLabel}
                      title={memoryText(memory) || '-'}
                      meta={String(
                        formatTime(memory.mentioned_at || memory.created_at) ||
                          '',
                      )}
                      badge={String(memory.type || 'memory').toUpperCase()}
                      removeLabel={t('hindsight.delete')}
                      onRemove={() => remove.mutate(memory.id)}
                      removePending={remove.isPending}
                      onClick={() =>
                        setSelectedMemory({ memory, indexLabel })
                      }
                    />
                  );
                })}
              </div>
            )
          ) : (
            <div className="se-empty-box">{t('hindsight.empty')}</div>
          )}
        </CardContent>
      </Card>
        </OrbitalPanel>
      </OrbitalTab>

      <MemoryDetailDialog
        bank={bank}
        memory={selectedMemory?.memory ?? null}
        indexLabel={selectedMemory?.indexLabel}
        open={Boolean(selectedMemory)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setSelectedMemory(null);
        }}
        onDelete={(memoryId) => remove.mutate(memoryId)}
        deletePending={remove.isPending}
      />
    </>
  );
};

export default MemoriesTab;