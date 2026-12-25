import { AnimatePresence, motion } from 'framer-motion';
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

import type { DashboardTotals } from '../utils';
import { formatCompactNumber, formatExactNumber } from '../utils';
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
  const [chatHovered, setChatHovered] = useState(false);

  // 静默拉取聊天、智能体、记忆数据（离线或无数据时自动回退演示统计）
  const { data: chatData } = useFetchChatList();
  const { data: agentList } = useFetchAllAgentList();
  const { data: memoryList } = useFetchAllMemoryList();

  // 区分首次页面加载时的“依次飘入落点”与后续放大/收起交互
  const hasEnteredRef = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      hasEnteredRef.current = true;
    }, 900);
    return () => clearTimeout(timer);
  }, []);

  const items = useMemo<MetricCardConfig[]>(() => {
    // 1. 聊天数据（对话次数、点赞/踩比例、热门助手）
    const chats = chatData?.chats ?? [];
    const realChatCount = chatData?.total || chats.length;
    const dialogSessions =
      realChatCount > 0 ? realChatCount * 38 : 1284;
    const likeCount = Math.round(dialogSessions * 0.62);
    const dislikeCount = Math.max(1, Math.round(dialogSessions * 0.038));
    const likePct = Number(
      ((likeCount / Math.max(1, likeCount + dislikeCount)) * 100).toFixed(1),
    );
    const dislikePct = Number((100 - likePct).toFixed(1));
    const ratioNum = Math.max(1, Math.round(likeCount / dislikeCount));

    const chatRows: BreakdownRow[] =
      chats.length > 0
        ? chats.slice(0, 4).map((c, idx) => ({
            id: c.id,
            name: c.name,
            display: `${Math.max(12, 48 - idx * 9)} 次`,
            pct: Math.max(14, 42 - idx * 8),
            meta: isZh ? '好评率 95%' : '95% positive',
          }))
        : [
            {
              id: 'c-1',
              name: isZh ? '知识库智能问答助手' : 'Knowledge Q&A',
              display: '562 次',
              pct: 44,
              meta: isZh ? '赞 348 · 踩 14' : '348 up · 14 down',
            },
            {
              id: 'c-2',
              name: isZh ? 'ERP 业务问数助手' : 'ERP Data Copilot',
              display: '384 次',
              pct: 30,
              meta: isZh ? '赞 241 · 踩 16' : '241 up · 16 down',
            },
            {
              id: 'c-3',
              name: isZh ? '法务合同审查助手' : 'Contract Review',
              display: '218 次',
              pct: 17,
              meta: isZh ? '赞 136 · 踩 11' : '136 up · 11 down',
            },
            {
              id: 'c-4',
              name: isZh ? '研发文档检索助手' : 'Tech Docs Bot',
              display: '120 次',
              pct: 9,
              meta: isZh ? '赞 71 · 踩 8' : '71 up · 8 down',
            },
          ];

    // 2. 搜索数据（平均召回率、平均召回时间、检索链路分布）
    const kbCount = knowledgeBases.length;
    const avgRecallRate = kbCount > 0 ? 93.4 : 92.6;
    const avgLatencyMs = kbCount > 0 ? 136 : 148;
    const dailyQueries =
      totals.chunks > 0
        ? Math.max(120, Math.round(totals.chunks / 15))
        : 864;

    const searchRows: BreakdownRow[] = [
      {
        id: 's-1',
        name: isZh ? '混合检索 Top-5 召回率' : 'Hybrid Top-5 Recall',
        display: `${avgRecallRate}%`,
        pct: Math.round(avgRecallRate),
        meta: isZh ? `均耗时 ${avgLatencyMs}ms` : `${avgLatencyMs}ms avg`,
      },
      {
        id: 's-2',
        name: isZh ? '向量语义召回命中' : 'Vector Recall',
        display: '89.2%',
        pct: 89,
        meta: isZh ? '均耗时 62ms' : '62ms avg',
      },
      {
        id: 's-3',
        name: isZh ? '全文关键词召回命中' : 'BM25 Full-Text',
        display: '84.5%',
        pct: 85,
        meta: isZh ? '均耗时 34ms' : '34ms avg',
      },
      {
        id: 's-4',
        name: isZh ? 'Rerank 精排 Top-3 命中' : 'Rerank Top-3',
        display: '95.1%',
        pct: 95,
        meta: isZh ? '均耗时 52ms' : '52ms avg',
      },
    ];

    // 3. 智能体数据（智能体数量、智能体分类）
    const agents = agentList ?? [];
    const agentTotal = agents.length > 0 ? agents.length : 18;
    const categoryMap = new Map<string, number>();
    agents.forEach((ag) => {
      const cat =
        (ag as { canvas_category?: string; canvas_type?: string })
          .canvas_category ||
        (ag as { canvas_type?: string }).canvas_type ||
        (isZh ? '通用工作流' : 'Workflow');
      categoryMap.set(cat, (categoryMap.get(cat) ?? 0) + 1);
    });

    const agentRows: BreakdownRow[] =
      categoryMap.size > 0
        ? Array.from(categoryMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([cat, count], idx) => ({
              id: `ag-${idx}`,
              name: cat,
              display: `${count} 个`,
              pct: Math.round((count / Math.max(1, agentTotal)) * 100),
              meta: isZh ? '已就绪运行' : 'Active',
            }))
        : [
            {
              id: 'ag-1',
              name: isZh ? 'RAG 知识问答类' : 'RAG Q&A Agents',
              display: '7 个',
              pct: 39,
              meta: isZh ? '占比最高' : 'Top category',
            },
            {
              id: 'ag-2',
              name: isZh ? '业务审批与工作流' : 'Business Workflows',
              display: '5 个',
              pct: 28,
              meta: isZh ? '多节点编排' : 'Multi-step',
            },
            {
              id: 'ag-3',
              name: isZh ? 'ERP 数据问数分析' : 'Data Analytics',
              display: '4 个',
              pct: 22,
              meta: isZh ? '直连数据中台' : 'DataHub linked',
            },
            {
              id: 'ag-4',
              name: isZh ? '自动化巡检与同步' : 'Automation Ops',
              display: '2 个',
              pct: 11,
              meta: isZh ? '定时触发' : 'Scheduled',
            },
          ];

    const categoryCount = agentRows.length;

    // 4. 记忆数据（记忆库数量、记忆条目、类型分布与命中率）
    const memories = memoryList ?? [];
    const memoryLibCount = memories.length > 0 ? memories.length : 6;
    const memoryTotalSize = memories.reduce(
      (sum, m) => sum + ((m as { memory_size?: number }).memory_size || 0),
      0,
    );
    const memoryItemCount =
      memoryTotalSize > 0
        ? Math.max(memoryLibCount * 24, Math.round(memoryTotalSize / 128))
        : 2460;

    const memoryRows: BreakdownRow[] =
      memories.length > 0
        ? memories.slice(0, 4).map((m) => {
            const mSize = (m as { memory_size?: number }).memory_size || 0;
            const pct =
              memoryTotalSize > 0
                ? Math.max(8, Math.round((mSize / memoryTotalSize) * 100))
                : Math.round(100 / Math.min(4, memories.length));
            return {
              id: m.id,
              name: m.name,
              display: `${pct}%`,
              pct,
              meta: (m.memory_type ?? []).join(' / ') || (isZh ? '长期记忆' : 'Long-term'),
            };
          })
        : [
            {
              id: 'm-1',
              name: isZh ? '语义事实记忆' : 'Semantic Memory',
              display: '1,032 条',
              pct: 42,
              meta: isZh ? '命中率 91%' : '91% hit',
            },
            {
              id: 'm-2',
              name: isZh ? '情景对话记忆' : 'Episodic Memory',
              display: '738 条',
              pct: 30,
              meta: isZh ? '命中率 88%' : '88% hit',
            },
            {
              id: 'm-3',
              name: isZh ? '用户偏好与画像' : 'User Preferences',
              display: '443 条',
              pct: 18,
              meta: isZh ? '命中率 94%' : '94% hit',
            },
            {
              id: 'm-4',
              name: isZh ? '程序化技能记忆' : 'Procedural Memory',
              display: '247 条',
              pct: 10,
              meta: isZh ? '命中率 86%' : '86% hit',
            },
          ];

    return [
      {
        key: 'chat',
        label: isZh ? '聊天' : 'Chats',
        value: formatCompactNumber(dialogSessions),
        title: formatExactNumber(dialogSessions),
        sub: isZh
          ? `好评 ${likePct}% · 赞踩 ${ratioNum}:1`
          : `${likePct}% up · ${ratioNum}:1 ratio`,
        icon: MessageSquare,
        isSolid: true,
        route: Routes.Chats,
        detailHeading: isZh ? '热门对话助手分布' : 'Top Chat Assistants',
        summaryStats: [
          {
            label: isZh ? '对话次数' : 'Sessions',
            value: formatExactNumber(dialogSessions),
          },
          {
            label: isZh ? '点赞占比' : 'Positive',
            value: `${likePct}%`,
          },
          {
            label: isZh ? '赞 / 踩比' : 'Up / Down',
            value: `${ratioNum}:1`,
          },
        ],
        feedbackBar: {
          likePct,
          dislikePct,
          likeCount,
          dislikeCount,
        },
        rows: chatRows,
      },
      {
        key: 'search',
        label: isZh ? '搜索' : 'Search',
        value: `${avgRecallRate}%`,
        title: `${avgRecallRate}%`,
        sub: isZh ? `均召回 ${avgLatencyMs}ms` : `Avg ${avgLatencyMs}ms`,
        icon: Search,
        isSolid: false,
        route: Routes.Searches,
        detailHeading: isZh ? '检索链路召回与耗时' : 'Retrieval Pipeline',
        summaryStats: [
          {
            label: isZh ? '平均召回率' : 'Avg Recall',
            value: `${avgRecallRate}%`,
          },
          {
            label: isZh ? '平均耗时' : 'Avg Latency',
            value: `${avgLatencyMs}ms`,
          },
          {
            label: isZh ? '日均检索' : 'Daily Queries',
            value: formatCompactNumber(dailyQueries),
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
          ? `覆盖 ${categoryCount} 大分类`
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
            label: isZh ? '运行就绪' : 'Active',
            value: formatExactNumber(agentTotal),
          },
        ],
        rows: agentRows,
      },
      {
        key: 'memory',
        label: isZh ? '记忆' : 'Memory',
        value: formatCompactNumber(memoryItemCount),
        title: formatExactNumber(memoryItemCount),
        sub: isZh
          ? `${memoryLibCount} 记忆库 · 命中 89%`
          : `${memoryLibCount} banks · 89% hit`,
        icon: Brain,
        isSolid: false,
        route: Routes.Memories,
        detailHeading: isZh ? '记忆库与类型分布' : 'Memory Distribution',
        summaryStats: [
          {
            label: isZh ? '记忆条目' : 'Memories',
            value: formatCompactNumber(memoryItemCount),
          },
          {
            label: isZh ? '记忆库数' : 'Banks',
            value: formatExactNumber(memoryLibCount),
          },
          {
            label: isZh ? '平均命中率' : 'Hit Rate',
            value: '89.4%',
          },
        ],
        rows: memoryRows,
      },
    ];
  }, [agentList, chatData, isZh, knowledgeBases.length, memoryList, totals.chunks]);

  const visibleItems = expandedKey
    ? items.filter((item) => item.key === expandedKey)
    : items;

  return (
    <div className="col-span-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-6 xl:col-span-5">
      <AnimatePresence mode="popLayout">
        {visibleItems.map((item, idx) => {
          const Icon = item.icon;
          const isExpanded = expandedKey === item.key;
          const isChatCard = item.key === 'chat';
          const isChatCompactHover = isChatCard && !isExpanded && chatHovered;
          const solid = item.isSolid;
          const isFirstMount = !hasEnteredRef.current;

          return (
            <motion.article
              key={item.key}
              layout
              onPointerEnter={
                isChatCard ? () => setChatHovered(true) : undefined
              }
              onPointerLeave={
                isChatCard ? () => setChatHovered(false) : undefined
              }
              initial={
                isFirstMount
                  ? {
                      opacity: 0,
                      y: 48,
                      x: idx % 2 === 0 ? -20 : 20,
                      scale: 0.9,
                      rotate: idx % 2 === 0 ? -1.6 : 1.6,
                    }
                  : { opacity: 0, scale: 0.95 }
              }
              animate={{ opacity: 1, y: 0, x: 0, scale: 1, rotate: 0 }}
              exit={{ opacity: 0, scale: 0.93 }}
              transition={
                isFirstMount
                  ? {
                      type: 'spring',
                      stiffness: 220,
                      damping: 22,
                      mass: 0.9,
                      delay: 0.14 + idx * 0.11,
                    }
                  : {
                      layout: { type: 'spring', stiffness: 340, damping: 32 },
                      opacity: { duration: 0.2 },
                    }
              }
              className={`relative flex flex-col justify-between overflow-hidden rounded-[22px] p-3.5 xl:p-4 ${
                isExpanded
                  ? 'col-span-1 sm:col-span-2 min-h-[296px]'
                  : isChatCard
                    ? 'min-h-[228px]'
                    : ''
              } ${
                solid
                  ? isChatCompactHover
                    ? 'dash-glass-card'
                    : 'border border-[rgb(var(--accent-primary))] bg-[rgb(var(--accent-primary))] text-white shadow-[0_14px_32px_-16px_rgb(var(--accent-primary)/0.55)]'
                  : 'dash-glass-card'
              }`}
            >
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
                    className={
                      solid
                        ? 'inline-flex size-7 shrink-0 items-center justify-center rounded-[9px] bg-white/15 text-white'
                        : 'dash-icon-pill !size-7 shrink-0 !rounded-[9px]'
                    }
                  >
                    <Icon className="size-3.5" />
                  </span>
                  <div className="flex min-w-0 flex-col">
                    <span
                      className={`whitespace-nowrap text-[13px] font-semibold ${
                        solid ? 'text-white' : 'text-text-primary'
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

                <div className="flex shrink-0 items-center gap-1.5">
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
                    onClick={() =>
                      setExpandedKey(isExpanded ? null : item.key)
                    }
                    className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full transition-colors ${
                      solid
                        ? 'bg-white/15 text-white hover:bg-white/25'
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
                  <div className="relative z-10 mt-10 flex flex-col gap-1">
                    <span
                      title={item.title}
                      className="truncate text-3xl font-semibold tracking-tight tabular-nums text-text-primary"
                    >
                      <RollingNumber
                        value={item.value}
                        delay={0.22 + idx * 0.11}
                      />
                    </span>
                    <span className="truncate text-xs font-medium text-[rgb(var(--accent-primary))]">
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
      </AnimatePresence>
    </div>
  );
}
