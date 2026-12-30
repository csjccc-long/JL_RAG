import { AgentCategory } from '@/constants/agent';
import { IFlowTemplate } from '@/interfaces/database/agent';
import {
  ChatMascotAvatar,
  getMascotCharacterForSeed,
  getMascotPaletteHex,
} from '@/pages/next-chats/chat/components/chat-mascot-avatar';
import { ArrowRight, BrainCircuit, GitBranch, Route, Sparkles } from 'lucide-react';
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  TemplateYarnWeave,
  type YarnWindPointerState,
} from './template-yarn-weave';

interface IProps {
  data: IFlowTemplate;
  index?: number;
  isCreate?: boolean;
  showModal(record: IFlowTemplate): void;
}

const CATEGORY_LABEL_ZH: Record<string, string> = {
  recommended: '精选推荐',
  agent: '智能体',
  'customer support': '客户支持',
  marketing: '营销增长',
  'consumer app': '消费者应用',
  'ingestion pipeline': '数据管道',
  other: '其他',
};

function resolveTemplateLang(rawLang?: string): 'zh' | 'de' | 'en' {
  const lower = (rawLang || 'en').toLowerCase();
  if (lower.startsWith('zh')) return 'zh';
  if (lower.startsWith('de')) return 'de';
  return 'en';
}

