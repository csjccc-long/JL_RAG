import { cn } from '@/lib/utils';
import { ChevronDown, Search, Sparkles } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ThoughtLine } from '../thought-line';

export interface ParsedMessageSegments {
  thinkingText: string;
  retrievingText: string;
  isThinkingOpen: boolean;
  isRetrievingOpen: boolean;
  answerContent: string;
}

/**
 * 将消息中的 <think>...</think> 与 <retrieving>...</retrieving> 块从正文中剥离出来，
 * 支持流式生成期间尚未闭合的 <think> / <retrieving> 标签，使思考过程留在独立容器中，
 * 正式回答正文则完全渲染在容器外部。
 */
export function splitThinkingAndAnswer(raw: string = ''): ParsedMessageSegments {
  if (!raw) {
    return {
      thinkingText: '',
      retrievingText: '',
      isThinkingOpen: false,
      isRetrievingOpen: false,
      answerContent: '',
    };
  }

  const thinkParts: string[] = [];
  const retrievingParts: string[] = [];
  let isThinkingOpen = false;
  let isRetrievingOpen = false;

  let rest = raw.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner: string) => {
    const cleaned = inner.trim();
    if (cleaned) thinkParts.push(cleaned);
    return '';
  });

  // 处理流式输出尚未闭合的 <think>
  const openThinkIdx = rest.search(/<think>/i);
  if (openThinkIdx !== -1) {
    isThinkingOpen = true;
    const partial = rest.slice(openThinkIdx).replace(/^<think>/i, '').trim();
    if (partial) thinkParts.push(partial);
    rest = rest.slice(0, openThinkIdx);
  }

  rest = rest.replace(
    /<retrieving>([\s\S]*?)<\/retrieving>/gi,
    (_, inner: string) => {
      const cleaned = inner.trim();
      if (cleaned) retrievingParts.push(cleaned);
      return '';
    },
  );

  // 处理流式输出尚未闭合的 <retrieving>
  const openRetIdx = rest.search(/<retrieving>/i);
  if (openRetIdx !== -1) {
    isRetrievingOpen = true;
    const partial = rest
      .slice(openRetIdx)
      .replace(/^<retrieving>/i, '')
      .trim();
    if (partial) retrievingParts.push(partial);
    rest = rest.slice(0, openRetIdx);
  }

  // 清理偶发残留的孤立闭合标签
  rest = rest.replace(/<\/think>|<\/retrieving>/gi, '').trimStart();

  return {
    thinkingText: thinkParts.join('\n\n'),
    retrievingText: retrievingParts.join('\n\n'),
    isThinkingOpen,
    isRetrievingOpen,
    answerContent: rest,
  };
}

interface ThinkingProcessCardProps {
  thinkingText: string;
  retrievingText?: string;
  /** 是否正处于思考/等待首字阶段 */
  isActive: boolean;
  /** 是否仍处于等待首字（无正文且无思考文本） */
  waitingForFirstToken?: boolean;
  /** 是否在思考结束后保留 ThoughtLine 计时条 */
  showThoughtLine?: boolean;
}

export const ThinkingProcessCard = memo(function ThinkingProcessCard({
  thinkingText,
  retrievingText = '',
  isActive,
  waitingForFirstToken = false,
  showThoughtLine = false,
}: ThinkingProcessCardProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  const combinedProcess = useMemo(() => {
    const blocks: string[] = [];
    if (retrievingText) blocks.push(retrievingText);
    if (thinkingText) blocks.push(thinkingText);
    return blocks.join('\n\n---\n\n');
  }, [retrievingText, thinkingText]);

  const hasProcessText = combinedProcess.length > 0;

  // 提取一行简短预览，折叠时在标题旁呈现当前思考进展
  const previewSnippet = useMemo(() => {
    if (!hasProcessText) return '';
    const lines = combinedProcess
      .split(/\r?\n/)
      .map((l) => l.replace(/^[#>*\-\s]+/, '').trim())
      .filter(Boolean);
    const tail = isActive ? lines[lines.length - 1] : lines[0];
    if (!tail) return '';
    return tail.length > 56 ? `${tail.slice(0, 56)}…` : tail;
  }, [combinedProcess, hasProcessText, isActive]);

  const charCount = combinedProcess.length;

  // 仅等待首字且尚无思考文字时，渲染轻量的 Antigravity 风格思考胶囊
  if (!hasProcessText) {
    if (!showThoughtLine && !waitingForFirstToken) return null;
    return (
      <div className="mb-1 inline-flex max-w-full items-center gap-2 rounded-xl border border-border-default/55 bg-bg-card/55 px-3 py-1.5 text-text-secondary backdrop-blur-sm">
        <ThoughtLine
          working={waitingForFirstToken}
          label={`${t('chat.thinkingLabel')}…`}
          doneLabel={t('chat.thoughtFor')}
          glyphColor="rgb(var(--accent-primary))"
          fontSize={12.5}
          lingerAfterSettle={3}
          className="text-text-secondary"
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        'mb-2 w-full overflow-hidden rounded-xl border transition-colors duration-200',
        isActive
          ? 'border-accent-primary/35 bg-bg-card/70 shadow-[0_1px_8px_rgba(0,0,0,0.03)]'
          : 'border-border-default/55 bg-bg-card/45 hover:border-border-default/85',
      )}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2.5 px-3 py-2 text-left text-[12.5px] transition-colors hover:bg-text-primary/[0.025]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={cn(
              'inline-flex size-5 shrink-0 items-center justify-center rounded-md',
              isActive
                ? 'bg-accent-primary/14 text-accent-primary'
                : 'bg-text-primary/[0.05] text-text-secondary',
            )}
          >
            {retrievingText && !thinkingText ? (
              <Search
                className={cn('size-3', isActive && 'animate-pulse')}
              />
            ) : (
              <Sparkles
                className={cn('size-3', isActive && 'animate-pulse')}
              />
            )}
          </span>

          <span className="shrink-0 font-medium text-text-primary/90">
            {isActive
              ? retrievingText && !thinkingText
                ? '正在检索与分析…'
                : `${t('chat.thinkingLabel')}…`
              : t('chat.thought', '思考过程')}
          </span>

          {!expanded && previewSnippet && (
            <span className="min-w-0 truncate text-[12px] text-text-secondary/75">
              {previewSnippet}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 text-[11px] text-text-secondary/75">
          {!isActive && charCount > 0 && (
            <span className="hidden sm:inline tabular-nums">
              {charCount > 1000
                ? `${(charCount / 1000).toFixed(1)}k 字`
                : `${charCount} 字`}
            </span>
          )}
          <span className="text-[11px] text-text-secondary/80">
            {expanded ? '收起' : '展开'}
          </span>
          <ChevronDown
            className={cn(
              'size-3.5 text-text-secondary transition-transform duration-200',
              expanded && 'rotate-180',
            )}
          />
        </div>
      </button>

      <div
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-250 ease-out',
          expanded
            ? 'grid-rows-[1fr] opacity-100'
            : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="max-h-[340px] overflow-y-auto border-t border-border-default/45 px-3.5 py-2.5 text-[12.5px] leading-[1.7] text-text-secondary whitespace-pre-wrap break-words scrollbar-auto">
            {combinedProcess}
          </div>
        </div>
      </div>
    </div>
  );
});
