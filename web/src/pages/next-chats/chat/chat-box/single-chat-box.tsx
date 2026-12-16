import { NextMessageInput } from '@/components/message-input/next';
import MessageItem from '@/components/message-item';
import PdfSheet from '@/components/pdf-drawer';
import { useClickDrawer } from '@/components/pdf-drawer/hooks';
import { MessageType } from '@/constants/chat';
import { useFetchChat, useGetChatSearchParams } from '@/hooks/use-chat-request';
import { useFetchUserInfo } from '@/hooks/use-user-setting-request';
import { IClientConversation } from '@/interfaces/database/chat';
import { buildMessageUuidWithRole } from '@/utils/chat';
import { useEffect, useMemo } from 'react';
import {
  useGetSendButtonDisabled,
  useSendButtonDisabled,
} from '../../hooks/use-button-disabled';
import { useCreateConversationBeforeUploadDocument } from '../../hooks/use-create-conversation';
import { useSendMessage } from '../../hooks/use-send-chat-message';
import { useMessageReferences } from '../../hooks/use-message-references';
import { EmptyReference } from '../../utils';
import { CollabTaskBar } from '../collab/collab-task-bar';
import { useInChatCollabRunner } from '../collab/use-in-chat-collab-runner';
import { ChatMascotAvatar } from '../components/chat-mascot-avatar';
import { useShowInternet } from '../use-show-internet';

interface IProps {
  conversation: IClientConversation;
}

export function SingleChatBox({ conversation }: IProps) {
  const {
    value,
    scrollRef,
    messageContainerRef,
    sendLoading,
    messages,
    isUploading,
    handleInputChange,
    handlePressEnter,
    submitNormalMessage,
    regenerateMessage,
    removeMessageById,
    handleUploadFile,
    removeFile,
    hydrateFromServer,
    stopOutputMessage,
  } = useSendMessage();
  const { data: userInfo } = useFetchUserInfo();
  const { data: currentDialog } = useFetchChat();
  const { createConversationBeforeUploadDocument } =
    useCreateConversationBeforeUploadDocument();
  const { conversationId } = useGetChatSearchParams();
  const disabled = useGetSendButtonDisabled();
  const sendDisabled = useSendButtonDisabled(value);
  const { visible, hideModal, documentId, selectedChunk, clickDocumentButton } =
    useClickDrawer();

  const showInternet = useShowInternet();
  const {
    teams,
    teamsLoading,
    selectedTeam,
    running: collabRunning,
    handleSelectTeam,
    handleChangeProcess,
    handleStartCollaboration,
    handleStopCollaboration,
  } = useInChatCollabRunner();

  const messageReferences = useMessageReferences(
    messages,
    conversation.reference,
  );

  const shortModelName = useMemo(() => {
    const raw = currentDialog?.llm_id || '';
    return raw ? raw.split('@')[0] : '';
  }, [currentDialog?.llm_id]);

  const activeMascotSeed = conversationId || currentDialog?.id || 'maus';
  const isFreshConversation = (messages?.length ?? 0) <= 1;

  useEffect(() => {
    // Skip when the conversation prop is stale — its id doesn't match the
    // URL's current conversationId. This happens during a switch (e.g.
    // clicking "+" to create a new session): child effects fire before the
    // parent's clear/load effect, so for one render the prop still holds the
    // previous conversation's messages. Applying them here would leak the old
    // conversation's content into the newly switched (or new) conversation.
    if (conversation?.id && conversation.id !== conversationId) return;

    const messages = conversation?.messages;
    if (Array.isArray(messages)) {
      // hydrateFromServer is a no-op while a stream is in flight, and rejects a
      // server list shorter than the local one, so it can never truncate an
      // answer the server hasn't persisted yet.
      hydrateFromServer(conversationId, messages);
    }
  }, [
    conversation?.messages,
    conversation?.id,
    conversationId,
    hydrateFromServer,
  ]);

  return (
    <section className="flex flex-col h-full">
      <CollabTaskBar
        teams={teams}
        teamsLoading={teamsLoading}
        selectedTeam={selectedTeam}
        running={collabRunning}
        onSelectTeam={handleSelectTeam}
        onChangeProcess={handleChangeProcess}
        onStart={handleStartCollaboration}
        onStop={handleStopCollaboration}
        onFallbackToNormalChat={(q) => submitNormalMessage(q)}
      />

      <div
        ref={messageContainerRef}
        className="flex-1 overflow-auto min-h-0 scrollbar-auto"
      >
        <div className="mx-auto w-full max-w-[820px] px-4 sm:px-6 pt-6 pb-8">
          {isFreshConversation && currentDialog?.name && (
            <div className="mb-6 flex flex-col items-center text-center pt-2 pb-1">
              <ChatMascotAvatar
                seed={activeMascotSeed}
                size={56}
                showStatus
              />
              <h2 className="mt-3 text-[16px] font-semibold tracking-tight text-text-primary">
                {currentDialog.name}
              </h2>
              {currentDialog.description && (
                <p className="mt-1 max-w-[460px] text-[13px] leading-relaxed text-text-secondary">
                  {currentDialog.description}
                </p>
              )}
            </div>
          )}

          {messages?.map((message, i) => (
            <MessageItem
              loading={
                message.role === MessageType.Assistant &&
                sendLoading &&
                messages.length - 1 === i
              }
              key={buildMessageUuidWithRole(message)}
              item={message}
              nickname={userInfo.nickname}
              avatar={userInfo.avatar}
              avatarSeed={activeMascotSeed}
              assistantName={currentDialog.name}
              modelName={shortModelName}
              reference={messageReferences.get(message) ?? EmptyReference}
              clickDocumentButton={clickDocumentButton}
              index={i}
              removeMessageById={removeMessageById}
              regenerateMessage={regenerateMessage}
              sendLoading={sendLoading}
            />
          ))}
        </div>
        <div ref={scrollRef} />
      </div>

      <div className="relative shrink-0 bg-gradient-to-t from-bg-base via-bg-base/95 to-transparent">
        <div className="mx-auto w-full max-w-[820px] px-4 sm:px-6 pt-2 pb-4">
          <NextMessageInput
            disabled={disabled}
            sendDisabled={sendDisabled}
            sendLoading={sendLoading}
            value={value}
            resize="vertical"
            onInputChange={handleInputChange}
            onPressEnter={handlePressEnter}
            conversationId={conversationId}
            createConversationBeforeUploadDocument={
              createConversationBeforeUploadDocument
            }
            stopOutputMessage={stopOutputMessage}
            onUpload={handleUploadFile}
            isUploading={isUploading}
            removeFile={removeFile}
            showReasoning
            showInternet={showInternet}
            showMemoryMode
          />
          {visible && (
            <PdfSheet
              visible={visible}
              hideModal={hideModal}
              documentId={documentId}
              chunk={selectedChunk}
            ></PdfSheet>
          )}
        </div>
      </div>
    </section>
  );
}
