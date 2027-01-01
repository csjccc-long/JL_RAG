import { memo, useId, useMemo } from 'react';

import { cn } from '@/lib/utils';
import './search-poker-avatar.css';

export type PokerSuitKind = 'spade' | 'heart' | 'diamond' | 'club';

type PokerPalette = {
  id: string;
  /** 左/迎光亮面渐变起止 */
  lightTop: string;
  lightBottom: string;
  /** 右/背阴深切面渐变起止 */
  darkTop: string;
  darkBottom: string;
  /** 中心星芒与金边镶嵌高光色 */
  accent: string;
  /** 底部灵光盘色 */
  glow: string;
  /** 徽章内衬微边框色 */
  rim: string;
};

const SUIT_KINDS: PokerSuitKind[] = ['spade', 'heart', 'diamond', 'club'];

const SUIT_LABELS_ZH: Record<PokerSuitKind, string> = {
  spade: '黑桃',
  heart: '红桃',
  diamond: '方块',
  club: '梅花',
};

/** 面向深色花色（黑桃/梅花）的高定玉石与黑曜石色盘 */
const DARK_SUIT_PALETTES: PokerPalette[] = [
  {
    id: 'aurora-obsidian',
    lightTop: '#5ef2e6',
    lightBottom: '#00a8a0',
    darkTop: '#0b4f58',
    darkBottom: '#071f26',
    accent: '#fef08a',
    glow: 'rgba(0, 190, 180, 0.36)',
    rim: 'rgba(153, 246, 228, 0.65)',
  },
  {
    id: 'royal-sapphire',
    lightTop: '#7dd3fc',
    lightBottom: '#2563eb',
    darkTop: '#1e3a8a',
    darkBottom: '#0f172a',
    accent: '#fde68a',
    glow: 'rgba(37, 99, 235, 0.36)',
    rim: 'rgba(186, 230, 253, 0.65)',
  },
  {
    id: 'amethyst-velvet',
    lightTop: '#d8b4fe',
    lightBottom: '#7c3aed',
    darkTop: '#4c1d95',
    darkBottom: '#1e1038',
    accent: '#99f6e4',
    glow: 'rgba(124, 58, 237, 0.34)',
    rim: 'rgba(233, 213, 255, 0.65)',
  },
  {
    id: 'emerald-onyx',
    lightTop: '#6ee7b7',
    lightBottom: '#059669',
    darkTop: '#065f46',
    darkBottom: '#022c22',
    accent: '#fde047',
    glow: 'rgba(5, 150, 105, 0.34)',
    rim: 'rgba(167, 243, 208, 0.65)',
  },
];

/** 面向红色花色（红桃/方块）的高定宝石与鎏金色盘 */
const RED_SUIT_PALETTES: PokerPalette[] = [
  {
    id: 'crimson-ruby',
    lightTop: '#fda4af',
    lightBottom: '#e11d48',
    darkTop: '#9f1239',
    darkBottom: '#4c0519',
    accent: '#fef08a',
    glow: 'rgba(225, 29, 72, 0.36)',
    rim: 'rgba(254, 205, 211, 0.7)',
  },
  {
    id: 'imperial-amber',
    lightTop: '#fde68a',
    lightBottom: '#f59e0b',
    darkTop: '#b45309',
    darkBottom: '#451a03',
    accent: '#ffffff',
    glow: 'rgba(245, 158, 11, 0.38)',
    rim: 'rgba(254, 243, 199, 0.75)',
  },
  {
    id: 'vermilion-coral',
    lightTop: '#fdba74',
    lightBottom: '#ea580c',
    darkTop: '#9a3412',
    darkBottom: '#431407',
    accent: '#fef9c3',
    glow: 'rgba(234, 88, 12, 0.34)',
    rim: 'rgba(254, 215, 170, 0.7)',
  },
  {
    id: 'magenta-garnet',
    lightTop: '#f5a3e6',
    lightBottom: '#c026d3',
    darkTop: '#86198f',
    darkBottom: '#3b0764',
    accent: '#fef08a',
    glow: 'rgba(192, 38, 211, 0.34)',
    rim: 'rgba(245, 208, 254, 0.7)',
  },
];

/** FNV-1a + Murmur 混合确定性散列：不同搜索实例均匀分配到不同扑克花色与色盘 */
function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

export function pickSearchPokerVariant(seed: string): {
  suit: PokerSuitKind;
  palette: PokerPalette;
} {
  const normalized = seed.trim() || 'search-default';
  const h1 = hashSeed(normalized);
  const h2 = hashSeed(`poker-palette::${normalized}`);
  const suit = SUIT_KINDS[h1 % SUIT_KINDS.length];
  const pool =
    suit === 'heart' || suit === 'diamond'
      ? RED_SUIT_PALETTES
      : DARK_SUIT_PALETTES;
  const palette = pool[h2 % pool.length];
  return { suit, palette };
}

type SearchPokerAvatarProps = {
  /** 搜索实例唯一标识（id / name），用于稳定随机分配专属扑克花色与宝石配色 */
  seed?: string;
  /** 搜索实例名称，用于无障碍与提示 */
  name?: string;
  /** 额外容器样式 */
  className?: string;
};

