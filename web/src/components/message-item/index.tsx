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

import { MessageType } from "@/constants/chat";
import { IRegenerateMessage, IRemoveMessageById } from "@/hooks/logic-hooks";
import {
  IMessage,
  IReference,
  IReferenceChunk,
  UploadResponseDataType,
} from "@/interfaces/database/chat";
import { cn } from "@/lib/utils";
import classNames from "classnames";
import { isEmpty } from "lodash";
import { memo, useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { DocumentDownloadButton } from "../document-download-button";
import MarkdownContent from "../markdown-content";
import { ReferenceDocumentList } from "../next-message-item/reference-document-list";
import { ReferenceImageList } from "../next-message-item/reference-image-list";
import { UploadedMessageFiles } from "../next-message-item/uploaded-message-files";
import { ChatMascotAvatar } from "@/pages/next-chats/chat/components/chat-mascot-avatar";
import { RAGFlowAvatar } from "../ragflow-avatar";
import { ThinkingAvatar } from "../thinking-orbs/avatar";
import { useTheme } from "../theme-provider";
import { AssistantGroupButton, UserGroupButton } from "./group-button";
import styles from "./index.module.less";
import {
  splitThinkingAndAnswer,
  ThinkingProcessCard,
} from "./thinking-process-card";

interface IProps extends Partial<IRemoveMessageById>, IRegenerateMessage {
  item: IMessage;
  reference: IReference;
  loading?: boolean;
  sendLoading?: boolean;
  visibleAvatar?: boolean;
  nickname?: string;
  avatar?: string;
  avatarDialog?: string | null;
  /** Stable per-chat seed for the assistant mascot palette. */
  avatarSeed?: string;
  /** Assistant display name shown in the Bot/Agent message header. */
  assistantName?: string;
  /** Short LLM model badge shown beside the assistant name. */
  modelName?: string;
  clickDocumentButton?: (documentId: string, chunk: IReferenceChunk) => void;
  index: number;
  showLikeButton?: boolean;
  showLoudspeaker?: boolean;
}

const MessageItem = ({
  item,
  reference,
  loading = false,
  avatar,
  avatarDialog,
  avatarSeed,
  assistantName,
  modelName,
  sendLoading = false,
  clickDocumentButton,
  index,
  removeMessageById,
  regenerateMessage,
  showLikeButton = true,
  showLoudspeaker = true,
  visibleAvatar = true,
  nickname,
}: IProps) => {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const isAssistant = item.role === MessageType.Assistant;
  const isUser = item.role === MessageType.User;

  const uploadedFiles = useMemo(() => {
    return item?.files ?? [];
  }, [item?.files]);

  const referenceDocumentList = useMemo(() => {
    return reference?.doc_aggs ?? [];
  }, [reference?.doc_aggs]);

  const documentDownloadInfos = useMemo(
    () => item.downloads ?? [],
    [item.downloads],
  );
  const messageContent = item.content;
  const parsedSegments = useMemo(
    () =>
      isAssistant
        ? splitThinkingAndAnswer(messageContent)
        : {
            thinkingText: "",
            retrievingText: "",
            isThinkingOpen: false,
            isRetrievingOpen: false,
            answerContent: messageContent,
          },
    [isAssistant, messageContent],
  );
  const {
    thinkingText,
    retrievingText,
    isThinkingOpen,
    isRetrievingOpen,
    answerContent,
  } = parsedSegments;

  // Waiting for the first token: the avatar shows a thinking orb, the card shows a thought line.
  // Only the message being answered carries `loading`; the line is latched so it settles into
  // "Thought for 1.2s" once the first token lands instead of vanishing.
  const waiting = isAssistant && loading && isEmpty(messageContent);
  const isProcessStreaming =
    isAssistant &&
    loading &&
    (waiting || isThinkingOpen || isRetrievingOpen || (!answerContent && Boolean(thinkingText || retrievingText)));
  const thinking = useRef(false);
  if (waiting) thinking.current = true;
  // Stays latched once the answer starts, so the line can settle and fade instead of vanishing
  // the moment the stream ends; a message replayed from history never latches.
  const showThinking = isAssistant && thinking.current;

  const handleRegenerateMessage = useCallback(() => {
    regenerateMessage?.(item);
  }, [regenerateMessage, item]);

  return (
    <div
      className={classNames(styles.messageItem, {
        [styles.messageItemLeft]: item.role === MessageType.Assistant,
        [styles.messageItemRight]: item.role === MessageType.User,
      })}
    >
      <section
        className={classNames(styles.messageItemSection, {
          [styles.messageItemSectionLeft]: item.role === MessageType.Assistant,
          [styles.messageItemSectionRight]: item.role === MessageType.User,
        })}
      >
        <div
          className={classNames(styles.messageItemContent, "group", {
            [styles.messageItemContentReverse]: item.role === MessageType.User,
          })}
        >
          {visibleAvatar && (
            <div className="shrink-0 pt-0.5">
              {item.role === MessageType.User ? (
                <RAGFlowAvatar
                  className="size-8 rounded-xl ring-1 ring-border-default/60"
                  avatar={avatar ?? "/logo.svg?v=zhiliurag"}
                  isPerson
                  name={nickname}
                />
              ) : isAssistant && loading ? (
                <ThinkingAvatar size={36} className="text-accent-primary" />
              ) : (
                <ChatMascotAvatar
                  seed={avatarSeed}
                  customAvatar={avatarDialog}
                  size={34}
                  thinking={false}
                />
              )}
            </div>
          )}

          <section
            className={cn(
              "flex min-w-0 flex-1 flex-col gap-1.5",
              isUser ? "items-end" : "items-start",
            )}
          >
            {/* Bot / Agent speaker meta header */}
            <div
              className={cn(
                "flex items-center gap-2 px-0.5 text-xs leading-none",
                isUser ? "justify-end" : "justify-start",
              )}
            >
              {isAssistant ? (
                <>
                  <span className="font-semibold text-[13px] text-text-primary tracking-tight">
                    {assistantName || "AI Agent"}
                  </span>
                  <span className="inline-flex items-center rounded-md border border-border-default/60 bg-bg-card/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-text-secondary">
                    {modelName || "AGENT"}
                  </span>
                  {loading && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent-primary">
                      <span className="size-1.5 rounded-full bg-accent-primary animate-pulse" />
                      <span>{waiting ? t("chat.thinkingLabel") : "生成中"}</span>
                    </span>
                  )}
                </>
              ) : (
                <span className="font-medium text-[12.5px] text-text-secondary/90">
                  {nickname || "You"}
                </span>
              )}
            </div>

            {/* Antigravity 风格布局：思考过程放进独立柔和容器按需展开，正式回答正文放在容器外通透排布 */}
            {isAssistant && (
              <ThinkingProcessCard
                thinkingText={thinkingText}
                retrievingText={retrievingText}
                isActive={isProcessStreaming}
                waitingForFirstToken={waiting}
                showThoughtLine={showThinking}
              />
            )}

            {isAssistant ? (
              answerContent && (
                <div
                  className={cn(
                    theme === "dark"
                      ? styles.messageTextDark
                      : styles.messageText,
                    "w-full bg-transparent px-0.5 py-0.5 text-[14.5px] leading-[1.78] text-text-primary",
                  )}
                >
                  <MarkdownContent
                    loading={loading}
                    content={answerContent}
                    reference={reference}
                    clickDocumentButton={clickDocumentButton}
                  ></MarkdownContent>
                </div>
              )
            ) : (
              (messageContent || sendLoading) && (
                <div
                  className={cn(
                    styles.messageUserText,
                    "rounded-2xl rounded-tr-sm border border-accent-primary/25 bg-accent-primary/[0.11] px-4 py-2.5 text-[14.5px] leading-[1.65] text-text-primary shadow-[0_1px_2px_rgba(0,0,0,0.025)]",
                  )}
                >
                  <MarkdownContent
                    loading={loading}
                    content={messageContent}
                    reference={reference}
                    clickDocumentButton={clickDocumentButton}
                  ></MarkdownContent>
                </div>
              )
            )}
            {isAssistant && (
              <ReferenceImageList
                referenceChunks={reference.chunks}
                messageContent={answerContent || messageContent}
              ></ReferenceImageList>
            )}
            {isAssistant && referenceDocumentList.length > 0 && (
              <ReferenceDocumentList
                list={referenceDocumentList}
              ></ReferenceDocumentList>
            )}
            {isUser &&
              Array.isArray(uploadedFiles) &&
              uploadedFiles.length > 0 && (
                <UploadedMessageFiles
                  files={uploadedFiles as UploadResponseDataType[]}
                ></UploadedMessageFiles>
              )}
            {documentDownloadInfos.length > 0 && (
              <div className="mt-2 w-full space-y-2.5">
                {documentDownloadInfos.map((downloadInfo, index) => (
                  <div key={`${downloadInfo.filename}-${index}`}>
                    {index > 0 && <div className="my-4 h-px bg-border" />}
                    <DocumentDownloadButton downloadInfo={downloadInfo} />
                  </div>
                ))}
              </div>
            )}
            <div
              className={cn(
                "pt-0.5 opacity-75 transition-opacity duration-150 group-hover:opacity-100",
                isUser ? "self-end" : "self-start",
              )}
            >
              {isAssistant ? (
                index !== 0 && (
                  <AssistantGroupButton
                    messageId={item.id}
                    content={messageContent}
                    prompt={item.prompt}
                    showLikeButton={showLikeButton}
                    audioBinary={item.audio_binary}
                    showLoudspeaker={showLoudspeaker}
                  ></AssistantGroupButton>
                )
              ) : (
                <UserGroupButton
                  content={messageContent}
                  messageId={item.id}
                  removeMessageById={removeMessageById}
                  regenerateMessage={
                    regenerateMessage && handleRegenerateMessage
                  }
                  sendLoading={sendLoading}
                ></UserGroupButton>
              )}
            </div>
          </section>
        </div>
      </section>
    </div>
  );
};

export default memo(MessageItem);
