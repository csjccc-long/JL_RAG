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

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Spin } from '@/components/ui/spin';
import { useHindsightDocument } from '@/hooks/use-hindsight-request';
import { formatTime } from '@/utils/hindsight-util';
import { useTranslation } from 'react-i18next';

type DocumentEvidenceDialogProps = {
  bank: string;
  documentId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * Traces one cited fact back to the retained document it was extracted from.
 * Kept in a dialog because the raw carrier is often much longer than the fact.
 */
const DocumentEvidenceDialog = ({
  bank,
  documentId,
  open,
  onOpenChange,
}: DocumentEvidenceDialogProps) => {
  const { t } = useTranslation();
  const { data, isLoading, isError, error } = useHindsightDocument(
    bank,
    open ? documentId : '',
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[82vh] max-w-2xl overflow-hidden rounded-2xl border border-black/[0.09] dark:border-white/[0.1] bg-white/95 dark:bg-[#10131b]/95 backdrop-blur-xl p-0 shadow-2xl">
        <DialogHeader className="px-6 pt-5 pb-4 border-b border-black/[0.07] dark:border-white/[0.08]">
          <DialogTitle className="text-base font-semibold tracking-tight">
            {t('hindsight.documentTitle')}
          </DialogTitle>
          <DialogDescription className="break-all font-mono text-xs opacity-75">
            {documentId}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[calc(82vh-100px)] overflow-y-auto px-6 py-5">
          {isLoading ? (
            <div className="flex justify-center py-8">
              <Spin />
            </div>
          ) : isError ? (
            <p className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-sm text-state-error">
              {(error as Error).message}
            </p>
          ) : (
            <div className="grid gap-4">
              <div className="rounded-xl border border-black/[0.07] dark:border-white/[0.08] bg-black/[0.025] dark:bg-white/[0.03] p-4">
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text-primary">
                  {data?.content || t('hindsight.documentEmpty')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                {data?.tags?.length
                  ? data.tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center rounded-full border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.035] dark:bg-white/[0.05] px-2.5 py-0.5 text-[11.5px] font-medium"
                      >
                        #{tag}
                      </span>
                    ))
                  : null}
                {data?.created_at ? (
                  <span className="ml-auto text-[11.5px] tabular-nums opacity-75">
                    {t('hindsight.evidenceTime')}: {formatTime(data.created_at)}
                  </span>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DocumentEvidenceDialog;
