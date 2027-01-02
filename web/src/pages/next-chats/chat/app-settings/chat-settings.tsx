import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { ScrollArea } from '@/components/ui/scroll-area';
import { DatasetMetadata } from '@/constants/chat';
import { useSetModalState } from '@/hooks/common-hooks';
import { useFetchChat, useUpdateChat } from '@/hooks/use-chat-request';
import { useFindLlmByUuid } from '@/hooks/use-llm-request';
import { cn } from '@/lib/utils';
import {
  removeUselessFieldsFromValues,
  setLLMSettingEnabledValues,
} from '@/utils/form';
import { zodResolver } from '@hookform/resolvers/zod';
import { isEmpty, omit } from 'lodash';
import { LucidePanelRightClose, LucideSettings } from 'lucide-react';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { z } from 'zod';
import ChatBasicSetting from './chat-basic-settings';
import { ChatPromptEngine } from './chat-prompt-engine';
import { SavingButton } from './saving-button';
import { useChatSettingSchema } from './use-chat-setting-schema';
import { getWebSearchProvider } from '../web-search-api-key';

type ChatSettingsProps = {
  hasSingleChatBox: boolean;
  visible?: boolean;
  onToggle?: () => void;
};

export function ChatSettings({
  hasSingleChatBox,
  visible: controlledVisible,
  onToggle,
}: ChatSettingsProps) {
  const formSchema = useChatSettingSchema();
  const { data } = useFetchChat();
  const { updateChat, loading } = useUpdateChat();
  const findLlmByUuid = useFindLlmByUuid();
  const { id } = useParams();
  const { t } = useTranslation();

  const { visible: internalVisible, switchVisible: switchInternalVisible } =
    useSetModalState(false);
  const isControlled = controlledVisible !== undefined && onToggle !== undefined;
  const settingVisible = isControlled ? controlledVisible : internalVisible;
  const switchSettingVisible = isControlled ? onToggle : switchInternalVisible;

  type FormSchemaType = z.infer<typeof formSchema>;

  const form = useForm<FormSchemaType>({
    resolver: zodResolver(formSchema),
    shouldUnregister: false,
    defaultValues: {
      name: '',
      icon: '',
      description: '',
      dataset_ids: [],
      prompt_config: {
        chat_engine: 'llm',
        agent_id: '',
        agent_title: '',
        memory_ids: [],
        memory_bank: '',
        quote: true,
        keyword: false,
        tts: false,
        refine_multiturn: true,
        memory_mode: 'auto',
        system: '',
        parameters: [],
        reasoning: false,
        cross_languages: [],
        reference_metadata: {
          include: false,
          fields: undefined,
        },
      },
      top_n: 8,
      similarity_threshold: 0.2,
      vector_similarity_weight: 0.2,
      top_k: 1024,
      meta_data_filter: {
        method: DatasetMetadata.Disabled,
        manual: [],
      },
    },
  });

  async function onSubmit(values: FormSchemaType) {
    const nextValues: Record<string, any> = removeUselessFieldsFromValues(
      values,
      'llm_setting.',
    );
    const referenceMetadata = nextValues?.prompt_config?.reference_metadata;
    if (
      referenceMetadata &&
      Array.isArray(referenceMetadata.fields) &&
      referenceMetadata.fields.length === 0
    ) {
      referenceMetadata.fields = undefined;
    }

    // Add model_type to llm_setting based on the selected llm_id
    if (nextValues.llm_id) {
      // The model selector returns the tenant model ID. Keep the legacy
      // llm_id and the tenant-scoped ID synchronized; the backend gives
      // tenant_llm_id precedence when resolving the chat model.
      nextValues.tenant_llm_id = nextValues.llm_id;
      nextValues.llm_setting = {
        ...nextValues.llm_setting,
        model_type: findLlmByUuid(nextValues.llm_id)?.model_type || 'chat',
      };
    }

    updateChat({
      chatId: id!,
      params: {
        ...omit(data, [
          'operator_permission',
          'tenant_id',
          'created_by',
          'create_time',
          'create_date',
          'update_time',
          'update_date',
          'id',
        ]),
        ...nextValues,
      },
    });
  }

  function onInvalid(errors: any) {
    void errors;
  }

  useEffect(() => {
    const llmSettingEnabledValues = setLLMSettingEnabledValues(
      data.llm_setting,
    );
    const referenceMetadata = data?.prompt_config?.reference_metadata;
    const normalizedReferenceMetadata =
      referenceMetadata &&
      Array.isArray(referenceMetadata.fields) &&
      referenceMetadata.fields.length === 0
        ? { ...referenceMetadata, fields: undefined }
        : referenceMetadata;

    const nextData = {
      ...data,
      prompt_config: {
        ...data.prompt_config,
        chat_engine: (data?.prompt_config as any)?.chat_engine || 'llm',
        agent_id: (data?.prompt_config as any)?.agent_id || '',
        agent_title: (data?.prompt_config as any)?.agent_title || '',
        memory_ids: Array.isArray((data?.prompt_config as any)?.memory_ids)
          ? (data?.prompt_config as any).memory_ids
          : [],
        memory_bank: (data?.prompt_config as any)?.memory_bank || '',
        web_search_provider: getWebSearchProvider(data.prompt_config),
        reference_metadata: normalizedReferenceMetadata,
      },
      ...llmSettingEnabledValues,
    };

    if (!isEmpty(data)) {
      form.reset(nextData as FormSchemaType);
    }
  }, [data, form]);

  return (
    <>
      {!isControlled && !settingVisible && (
        <div className="p-4">
          <Button
            onClick={switchSettingVisible}
            disabled={!hasSingleChatBox}
            variant={'ghost'}
            size="icon-sm"
            data-testid="chat-settings"
          >
            <LucideSettings className="size-4" />
          </Button>
        </div>
      )}

      <section
        data-testid="chat-detail-settings"
        className={cn(
          'transition-[width,opacity] ease-out duration-300 flex-shrink-0 flex flex-col overflow-hidden bg-bg-base/85 backdrop-blur-sm',
          settingVisible
            ? 'w-[400px] rounded-2xl border border-border-default/60 shadow-[0_1px_3px_rgba(0,0,0,0.03)] opacity-100'
            : 'w-0 border-0 opacity-0',
        )}
      >
        {settingVisible && (
          <>
            <div className="mx-3 mt-2.5 h-12 px-3.5 rounded-xl bg-bg-card/45 border border-border-default/40 flex justify-between items-center shrink-0">
              <span className="text-sm font-medium tracking-tight text-text-primary">
                {t('chat.chatSetting')}
              </span>

              <Button
                variant="ghost"
                size="icon-sm"
                className="text-text-secondary hover:text-text-primary"
                onClick={switchSettingVisible}
                data-testid="chat-detail-settings-close"
              >
                <LucidePanelRightClose className="size-4" />
              </Button>
            </div>

            <Form {...form}>
              <form
                onSubmit={form.handleSubmit(onSubmit, onInvalid)}
                className="flex-1 flex flex-col min-h-0"
              >
                <ScrollArea viewportClassName="[&>div]:!block">
                  <section className="p-4 space-y-5 overflow-auto flex-1 min-h-0">
                    <ChatBasicSetting></ChatBasicSetting>
                    <ChatPromptEngine></ChatPromptEngine>
                  </section>
                </ScrollArea>

                <div className="mx-3 mb-3 px-3.5 py-2.5 rounded-xl bg-bg-card/45 border border-border-default/40 flex items-center justify-end gap-2.5 shrink-0">
                  <Button
                    variant={'outline'}
                    size="sm"
                    onClick={switchSettingVisible}
                    data-testid="chat-detail-settings-cancel"
                  >
                    {t('chat.cancel')}
                  </Button>
                  <SavingButton loading={loading}></SavingButton>
                </div>
              </form>
            </Form>
          </>
        )}
      </section>
    </>
  );
}
