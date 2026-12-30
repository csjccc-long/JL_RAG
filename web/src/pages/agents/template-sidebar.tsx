import { cn } from '@/lib/utils';
import {
  ArrowLeft,
  Box,
  ChartPie,
  Component,
  LayoutGrid,
  MessageCircleCode,
  PencilRuler,
  Plus,
  Route,
  Sparkles,
} from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

export enum MenuItemKey {
  All = '',
  Recommended = 'Recommended',
  Agent = 'Agent',
  CustomerSupport = 'Customer Support',
  Marketing = 'Marketing',
  ConsumerApp = 'Consumer App',
  Pipeline = 'Ingestion Pipeline',
  Other = 'Other',
}

export interface TemplateNavItem {
  key: MenuItemKey;
  label: string;
  description: string;
  icon: typeof Sparkles;
}

export function useTemplateNavItems(): TemplateNavItem[] {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');

  return useMemo(
    () => [
      {
        key: MenuItemKey.All,
        label: isZh ? '全部模板' : 'All Templates',
        description: isZh
          ? '浏览全部精选智能体工作流与数据接入流水线模板'
          : 'Browse all curated agent workflows and ingestion pipelines',
        icon: LayoutGrid,
      },
      {
        key: MenuItemKey.Recommended,
        label: t('flow.recommended', isZh ? '推荐' : 'Recommended'),
        description: isZh
          ? '高频验证过的开箱即用核心场景模板'
          : 'Production-tested templates ready to launch in seconds',
        icon: Sparkles,
      },
      {
        key: MenuItemKey.Agent,
        label: t('flow.agent', isZh ? '智能体' : 'Agent'),
        description: isZh
          ? '具备自主规划、反思与工具调用能力的多步骤智能体'
          : 'Autonomous multi-step agents with reasoning and tool use',
        icon: Box,
      },
      {
        key: MenuItemKey.CustomerSupport,
        label: t('flow.customerSupport', isZh ? '客户支持' : 'Customer Support'),
        description: isZh
          ? '智能问答、工单分派与多轮客户服务编排'
          : 'Automated Q&A, ticket routing, and customer service flows',
        icon: MessageCircleCode,
      },
      {
        key: MenuItemKey.Marketing,
        label: t('flow.marketing', isZh ? '营销' : 'Marketing'),
        description: isZh
          ? 'SEO 内容创作、数据分析与 SQL 问数增长助手'
          : 'SEO writing, market analytics, and data-to-insight assistants',
        icon: ChartPie,
      },
      {
        key: MenuItemKey.ConsumerApp,
        label: t('flow.consumerApp', isZh ? '消费者应用' : 'Consumer App'),
        description: isZh
          ? '面向个人效率与日常场景的轻量化 AI 应用'
          : 'Everyday consumer-facing AI utilities and companions',
        icon: Component,
      },
      {
        key: MenuItemKey.Pipeline,
        label: t(
          'flow.ingestionPipeline',
          isZh ? '数据接入流水线' : 'Ingestion Pipeline',
        ),
        description: isZh
          ? '文档解析、智能切片与摘要增强数据处理管道'
          : 'Document parsing, smart chunking, and enrichment pipelines',
        icon: Route,
      },
      {
        key: MenuItemKey.Other,
        label: t('flow.other', isZh ? '其他' : 'Other'),
        description: isZh
          ? '联网搜索与通用可扩展编排范例'
          : 'Web search and general-purpose extensible templates',
        icon: PencilRuler,
      },
    ],
    [isZh, t],
  );
}

interface SideBarProps {
  change: (keyword: string) => void;
  selected?: string;
  counts: Record<string, number>;
  onBack: () => void;
  onCreateBlank: () => void;
}

export function SideBar({
  change,
  selected = MenuItemKey.Recommended,
  counts,
  onBack,
  onCreateBlank,
}: SideBarProps) {
  const { i18n } = useTranslation();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');
  const navItems = useTemplateNavItems();

  return (
    <aside className="atpl-sidebar hidden lg:flex">
      {/* 顶部返回入口与品牌区 */}
      <div className="px-4 pt-4 pb-3">
        <button
          type="button"
          onClick={onBack}
          data-testid="agent-templates-back"
          className="atpl-back-btn group"
        >
          <ArrowLeft className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
          <span>{isZh ? '返回智能体' : 'Back to Agents'}</span>
        </button>

        <div className="mt-3.5 px-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex size-7 items-center justify-center rounded-lg bg-[rgb(var(--accent-primary)/0.14)] text-[rgb(var(--accent-primary))]">
              <Sparkles className="size-4" />
            </span>
            <h1 className="text-[16px] font-semibold tracking-tight text-text-primary">
              {isZh ? '模板工坊' : 'Template Studio'}
            </h1>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
            {isZh
              ? '挑选官方验证的编排模板，一键生成专属智能体。'
              : 'Pick a verified blueprint to launch your agent in one click.'}
          </p>
        </div>
      </div>

      {/* 分类导航列表 */}
      <nav
        aria-label={isZh ? '模板分类导航' : 'Template categories'}
        className="flex-1 overflow-y-auto px-3 py-2"
      >
        <div className="mb-2 px-3 text-[11px] font-medium uppercase tracking-wider text-text-secondary/75">
          {isZh ? '场景分类' : 'Categories'}
        </div>
        <div className="flex flex-col gap-1">
          {navItems.map((item) => {
            const active = selected === item.key;
            const Icon = item.icon;
            const count = counts[item.key] ?? 0;

            return (
              <button
                key={item.key || 'all'}
                type="button"
                data-testid={`template-category-${item.key || 'all'}`}
                className={cn(
                  'atpl-nav-item',
                  active && 'atpl-nav-item--active',
                )}
                onClick={() => change(item.key)}
              >
                {active && <span className="atpl-nav-indicator" aria-hidden />}
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon className="size-[17px] shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="atpl-nav-count">{count}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* 底部从空白新建直达卡片 */}
      <div className="shrink-0 p-3.5 pt-2">
        <button
          type="button"
          onClick={onCreateBlank}
          data-testid="agent-templates-create-blank"
          className="atpl-blank-btn group"
        >
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-primary">
              <Plus className="size-3.5 text-[rgb(var(--accent-primary))]" />
              {isZh ? '从空白画布开始' : 'Start from Blank'}
            </span>
          </div>
          <span className="text-[11.5px] leading-snug text-text-secondary">
            {isZh
              ? '自由编排节点、工具与知识库检索链路'
              : 'Compose custom nodes, tools & retrieval flows freely'}
          </span>
        </button>
      </div>
    </aside>
  );
}