/**
 * 搜索实例左上角专属「高定几何折面扑克牌花色」头像：
 * - 4 大经典扑克花色（黑桃/红桃/方块/梅花）× 8 套宝石珐琅金属色盘 = 16 种高定组合；
 * - 双面立体受光切面 + 金属高光脊线 + 中心四芒星徽记 + 悬浮柔和光晕，与搜索全息卡片浑然一体。
 */
export const SearchPokerAvatar = memo(function SearchPokerAvatar({
  seed,
  name,
  className,
}: SearchPokerAvatarProps) {
  const uid = useId().replace(/:/g, '');
  const { suit, palette } = useMemo(
    () => pickSearchPokerVariant(seed || name || 'search'),
    [seed, name],
  );

  const gradLight = `spa-l-${uid}`;
  const gradDark = `spa-d-${uid}`;
  const gradEdge = `spa-e-${uid}`;
  const suitLabel = SUIT_LABELS_ZH[suit];

  return (
    <div
      className={cn('sp-poker-avatar', className)}
      data-testid="search-poker-avatar"
      data-poker-suit={suit}
      data-poker-palette={palette.id}
      title={name ? `${name} · ${suitLabel}` : suitLabel}
      aria-label={name ? `${name} ${suitLabel}` : suitLabel}
    >
      <span
        className="sp-poker-avatar__aura"
        style={{ background: palette.glow }}
        aria-hidden="true"
      />

      <svg
        className="sp-poker-avatar__svg"
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient
            id={gradLight}
            x1="14"
            y1="8"
            x2="44"
            y2="56"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor={palette.lightTop} />
            <stop offset="100%" stopColor={palette.lightBottom} />
          </linearGradient>
          <linearGradient
            id={gradDark}
            x1="32"
            y1="10"
            x2="54"
            y2="58"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor={palette.darkTop} />
            <stop offset="100%" stopColor={palette.darkBottom} />
          </linearGradient>
          <linearGradient
            id={gradEdge}
            x1="12"
            y1="6"
            x2="52"
            y2="58"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.9" />
            <stop offset="50%" stopColor={palette.rim} stopOpacity="0.55" />
            <stop offset="100%" stopColor={palette.accent} stopOpacity="0.85" />
          </linearGradient>
        </defs>

        {/* 底部精细椭圆投影，增强雕塑悬浮感 */}
        <ellipse
          cx="32"
          cy="58.5"
          rx="14"
          ry="2.6"
          fill={palette.darkBottom}
          opacity="0.22"
        />

        {/* 背景极细斜向菱格装饰线，点出精致扑克牌雕版质感 */}
        <path
          d="M32 4 L60 32 L32 60 L4 32 Z"
          stroke={palette.rim}
          strokeWidth="0.9"
          strokeDasharray="2 3"
          opacity="0.38"
        />

        {suit === 'spade' && (
          <g>
            {/* 左迎光切面 */}
            <path
              d="M32 7 C25 17 11 26.5 11 36.5 C11 43.2 16.2 47.2 22 47.2 C26.2 47.2 29.4 45 31.2 42.2 L32 42.2 L32 7 Z"
              fill={`url(#${gradLight})`}
            />
            {/* 右背阴切面 */}
            <path
              d="M32 7 C39 17 53 26.5 53 36.5 C53 43.2 47.8 47.2 42 47.2 C37.8 47.2 34.6 45 32.8 42.2 L32 42.2 L32 7 Z"
              fill={`url(#${gradDark})`}
            />
            {/* 底座柄部（双切面） */}
            <path
              d="M32 40.5 L27.5 51.5 C26.5 53.8 24.4 55 22.5 55.5 L32 55.5 Z"
              fill={`url(#${gradLight})`}
            />
            <path
              d="M32 40.5 L36.5 51.5 C37.5 53.8 39.6 55 41.5 55.5 L32 55.5 Z"
              fill={`url(#${gradDark})`}
            />
            {/* 轮廓高光描边 */}
            <path
              d="M32 7 C25 17 11 26.5 11 36.5 C11 43.2 16.2 47.2 22 47.2 C26 47.2 29 45.2 30.8 42.6 L27.5 51.5 C26.5 53.8 24.4 55 22.5 55.5 L41.5 55.5 C39.6 55 37.5 53.8 36.5 51.5 L33.2 42.6 C35 45.2 38 47.2 42 47.2 C47.8 47.2 53 43.2 53 36.5 C53 26.5 39 17 32 7 Z"
              stroke={`url(#${gradEdge})`}
              strokeWidth="1.25"
              strokeLinejoin="round"
            />
            {/* 中轴脊线与星芒徽记 */}
            <path
              d="M32 10.5 L32 42"
              stroke="#ffffff"
              strokeWidth="1"
              strokeOpacity="0.45"
            />
            <path
              d="M32 24 L34.6 30.5 L40 33 L34.6 35.5 L32 41 L29.4 35.5 L24 33 L29.4 30.5 Z"
              fill={palette.accent}
              opacity="0.92"
            />
          </g>
        )}

        {suit === 'heart' && (
          <g>
            {/* 左迎光瓣 */}
            <path
              d="M32 54.5 C24.5 48.2 10 37.8 10 24.8 C10 16.5 16.2 11 23 11 C27.5 11 30.5 13.4 32 16.8 L32 54.5 Z"
              fill={`url(#${gradLight})`}
            />
            {/* 右背阴瓣 */}
            <path
              d="M32 54.5 C39.5 48.2 54 37.8 54 24.8 C54 16.5 47.8 11 41 11 C36.5 11 33.5 13.4 32 16.8 L32 54.5 Z"
              fill={`url(#${gradDark})`}
            />
            {/* 宝石切面反光弧 */}
            <path
              d="M15.5 23.5 C15.8 18.8 19.2 15.8 23.5 15.8"
              stroke="#ffffff"
              strokeWidth="2.1"
              strokeLinecap="round"
              opacity="0.58"
            />
            {/* 轮廓高光描边 */}
            <path
              d="M32 54.5 C24.5 48.2 10 37.8 10 24.8 C10 16.5 16.2 11 23 11 C27.5 11 30.5 13.4 32 16.8 C33.5 13.4 36.5 11 41 11 C47.8 11 54 16.5 54 24.8 C54 37.8 39.5 48.2 32 54.5 Z"
              stroke={`url(#${gradEdge})`}
              strokeWidth="1.25"
              strokeLinejoin="round"
            />
            {/* 中轴折线 + 中心菱钻点缀 */}
            <path
              d="M32 18 L32 51.5"
              stroke="#ffffff"
              strokeWidth="0.95"
              strokeOpacity="0.4"
            />
            <path
              d="M32 24.5 L36.8 31.5 L32 38.5 L27.2 31.5 Z"
              fill={palette.accent}
              opacity="0.92"
            />
          </g>
        )}

        {suit === 'diamond' && (
          <g>
            {/* 四折面宝石钻石切割 */}
            <path d="M32 7 L12 32 L32 32 Z" fill={`url(#${gradLight})`} />
            <path
              d="M32 7 L52 32 L32 32 Z"
              fill={`url(#${gradLight})`}
              opacity="0.82"
            />
            <path
              d="M12 32 L32 57 L32 32 Z"
              fill={`url(#${gradDark})`}
              opacity="0.86"
            />
            <path d="M52 32 L32 57 L32 32 Z" fill={`url(#${gradDark})`} />
            {/* 内部镶嵌菱环 */}
            <path
              d="M32 15.5 L44.5 32 L32 48.5 L19.5 32 Z"
              stroke="#ffffff"
              strokeWidth="1"
              strokeOpacity="0.48"
            />
            {/* 外轮廓金属包边 */}
            <path
              d="M32 7 L52 32 L32 57 L12 32 Z"
              stroke={`url(#${gradEdge})`}
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
            {/* 中心四芒星芒 */}
            <path
              d="M32 23 L34.6 29.4 L41 32 L34.6 34.6 L32 41 L29.4 34.6 L23 32 L29.4 29.4 Z"
              fill={palette.accent}
              opacity="0.95"
            />
          </g>
        )}

        {suit === 'club' && (
          <g>
            {/* 顶叶 */}
            <circle cx="32" cy="19.5" r="10.2" fill={`url(#${gradLight})`} />
            <path
              d="M32 9.3 A10.2 10.2 0 0 1 32 29.7 Z"
              fill={`url(#${gradDark})`}
              opacity="0.52"
            />
            {/* 左叶（迎光） */}
            <circle cx="20.2" cy="34.5" r="9.8" fill={`url(#${gradLight})`} />
            {/* 右叶（背阴） */}
            <circle cx="43.8" cy="34.5" r="9.8" fill={`url(#${gradDark})`} />
            {/* 中心衔接 */}
            <circle cx="32" cy="32.5" r="7.2" fill={`url(#${gradLight})`} />
            {/* 底座柄部 */}
            <path
              d="M32 37.5 L27.6 51.5 C26.6 53.8 24.5 55 22.6 55.5 L32 55.5 Z"
              fill={`url(#${gradLight})`}
            />
            <path
              d="M32 37.5 L36.4 51.5 C37.4 53.8 39.5 55 41.4 55.5 L32 55.5 Z"
              fill={`url(#${gradDark})`}
            />
            {/* 三叶金属高光环 */}
            <circle
              cx="32"
              cy="19.5"
              r="10.2"
              stroke={`url(#${gradEdge})`}
              strokeWidth="1.15"
            />
            <circle
              cx="20.2"
              cy="34.5"
              r="9.8"
              stroke={`url(#${gradEdge})`}
              strokeWidth="1.15"
            />
            <circle
              cx="43.8"
              cy="34.5"
              r="9.8"
              stroke={`url(#${gradEdge})`}
              strokeWidth="1.15"
            />
            {/* 中心金色宝石圆心 */}
            <circle cx="32" cy="32" r="4.2" fill={palette.accent} opacity="0.94" />
            <circle
              cx="32"
              cy="32"
              r="2"
              fill={palette.darkBottom}
              opacity="0.45"
            />
          </g>
        )}
      </svg>
    </div>
  );
});
