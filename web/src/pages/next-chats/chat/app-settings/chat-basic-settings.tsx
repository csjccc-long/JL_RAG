'use client';

import { AvatarNameDescription } from '@/components/avatar-name-description';
import { KnowledgeBaseFormField } from '@/components/knowledge-base-item';
import { LlmSettingFieldItems } from '@/components/llm-setting-items/next';
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { RAGFlowSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { AgentCategory } from '@/constants/agent';
import { useTranslate } from '@/hooks/common-hooks';
import { useFetchAgentList } from '@/hooks/use-agent-request';
import { useHindsightBanks } from '@/hooks/use-hindsight-request';
import { cn } from '@/lib/utils';
import memoryService from '@/services/memory-service';
import { prefixName } from '@/utils/form';
import { getDirAttribute } from '@/utils/text-direction';
import { useQuery } from '@tanstack/react-query';
import { Bot, BrainCircuit, Check, Cpu, Database } from 'lucide-react';
import { useMemo } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { useParams } from 'react-router';

interface ChatBasicSettingProps {
  prefix?: string;
  option?: Record<string, any>;
  hideName?: boolean;
}

interface NativeMemoryOption {
  id: string;
  name: string;
  memory_type?: string[];
}

export default function ChatBasicSetting({
  prefix = '',
  hideName = false,
}: ChatBasicSettingProps) {
  const { t } = useTranslate('chat');
  const form = useFormContext();
  const { id: currentChatId } = useParams();

  const engineFieldName = prefixName(prefix, 'prompt_config.chat_engine');
  const agentIdFieldName = prefixName(prefix, 'prompt_config.agent_id');
  const agentTitleFieldName = prefixName(prefix, 'prompt_config.agent_title');
  const memoryIdsFieldName = prefixName(prefix, 'prompt_config.memory_ids');
  const memoryBankFieldName = prefixName(prefix, 'prompt_config.memory_bank');

  const prologueValue = useWatch({
    control: form.control,
    name: prefixName(prefix, 'prompt_config.prologue'),
  });
  const chatEngine: 'llm' | 'agent' =
    useWatch({
      control: form.control,
      name: engineFieldName,
    }) || 'llm';
  const selectedAgentId: string =
    useWatch({
      control: form.control,
      name: agentIdFieldName,
    }) || '';
  const selectedMemoryIds: string[] =
    useWatch({
      control: form.control,
      name: memoryIdsFieldName,
    }) || [];

  const llmSettingPrefix = prefixName(prefix, 'llm_setting');

  // 拉取可用智能体（Agent）列表
  const { data: agentListData } = useFetchAgentList({
    canvas_category: AgentCategory.AgentCanvas,
  });
  const agentOptions = useMemo(() => {
    const list = agentListData?.canvas ?? [];
    return list.map((item) => ({
      value: item.id,
      label: item.title || item.id,
      description: item.description || '',
    }));
  }, [agentListData?.canvas]);

  const selectedAgentInfo = useMemo(
    () => agentOptions.find((x) => x.value === selectedAgentId),
    [agentOptions, selectedAgentId],
  );

  // 拉取「记忆」页创建的原生记忆库列表
  const { data: nativeMemories = [] } = useQuery<NativeMemoryOption[]>({
    queryKey: ['chat-setting-native-memory-list'],
    staleTime: 30_000,
    queryFn: async () => {
      try {
        const { data: resp } = await memoryService.getMemoryList(
          {
            params: { page: 1, page_size: 100 },
            data: {},
          },
          true,
        );
        const list = resp?.data?.memory_list ?? [];
        return Array.isArray(list) ? list : [];
      } catch {
        return [];
      }
    },
  });

  // 拉取 Hindsight 长期记忆分库列表
  const { data: hindsightBanks = [] } = useHindsightBanks();
  const hindsightBankOptions = useMemo(() => {
    const dedicatedId = currentChatId
      ? `chat-${currentChatId.slice(0, 8)}`
      : '';
    const opts: Array<{ value: string; label: string }> = [
      { value: 'ragflow', label: '默认共享库 (ragflow)' },
    ];
    if (dedicatedId) {
      opts.push({
        value: dedicatedId,
        label: `当前对话专属分库 (${dedicatedId})`,
      });
    }
    const seen = new Set(opts.map((o) => o.value));
    hindsightBanks.forEach((b) => {
      const id = b.bank_id || b.id || b.name || '';
      if (!id || seen.has(id)) return;
      seen.add(id);
      const label = b.name && b.name !== id ? `${b.name} (${id})` : id;
      opts.push({ value: id, label });
    });
    return opts;
  }, [hindsightBanks, currentChatId]);

  const toggleMemoryId = (memId: string) => {
    const current = Array.isArray(selectedMemoryIds) ? selectedMemoryIds : [];
    const next = current.includes(memId)
      ? current.filter((x) => x !== memId)
      : [...current, memId];
    form.setValue(memoryIdsFieldName, next, {
      shouldDirty: true,
      shouldTouch: true,
    });
  };

  return (
    <div className="space-y-8">
      {hideName || (
        <AvatarNameDescription
          avatarField={prefixName(prefix, 'icon')}
          nameField={prefixName(prefix, 'name')}
          descriptionField={prefixName(prefix, 'description')}
        />
      )}

      {/* 对话引擎切换：LLM 模型 vs Agent 智能体 */}
      <FormField
        control={form.control}
        name={engineFieldName}
        render={({ field }) => (
          <FormItem>
            <FormLabel>对话引擎</FormLabel>
            <FormControl>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => field.onChange('llm')}
                  className={cn(
                    'flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all',
                    chatEngine === 'llm'
                      ? 'border-accent-primary/70 bg-accent-primary/[0.08] shadow-sm'
                      : 'border-border-default/65 bg-bg-card/40 hover:border-border-default',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg',
                      chatEngine === 'llm'
                        ? 'bg-accent-primary/15 text-accent-primary'
                        : 'bg-text-primary/[0.06] text-text-secondary',
                    )}
                  >
                    <Cpu className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-text-primary">
                      LLM 模型
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-text-secondary">
                      直连大模型 + 知识库，并可挂载原生记忆库
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => field.onChange('agent')}
                  className={cn(
                    'flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all',
                    chatEngine === 'agent'
                      ? 'border-accent-primary/70 bg-accent-primary/[0.08] shadow-sm'
                      : 'border-border-default/65 bg-bg-card/40 hover:border-border-default',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg',
                      chatEngine === 'agent'
                        ? 'bg-accent-primary/15 text-accent-primary'
                        : 'bg-text-primary/[0.06] text-text-secondary',
                    )}
                  >
                    <Bot className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-text-primary">
                      Agent 智能体
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-text-secondary">
                      绑定已编排的智能体，自动执行其记忆与工具流
                    </span>
                  </span>
                </button>
              </div>
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      {chatEngine === 'agent' ? (
        <FormField
          control={form.control}
          name={agentIdFieldName}
          render={({ field }) => (
            <FormItem>
              <FormLabel>绑定智能体（Agent）</FormLabel>
              <FormControl>
                <RAGFlowSelect
                  value={field.value || ''}
                  onChange={(val) => {
                    field.onChange(val);
                    const hit = agentOptions.find((o) => o.value === val);
                    form.setValue(agentTitleFieldName, hit?.label || '', {
                      shouldDirty: true,
                    });
                  }}
                  placeholder={
                    agentOptions.length > 0
                      ? '请选择一个已创建的智能体'
                      : '暂无可用智能体，请先前往「智能体」页面创建'
                  }
                  options={agentOptions.map((o) => ({
                    value: o.value,
                    label: o.label,
                  }))}
                />
              </FormControl>
              {selectedAgentInfo ? (
                <p className="mt-1.5 rounded-lg border border-border-default/55 bg-bg-card/50 px-3 py-2 text-[12px] leading-relaxed text-text-secondary">
                  已绑定 <span className="font-medium text-text-primary">{selectedAgentInfo.label}</span>
                  {selectedAgentInfo.description
                    ? `：${selectedAgentInfo.description}`
                    : '。对话消息将直接由该智能体工作流执行，并自动读写其内部绑定的记忆库。'}
                </p>
              ) : (
                <p className="mt-1 text-[11.5px] text-text-secondary">
                  选择后，本对话将直接运行该 Agent 的完整工作流（含记忆读写、工具调用与检索）。
                </p>
              )}
              <FormMessage />
            </FormItem>
          )}
        />
      ) : (
        <>
          <LlmSettingFieldItems
            prefix={llmSettingPrefix}
            llmId={prefixName(prefix, 'llm_id')}
            showCollapse
          ></LlmSettingFieldItems>

          <KnowledgeBaseFormField
            name={prefixName(prefix, 'dataset_ids')}
          ></KnowledgeBaseFormField>

          {/* LLM 模式下直接挂载「记忆」页新建的原生记忆库 */}
          <FormField
            control={form.control}
            name={memoryIdsFieldName}
            render={() => (
              <FormItem>
                <div className="flex items-center justify-between">
                  <FormLabel className="flex items-center gap-1.5">
                    <BrainCircuit className="size-3.5 text-accent-primary" />
                    <span>关联记忆库（自动读写）</span>
                  </FormLabel>
                  {selectedMemoryIds.length > 0 && (
                    <span className="rounded-md bg-accent-primary/12 px-1.5 py-0.5 text-[11px] font-medium text-accent-primary">
                      已选 {selectedMemoryIds.length} 个
                    </span>
                  )}
                </div>
                <FormControl>
                  {nativeMemories.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border-default/70 bg-bg-card/30 px-3 py-2.5 text-[12px] text-text-secondary">
                      暂无原生记忆库，可前往「记忆」页面新建后在此勾选绑定。
                    </div>
                  ) : (
                    <div className="max-h-[180px] space-y-1.5 overflow-y-auto rounded-xl border border-border-default/60 bg-bg-card/35 p-2 scrollbar-auto">
                      {nativeMemories.map((mem) => {
                        const checked = selectedMemoryIds.includes(mem.id);
                        return (
                          <button
                            key={mem.id}
                            type="button"
                            onClick={() => toggleMemoryId(mem.id)}
                            className={cn(
                              'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors',
                              checked
                                ? 'bg-accent-primary/12 text-text-primary'
                                : 'text-text-secondary hover:bg-text-primary/[0.05] hover:text-text-primary',
                            )}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className={cn(
                                  'inline-flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
                                  checked
                                    ? 'border-accent-primary bg-accent-primary text-white'
                                    : 'border-border-default bg-bg-base',
                                )}
                              >
                                {checked && <Check className="size-3" />}
                              </span>
                              <span className="truncate font-medium">
                                {mem.name}
                              </span>
                            </span>
                            {Array.isArray(mem.memory_type) &&
                              mem.memory_type.length > 0 && (
                                <span className="shrink-0 rounded bg-text-primary/[0.06] px-1.5 py-0.5 text-[10px] text-text-secondary">
                                  {mem.memory_type.slice(0, 2).join(' · ')}
                                </span>
                              )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </FormControl>
                <p className="text-[11.5px] text-text-secondary">
                  勾选后，每次对话将自动从这些记忆库召回相关记忆，并在回答完成后自动沉淀新记忆（可在「记忆」详情页查看）。
                </p>
                <FormMessage />
              </FormItem>
            )}
          />

          {/* Hindsight 长期记忆分库选择 */}
          <FormField
            control={form.control}
            name={memoryBankFieldName}
            render={({ field }) => (
              <FormItem>
                <FormLabel className="flex items-center gap-1.5">
                  <Database className="size-3.5 text-accent-primary" />
                  <span>长期记忆分库（Hindsight Bank）</span>
                </FormLabel>
                <FormControl>
                  <RAGFlowSelect
                    value={field.value || 'ragflow'}
                    onChange={(val) => field.onChange(String(val))}
                    options={hindsightBankOptions}
                  />
                </FormControl>
                <p className="text-[11.5px] text-text-secondary">
                  开启「工作记忆」时将自动读写此分库，可按对话/项目隔离记忆，提升检索速度与精准度（也可在 Hindsight 控制台新建自定义分库）。
                </p>
                <FormMessage />
              </FormItem>
            )}
          />
        </>
      )}

      <FormField
        control={form.control}
        name={prefixName(prefix, 'prompt_config.prologue')}
        render={({ field }) => (
          <FormItem>
            <FormLabel tooltip={t('setAnOpenerTip')}>
              {t('setAnOpener')}
            </FormLabel>
            <FormControl>
              <Textarea
                {...field}
                dir={getDirAttribute(prologueValue || '')}
              ></Textarea>
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  );
}
