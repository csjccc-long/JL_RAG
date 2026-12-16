import { ConfirmDeleteDialog } from '@/components/confirm-delete-dialog';
import { MoreButton } from '@/components/more-button';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchInput } from '@/components/ui/input';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  useGetChatSearchParams,
  useRemoveSessions,
} from '@/hooks/use-chat-request';
import {
  LucideCopyX,
  LucideListChecks,
  LucidePlus,
  LucideTrash2,
  LucideUndo2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useChatStreamStore } from '../chat-stream/store';
import { useChatUrlParams } from '../hooks/use-chat-url';
import { useHandleClickConversationCard } from '../hooks/use-click-card';
import { useSelectDerivedConversationList } from '../hooks/use-select-conversation-list';
import { ChatMascotAvatar } from './components/chat-mascot-avatar';
import { ConversationDropdown } from './conversation-dropdown';

type SessionProps = Pick<
  ReturnType<typeof useHandleClickConversationCard>,
  'handleConversationCardClick'
> & {
  visible?: boolean;
};

export function Sessions({
  handleConversationCardClick,
  visible = true,
}: SessionProps) {
  const { t } = useTranslation();
  const {
    list: conversationList,
    addTemporaryConversation,
    removeTemporaryConversation,
    handleInputChange,
    searchString,
  } = useSelectDerivedConversationList();
  const { removeSessions } = useRemoveSessions();
  const { setConversationBoth } = useChatUrlParams();
  const { conversationId } = useGetChatSearchParams();
  const removeStreamSessions = useChatStreamStore(
    (state) => state.removeSessions,
  );

  // Selection mode state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Celebration confetti state for newly created conversation avatar
  const [celebratingId, setCelebratingId] = useState<string | null>(null);
  const pendingCelebrateRef = useRef(false);
  const celebrateTimerRef = useRef<number>();
  const knownIdsRef = useRef<Set<string>>(new Set());

  const handleCreateConversation = useCallback(() => {
    knownIdsRef.current = new Set(conversationList.map((x) => x.id));
    pendingCelebrateRef.current = true;
    addTemporaryConversation();
  }, [addTemporaryConversation, conversationList]);

  useEffect(() => {
    if (pendingCelebrateRef.current) {
      const created =
        conversationList.find((x) => !knownIdsRef.current.has(x.id)) ??
        conversationList.find((x) => x.is_new);
      if (created) {
        pendingCelebrateRef.current = false;
        setCelebratingId(created.id);
        if (celebrateTimerRef.current) {
          window.clearTimeout(celebrateTimerRef.current);
        }
        celebrateTimerRef.current = window.setTimeout(() => {
          setCelebratingId((prev) => (prev === created.id ? null : prev));
        }, 1350);
      }
    }
    knownIdsRef.current = new Set(conversationList.map((x) => x.id));
  }, [conversationList]);

  useEffect(
    () => () => {
      if (celebrateTimerRef.current) {
        window.clearTimeout(celebrateTimerRef.current);
      }
    },
    [],
  );

  // Toggle selection mode (click batch delete icon)
  const toggleSelectionMode = useCallback(() => {
    setSelectionMode(true);
    setSelectedIds(new Set());
  }, []);

  // Exit selection mode (click return icon)
  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, []);

  // Toggle single item selection
  const toggleSelection = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      return newSet;
    });
  }, []);

  // Selected items that are still visible under the current search filter.
  // Batch deletion and the selected count must act on this set — selectedIds
  // alone would include items filtered out of view by the search.
  const visibleSelectedIds = useMemo(
    () =>
      conversationList.filter((x) => selectedIds.has(x.id)).map((x) => x.id),
    [conversationList, selectedIds],
  );

  // Toggle select all
  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const allVisibleSelected =
        conversationList.length > 0 &&
        conversationList.every((x) => prev.has(x.id));
      if (allVisibleSelected) {
        return new Set();
      }
      return new Set(conversationList.map((x) => x.id));
    });
  }, [conversationList]);

  // Batch delete
  const handleBatchDelete = useCallback(async () => {
    if (visibleSelectedIds.length === 0) {
      return;
    }

    const currentConversationDeleted = conversationId
      ? visibleSelectedIds.includes(conversationId)
      : false;
    const temporaryIdSet = new Set(
      conversationList.filter((item) => item.is_new).map((item) => item.id),
    );
    const persistedIds: string[] = [];
    const removedTemporaryIds: string[] = [];

    visibleSelectedIds.forEach((id) => {
      if (temporaryIdSet.has(id)) {
        removeTemporaryConversation(id);
        removedTemporaryIds.push(id);
      } else {
        persistedIds.push(id);
      }
    });

    let removeCode = -1;
    if (persistedIds.length > 0) {
      removeCode = await removeSessions(persistedIds);
    }

    // Purge the streaming store for every id that actually went away, aborting
    // any in-flight stream so it can't keep writing into a dead session.
    removeStreamSessions([
      ...removedTemporaryIds,
      ...(removeCode === 0 ? persistedIds : []),
    ]);

    if (currentConversationDeleted && conversationId) {
      const currentIsTemporary = temporaryIdSet.has(conversationId);
      const currentPersistedDeleted =
        persistedIds.includes(conversationId) && removeCode === 0;
      if (currentIsTemporary || currentPersistedDeleted) {
        setConversationBoth('', '');
      }
    }
    exitSelectionMode();
  }, [
    visibleSelectedIds,
    conversationId,
    conversationList,
    setConversationBoth,
    removeTemporaryConversation,
    removeSessions,
    removeStreamSessions,
    exitSelectionMode,
  ]);

  const selectedCount = visibleSelectedIds.length;

  if (!visible) {
    return null;
  }

  return (
    <aside
      className="w-[280px] shrink-0 border-r border-border-default/50 bg-bg-card/25 overflow-hidden flex flex-col"
      role="complementary"
      data-testid="chat-detail-sessions"
    >
      {/* Compact single-row OpenMausBot sidebar toolbar: search + new chat + batch select */}
      <div className="px-3 pt-3 pb-2 flex items-center gap-1.5" role="search">
        <SearchInput
          onChange={handleInputChange}
          value={searchString}
          className="h-8 flex-1 rounded-lg bg-bg-base/75 border-border-default/55 text-xs"
          data-testid="chat-detail-session-search"
        />

        {selectionMode ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-8 w-8 shrink-0 rounded-lg text-text-secondary hover:text-text-primary hover:bg-text-primary/[0.06]"
            onClick={exitSelectionMode}
            data-testid="chat-detail-session-selection-exit"
          >
            <LucideUndo2 className="size-3.5" />
          </Button>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="h-8 w-8 shrink-0 rounded-lg text-text-secondary hover:text-text-primary hover:bg-text-primary/[0.06]"
                onClick={handleCreateConversation}
                data-testid="chat-detail-session-new"
              >
                <LucidePlus className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('chat.newConversation')}</TooltipContent>
          </Tooltip>
        )}

        {selectionMode && selectedCount > 0 ? (
          <ConfirmDeleteDialog
            onOk={handleBatchDelete}
            title={t('chat.batchDeleteSessions')}
            content={{
              title: t('chat.deleteSelectedConfirm', {
                count: selectedCount,
              }),
            }}
            testId="chat-detail-session-batch-delete-dialog"
            confirmButtonTestId="chat-detail-session-batch-delete-confirm"
            cancelButtonTestId="chat-detail-session-batch-delete-cancel"
          >
            <Button
              variant="delete"
              size="icon-sm"
              className="h-8 w-8 shrink-0 rounded-lg"
              data-testid="chat-detail-session-batch-delete"
            >
              <LucideTrash2 className="size-3.5" />
            </Button>
          </ConfirmDeleteDialog>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-8 w-8 shrink-0 rounded-lg text-text-secondary hover:text-text-primary hover:bg-text-primary/[0.06]"
            onClick={selectionMode ? toggleSelectAll : toggleSelectionMode}
            data-testid={
              selectionMode
                ? 'chat-detail-session-select-all'
                : 'chat-detail-session-selection-enable'
            }
          >
            {selectionMode ? (
              <LucideListChecks className="size-3.5" />
            ) : (
              <LucideCopyX className="size-3.5" />
            )}
          </Button>
        )}
      </div>

      <div className="flex items-center justify-between px-3.5 pb-1.5">
        <span className="text-[11px] font-medium text-text-secondary/75">
          {t('chat.conversations')}
        </span>
        <data
          className="text-[11px] text-text-secondary/70 tabular-nums"
          value={conversationList.length}
        >
          {conversationList.length}
        </data>
      </div>

      <div className="flex-1 overflow-auto px-2 pb-3 scrollbar-auto">
        {selectionMode ? (
          <ul className="space-y-0.5" role="listbox" aria-multiselectable>
            {conversationList.map((x) => (
              <li
                key={x.id}
                className="rounded-xl p-2 hover:bg-text-primary/[0.06] transition-colors"
                role="option"
                aria-selected={selectedIds.has(x.id)}
                data-session-id={x.id}
              >
                <label className="flex items-center gap-2.5 cursor-pointer text-[13.5px] text-text-primary">
                  <Checkbox
                    checked={selectedIds.has(x.id)}
                    onCheckedChange={() => toggleSelection(x.id)}
                    data-testid="chat-detail-session-checkbox"
                    data-session-id={x.id}
                  />
                  <ChatMascotAvatar seed={x.id} size={32} />
                  <span className="truncate">{x.name}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <nav aria-label={t('chat.conversations')}>
            <ul className="space-y-0.5">
              {conversationList.map((x) => {
                const isActive = conversationId === x.id;
                return (
                  <li
                    key={x.id}
                    className="
                      group relative pr-1.5 flex items-center gap-1 rounded-xl transition-colors duration-150
                      text-text-secondary hover:text-text-primary hover:bg-text-primary/[0.06]
                      aria-selected:bg-text-primary/[0.09] aria-selected:text-text-primary
                      has-[>button:focus-visible]:bg-text-primary/[0.08]
                    "
                    aria-selected={isActive}
                  >
                    <button
                      type="button"
                      className="focus-visible:outline-none p-2 flex items-center gap-2.5 flex-1 min-w-0 text-left"
                      onClick={() =>
                        handleConversationCardClick(x.id, x.is_new)
                      }
                      data-testid="chat-detail-session-item"
                      data-session-id={x.id}
                    >
                      <ChatMascotAvatar
                        seed={x.id}
                        size={36}
                        showStatus={isActive}
                        celebrate={celebratingId === x.id}
                      />
                      <div className="min-w-0 flex-1 flex flex-col">
                        <span
                          className={
                            isActive
                              ? 'truncate text-[13.5px] font-semibold leading-snug text-text-primary'
                              : 'truncate text-[13.5px] font-medium leading-snug text-text-primary/90'
                          }
                        >
                          {x.name}
                        </span>
                        <span className="truncate text-[11px] leading-tight text-text-secondary/75 mt-0.5">
                          {x.is_new
                            ? t('chat.newConversation')
                            : x.update_date || t('chat.conversations')}
                        </span>
                      </div>
                    </button>

                    <div className="opacity-0 group-hover:opacity-100 group-aria-selected:opacity-70 hover:!opacity-100 transition-opacity shrink-0">
                      <ConversationDropdown
                        conversation={x}
                        removeTemporaryConversation={
                          removeTemporaryConversation
                        }
                      >
                        <MoreButton
                          data-testid="chat-detail-session-actions"
                          data-session-id={x.id}
                        ></MoreButton>
                      </ConversationDropdown>
                    </div>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
      </div>
    </aside>
  );
}
