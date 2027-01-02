import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { HindsightMemory } from '@/interfaces/database/hindsight';
import hindsightService from '@/services/hindsight-service';
import { formatTime, memoryText } from '@/utils/hindsight-util';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  Check,
  Copy,
  Database,
  FileText,
  Pencil,
  Save,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

interface MemoryDetailDialogProps {
  bank: string;
  memory: HindsightMemory | null;
  indexLabel?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete?: (memoryId: string) => void;
  deletePending?: boolean;
}

export function MemoryDetailDialog({
  bank,
  memory,
  indexLabel,
  open,
  onOpenChange,
  onDelete,
  deletePending = false,
}: MemoryDetailDialogProps) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (memory) {
      setDraftText(memoryText(memory));
      setEditing(false);
      setCopied(false);
    }
  }, [memory, open]);

  const updateMutation = useMutation({
    mutationFn: async (nextText: string) => {
      if (!memory?.id) return;
      return hindsightService.updateMemory(bank, memory.id, { text: nextText });
    },
    onSuccess: () => {
      toast.success('记忆内容已更新');
      setEditing(false);
      queryClient.invalidateQueries({ queryKey: ['hindsight'] });
      onOpenChange(false);
    },
    onError: (err: any) => {
      toast.error(err?.message || '更新记忆失败');
    },
  });

  if (!memory) return null;

  const fullText = memoryText(memory) || '-';
  const raw = memory as Record<string, any>;
  const tags: string[] = Array.isArray(raw.tags) ? raw.tags : [];
  const entities: string[] = Array.isArray(raw.entities)
    ? raw.entities.map((e: any) =>
        typeof e === 'string' ? e : e?.name || e?.canonical_name || '',
      ).filter(Boolean)
    : [];
  const documentId = raw.document_id || '';
  const metadata =
    raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : null;

  const handleCopy = () => {
    navigator.clipboard?.writeText(fullText).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="text-base">
              {indexLabel ? `${indexLabel} · 记忆详情` : '记忆详情'}
            </DialogTitle>
            <Badge variant="secondary" className="font-mono text-[11px] uppercase">
              {String(memory.type || 'memory')}
            </Badge>
            <Badge variant="outline" className="gap-1 font-mono text-[11px]">
              <Database className="size-3" />
              {bank}
            </Badge>
          </div>
          <DialogDescription className="font-mono text-xs">
            ID: {memory.id}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* 记忆正文（支持查看与原地编辑） */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-text-secondary">
                记忆正文
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={handleCopy}
                >
                  {copied ? (
                    <>
                      <Check className="size-3 text-emerald-500" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" />
                      <span>复制</span>
                    </>
                  )}
                </Button>
                {!editing ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => setEditing(true)}
                  >
                    <Pencil className="size-3" />
                    <span>编辑</span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => {
                      setDraftText(fullText);
                      setEditing(false);
                    }}
                  >
                    <X className="size-3" />
                    <span>取消</span>
                  </Button>
                )}
              </div>
            </div>

            {editing ? (
              <div className="space-y-2">
                <Textarea
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  rows={6}
                  className="text-sm leading-relaxed"
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    className="gap-1.5"
                    disabled={updateMutation.isPending || !draftText.trim()}
                    onClick={() => updateMutation.mutate(draftText.trim())}
                  >
                    <Save className="size-3.5" />
                    <span>保存修改</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="max-h-[240px] overflow-y-auto rounded-xl border border-border-default/65 bg-bg-card/55 p-3.5 text-sm leading-relaxed text-text-primary whitespace-pre-wrap break-words scrollbar-auto">
                {fullText}
              </div>
            )}
          </div>

          {/* 结构化元信息 */}
          <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-border-default/55 bg-bg-card/35 p-3 text-xs sm:grid-cols-2">
            <div className="flex items-center gap-2 text-text-secondary">
              <Calendar className="size-3.5 shrink-0" />
              <span>创建时间：</span>
              <span className="font-mono text-text-primary">
                {formatTime(memory.created_at) || '-'}
              </span>
            </div>
            <div className="flex items-center gap-2 text-text-secondary">
              <Calendar className="size-3.5 shrink-0" />
              <span>提及时间：</span>
              <span className="font-mono text-text-primary">
                {formatTime(memory.mentioned_at) || '-'}
              </span>
            </div>
            {documentId && (
              <div className="flex items-center gap-2 text-text-secondary sm:col-span-2">
                <FileText className="size-3.5 shrink-0" />
                <span>来源对话 / 文档：</span>
                <span className="truncate font-mono text-text-primary">
                  {documentId}
                </span>
              </div>
            )}
          </div>

          {/* 标签与实体 */}
          {(tags.length > 0 || entities.length > 0) && (
            <div className="space-y-2">
              {tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Tag className="size-3.5 text-text-secondary" />
                  {tags.map((tg) => (
                    <Badge key={tg} variant="secondary" className="text-[11px]">
                      {tg}
                    </Badge>
                  ))}
                </div>
              )}
              {entities.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-secondary">
                  <span>关联实体：</span>
                  {entities.map((ent) => (
                    <Badge key={ent} variant="outline" className="text-[11px]">
                      {ent}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          )}

          {metadata && Object.keys(metadata).length > 0 && (
            <details className="rounded-lg border border-border-default/50 bg-bg-card/30 px-3 py-2 text-xs">
              <summary className="cursor-pointer select-none font-medium text-text-secondary">
                原始元数据（Metadata）
              </summary>
              <pre className="mt-2 max-h-36 overflow-auto font-mono text-[11px] leading-relaxed text-text-secondary">
                {JSON.stringify(metadata, null, 2)}
              </pre>
            </details>
          )}
        </div>

        <DialogFooter className="flex items-center justify-between sm:justify-between">
          {onDelete ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="gap-1.5"
              disabled={deletePending}
              onClick={() => {
                onDelete(memory.id);
                onOpenChange(false);
              }}
            >
              <Trash2 className="size-3.5" />
              <span>删除记忆</span>
            </Button>
          ) : (
            <span />
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
