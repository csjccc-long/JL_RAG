import { CardContainer } from '@/components/card-container';
import { EmptyCardType } from '@/components/empty/constant';
import { EmptyAppCard } from '@/components/empty/empty';
import ListFilterBar from '@/components/list-filter-bar';
import { RenameDialog } from '@/components/rename-dialog';
import { Button } from '@/components/ui/button';
import { RAGFlowPagination } from '@/components/ui/ragflow-pagination';
import { Spin } from '@/components/ui/spin';
import { useGoToPreviousPageOnEmpty } from '@/hooks/logic-hooks';
import { useFetchChatList } from '@/hooks/use-chat-request';
import { buildOwnersFilter } from '@/utils/list-filter-util';
import { cn } from '@/lib/utils';
import { pick } from 'lodash';
import { Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { ChatCard } from './chat-card';
import { ChatsIntroStage } from './chats-intro-stage';
import { useCreateChatDialog } from './hooks/use-create-chat';
import { useRenameChat } from './hooks/use-rename-chat';

export default function ChatList() {
  const {
    data,
    setPagination,
    pagination,
    handleInputChange,
    searchString,
    filterValue,
    handleFilterSubmit,
    loading,
  } = useFetchChatList();
  const { t } = useTranslation();
  const { t: tc } = useTranslation('common');
  const owners = [buildOwnersFilter(data?.chats ?? [], undefined, tc('owner'))];
  const {
    initialChatName,
    chatRenameVisible,
    showChatRenameModal,
    hideChatRenameModal,
    onChatRenameOk,
    chatRenameLoading,
  } = useRenameChat();
  const {
    createChatVisible,
    showCreateChatModal,
    hideCreateChatModal,
    onCreateChatOk,
    createChatLoading,
  } = useCreateChatDialog();

  const handlePageChange = useCallback(
    (page: number, pageSize?: number) => {
      setPagination({ page, pageSize });
    },
    [setPagination],
  );
  useGoToPreviousPageOnEmpty(data?.chats?.length, loading);

  const handleShowCreateModal = useCallback(() => {
    showCreateChatModal();
  }, [showCreateChatModal]);

  const [searchParams, setSearchParams] = useSearchParams();
  const isCreate = searchParams.get('isCreate') === 'true';
  useEffect(() => {
    if (isCreate) {
      handleShowCreateModal();
      searchParams.delete('isCreate');
      setSearchParams(searchParams);
    }
  }, [isCreate, handleShowCreateModal, searchParams, setSearchParams]);

  const renameDialogProps = useMemo(() => {
    if (chatRenameVisible) {
      return {
        hideModal: hideChatRenameModal,
        onOk: onChatRenameOk,
        initialName: initialChatName,
        loading: chatRenameLoading,
        title: initialChatName,
      };
    }
    if (createChatVisible) {
      return {
        hideModal: hideCreateChatModal,
        onOk: onCreateChatOk,
        initialName: '',
        loading: createChatLoading,
        title: t('chat.createChat'),
      };
    }
    return null;
  }, [
    chatRenameVisible,
    createChatVisible,
    hideChatRenameModal,
    onChatRenameOk,
    initialChatName,
    chatRenameLoading,
    hideCreateChatModal,
    onCreateChatOk,
    createChatLoading,
    t,
  ]);

  const [introPhase, setIntroPhase] = useState<'intro' | 'landing' | 'done'>(
    () => {
      if (typeof window === 'undefined') return 'done';
      return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        ? 'done'
        : 'intro';
    },
  );
  const [landedIds, setLandedIds] = useState<Set<string>>(() => new Set());

  const handleCardLanded = useCallback((chatId: string) => {
    setLandedIds((prev) => {
      if (prev.has(chatId)) return prev;
      const next = new Set(prev);
      next.add(chatId);
      return next;
    });
  }, []);

  const handleLandingStart = useCallback(() => {
    setIntroPhase((prev) => (prev === 'done' ? 'done' : 'landing'));
  }, []);

  const handleIntroComplete = useCallback(() => {
    setIntroPhase('done');
  }, []);

  const chatsList = data?.chats ?? [];
  const showIntro =
    introPhase !== 'done' && !loading && chatsList.length > 0 && !searchString;

  return (
    <>
      {loading && !data?.chats?.length ? (
        <article
          className="size-full flex items-center justify-center"
          data-testid="chats-list"
        >
          <Spin size="large" />
        </article>
      ) : data?.chats?.length || searchString ? (
        <article
          className={cn(
            'size-full min-w-0 flex flex-col',
            showIntro
              ? `chats-page-stage--${introPhase}`
              : 'chats-page-stage--done',
          )}
          data-testid="chats-list"
        >
          <header className="chats-page-header mb-4 min-w-0 px-6 pt-8">
            <ListFilterBar
              title={t('chat.chatApps')}
              icon="chats"
              onSearchChange={handleInputChange}
              searchString={searchString}
              filters={owners}
              value={filterValue}
              onChange={handleFilterSubmit}
            >
              <Button data-testid="create-chat" onClick={handleShowCreateModal}>
                <Plus className="size-[1em]" />
                {t('chat.createChat')}
              </Button>
            </ListFilterBar>
          </header>

          {chatsList.length ? (
            <>
              <CardContainer className="flex-1 overflow-auto px-6 py-2 !gap-x-8 !gap-y-7 xl:grid-cols-3 2xl:grid-cols-4">
                {chatsList.map((x) => {
                  const isRevealed = !showIntro || landedIds.has(x.id);
                  return (
                    <div
                      key={x.id}
                      data-chat-card-id={x.id}
                      className={cn(
                        'chats-card-slot',
                        isRevealed
                          ? 'chats-card-slot--revealed'
                          : 'chats-card-slot--hidden',
                      )}
                    >
                      <ChatCard
                        data={x}
                        showChatRenameModal={showChatRenameModal}
                      />
                    </div>
                  );
                })}
              </CardContainer>

              <footer className="chats-page-footer mt-4 px-6 pb-5">
                <RAGFlowPagination
                  {...pick(pagination, 'current', 'pageSize')}
                  total={pagination.total}
                  onChange={handlePageChange}
                />
              </footer>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <EmptyAppCard
                showIcon
                size="large"
                className="w-[480px] p-14"
                isSearch
                type={EmptyCardType.Chat}
                testId="chats-empty-create"
              />
            </div>
          )}

          {showIntro && (
            <ChatsIntroStage
              chats={chatsList}
              onCardLanded={handleCardLanded}
              onLandingStart={handleLandingStart}
              onComplete={handleIntroComplete}
            />
          )}
        </article>
      ) : (
        <article
          className="size-full flex items-center justify-center"
          data-testid="chats-list"
        >
          <EmptyAppCard
            showIcon
            size="large"
            className="w-[480px] p-14"
            type={EmptyCardType.Chat}
            onClick={() => handleShowCreateModal()}
            testId="chats-empty-create"
          />
        </article>
      )}

      {renameDialogProps && (
        <RenameDialog {...renameDialogProps}></RenameDialog>
      )}
    </>
  );
}
