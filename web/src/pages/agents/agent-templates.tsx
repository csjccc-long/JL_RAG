import { AgentCategory } from '@/constants/agent';
import { useSetModalState } from '@/hooks/common-hooks';
import { useNavigatePage } from '@/hooks/logic-hooks/navigate-hooks';
import { useFetchAgentTemplates, useSetAgent } from '@/hooks/use-agent-request';
import { IFlowTemplate } from '@/interfaces/database/agent';
import { cn } from '@/lib/utils';
import { Routes } from '@/routes';
import {
  ArrowLeft,
  BrainCircuit,
  LayoutGrid,
  RotateCcw,
  Route,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import './agent-templates.css';
import { CreateAgentDialog } from './create-agent-dialog';
import { TemplateCard } from './template-card';
import {
  MenuItemKey,
  SideBar,
  useTemplateNavItems,
} from './template-sidebar';

type TypeFilter = 'all' | 'agent' | 'pipeline';

function matchesCategory(item: IFlowTemplate, categoryKey: string): boolean {
  if (!categoryKey) return true;
  const target = categoryKey.toLowerCase();
  if (Array.isArray(item.canvas_types) && item.canvas_types.length > 0) {
    return item.canvas_types.some(
      (c) => typeof c === 'string' && c.toLowerCase() === target,
    );
  }
  return item.canvas_type?.toLowerCase() === target;
}

function isPipelineTemplate(item: IFlowTemplate): boolean {
  return (
    item.canvas_category === AgentCategory.DataflowCanvas ||
    item.canvas_type?.toLowerCase() === 'ingestion pipeline'
  );
}

export default function AgentTemplates() {
  const { i18n } = useTranslation();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');
  const navigate = useNavigate();
  const { navigateToAgent, navigateToAgents } = useNavigatePage();

  const list = useFetchAgentTemplates();
  const { loading, setAgent } = useSetAgent();
  const [templateList, setTemplateList] = useState<IFlowTemplate[]>([]);
  const [selectMenuItem, setSelectMenuItem] = useState<string>(
    MenuItemKey.All,
  );
  const [searchKeyword, setSearchKeyword] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');

  useEffect(() => {
    const validTemplates = Array.isArray(list)
      ? list.filter((item) => {
          const hasTitle = Boolean(
            item?.title?.zh?.trim() ||
              item?.title?.en?.trim() ||
              item?.title?.de?.trim(),
          );
          return hasTitle;
        })
      : [];
    setTemplateList(validTemplates);
  }, [list]);

  const {
    visible: creatingVisible,
    hideModal: hideCreatingModal,
    showModal: showCreatingModal,
  } = useSetModalState();

  const [template, setTemplate] = useState<IFlowTemplate>();

  const showModal = useCallback(
    (record: IFlowTemplate) => {
      setTemplate(record);
      showCreatingModal();
    },
    [showCreatingModal],
  );

  const handleOk = useCallback(
    async (payload: any) => {
      const dsl = template?.dsl;
      const canvasCategory = template?.canvas_category;

      const ret = await setAgent({
        title: payload.name,
        dsl,
        avatar: template?.avatar,
        canvas_category: canvasCategory,
      });

      if (ret?.code === 0) {
        hideCreatingModal();
        if (canvasCategory === AgentCategory.DataflowCanvas) {
          navigateToAgent(ret.data.id, AgentCategory.DataflowCanvas)();
        } else {
          navigateToAgent(ret.data.id)();
        }
      }
    },
    [
      hideCreatingModal,
      navigateToAgent,
      setAgent,
      template?.avatar,
      template?.canvas_category,
      template?.dsl,
    ],
  );

  const navItems = useTemplateNavItems();

  // 实时统计各分类真实模板数量
  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = {};
    navItems.forEach((nav) => {
      map[nav.key] = templateList.filter((item) =>
        matchesCategory(item, nav.key),
      ).length;
    });
    return map;
  }, [navItems, templateList]);

  const activeNav = useMemo(
    () =>
      navItems.find((item) => item.key === selectMenuItem) ?? navItems[0],
    [navItems, selectMenuItem],
  );

  const filteredTemplates = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    return templateList.filter((item) => {
      if (!matchesCategory(item, selectMenuItem)) return false;

      if (typeFilter === 'agent' && isPipelineTemplate(item)) return false;
      if (typeFilter === 'pipeline' && !isPipelineTemplate(item)) return false;

      if (kw) {
        const hay = [
          item.title?.zh,
          item.title?.en,
          item.title?.de,
          item.description?.zh,
          item.description?.en,
          item.canvas_type,
          ...(item.canvas_types ?? []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(kw)) return false;
      }

      return true;
    });
  }, [searchKeyword, selectMenuItem, templateList, typeFilter]);

  const handleBack = useCallback(() => {
    navigateToAgents();
  }, [navigateToAgents]);

  const handleCreateBlank = useCallback(() => {
    navigate(`${Routes.Agents}?isCreate=true`);
  }, [navigate]);

  const handleResetFilters = useCallback(() => {
    setSearchKeyword('');
    setTypeFilter('all');
    setSelectMenuItem(MenuItemKey.All);
  }, []);

  const hasActiveFilter =
    Boolean(searchKeyword.trim()) ||
    typeFilter !== 'all' ||
    selectMenuItem !== MenuItemKey.All;

  return (
    <section
      className="atpl-page"
      data-testid="agent-templates-page"
    >
      {/* 左侧场景分类导航栏 */}
      <SideBar
        change={setSelectMenuItem}
        selected={selectMenuItem}
        counts={categoryCounts}
        onBack={handleBack}
        onCreateBlank={handleCreateBlank}
      />

      {/* 右侧主内容区 */}
      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 顶部粘性磨砂工具条：标题 + 实时搜索 + 类型快筛 */}
        <header className="atpl-header px-6 py-4 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              {/* 窄屏返回按钮 */}
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-default/70 bg-bg-card/80 text-text-secondary transition-colors hover:text-text-primary lg:hidden"
                aria-label={isZh ? '返回智能体' : 'Back to Agents'}
              >
                <ArrowLeft className="size-4" />
              </button>

              <div className="min-w-0">
                <div className="flex items-center gap-2.5">
                  <h2 className="truncate text-[20px] font-semibold tracking-tight text-text-primary">
                    {activeNav.label}
                  </h2>
                  <span className="inline-flex h-5 shrink-0 items-center rounded-full border border-[rgb(var(--accent-primary)/0.22)] bg-[rgb(var(--accent-primary)/0.1)] px-2 text-[11px] font-semibold tabular-nums text-[rgb(var(--accent-primary))]">
                    {isZh
                      ? `${filteredTemplates.length} 个模板`
                      : `${filteredTemplates.length} templates`}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-text-secondary">
                  {activeNav.description}
                </p>
              </div>
            </div>

            {/* 搜索框 + 流程类型分段快筛 */}
            <div className="flex flex-wrap items-center gap-2.5">
              {/* 实时搜索输入 */}
              <div className="relative w-[220px] sm:w-[250px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-secondary/75" />
                <input
                  type="text"
                  value={searchKeyword}
                  onChange={(e) => setSearchKeyword(e.target.value)}
                  data-testid="agent-templates-search"
                  placeholder={
                    isZh ? '搜索模板名称或场景…' : 'Search templates…'
                  }
                  className="atpl-search-input"
                />
                {searchKeyword && (
                  <button
                    type="button"
                    onClick={() => setSearchKeyword('')}
                    aria-label={isZh ? '清除搜索' : 'Clear search'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-text-secondary hover:bg-bg-base hover:text-text-primary"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>

              {/* 类型分段胶囊 */}
              <div
                role="tablist"
                aria-label={isZh ? '按类型筛选' : 'Filter by type'}
                className="atpl-type-tabs"
              >
                {(
                  [
                    {
                      id: 'all',
                      label: isZh ? '全部' : 'All',
                      icon: LayoutGrid,
                    },
                    {
                      id: 'agent',
                      label: isZh ? '智能体' : 'Agent',
                      icon: BrainCircuit,
                    },
                    {
                      id: 'pipeline',
                      label: isZh ? '数据管道' : 'Pipeline',
                      icon: Route,
                    },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = typeFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTypeFilter(tab.id)}
                      className={cn(
                        'inline-flex h-full items-center gap-1.5 rounded-[9px] px-2.5 transition-all',
                        active
                          ? 'bg-[rgb(var(--accent-primary))] text-white shadow-xs'
                          : 'text-text-secondary hover:text-text-primary',
                      )}
                    >
                      <Icon className="size-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 窄屏横向分类胶囊栏 */}
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-0.5 lg:hidden">
            {navItems.map((item) => {
              const active = selectMenuItem === item.key;
              return (
                <button
                  key={item.key || 'all'}
                  type="button"
                  onClick={() => setSelectMenuItem(item.key)}
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-all',
                    active
                      ? 'bg-[rgb(var(--accent-primary))] text-white shadow-xs'
                      : 'border border-border-default/70 bg-bg-card/75 text-text-secondary',
                  )}
                >
                  <span>{item.label}</span>
                  <span className="opacity-75">
                    {categoryCounts[item.key] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>
        </header>

        {/* 独立滚动网格画布 */}
        <div className="flex-1 overflow-y-auto px-6 py-6 lg:px-8">
          {filteredTemplates.length > 0 ? (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {filteredTemplates.map((item, idx) => (
                <TemplateCard
                  key={item.id}
                  data={item}
                  index={idx}
                  showModal={showModal}
                />
              ))}
            </div>
          ) : (
            <div className="flex min-h-[360px] flex-col items-center justify-center rounded-3xl border border-dashed border-border-default/80 bg-bg-card/40 px-6 py-16 text-center">
              <span className="inline-flex size-12 items-center justify-center rounded-2xl bg-[rgb(var(--accent-primary)/0.12)] text-[rgb(var(--accent-primary))]">
                <Sparkles className="size-6" />
              </span>
              <h3 className="mt-4 text-base font-semibold text-text-primary">
                {isZh ? '未找到匹配的模板' : 'No matching templates'}
              </h3>
              <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-text-secondary">
                {isZh
                  ? '试试调整搜索关键词、切换其他场景分类，或直接从空白画布自由搭建。'
                  : 'Try another keyword, switch category, or build from a blank canvas.'}
              </p>
              <div className="mt-5 flex items-center gap-2.5">
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-border-default bg-bg-card px-3.5 py-2 text-xs font-medium text-text-primary transition-colors hover:border-[rgb(var(--accent-primary))]"
                  >
                    <RotateCcw className="size-3.5" />
                    <span>{isZh ? '重置筛选' : 'Reset Filters'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCreateBlank}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[rgb(var(--accent-primary))] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-90"
                >
                  <span>{isZh ? '从空白新建' : 'Start from Blank'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {creatingVisible && (
          <CreateAgentDialog
            loading={loading}
            visible={creatingVisible}
            hideModal={hideCreatingModal}
            canvasCategory={template?.canvas_category as AgentCategory}
            onOk={handleOk}
          />
        )}
      </main>
    </section>
  );
}
