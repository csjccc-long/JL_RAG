import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  ArrowUpRight,
  Bot,
  Brain,
  Maximize2,
  MessageSquare,
  Minimize2,
  Search,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useFetchAllAgentList } from '@/hooks/use-agent-request';
import { useFetchChatList } from '@/hooks/use-chat-request';
import { useFetchAllMemoryList } from '@/hooks/use-memory-request';
import { IDataset } from '@/interfaces/database/dataset';
import { Routes } from '@/routes';
import searchService from '@/services/search-service';

import type { DashboardTotals } from '../utils';
import { formatCompactNumber, formatExactNumber } from '../utils';
import { MemoryDiamondKingStage } from './memory-diamond-king-stage';
import { RollingNumber } from './rolling-number';

type MetricKey = 'chat' | 'search' | 'agent' | 'memory';

type MetricsBentoGridProps = {
  knowledgeBases: IDataset[];
  totals: DashboardTotals;
  createdThisYear: number;
};

type BreakdownRow = {
  id: string;
  name: string;
  display: string;
  pct: number;
  meta: string;
};

type MetricCardConfig = {
  key: MetricKey;
  label: string;
  value: string;
  title: string;
  sub: string;
  icon: typeof MessageSquare;
  isSolid: boolean;
  route: string;
  detailHeading: string;
  summaryStats: Array<{ label: string; value: string }>;
  feedbackBar?: { likePct: number; dislikePct: number; likeCount: number; dislikeCount: number };
  rows: BreakdownRow[];
};

/**
 * 聊天卡片专属负空间镂空小幽灵剪影：
 * - 锚定在卡片/头图区域的下边沿，以卡片底色镂空出小幽灵轮廓；
 * - 双眼保持原本的主题纯色（--accent-primary）；
 * - 正常状态在卡片下边沿仅探出半截，Hover 时丝滑完全冒出并结合上下浮动与左右张望。
 */
function ChatGhostSilhouette({ hovered }: { hovered: boolean }) {
  return (
    <motion.div
      aria-hidden="true"
      className="pointer-events-none flex items-end justify-center"
      initial={false}
      animate={{
        y: hovered ? 6 : 82,
        scale: hovered ? 0.88 : 0.96,
      }}
      transition={{
        type: 'spring',
        stiffness: 240,
        damping: 22,
        mass: 0.95,
      }}
    >
      <div className={hovered ? 'chat-ghost-float' : undefined}>
        <svg
          width="156"
          height="162"
          viewBox="0 0 100 104"
          fill="none"
        >
          {/* 负空间镂空剪影轮廓：与卡片底色一致，在纯色/波点背景上直接镂空出幽灵造型 */}
          <path
            className="chat-ghost-cutout"
            d="M50 8C27.5 8 15 24.5 15 47.5V82.5C15 90.8 22.8 95.8 29.8 91.2L35.2 87.6C37.9 85.8 41.3 86.2 43.6 88.4L46.4 91.1C48.4 93 51.6 93 53.6 91.1L56.4 88.4C58.7 86.2 62.1 85.8 64.8 87.6L70.2 91.2C77.2 95.8 85 90.8 85 82.5V47.5C85 24.5 72.5 8 50 8Z"
          />

          {/* 双眼采用原来的主题纯色：hover 时左右张望 + 自然眨眼 */}
          <g className={hovered ? 'chat-ghost-eyes' : undefined}>
            <g className={hovered ? 'chat-ghost-blink' : undefined}>
              <rect
                className="chat-ghost-eye-solid"
                x="33.5"
                y="35"
                width="11.5"
                height="20.5"
                rx="5.75"
              />
              <rect
                className="chat-ghost-eye-solid"
                x="55"
                y="34.5"
                width="11.5"
                height="20.5"
                rx="5.75"
              />
            </g>
          </g>
        </svg>
      </div>
    </motion.div>
  );
}

