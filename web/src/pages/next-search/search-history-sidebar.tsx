import { cn } from '@/lib/utils';
import {
  Clock,
  History,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { ISearchHistoryRecord } from './use-search-history';

interface SearchHistorySidebarProps {
  records: ISearchHistoryRecord[];
  activeRecordId?: string;
  activeQuery?: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onNewSearch: () => void;
  onSelectRecord: (record: ISearchHistoryRecord) => void;
  onDeleteRecord: (recordId: string) => void;
  onClearAll: () => void;
}

function getDateBucket(ts: number): 'today' | 'yesterday' | 'week' | 'older' {
  const now = new Date();
  const startToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startYesterday = startToday - 86_400_000;
  const startWeek = startToday - 7 * 86_400_000;

  if (ts >= startToday) return 'today';
  if (ts >= startYesterday) return 'yesterday';
  if (ts >= startWeek) return 'week';
  return 'older';
}

const BUCKET_LABELS: Record<'today' | 'yesterday' | 'week' | 'older', string> = {
  today: '今天',
  yesterday: '昨天',
  week: '近 7 天',
  older: '更早',
};

function formatShortTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (sameDay) return `${hh}:${mm}`;
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${mo}-${da} ${hh}:${mm}`;
}

export function SearchHistorySidebar({
  records,
  activeRecordId,
  activeQuery,
  collapsed,
  onToggleCollapse,
  onNewSearch,
  onSelectRecord,
  onDeleteRecord,
  onClearAll,
}: SearchHistorySidebarProps) {
  const [filterText, setFilterText] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const grouped = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const filtered = q
      ? records.filter(
          (item) =>
            item.query.toLowerCase().includes(q) ||
            (item.summary_answer || '').toLowerCase().includes(q),
        )
      : records;

    const buckets: Record<
      'today' | 'yesterday' | 'week' | 'older',
      ISearchHistoryRecord[]
    > = {
      today: [],
      yesterday: [],
      week: [],
      older: [],
    };
    for (const rec of filtered) {
      const b = getDateBucket(rec.update_time || rec.create_time);
      buckets[b].push(rec);
    }
    return (['today', 'yesterday', 'week', 'older'] as const)
      .filter((key) => buckets[key].length > 0)
      .map((key) => ({ key, label: BUCKET_LABELS[key], items: buckets[key] }));
  }, [filterText, records]);

  if (collapsed) {
    return (
      <div className="absolute left-4 top-4 z-30 flex items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleCollapse}
          title="展开搜索记录"
          className="search-detail-settings-btn flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-all hover:scale-[1.02]"
        >
          <PanelLeftOpen className="size-4" />
          <span>记录</span>
          {records.length > 0 && (
            <span className="rounded-full bg-accent-primary/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-accent-primary">
              {records.length}
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <aside
      className="search-history-sidebar flex h-full w-[264px] shrink-0 flex-col border-r border-border-default/60 bg-bg-base/65 backdrop-blur-md"
      aria-label="搜索记录"
    >
      {/* 顶部栏：标题 + 新建搜索 + 收起 */}
      <div className="flex items-center justify-between gap-2 border-b border-border-default/50 px-3.5 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
          <History className="size-4 text-accent-primary" />
          <span>搜索记录</span>
          {records.length > 0 && (
            <span className="rounded-full bg-bg-component px-1.5 py-0.5 text-[10px] font-medium leading-none text-text-secondary">
              {records.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onNewSearch}
            title="新建搜索"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-bg-component hover:text-text-primary"
          >
            <Plus className="size-4" />
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            title="收起记录栏"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-bg-component hover:text-text-primary"
          >
            <PanelLeftClose className="size-4" />
          </button>
        </div>
      </div>

      {/* 快捷过滤框 */}
      {records.length > 4 && (
        <div className="px-3 pt-2.5">
          <div className="flex items-center gap-1.5 rounded-lg border border-border-default/70 bg-bg-component/50 px-2.5 py-1.5 focus-within:border-accent-primary/60">
            <Search className="size-3.5 shrink-0 text-text-secondary" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="筛选历史搜索..."
              className="w-full bg-transparent text-xs text-text-primary placeholder:text-text-secondary/70 focus:outline-none"
            />
            {filterText && (
              <button
                type="button"
                onClick={() => setFilterText('')}
                className="text-text-secondary hover:text-text-primary"
                aria-label="清空筛选"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 历史列表 */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2.5 scrollbar-thin">
        {records.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center text-text-secondary">
            <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-bg-component/80">
              <Clock className="size-4 opacity-70" />
            </div>
            <p className="text-xs font-medium text-text-primary/80">
              暂无搜索记录
            </p>
            <p className="mt-1 text-[11px] leading-relaxed opacity-75">
              发起检索后会自动保存，方便随时回看与复查
            </p>
          </div>
        ) : grouped.length === 0 ? (
          <div className="py-8 text-center text-xs text-text-secondary">
            没有匹配的搜索记录
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {grouped.map((group) => (
              <div key={group.key} className="flex flex-col gap-1">
                <div className="px-2 text-[11px] font-medium text-text-secondary/80">
                  {group.label}
                </div>
                {group.items.map((item) => {
                  const isActive =
                    (activeRecordId && item.id === activeRecordId) ||
                    (!activeRecordId &&
                      Boolean(activeQuery) &&
                      item.query.trim() === activeQuery?.trim());
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectRecord(item)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectRecord(item);
                        }
                      }}
                      title={item.query}
                      className={cn(
                        'group relative flex flex-col gap-1 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer outline-none',
                        isActive
                          ? 'bg-accent-primary/12 text-accent-primary ring-1 ring-accent-primary/25'
                          : 'text-text-primary hover:bg-bg-component/80',
                      )}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <span className="line-clamp-2 min-w-0 flex-1 text-[13px] font-medium leading-snug">
                          {item.query}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteRecord(item.id);
                          }}
                          title="删除此条记录"
                          aria-label="删除此条记录"
                          className="shrink-0 rounded-md p-1 text-text-secondary opacity-0 transition-opacity hover:bg-bg-base hover:text-state-error group-hover:opacity-100"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2 text-[11px] text-text-secondary">
                        <span>{formatShortTime(item.update_time || item.create_time)}</span>
                        {typeof item.total_chunks === 'number' && item.total_chunks > 0 && (
                          <span className="opacity-80">· {item.total_chunks} 条命中</span>
                        )}
                        {item.summary_enabled && (
                          <span className="ml-auto inline-flex items-center gap-0.5 rounded-full bg-accent-primary/10 px-1.5 py-0.5 text-[10px] leading-none text-accent-primary">
                            <Sparkles className="size-2.5" />
                            <span>AI</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 底部操作条：清空全部 */}
      {records.length > 0 && (
        <div className="flex items-center justify-between border-t border-border-default/50 px-3 py-2 text-[11px] text-text-secondary">
          {confirmClear ? (
            <div className="flex w-full items-center justify-between gap-2">
              <span className="text-text-primary">确认清空全部？</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setConfirmClear(false);
                  }}
                  className="rounded-md bg-state-error/15 px-2 py-0.5 font-medium text-state-error hover:bg-state-error/25"
                >
                  清空
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded-md bg-bg-component px-2 py-0.5 text-text-secondary hover:text-text-primary"
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            <>
              <span>保留最近 60 条</span>
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-text-secondary transition-colors hover:bg-bg-component hover:text-state-error"
              >
                <Trash2 className="size-3" />
                <span>清空</span>
              </button>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
