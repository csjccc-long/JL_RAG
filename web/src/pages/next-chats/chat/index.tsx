import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useSetModalState } from '@/hooks/common-hooks';
import {
  useFetchSessionList,
  useFetchSessionManually,
  useGetChatSearchParams,
} from '@/hooks/use-chat-request';
import { IClientConversation } from '@/interfaces/database/chat';
import { RootLayoutContainer } from '@/layouts/root-layout';
import { cn } from '@/lib/utils';
import { useMount } from 'ahooks';
import { isEmpty } from 'lodash';
import {
  LucideArrowBigLeft,
  LucideArrowUpRight,
  LucideGitBranch,
  LucideSettings,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHandleClickConversationCard } from '../hooks/use-click-card';
import { ChatSettings } from './app-settings/chat-settings';
import { MultipleChatBox } from './chat-box/next-multiple-chat-box';
import { SingleChatBox } from './chat-box/single-chat-box';
import { CollabPulseOverlay } from './collab/collab-pulse-overlay';
import { CollabSwimlanePanel } from './collab/collab-swimlane-panel';
import { useInChatCollabStore } from './collab/store';
import { Sessions } from './sessions';
import { useAddChatBox } from './use-add-box';
import { useSwitchDebugMode } from './use-switch-debug-mode';

export default function Chat() {
  const { t } = useTranslation();
  const [currentConversation, setCurrentConversation] =
    useState<IClientConversation>({} as IClientConversation);

  const { fetchSessionManually } = useFetchSessionManually();

  const { handleConversationCardClick, controller, stopOutputMessage } =
    useHandleClickConversationCard();

  const { isDebugMode, switchDebugMode } = useSwitchDebugMode();
  const {
    visible: settingVisible,
    switchVisible: switchSettingVisible,
    hideModal: hideSettingModal,
  } = useSetModalState(false);
  const { removeChatBox, addChatBox, chatBoxIds, hasSingleChatBox } =
    useAddChatBox(isDebugMode);
  const workspaceRef = useRef<HTMLElement>(null);
  const collabOpen = useInChatCollabStore((s) => s.open);
  const collabPhase = useInChatCollabStore((s) => s.phase);
  const setCollabOpen = useInChatCollabStore((s) => s.setOpen);

  // Keep right-side panels mutually exclusive so the 3-column rounded layout stays spacious
  useEffect(() => {
    if (collabOpen && settingVisible) {
      hideSettingModal();
    }
  }, [collabOpen, settingVisible, hideSettingModal]);

  const handleToggleSettings = useCallback(() => {
    if (!settingVisible && collabOpen) {
      setCollabOpen(false);
    }
    switchSettingVisible();
  }, [settingVisible, collabOpen, setCollabOpen, switchSettingVisible]);

  const { conversationId, isNew } = useGetChatSearchParams();

  const { data: dialogList } = useFetchSessionList();

  const currentConversationName = useMemo(() => {
    return (
      dialogList.find((x) => x.id === conversationId)?.name ||
      t('chat.newConversation')
    );
  }, [conversationId, dialogList, t]);

  const fetchConversation: typeof handleConversationCardClick = useCallback(
    async (conversationId, isNew) => {
      if (conversationId && !isNew) {
        const conversation = await fetchSessionManually(conversationId);
        if (!isEmpty(conversation)) {
          setCurrentConversation(conversation);
        }
      } else {
        // New session: clear previous session's messages so they don't leak in.
        setCurrentConversation({} as IClientConversation);
      }
    },
    [fetchSessionManually],
  );

  const handleSessionClick: typeof handleConversationCardClick = useCallback(
    (conversationId, isNew) => {
      handleConversationCardClick(conversationId, isNew);
      fetchConversation(conversationId, isNew);
    },
    [fetchConversation, handleConversationCardClick],
  );

  useMount(() => {
    fetchConversation(conversationId, isNew === 'true');
  });

  if (isDebugMode) {
    return (
      <section
        className="pt-5 pb-14 h-[100vh] flex flex-col"
        data-testid="chat-detail-multimodel-root"
      >
        <header className="px-10 pb-5">
          <div className="mb-5">
            <Button
              variant="outline"
              onClick={switchDebugMode}
              data-testid="chat-detail-multimodel-back"
            >
              <LucideArrowBigLeft />
              <span>{t('common.back')}</span>
            </Button>
          </div>

          <span className="text-2xl">
            {t('chat.multipleModels')} ({chatBoxIds.length}/3)
          </span>
        </header>

        <MultipleChatBox
          chatBoxIds={chatBoxIds}
          controller={controller}
          removeChatBox={removeChatBox}
          addChatBox={addChatBox}
          stopOutputMessage={stopOutputMessage}
          conversation={currentConversation}
        ></MultipleChatBox>
      </section>
    );
  }

  return (
    <RootLayoutContainer>
      <section className="h-full flex flex-col" data-testid="chat-detail">
        <article
          ref={workspaceRef}
          className="relative flex flex-1 min-h-0 gap-3 p-3"
        >
          <Sessions handleConversationCardClick={handleSessionClick}></Sessions>

          <main className="flex flex-col flex-1 min-w-0 h-full rounded-2xl border border-border-default/60 bg-bg-base/85 shadow-[0_1px_3px_rgba(0,0,0,0.03)] backdrop-blur-sm overflow-hidden">
            <header className="mx-3 mt-2.5 h-12 shrink-0 rounded-xl bg-bg-card/45 border border-border-default/40 px-4 flex items-center justify-between gap-4">
              <h1 className="truncate text-[14.5px] font-medium tracking-tight text-text-primary">
                {currentConversationName}
              </h1>

              <div className="flex items-center gap-1.5 shrink-0">
                {collabPhase !== 'idle' && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className={cn(
                      'h-8 rounded-lg px-2.5 text-xs font-normal gap-1.5 transition-colors',
                      collabOpen
                        ? 'bg-accent-primary/12 text-accent-primary'
                        : 'text-text-secondary hover:text-text-primary hover:bg-bg-card/80',
                    )}
                    onClick={() => setCollabOpen(!collabOpen)}
                    data-testid="chat-detail-collab-toggle"
                  >
                    <LucideGitBranch className="size-3.5" />
                    <span>协作泳道</span>
                  </Button>
                )}

                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 rounded-lg px-2.5 text-xs font-normal text-text-secondary hover:text-text-primary hover:bg-bg-card/80 gap-1.5"
                  onClick={switchDebugMode}
                  data-testid="chat-detail-multimodel-toggle"
                >
                  <LucideArrowUpRight className="size-3.5" />
                  <span>{t('chat.multipleModels')}</span>
                </Button>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      onClick={handleToggleSettings}
                      disabled={!hasSingleChatBox}
                      variant="ghost"
                      size="icon-sm"
                      className={cn(
                        'h-8 w-8 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-card/80 transition-colors',
                        settingVisible && 'bg-bg-card text-text-primary',
                      )}
                      data-testid="chat-settings"
                    >
                      <LucideSettings className="size-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('chat.chatSetting')}</TooltipContent>
                </Tooltip>
              </div>
            </header>

            <div className="flex-1 min-h-0">
              <SingleChatBox conversation={currentConversation} />
            </div>
          </main>

          <CollabSwimlanePanel />

          <ChatSettings
            hasSingleChatBox={hasSingleChatBox}
            visible={settingVisible}
            onToggle={handleToggleSettings}
          />

          <CollabPulseOverlay containerRef={workspaceRef} />
        </article>
      </section>
    </RootLayoutContainer>
  );
}