export function TemplateCard({ data, index = 0, showModal }: IProps) {
  const { t, i18n } = useTranslation();
  const [hovered, setHovered] = useState(false);
  const avatarJellyRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<YarnWindPointerState>({
    inside: false,
    x: 0,
    y: 0,
    dx: 0,
    dy: 0,
    seq: 0,
    pokeSeq: 0,
  });
  const lang = resolveTemplateLang(i18n.language);
  const isZh = lang === 'zh';

  const handleClick = useCallback(() => {
    showModal(data);
  }, [data, showModal]);

  const handlePointerEnter = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      // 进入卡片边缘时给一缕柔和朝向卡内的迎风首势，让初织云朵自带鲜活弹性
      const inwardDx = (rect.width * 0.5 - x) * 0.04;
      const inwardDy = (rect.height * 0.5 - y) * 0.04;
      pointerRef.current.inside = true;
      pointerRef.current.x = x;
      pointerRef.current.y = y;
      pointerRef.current.dx = inwardDx;
      pointerRef.current.dy = inwardDy;
      pointerRef.current.seq += 1;
      setHovered(true);
    },
    [],
  );

  const handlePointerLeave = useCallback(() => {
    pointerRef.current.inside = false;
    pointerRef.current.dx = 0;
    pointerRef.current.dy = 0;
    setHovered(false);
  }, []);

  const titleText =
    data?.title?.[lang] || data?.title?.zh || data?.title?.en || '';
  const descText =
    data?.description?.[lang] ||
    data?.description?.zh ||
    data?.description?.en ||
    '';

  const mascotSeed = data.id || titleText || 'ops';
  const [accentPrimary, accentSoft, accentLight] = useMemo(() => {
    const kind = getMascotCharacterForSeed(mascotSeed);
    return getMascotPaletteHex(kind);
  }, [mascotSeed]);

  const isPipeline =
    data.canvas_category === AgentCategory.DataflowCanvas ||
    data.canvas_type?.toLowerCase() === 'ingestion pipeline';

  const isRecommended = useMemo(() => {
    if (data.canvas_type?.toLowerCase() === 'recommended') return true;
    return (
      Array.isArray(data.canvas_types) &&
      data.canvas_types.some((c) => c?.toLowerCase() === 'recommended')
    );
  }, [data.canvas_type, data.canvas_types]);

  const nodeCount = useMemo(() => {
    const comps = data?.dsl?.components;
    return comps && typeof comps === 'object' ? Object.keys(comps).length : 0;
  }, [data?.dsl?.components]);

  const primaryTagLabel = useMemo(() => {
    const rawTypes =
      Array.isArray(data.canvas_types) && data.canvas_types.length > 0
        ? data.canvas_types
        : data.canvas_type
          ? [data.canvas_type]
          : [];
    // Prefer a specific domain tag over generic "Recommended"
    const chosen =
      rawTypes.find((c) => c && c.toLowerCase() !== 'recommended') ||
      rawTypes[0] ||
      '';
    if (!chosen) return '';
    return isZh
      ? CATEGORY_LABEL_ZH[chosen.toLowerCase()] || chosen
      : chosen;
  }, [data.canvas_type, data.canvas_types, isZh]);

  const cardStyle = useMemo(
    () =>
      ({
        '--card-accent': accentPrimary,
        '--card-accent-soft': accentSoft,
        '--atpl-delay': `${Math.min(index, 11) * 32}ms`,
      }) as CSSProperties,
    [accentPrimary, accentSoft, index],
  );

  return (
    <article
      role="button"
      tabIndex={0}
      data-testid="agent-template-card"
      style={cardStyle}
      onClick={handleClick}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleClick();
        }
      }}
      className="atpl-card group"
    >
      {/* 同源色空气微光晕 & 顶部玻璃折射光带 */}
      <div className="atpl-card__ambient" aria-hidden="true" />
      {/* Hover 专属：从左上角扩散的爆蓬雪尼尔毛线编织 + 鼠标风压云朵挤压与果冻回弹 */}
      <TemplateYarnWeave
        active={hovered}
        seed={mascotSeed}
        primaryHex={accentPrimary}
        softHex={accentSoft}
        lightHex={accentLight || accentSoft}
        pointerRef={pointerRef}
        avatarJellyRef={avatarJellyRef}
      />
      <div className="atpl-card__top-beam" aria-hidden="true" />

      <div className="relative z-10 flex flex-1 flex-col p-5">
        {/* 顶栏：3D 毛绒立体头像底托 + 流程类型/精选微徽章 */}
        <div className="flex items-start justify-between gap-3">
          <div className="atpl-card__avatar-pedestal">
            <div ref={avatarJellyRef} className="atpl-card__avatar-jelly">
              <ChatMascotAvatar
                variant="fluffy"
                seed={mascotSeed}
                size={46}
                animateEyes={false}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
            {isRecommended && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:border-amber-400/25 dark:bg-amber-400/12 dark:text-amber-300">
                <Sparkles className="size-3" />
                <span>{isZh ? '精选' : 'Featured'}</span>
              </span>
            )}
            <span
              className={
                isPipeline
                  ? 'inline-flex items-center gap-1 rounded-full border border-indigo-500/25 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] font-medium text-indigo-600 dark:border-indigo-400/25 dark:bg-indigo-400/12 dark:text-indigo-300'
                  : 'inline-flex items-center gap-1 rounded-full border border-[rgb(var(--accent-primary)/0.25)] bg-[rgb(var(--accent-primary)/0.1)] px-2.5 py-0.5 text-[11px] font-medium text-[rgb(var(--accent-primary))]'
              }
            >
              {isPipeline ? (
                <Route className="size-3" />
              ) : (
                <BrainCircuit className="size-3" />
              )}
              <span>
                {isPipeline
                  ? isZh
                    ? '数据管道'
                    : 'Pipeline'
                  : isZh
                    ? '智能体'
                    : 'Agent'}
              </span>
            </span>
          </div>
        </div>

        {/* 中段：标题与三行整齐描述 */}
        <div className="mt-4 flex flex-1 flex-col">
          <h3
            title={titleText}
            lang={lang}
            className="line-clamp-2 text-[16px] font-semibold leading-snug tracking-tight text-text-primary transition-colors group-hover:text-[rgb(var(--accent-primary))]"
          >
            {titleText}
          </h3>
          <p
            title={descText}
            lang={lang}
            className="mt-2 line-clamp-3 text-[13px] leading-[1.65] text-text-secondary"
          >
            {descText}
          </p>
        </div>

        {/* 底栏：真实节点数 + 分类标签 + 丝滑变亮行动按钮（无粗暴黑罩） */}
        <div className="mt-5 flex items-center justify-between gap-2 border-t border-border-default/55 pt-3.5">
          <div className="flex min-w-0 items-center gap-2 text-[11.5px] text-text-secondary">
            {nodeCount > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1 font-medium tabular-nums">
                <GitBranch className="size-3.5 text-text-secondary/75" />
                <span>
                  {isZh ? `${nodeCount} 个节点` : `${nodeCount} nodes`}
                </span>
              </span>
            )}
            {nodeCount > 0 && primaryTagLabel && (
              <span className="text-border-default" aria-hidden>
                ·
              </span>
            )}
            {primaryTagLabel && (
              <span className="truncate text-text-secondary/85">
                {primaryTagLabel}
              </span>
            )}
          </div>

          <span className="atpl-card__cta">
            <span>{t('flow.useTemplate', isZh ? '使用模板' : 'Use')}</span>
            <ArrowRight className="atpl-card__cta-arrow size-3.5" />
          </span>
        </div>
      </div>
    </article>
  );
}
