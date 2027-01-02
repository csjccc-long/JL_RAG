import EmbedDialog from '@/components/embed-dialog';
import { useShowEmbedModal } from '@/components/embed-dialog/use-show-embed-dialog';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { SharedFrom } from '@/constants/chat';
import { useSetModalState } from '@/hooks/common-hooks';
import {
  useFetchChat,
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
  LucideBot,
  LucideBrainCircuit,
  LucideChevronRight,
  LucideCpu,
  LucideGitBranch,
  LucidePanelLeftClose,
  LucidePanelLeftOpen,
  LucideSend,
  LucideSettings,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { useHandleClickConversationCard } from '../hooks/use-click-card';
import { ChatSettings } from './app-settings/chat-settings';
import { MultipleChatBox } from './chat-box/next-multiple-chat-box';
import { SingleChatBox } from './chat-box/single-chat-box';
import { CollabPulseOverlay } from './collab/collab-pulse-overlay';
import { CollabSwimlanePanel } from './collab/collab-swimlane-panel';
import { useInChatCollabStore } from './collab/store';
import { ChatMascotTransition } from './components/chat-mascot-transition';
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

  const { id } = useParams();
  const [introDone, setIntroDone] = useState(false);

  useEffect(() => {
    setIntroDone(false);
  }, [id]);

  const handleIntroComplete = useCallback(() => {
    setIntroDone(true);
  }, []);
  const { showEmbedModal, hideEmbedModal, embedVisible, beta } =
    useShowEmbedModal();
  const { visible: sidebarOpen, switchVisible: switchSidebarVisible } =
    useSetModalState(true);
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

  const { data: currentDialog } = useFetchChat();
  const { data: dialogList } = useFetchSessionList();

  const currentConversationName = useMemo(() => {
    return (
      dialogList.find((x) => x.id === conversationId)?.name ||
      t('chat.newConversation')
    );
  }, [conversationId, dialogList, t]);

  const promptCfg = (currentDialog?.prompt_config ?? {}) as Record<string, any>;
  const isAgentEngine =
    promptCfg.chat_engine === 'agent' && Boolean(promptCfg.agent_id);
  const boundAgentTitle = promptCfg.agent_title || 'Agent';
  const boundMemoryCount = Array.isArray(promptCfg.memory_ids)
    ? promptCfg.memory_ids.filter(Boolean).length
    : 0;

  const shortModelName = useMemo(() => {
    if (isAgentEngine) return boundAgentTitle;
    const raw = currentDialog?.llm_id || '';
    if (!raw) return '';
    return raw.split('@')[0];
  }, [currentDialog?.llm_id, isAgentEngine, boundAgentTitle]);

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
          {/* Unified OpenMausBot-style single container: full-width single-row header + integrated left history panel + main chat */}
          <div className="flex flex-col flex-1 min-w-0 h-full rounded-2xl border border-border-default/60 bg-bg-base/95 shadow-[0_1px_4px_rgba(0,0,0,0.04)] overflow-hidden">
            <header className="h-12 shrink-0 border-b border-border-default/55 bg-bg-base/95 px-3.5 flex items-center justify-between gap-4">
              {/* Left: Sidebar toggle + Breadcrumb (Workspace Title / Current Conversation Title) */}
              <div className="flex items-center gap-2 min-w-0">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="h-8 w-8 rounded-lg text-text-secondary hover:text-text-primary hover:bg-text-primary/[0.06] shrink-0"
                  onClick={switchSidebarVisible}
                  data-testid={
                    sidebarOpen
                      ? 'chat-detail-sessions-close'
                      : 'chat-detail-sessions-open'
                  }
                >
                  {sidebarOpen ? (
                    <LucidePanelLeftClose className="size-4" />
                  ) : (
                    <LucidePanelLeftOpen className="size-4" />
                  )}
                </Button>

                <nav
                  aria-label="Breadcrumb"
                  className="flex items-center gap-1.5 min-w-0 text-[13.5px]"
                >
                  <span className="truncate font-semibold tracking-tight text-text-primary max-w-[200px]">
                    {currentDialog?.name || t('chat.chat')}
                  </span>
                  <LucideChevronRight className="size-3.5 shrink-0 text-text-secondary/50" />
                  <h1 className="truncate font-medium text-text-secondary">
                    {currentConversationName}
                  </h1>
                </nav>
              </div>

              {/* Right: Single-row compact 32px controls */}
              <div className="flex items-center gap-1.5 shrink-0">
                {shortModelName && (
                  <span className="hidden md:inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default/55 bg-bg-card/50 px-2.5 font-mono text-[11.5px] text-text-secondary">
                    {isAgentEngine ? (
                      <LucideBot className="size-3.5 shrink-0 text-accent-primary" />
                    ) : (
                      <LucideCpu className="size-3.5 shrink-0 opacity-75" />
                    )}
                    <span className="max-w-[160px] truncate">
                      {isAgentEngine ? `Agent · ${shortModelName}` : shortModelName}
                    </span>
                  </span>
                )}

                {!isAgentEngine && boundMemoryCount > 0 && (
                  <span className="hidden lg:inline-flex h-8 items-center gap-1 rounded-lg border border-accent-primary/30 bg-accent-primary/[0.08] px-2 text-[11px] font-medium text-accent-primary">
                    <LucideBrainCircuit className="size-3.5 shrink-0" />
                    <span>{boundMemoryCount} 记忆库</span>
                  </span>
                )}

                {collabPhase !== 'idle' && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className={cn(
                      'h-8 rounded-lg px-2.5 text-xs font-normal gap-1.5 transition-colors',
                      collabOpen
                        ? 'bg-accent-primary/12 text-accent-primary'
                        : 'text-text-secondary hover:text-text-primary hover:bg-text-primary/[0.06]',
                    )}
                    onClick={() => setCollabOpen(!collabOpen)}
                    data-testid="chat-detail-collab-toggle"
                  >
                    <LucideGitBranch className="size-3.5" />
                    <span>协作泳道</span>
                  </Button>
                )}

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="h-8 w-8 rounded-lg text-text-secondary hover:text-text-primary hover:bg-text-primary/[0.06]"
                      onClick={showEmbedModal}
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
                  size="sm"
                  className="h-8 rounded-lg px-2.5 text-xs font-normal text-text-secondary hover:text-text-primary hover:bg-text-primary/[0.06] gap-1.5"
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
                        'h-8 w-8 rounded-lg text-text-secondary hover:text-text-primary hover:bg-text-primary/[0.06] transition-colors',
                        settingVisible && 'bg-text-primary/[0.08] text-text-primary',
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

            <div className="relative flex flex-1 min-h-0 overflow-hidden">
              <Sessions
                visible={sidebarOpen}
                handleConversationCardClick={handleSessionClick}
              />

              <main className="flex flex-col flex-1 min-w-0 h-full overflow-hidden">
                <SingleChatBox conversation={currentConversation} />
              </main>
            </div>
          </div>

          <CollabSwimlanePanel />

          <ChatSettings
            hasSingleChatBox={hasSingleChatBox}
            visible={settingVisible}
            onToggle={handleToggleSettings}
          />

          <CollabPulseOverlay containerRef={workspaceRef} />
        </article>

        {!introDone && (
          <ChatMascotTransition
            key={id || 'chat-entry'}
            entryKey={id || 'chat-entry'}
            onComplete={handleIntroComplete}
          />
        )}
      </section>
    </RootLayoutContainer>
  );
}