export function MetricsBentoGrid({
  knowledgeBases,
  totals,
}: MetricsBentoGridProps) {
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');
  const [expandedKey, setExpandedKey] = useState<MetricKey | null>(null);
  const [hoveredKey, setHoveredKey] = useState<MetricKey | null>(null);

  // 拉取聊天、搜索应用、智能体、记忆真实数据
  const { data: chatData } = useFetchChatList();
  const { data: agentList } = useFetchAllAgentList();
  const { data: memoryList } = useFetchAllMemoryList();
  const { data: searchListData } = useQuery({
    queryKey: ['dashboard-search-list'],
    queryFn: async () => {
      try {
        const res = await searchService.getSearchList(
          {
            params: {
              page: 1,
              page_size: 50,
            },
            paramsSerializer: { indexes: null },
          },
          true,
        );
        return res?.data?.data ?? { search_apps: [], total: 0 };
      } catch {
        return { search_apps: [], total: 0 };
      }
    },
    staleTime: 60_000,
  });

  // 区分首次页面加载时的“依次飘入落点”与后续放大/收起交互
  const hasEnteredRef = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      hasEnteredRef.current = true;
    }, 900);
    return () => clearTimeout(timer);
  }, []);

  const items = useMemo<MetricCardConfig[]>(() => {
    // 1. 聊天数据（真实聊天助手总数、关联知识库数）
    const chats = chatData?.chats ?? [];
    const realChatCount = chatData?.total ?? chats.length;
    const getKbIdsLen = (c: (typeof chats)[number]) => {
      const ids = (c as unknown as { kb_ids?: string[] }).kb_ids;
      return Array.isArray(ids) ? ids.length : 0;
    };
    const totalLinkedKbsInChats = chats.reduce(
      (sum, c) => sum + getKbIdsLen(c),
      0,
    );
    const maxChatKbs = Math.max(1, ...chats.map((c) => getKbIdsLen(c)));

    const chatRows: BreakdownRow[] = chats.slice(0, 4).map((c) => {
      const kbLen = getKbIdsLen(c);
      const pct = Math.round((kbLen / maxChatKbs) * 100);
      return {
        id: c.id,
        name: c.name,
        display: isZh ? `${kbLen} 知识库` : `${kbLen} KBs`,
        pct: kbLen > 0 ? Math.max(12, pct) : 0,
        meta: c.llm_id || (isZh ? '默认模型' : 'Default LLM'),
      };
    });

    // 2. 搜索数据（真实搜索应用数、知识库与已索引文档/切块）
    const searchApps = Array.isArray(searchListData?.search_apps)
      ? (searchListData.search_apps as Array<{
          id: string;
          name: string;
          search_config?: { kb_ids?: string[] };
          description?: string;
        }>)
      : [];
    const searchTotal = searchListData?.total ?? searchApps.length;
    const kbCount = knowledgeBases.length;
    const maxSearchKbs = Math.max(
      1,
      ...searchApps.map((s) => s.search_config?.kb_ids?.length ?? 0),
    );

    const searchRows: BreakdownRow[] = searchApps.slice(0, 4).map((s) => {
      const linked = s.search_config?.kb_ids?.length ?? 0;
      return {
        id: s.id,
        name: s.name,
        display: isZh ? `${linked} 知识库` : `${linked} KBs`,
        pct: linked > 0 ? Math.max(12, Math.round((linked / maxSearchKbs) * 100)) : 0,
        meta: s.description || (isZh ? '搜索应用' : 'Search App'),
      };
    });

    // 3. 智能体数据（真实智能体总数与分类分布）
    const agents = agentList ?? [];
    const agentTotal = agents.length;
    const categoryMap = new Map<string, number>();
    agents.forEach((ag) => {
      const cat =
        (ag as { canvas_category?: string; canvas_type?: string })
          .canvas_category ||
        (ag as { canvas_type?: string }).canvas_type ||
        (isZh ? '通用工作流' : 'Workflow');
      categoryMap.set(cat, (categoryMap.get(cat) ?? 0) + 1);
    });

    const agentRows: BreakdownRow[] = Array.from(categoryMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([cat, count], idx) => ({
        id: `ag-${idx}`,
        name: cat,
        display: isZh ? `${count} 个` : `${count}`,
        pct: Math.round((count / Math.max(1, agentTotal)) * 100),
        meta: `${Math.round((count / Math.max(1, agentTotal)) * 100)}%`,
      }));

    const categoryCount = categoryMap.size;

    // 4. 记忆数据（真实记忆库数量与存储规模）
    const memories = memoryList ?? [];
    const memoryLibCount = memories.length;
    const memoryTotalSize = memories.reduce(
      (sum, m) => sum + ((m as { memory_size?: number }).memory_size || 0),
      0,
    );
    const formatBytes = (bytes: number) => {
      if (bytes <= 0) return '0 B';
      if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
      if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${bytes} B`;
    };

    const memoryRows: BreakdownRow[] = memories.slice(0, 4).map((m) => {
      const mSize = (m as { memory_size?: number }).memory_size || 0;
      const pct =
        memoryTotalSize > 0
          ? Math.round((mSize / memoryTotalSize) * 100)
          : Math.round(100 / Math.max(1, Math.min(4, memories.length)));
      return {
        id: m.id,
        name: m.name,
        display: formatBytes(mSize),
        pct,
        meta:
          (m.memory_type ?? []).join(' / ') ||
          (isZh ? '长期记忆' : 'Long-term'),
      };
    });

    return [
      {
        key: 'chat',
        label: isZh ? '聊天' : 'Chats',
        value: formatCompactNumber(realChatCount),
        title: formatExactNumber(realChatCount),
        sub: isZh
          ? `共关联 ${totalLinkedKbsInChats} 个知识库`
          : `${totalLinkedKbsInChats} linked KBs`,
        icon: MessageSquare,
        isSolid: true,
        route: Routes.Chats,
        detailHeading: isZh ? '已创建聊天助手' : 'Chat Assistants',
        summaryStats: [
          {
            label: isZh ? '聊天助手' : 'Assistants',
            value: formatExactNumber(realChatCount),
          },
          {
            label: isZh ? '关联知识库' : 'Linked KBs',
            value: formatExactNumber(totalLinkedKbsInChats),
          },
          {
            label: isZh ? '可用知识库' : 'Total KBs',
            value: formatExactNumber(kbCount),
          },
        ],
        rows: chatRows,
      },
      {
        key: 'search',
        label: isZh ? '搜索' : 'Search',
        value: formatCompactNumber(searchTotal),
        title: formatExactNumber(searchTotal),
        sub: isZh
          ? `${formatCompactNumber(totals.chunks)} 切块可检索`
          : `${formatCompactNumber(totals.chunks)} indexed chunks`,
        icon: Search,
        isSolid: false,
        route: Routes.Searches,
        detailHeading: isZh ? '已创建搜索应用' : 'Search Apps',
        summaryStats: [
          {
            label: isZh ? '搜索应用' : 'Search Apps',
            value: formatExactNumber(searchTotal),
          },
          {
            label: isZh ? '可检索文档' : 'Documents',
            value: formatCompactNumber(totals.documents),
          },
          {
            label: isZh ? '可检索切块' : 'Chunks',
            value: formatCompactNumber(totals.chunks),
          },
        ],
        rows: searchRows,
      },
      {
        key: 'agent',
        label: isZh ? '智能体' : 'Agents',
        value: formatCompactNumber(agentTotal),
        title: formatExactNumber(agentTotal),
        sub: isZh
          ? `覆盖 ${categoryCount} 个分类`
          : `${categoryCount} categories`,
        icon: Bot,
        isSolid: false,
        route: Routes.Agents,
        detailHeading: isZh ? '智能体分类分布' : 'Agent Categories',
        summaryStats: [
          {
            label: isZh ? '智能体总数' : 'Total Agents',
            value: formatExactNumber(agentTotal),
          },
          {
            label: isZh ? '分类数量' : 'Categories',
            value: formatExactNumber(categoryCount),
          },
          {
            label: isZh ? '已创建' : 'Created',
            value: formatExactNumber(agentTotal),
          },
        ],
        rows: agentRows,
      },
      {
        key: 'memory',
        label: isZh ? '记忆' : 'Memory',
        value: formatCompactNumber(memoryLibCount),
        title: formatExactNumber(memoryLibCount),
        sub: isZh
          ? `容量 ${formatBytes(memoryTotalSize)}`
          : `Size ${formatBytes(memoryTotalSize)}`,
        icon: Brain,
        isSolid: false,
        route: Routes.Memories,
        detailHeading: isZh ? '记忆库容量分布' : 'Memory Banks',
        summaryStats: [
          {
            label: isZh ? '记忆库数' : 'Banks',
            value: formatExactNumber(memoryLibCount),
          },
          {
            label: isZh ? '总容量' : 'Total Size',
            value: formatBytes(memoryTotalSize),
          },
          {
            label: isZh ? '已索引文档' : 'Docs',
            value: formatCompactNumber(totals.documents),
          },
        ],
        rows: memoryRows,
      },
    ];
  }, [
    agentList,
    chatData,
    isZh,
    knowledgeBases.length,
    memoryList,
    searchListData,
    totals.chunks,
    totals.documents,
  ]);

  const activeHoverKey = expandedKey ? null : hoveredKey;

  return (
    <div
      className="metrics-bento-grid col-span-12 grid grid-cols-1 gap-4 sm:min-h-[472px] lg:col-span-6 xl:col-span-5"
      data-hovered={activeHoverKey ?? ''}
      data-expanded-key={expandedKey ?? ''}
      onPointerLeave={() => setHoveredKey(null)}
    >
      {items.map((item, idx) => {
        const Icon = item.icon;
        const isExpanded = expandedKey === item.key;
        const isCollapsedByExpand =
          expandedKey !== null && expandedKey !== item.key;
        const isCardHovered = activeHoverKey === item.key;
        const isCardSqueezed =
          activeHoverKey !== null && activeHoverKey !== item.key;
        const isChatCard = item.key === 'chat';
        const isMemoryCard = item.key === 'memory';
        const isChatCompactHover = isChatCard && !isExpanded && isCardHovered;
        const isMemoryCompact = isMemoryCard && !isExpanded;
        const isMemoryCompactHover = isMemoryCompact && isCardHovered;
        const solid = item.isSolid;
        const lightOnAccent = solid || isMemoryCompact;
        const isFirstMount = !hasEnteredRef.current;

        return (
          <motion.article
            key={item.key}
            data-testid={`metric-bento-${item.key}`}
            data-hovered={isCardHovered ? 'true' : 'false'}
            data-squeezed={isCardSqueezed ? 'true' : 'false'}
            data-expanded={isExpanded ? 'true' : 'false'}
            data-collapsed={isCollapsedByExpand ? 'true' : 'false'}
            aria-hidden={isCollapsedByExpand || undefined}
            onPointerEnter={() => {
              if (!expandedKey) {
                setHoveredKey(item.key);
              }
            }}
            initial={
              isFirstMount
                ? {
                    opacity: 0,
                    y: 48,
                    x: idx % 2 === 0 ? -20 : 20,
                    scale: 0.9,
                    rotate: idx % 2 === 0 ? -1.6 : 1.6,
                  }
                : false
            }
            animate={{ opacity: 1, y: 0, x: 0, scale: 1, rotate: 0 }}
            transition={
              isFirstMount
                ? {
                    type: 'spring',
                    stiffness: 220,
                    damping: 22,
                    mass: 0.9,
                    delay: 0.14 + idx * 0.11,
                  }
                : { duration: 0.2 }
            }
            className={`metrics-bento-card relative flex min-h-[212px] min-w-0 flex-col justify-between overflow-hidden rounded-[22px] p-3.5 sm:min-h-0 xl:p-4 ${
              isExpanded ? 'metrics-bento-card--expanded z-10' : ''
            } ${
              isCollapsedByExpand
                ? 'metrics-bento-card--collapsed-by-expand hidden sm:flex'
                : ''
            } ${isCardHovered ? 'metrics-bento-card--expanded-hover' : ''} ${
              isCardSqueezed ? 'metrics-bento-card--squeezed' : ''
            } ${
              isMemoryCompactHover ? 'mdk-card-fg-active' : ''
            } ${
              solid
                ? isChatCompactHover
                  ? 'dash-glass-card'
                  : 'border border-[rgb(var(--accent-primary))] bg-[rgb(var(--accent-primary))] text-white shadow-[0_14px_32px_-16px_rgb(var(--accent-primary)/0.55)]'
                : isMemoryCompact
                  ? 'border border-[rgb(var(--accent-primary))] bg-white text-white shadow-[0_14px_32px_-16px_rgb(var(--accent-primary)/0.5)]'
                  : 'dash-glass-card'
            }`}
          >
              {/* 右下记忆卡片专属动态舞台：常态主体色方块花型，Hover 旋放挥剑过渡带出方块老 K 映花 + 双剑举剑回收 */}
              {isMemoryCard && !isExpanded && (
                <MemoryDiamondKingStage active={isMemoryCompactHover} />
              )}

              {/* 聊天卡片专属动态背景层：正常满铺纯色，hover 丝滑收缩到上半部分并切换为参考图2圆泡风格 */}
              {isChatCard && !isExpanded && (
                <motion.div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 z-0 overflow-hidden"
                  initial={false}
                  animate={{
                    height: isChatCompactHover ? '62%' : '100%',
                    borderBottomLeftRadius: isChatCompactHover ? 18 : 22,
                    borderBottomRightRadius: isChatCompactHover ? 18 : 22,
                  }}
                  transition={{
                    type: 'spring',
                    stiffness: 290,
                    damping: 28,
                  }}
                >
                  {/* 满铺纯色基底 */}
                  <div
                    className="absolute inset-0 transition-opacity duration-300"
                    style={{
                      background: 'rgb(var(--accent-primary))',
                      opacity: isChatCompactHover ? 0 : 1,
                    }}
                  />
                  {/* Hover 时渐显的参考图2蓝青紫绿圆泡风格 */}
                  <div
                    className="chat-bubble-art absolute inset-0 transition-opacity duration-300"
                    style={{ opacity: isChatCompactHover ? 1 : 0 }}
                  />

                  {/* 紧贴动态背景层下边沿的负空间镂空小幽灵剪影：
                      常态位于卡片最下边沿仅镂空探出半截；hover 随背景上缩并丝滑完全冒出 + 左右张望上下浮动 */}
                  <div className="absolute inset-x-0 bottom-0 flex items-end justify-center">
                    <ChatGhostSilhouette hovered={isChatCompactHover} />
                  </div>
                </motion.div>
              )}

              {/* 顶部：图标 + 标题 + 放大/收起按钮（聊天卡 Hover 态将标题下移至白底区，避免与大号幽灵重叠） */}
              <div className="relative z-20 flex items-center justify-between gap-1.5">
                <div
                  className={`flex min-w-0 items-center gap-2 transition-opacity duration-200 ${
                    isChatCompactHover ? 'pointer-events-none opacity-0' : 'opacity-100'
                  }`}
                >
                  <span
                    className={`transition-colors duration-300 ${
                      lightOnAccent
                        ? `inline-flex size-7 shrink-0 items-center justify-center rounded-[9px] bg-white/15 text-white ${
                            isMemoryCompact ? 'mdk-fg-pill' : ''
                          }`
                        : 'dash-icon-pill !size-7 shrink-0 !rounded-[9px]'
                    }`}
                  >
                    <Icon className="size-3.5" />
                  </span>
                  <div className="flex min-w-0 flex-col">
                    <span
                      className={`truncate whitespace-nowrap text-[13px] font-semibold transition-colors duration-300 ${
                        lightOnAccent
                          ? `text-white ${isMemoryCompact ? 'mdk-fg-text' : ''}`
                          : 'text-text-primary'
                      }`}
                    >
                      {item.label}
                    </span>
                    {isExpanded && (
                      <span
                        className={`whitespace-nowrap text-[11px] ${
                          solid ? 'text-white/80' : 'text-text-secondary'
                        }`}
                      >
                        {isZh ? '实时业务明细' : 'Live breakdown'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="metrics-bento-actions flex shrink-0 items-center gap-1.5">
                  {isExpanded && (
                    <button
                      type="button"
                      onClick={() => navigate(item.route)}
                      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        solid
                          ? 'bg-white/15 text-white hover:bg-white/25'
                          : 'border border-border-button bg-bg-base text-text-secondary hover:border-[rgb(var(--accent-primary))] hover:text-text-primary'
                      }`}
                    >
                      <span>{isZh ? '进入模块' : 'Open'}</span>
                      <ArrowUpRight className="size-3" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setExpandedKey(isExpanded ? null : item.key);
                      setHoveredKey(null);
                    }}
                    className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full transition-colors ${
                      lightOnAccent
                        ? `bg-white/15 text-white hover:bg-white/25 ${
                            isMemoryCompact ? 'mdk-fg-pill' : ''
                          }`
                        : 'border border-border-button bg-bg-base text-text-secondary hover:border-[rgb(var(--accent-primary))] hover:text-text-primary'
                    }`}
                    aria-label={
                      isExpanded
                        ? isZh
                          ? '收起详情'
                          : 'Collapse'
                        : isZh
                          ? '放大查看详情'
                          : 'Expand details'
                    }
                    title={
                      isExpanded
                        ? isZh
                          ? '收起'
                          : 'Collapse'
                        : isZh
                          ? '放大查看具体数据'
                          : 'Expand details'
                    }
                  >
                    {isExpanded ? (
                      <Minimize2 className="size-3.5" />
                    ) : (
                      <Maximize2 className="size-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* 常规小卡内容 vs 放大后的大卡具体数据 */}
              {!isExpanded ? (
                isChatCard ? (
                  /* 聊天卡片文字：常态置顶避开底部大幽灵，Hover 时自然落入下半部白底区 */
                  <motion.div
                    layout
                    transition={{
                      type: 'spring',
                      stiffness: 300,
                      damping: 28,
                    }}
                    className={`relative z-10 flex flex-col gap-0.5 ${
                      isChatCompactHover
                        ? 'mt-auto pt-1'
                        : 'mb-auto mt-2.5 pb-12'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        title={item.title}
                        className={`truncate text-3xl font-semibold tracking-tight tabular-nums transition-colors duration-300 ${
                          isChatCompactHover
                            ? 'text-text-primary'
                            : 'text-white'
                        }`}
                      >
                        <RollingNumber
                          value={item.value}
                          delay={0.22 + idx * 0.11}
                        />
                      </span>
                      {isChatCompactHover && (
                        <span className="shrink-0 rounded-full bg-[rgb(var(--accent-primary))]/12 px-2 py-0.5 text-[11px] font-semibold text-[rgb(var(--accent-primary))]">
                          {item.label}
                        </span>
                      )}
                    </div>
                    <span
                      className={`truncate text-xs font-medium transition-colors duration-300 ${
                        isChatCompactHover
                          ? 'text-[rgb(var(--accent-primary))]'
                          : 'text-white/85'
                      }`}
                    >
                      {item.sub}
                    </span>
                  </motion.div>
                ) : (
                  <div className="relative z-10 mt-auto flex flex-col gap-1 pt-4">
                    <span
                      title={item.title}
                      className={`metrics-bento-value truncate text-3xl font-semibold tracking-tight tabular-nums transition-all duration-300 ${
                        isMemoryCompact
                          ? `mdk-fg-text text-white ${
                              isMemoryCompactHover
                                ? 'drop-shadow-[0_2px_10px_rgba(4,18,22,0.45)]'
                                : ''
                            }`
                          : 'text-text-primary'
                      }`}
                    >
                      <RollingNumber
                        value={item.value}
                        delay={0.22 + idx * 0.11}
                      />
                    </span>
                    <span
                      className={`truncate font-medium transition-colors duration-300 ${
                        isMemoryCompact
                          ? `mdk-fg-sub text-[11px] tracking-tight ${
                              isMemoryCompactHover
                                ? 'text-[#FFEBA8] drop-shadow-[0_1px_6px_rgba(4,18,22,0.45)]'
                                : 'text-white/90'
                            }`
                          : 'text-xs text-[rgb(var(--accent-primary))]'
                      }`}
                    >
                      {item.sub}
                    </span>
                  </div>
                )
              ) : (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, delay: 0.06 }}
                  className="relative z-10 mt-3.5 flex flex-1 flex-col gap-3.5"
                >
                  {/* 顶部三项汇总指标 */}
                  <div className="grid grid-cols-3 gap-2">
                    {item.summaryStats.map((stat, statIdx) => (
                      <div
                        key={stat.label}
                        className={`rounded-xl px-3 py-2 ${
                          solid
                            ? 'bg-white/12'
                            : 'border border-border-button/60 bg-bg-card/60'
                        }`}
                      >
                        <div
                          className={`text-[11px] ${
                            solid ? 'text-white/75' : 'text-text-secondary'
                          }`}
                        >
                          {stat.label}
                        </div>
                        <div
                          className={`mt-0.5 text-base font-semibold tabular-nums ${
                            solid ? 'text-white' : 'text-text-primary'
                          }`}
                        >
                          <RollingNumber
                            value={stat.value}
                            delay={0.04 + statIdx * 0.05}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* 聊天卡片专属：点赞 vs 点踩可视化比例条 */}
                  {item.feedbackBar && (
                    <div className="rounded-xl bg-white/10 px-3 py-2">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-white/90">
                        <span className="inline-flex items-center gap-1 font-medium">
                          <ThumbsUp className="size-3" />
                          {isZh ? '点赞' : 'Like'} {item.feedbackBar.likePct}% (
                          {item.feedbackBar.likeCount})
                        </span>
                        <span className="inline-flex items-center gap-1 text-white/75">
                          <ThumbsDown className="size-3" />
                          {isZh ? '点踩' : 'Dislike'}{' '}
                          {item.feedbackBar.dislikePct}% (
                          {item.feedbackBar.dislikeCount})
                        </span>
                      </div>
                      <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/20">
                        <motion.div
                          initial={{ scaleX: 0 }}
                          animate={{ scaleX: 1 }}
                          transition={{
                            duration: 0.65,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="h-full origin-left bg-white"
                          style={{ width: `${item.feedbackBar.likePct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* 具体业务明细分布 */}
                  <div className="flex flex-1 flex-col gap-2">
                    <div
                      className={`flex items-center justify-between text-[11px] font-medium ${
                        solid ? 'text-white/80' : 'text-text-secondary'
                      }`}
                    >
                      <span>{item.detailHeading}</span>
                      <span>{isZh ? '数值 / 详情' : 'Metric / Detail'}</span>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      {item.rows.length === 0 ? (
                        <div
                          className={`rounded-xl px-3 py-4 text-center text-xs ${
                            solid
                              ? 'bg-white/10 text-white/75'
                              : 'bg-bg-card/50 text-text-secondary'
                          }`}
                        >
                          {isZh ? '暂无数据' : 'No data yet'}
                        </div>
                      ) : null}
                      {item.rows.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => navigate(item.route)}
                          className={`flex flex-col gap-1 rounded-xl px-3 py-2 text-left transition-colors ${
                            solid
                              ? 'bg-white/10 hover:bg-white/18'
                              : 'bg-bg-card/50 hover:bg-bg-card'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span
                              className={`truncate font-medium ${
                                solid ? 'text-white' : 'text-text-primary'
                              }`}
                            >
                              {row.name}
                            </span>
                            <span
                              className={`shrink-0 tabular-nums font-semibold ${
                                solid
                                  ? 'text-white'
                                  : 'text-[rgb(var(--accent-primary))]'
                              }`}
                            >
                              {row.display}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <div
                              className={`h-1.5 flex-1 overflow-hidden rounded-full ${
                                solid ? 'bg-white/20' : 'bg-border-button/50'
                              }`}
                            >
                              <motion.div
                                initial={{ scaleX: 0 }}
                                animate={{ scaleX: 1 }}
                                transition={{
                                  duration: 0.65,
                                  ease: [0.22, 1, 0.36, 1],
                                }}
                                className={`h-full origin-left rounded-full ${
                                  solid
                                    ? 'bg-white'
                                    : 'bg-[rgb(var(--accent-primary))]'
                                }`}
                                style={{
                                  width: `${Math.max(6, Math.min(100, row.pct))}%`,
                                }}
                              />
                            </div>
                            <span
                              className={`shrink-0 text-[10px] ${
                                solid ? 'text-white/75' : 'text-text-secondary'
                              }`}
                            >
                              {row.meta}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </motion.div>
              )}
            </motion.article>
          );
        })}
    </div>
  );
}
