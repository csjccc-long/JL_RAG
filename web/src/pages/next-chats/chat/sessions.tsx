import { ConfirmDeleteDialog } from '@/components/confirm-delete-dialog';
import EmbedDialog from '@/components/embed-dialog';
import { useShowEmbedModal } from '@/components/embed-dialog/use-show-embed-dialog';
import { MoreButton } from '@/components/more-button';
import { RAGFlowAvatar } from '@/components/ragflow-avatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchInput } from '@/components/ui/input';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { SharedFrom } from '@/constants/chat';
import { useSetModalState } from '@/hooks/common-hooks';
import {
  useFetchChat,
  useGetChatSearchParams,
  useRemoveSessions,
} from '@/hooks/use-chat-request';
import {
  LucideCopyX,
  LucideListChecks,
  LucidePanelLeftClose,
  LucidePlus,
  LucideSend,
  LucideTrash2,
  LucideUndo2,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { useChatStreamStore } from '../chat-stream/store';
import { useChatUrlParams } from '../hooks/use-chat-url';
import { useHandleClickConversationCard } from '../hooks/use-click-card';
import { useSelectDerivedConversationList } from '../hooks/use-select-conversation-list';
import { ConversationDropdown } from './conversation-dropdown';

type SessionProps = Pick<
  ReturnType<typeof useHandleClickConversationCard>,
  'handleConversationCardClick'
>;
export function Sessions({ handleConversationCardClick }: SessionProps) {
  const { t } = useTranslation();
  const {
    list: conversationList,
    addTemporaryConversation,
    removeTemporaryConversation,
    handleInputChange,
    searchString,
  } = useSelectDerivedConversationList();
  const { data } = useFetchChat();
  const { visible, switchVisible } = useSetModalState(true);
  const { removeSessions } = useRemoveSessions();
  const { setConversationBoth } = useChatUrlParams();
  const { conversationId } = useGetChatSearchParams();
  const removeStreamSessions = useChatStreamStore(
    (state) => state.removeSessions,
  );

  // Selection mode state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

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

  const { id } = useParams();
  const { showEmbedModal, hideEmbedModal, embedVisible, beta } =
    useShowEmbedModal();

  if (!visible) {
    return (
      <div className="w-14 shrink-0 rounded-2xl border border-border-default/60 bg-bg-base/85 shadow-[0_1px_3px_rgba(0,0,0,0.03)] backdrop-blur-sm flex flex-col items-center pt-3">
        <Button
          variant="ghost"
          size="icon-sm"
          className="h-9 w-9 rounded-xl hover:bg-bg-card/80"
          onClick={switchVisible}
          data-testid="chat-detail-sessions-open"
        >
          <RAGFlowAvatar
            avatar={data.icon}
            name={data.name}
            className="size-7 cursor-pointer"
          />
        </Button>
      </div>
    );
  }

  return (
    <aside
      className="w-[264px] shrink-0 rounded-2xl border border-border-default/60 bg-bg-base/85 shadow-[0_1px_3px_rgba(0,0,0,0.03)] backdrop-blur-sm overflow-hidden flex flex-col"
      role="complementary"
      data-testid="chat-detail-sessions"
    >
      <header className="mx-2.5 mt-2.5 h-12 shrink-0 rounded-xl bg-bg-card/45 border border-border-default/40 px-3 flex items-center justify-between gap-2">
        <div className="flex gap-2.5 items-center min-w-0">
          <RAGFlowAvatar
            avatar={data.icon}
            name={data.name}
            className="size-7 shrink-0"
          />

          <span className="flex-1 truncate text-sm font-medium tracking-tight text-text-primary">
            {data.name}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                onClick={showEmbedModal}
                size="icon-xs"
                className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-card/80"
                data-testid="chat-detail-embed-open"
              >
                <LucideSend className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('common.embedIntoSite')}</TooltipContent>
          </Tooltip>

          <EmbedDialog
            visible={embedVisible}
            hideModal={hideEmbedModal}
            token={id!}
            from={SharedFrom.Chat}
            beta={beta}
            isAgent={false}
          />

          <Button
            variant="ghost"
            size="icon-xs"
            className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-card/80"
            onClick={switchVisible}
            data-testid="chat-detail-sessions-close"
          >
            <LucidePanelLeftClose className="size-4" />
          </Button>
        </div>
      </header>

      <div className="flex justify-between items-center px-4 pt-4 pb-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium uppercase tracking-wider text-text-secondary">
            {t('chat.conversations')}
          </span>
          <data
            className="rounded-full bg-bg-card px-1.5 py-0.5 text-[11px] leading-none text-text-secondary tabular-nums"
            value={conversationList.length}
          >
            {conversationList.length}
          </data>
        </div>

        <div className="flex items-center gap-1">
          {selectionMode ? (
            // Exit selection mode
            <Button
              variant="ghost"
              size="icon-xs"
              className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary"
              onClick={exitSelectionMode}
              data-testid="chat-detail-session-selection-exit"
            >
              <LucideUndo2 className="size-3.5" />
            </Button>
          ) : (
            // New conversation
            <Button
              variant="ghost"
              size="icon-xs"
              className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-card/80"
              onClick={addTemporaryConversation}
              data-testid="chat-detail-session-new"
            >
              <LucidePlus className="size-4" />
            </Button>
          )}

          {selectionMode && selectedCount > 0 ? (
            // Delete selected items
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
                size="icon-xs"
                className="h-7 w-7 rounded-lg"
                data-testid="chat-detail-session-batch-delete"
              >
                <LucideTrash2 className="size-3.5" />
              </Button>
            </ConfirmDeleteDialog>
          ) : (
            <Button
              variant="ghost"
              size="icon-xs"
              className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-card/80"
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
      </div>

      <div className="px-3 pb-3" role="search">
        <SearchInput
          onChange={handleInputChange}
          value={searchString}
          className="h-8 rounded-lg bg-bg-card/50 border-border-default/60 text-xs"
          data-testid="chat-detail-session-search"
        ></SearchInput>
      </div>

      <div className="flex-1 overflow-auto px-2.5 pb-4 scrollbar-auto">
        {selectionMode ? (
          <ul className="space-y-1" role="listbox" aria-multiselectable>
            {conversationList.map((x) => (
              <li
                key={x.id}
                className="rounded-lg px-2.5 py-2 hover:bg-bg-card/60 transition-colors"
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

                  <span className="truncate">{x.name}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <nav aria-label={t('chat.conversations')}>
            <ul className="space-y-0.5">
              {conversationList.map((x) => (
                <li
                  key={x.id}
                  className="
                      group pr-1.5 flex items-center gap-1 rounded-lg transition-colors duration-150
                      text-text-secondary hover:text-text-primary hover:bg-bg-card/60
                      aria-selected:bg-bg-card aria-selected:text-text-primary aria-selected:font-medium
                      has-[>button:focus-visible]:bg-bg-card
                    "
                  aria-selected={conversationId === x.id}
                >
                  <button
                    type="button"
                    className="focus-visible:outline-none px-3 py-2 text-left text-[13.5px] leading-snug flex-1 truncate"
                    onClick={() => handleConversationCardClick(x.id, x.is_new)}
                    data-testid="chat-detail-session-item"
                    data-session-id={x.id}
                  >
                    {x.name}
                  </button>

                  <div className="opacity-0 group-hover:opacity-100 group-aria-selected:opacity-70 hover:!opacity-100 transition-opacity">
                    <ConversationDropdown
                      conversation={x}
                      removeTemporaryConversation={removeTemporaryConversation}
                    >
                      <MoreButton
                        data-testid="chat-detail-session-actions"
                        data-session-id={x.id}
                      ></MoreButton>
                    </ConversationDropdown>
                  </div>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </aside>
  );
}
