import { memo, useId, useMemo } from 'react';

import { cn } from '@/lib/utils';
import './dataset-chess-avatar.css';

export type ChessPieceKind =
  | 'king'
  | 'queen'
  | 'knight'
  | 'bishop'
  | 'rook'
  | 'pawn';

type ChessPalette = {
  id: string;
  /** 迎光亮面渐变起止 */
  lightTop: string;
  lightBottom: string;
  /** 背阴深切面渐变起止 */
  darkTop: string;
  darkBottom: string;
  /** 颈环/冠顶金属点缀色 */
  accent: string;
  /** 底部悬浮微光盘色 */
  glow: string;
};

const PIECE_KINDS: ChessPieceKind[] = [
  'king',
  'queen',
  'knight',
  'bishop',
  'rook',
  'pawn',
];

const PIECE_LABELS_ZH: Record<ChessPieceKind, string> = {
  king: '国王',
  queen: '皇后',
  knight: '骑士',
  bishop: '主教',
  rook: '城堡',
  pawn: '先锋',
};

/** 6 套与极光青工作台和谐呼应的高定玉石/金属雕塑色盘 */
const CHESS_PALETTES: ChessPalette[] = [
  {
    id: 'aurora-teal',
    lightTop: '#5ef2e6',
    lightBottom: '#00beb4',
    darkTop: '#008c85',
    darkBottom: '#064e52',
    accent: '#fef08a',
    glow: 'rgba(0, 190, 180, 0.34)',
  },
  {
    id: 'royal-cobalt',
    lightTop: '#7dd3fc',
    lightBottom: '#2563eb',
    darkTop: '#1d4ed8',
    darkBottom: '#172554',
    accent: '#fde68a',
    glow: 'rgba(37, 99, 235, 0.32)',
  },
  {
    id: 'imperial-gold',
    lightTop: '#fef08a',
    lightBottom: '#eab308',
    darkTop: '#b45309',
    darkBottom: '#451a03',
    accent: '#ffffff',
    glow: 'rgba(234, 179, 8, 0.34)',
  },
  {
    id: 'amethyst-prism',
    lightTop: '#d8b4fe',
    lightBottom: '#7c3aed',
    darkTop: '#5b21b6',
    darkBottom: '#2e1065',
    accent: '#99f6e4',
    glow: 'rgba(124, 58, 237, 0.32)',
  },
  {
    id: 'jade-emerald',
    lightTop: '#6ee7b7',
    lightBottom: '#059669',
    darkTop: '#047857',
    darkBottom: '#022c22',
    accent: '#fde047',
    glow: 'rgba(5, 150, 105, 0.32)',
  },
  {
    id: 'obsidian-rose',
    lightTop: '#fda4af',
    lightBottom: '#e11d48',
    darkTop: '#9f1239',
    darkBottom: '#3b071c',
    accent: '#fef08a',
    glow: 'rgba(225, 29, 72, 0.3)',
  },
];

/** FNV-1a + Murmur 混合确定性散列：保证不同知识库实例均匀随机映射到不同棋子与配色 */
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

export function pickDatasetChessVariant(seed: string): {
  kind: ChessPieceKind;
  palette: ChessPalette;
} {
  const normalized = seed.trim() || 'dataset-default';
  const h1 = hashSeed(normalized);
  const h2 = hashSeed(`palette::${normalized}`);
  const kindIdx = h1 % PIECE_KINDS.length;
  const paletteIdx = (kindIdx + (h2 % 3) * 2) % CHESS_PALETTES.length;
  const kind = PIECE_KINDS[kindIdx];
  const palette = CHESS_PALETTES[paletteIdx];
  return { kind, palette };
}

type DatasetChessAvatarProps = {
  /** 知识库唯一标识（id / name），用于为每个实例稳定随机分配专属国际象棋形态与配色 */
  seed?: string;
  /** 知识库名称，用于无障碍提示 */
  name?: string;
  /** 额外容器样式 */
  className?: string;
};

/**
 * 知识库实例左上角专属「高定几何雕塑国际象棋」头像：
 * - 6 款现代折面雕塑风国际象棋轮廓（国王/皇后/骑士/主教/城堡/先锋）× 6 套玉石金属色盘 = 36 种随机组合；
 * - 无方框束缚，棋子本身即为精致雕塑轮廓，内置双面受光切面、金属腰环高光与底部悬浮光晕。
 */
export const DatasetChessAvatar = memo(function DatasetChessAvatar({
  seed,
  name,
  className,
}: DatasetChessAvatarProps) {
  const uid = useId().replace(/:/g, '');
  const { kind, palette } = useMemo(
    () => pickDatasetChessVariant(seed || name || 'dataset'),
    [seed, name],
  );

  const gradLight = `dca-l-${uid}`;
  const gradDark = `dca-d-${uid}`;
  const gradRim = `dca-r-${uid}`;
  const gradGlow = `dca-g-${uid}`;
  const pieceLabel = PIECE_LABELS_ZH[kind];

  return (
    <div
      className={cn('ds-chess-avatar', className)}
      data-testid="dataset-chess-avatar"
      data-chess-kind={kind}
      data-chess-palette={palette.id}
      title={name ? `${name} · ${pieceLabel}` : pieceLabel}
      aria-label={name ? `${name} ${pieceLabel}` : pieceLabel}
    >
      {/* 底部柔和光影盘 */}
      <span
        className="ds-chess-avatar__aura"
        style={{ background: palette.glow }}
        aria-hidden="true"
      />

      <svg
        viewBox="0 0 64 64"
        fill="none"
        className="ds-chess-avatar__svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradLight} x1="18%" y1="6%" x2="62%" y2="96%">
            <stop offset="0%" stopColor={palette.lightTop} />
            <stop offset="100%" stopColor={palette.lightBottom} />
          </linearGradient>
          <linearGradient id={gradDark} x1="35%" y1="8%" x2="88%" y2="96%">
            <stop offset="0%" stopColor={palette.darkTop} />
            <stop offset="100%" stopColor={palette.darkBottom} />
          </linearGradient>
          <linearGradient id={gradRim} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
            <stop offset="50%" stopColor={palette.accent} stopOpacity="0.96" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.4" />
          </linearGradient>
          <radialGradient id={gradGlow} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={palette.lightTop} stopOpacity="0.55" />
            <stop offset="100%" stopColor={palette.lightBottom} stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* 雕塑底面椭圆落影 */}
        <ellipse cx="32" cy="58.5" rx="18" ry="3.2" fill={`url(#${gradGlow})`} />
        <ellipse cx="32" cy="58.5" rx="13.5" ry="2.1" fill="rgba(10, 22, 28, 0.24)" />

        {kind === 'king' && (
          <g className="ds-chess-avatar__piece">
            {/* 十字皇冠徽章 */}
            <path
              d="M30 4.5 H34 V9 H38.5 V12.5 H34 V16.5 H30 V12.5 H25.5 V9 H30 Z"
              fill={palette.accent}
              stroke="rgba(255,255,255,0.65)"
              strokeWidth="0.7"
            />
            {/* 皇冠主体：左亮面 + 右深切面 */}
            <path
              d="M17.5 18.5 L23.5 15.5 L32 18.5 L32 28.5 H20.5 Z"
              fill={`url(#${gradLight})`}
            />
            <path
              d="M46.5 18.5 L40.5 15.5 L32 18.5 L32 28.5 H43.5 Z"
              fill={`url(#${gradDark})`}
            />
            {/* 修长折面塔身 */}
            <path
              d="M23 31.5 L32 31.5 L32 48.5 L18 48.5 C20.8 43 22 37.5 23 31.5 Z"
              fill={`url(#${gradLight})`}
            />
            <path
              d="M41 31.5 L32 31.5 L32 48.5 L46 48.5 C43.2 43 42 37.5 41 31.5 Z"
              fill={`url(#${gradDark})`}
            />
            {/* 皇冠鎏金颈环 */}
            <rect x="19" y="27.8" width="26" height="3.8" rx="1.9" fill={`url(#${gradRim})`} />
            {/* 阶梯雕塑底座 */}
            <path d="M15.5 48.5 H32 V55.5 H13.5 Z" fill={`url(#${gradLight})`} />
            <path d="M48.5 48.5 H32 V55.5 H50.5 Z" fill={`url(#${gradDark})`} />
            <rect x="13" y="54.2" width="38" height="2.8" rx="1.4" fill={`url(#${gradRim})`} />
            {/* 中轴高光棱线 */}
            <path d="M32 18.5 V54" stroke="rgba(255,255,255,0.42)" strokeWidth="1" />
          </g>
        )}

        {kind === 'queen' && (
          <g className="ds-chess-avatar__piece">
            {/* 五尖星冠顶珠 */}
            <circle cx="14.5" cy="14.5" r="2.2" fill={palette.accent} />
            <circle cx="22.8" cy="10.2" r="2.3" fill={palette.accent} />
            <circle cx="32" cy="7.5" r="2.8" fill={palette.accent} />
            <circle cx="41.2" cy="10.2" r="2.3" fill={palette.accent} />
            <circle cx="49.5" cy="14.5" r="2.2" fill={palette.accent} />
            {/* 展开冠身：左亮右深 */}
            <path
              d="M15.5 16.8 L22.5 23 L23.5 12.6 L29.2 21.5 L32 10.6 V29 H20.2 Z"
              fill={`url(#${gradLight})`}
            />
            <path
              d="M48.5 16.8 L41.5 23 L40.5 12.6 L34.8 21.5 L32 10.6 V29 H43.8 Z"
              fill={`url(#${gradDark})`}
            />
            {/* 柔美收腰切面身 */}
            <path
              d="M23.2 31.8 H32 V49 H18.4 C21.8 44 22.8 38.2 23.2 31.8 Z"
              fill={`url(#${gradLight})`}
            />
            <path
              d="M40.8 31.8 H32 V49 H45.6 C42.2 44 41.2 38.2 40.8 31.8 Z"
              fill={`url(#${gradDark})`}
            />
            <rect x="19" y="28.2" width="26" height="3.6" rx="1.8" fill={`url(#${gradRim})`} />
            {/* 底座 */}
            <path d="M15.5 48.8 H32 V55.5 H13.5 Z" fill={`url(#${gradLight})`} />
            <path d="M48.5 48.8 H32 V55.5 H50.5 Z" fill={`url(#${gradDark})`} />
            <rect x="13" y="54.2" width="38" height="2.8" rx="1.4" fill={`url(#${gradRim})`} />
            <path d="M32 11 V54" stroke="rgba(255,255,255,0.38)" strokeWidth="0.95" />
          </g>
        )}

        {kind === 'knight' && (
          <g className="ds-chess-avatar__piece">
            {/* 折纸雕塑骏马：迎光亮面（额头、吻部、胸前弧线） */}
            <path
              d="M33 7.5 L26.5 13 L15.5 23.5 L18.5 29.2 L26.5 26.8 L28.5 31.2 C23.5 35.8 19.5 42.5 18.2 49 H33.5 L34.5 20.5 Z"
              fill={`url(#${gradLight})`}
            />
            {/* 折纸雕塑骏马：背阴鬃毛与颈背几何折面 */}
            <path
              d="M33 7.5 L40.5 11.5 L46.8 21.5 L45.5 33.5 L47.2 49 H33.5 L34.5 20.5 Z"
              fill={`url(#${gradDark})`}
            />
            {/* 鬃毛阶梯几何棱片 */}
            <path
              d="M37 9.8 L44.5 14 L42.2 19.2 L47.8 23.8 L44.6 29.8 L48 35.5 L44.8 41.5"
              stroke={palette.accent}
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.88"
            />
            {/* 锐利马耳 + 星点眼眸 */}
            <path d="M29.5 11.8 L31.2 5.2 L35.5 10.5 Z" fill={`url(#${gradLight})`} />
            <circle cx="26.2" cy="18.6" r="1.8" fill={palette.accent} />
            <path d="M26.5 26.8 L34.5 20.5" stroke="rgba(255,255,255,0.45)" strokeWidth="1" />
            {/* 稳健雕塑底座 */}
            <path d="M15.5 48.8 H33.5 V55.5 H13.5 Z" fill={`url(#${gradLight})`} />
            <path d="M49 48.8 H33.5 V55.5 H50.8 Z" fill={`url(#${gradDark})`} />
            <rect x="13" y="54.2" width="38" height="2.8" rx="1.4" fill={`url(#${gradRim})`} />
          </g>
        )}

        {kind === 'bishop' && (
          <g className="ds-chess-avatar__piece">
            {/* 顶珠 */}
            <circle cx="32" cy="8.5" r="3.4" fill={palette.accent} />
            {/* 流线水滴冠冕：左亮右深 */}
            <path
              d="M32 12 C23.5 15.5 20 22.8 21.8 30.2 H32 Z"
              fill={`url(#${gradLight})`}
            />
            <path
              d="M32 12 C40.5 15.5 44 22.8 42.2 30.2 H32 Z"
              fill={`url(#${gradDark})`}
            />
            {/* 标志性 45° 斜切镂空光缝 */}
            <path
              d="M27.5 19 L36.8 25.5"
              stroke={palette.accent}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            {/* 纤细修长柱身 */}
            <path
              d="M24 33 H32 V48.8 H18.8 C22.2 44.2 23.4 39 24 33 Z"
              fill={`url(#${gradLight})`}
            />
            <path
              d="M40 33 H32 V48.8 H45.2 C41.8 44.2 40.6 39 40 33 Z"
              fill={`url(#${gradDark})`}
            />
            <rect x="19.5" y="29.6" width="25" height="3.6" rx="1.8" fill={`url(#${gradRim})`} />
            {/* 底座 */}
            <path d="M15.8 48.8 H32 V55.5 H13.8 Z" fill={`url(#${gradLight})`} />
            <path d="M48.2 48.8 H32 V55.5 H50.2 Z" fill={`url(#${gradDark})`} />
            <rect x="13" y="54.2" width="38" height="2.8" rx="1.4" fill={`url(#${gradRim})`} />
            <path d="M32 12.5 V54" stroke="rgba(255,255,255,0.36)" strokeWidth="0.95" />
          </g>
        )}

        {kind === 'rook' && (
          <g className="ds-chess-avatar__piece">
            {/* 建筑感三齿垛口城头 */}
            <path
              d="M17 11 H23.5 V16.5 H28.5 V11 H32 V25 H19.5 L17 21.5 Z"
              fill={`url(#${gradLight})`}
            />
            <path
              d="M47 11 H40.5 V16.5 H35.5 V11 H32 V25 H44.5 L47 21.5 Z"
              fill={`url(#${gradDark})`}
            />
            {/* 挺拔几何堡垒塔身 */}
            <path d="M21.5 27.5 H32 V48.8 H18 Z" fill={`url(#${gradLight})`} />
            <path d="M42.5 27.5 H32 V48.8 H46 Z" fill={`url(#${gradDark})`} />
            {/* 建筑瞭望光缝 */}
            <rect x="30.4" y="32" width="3.2" height="8.5" rx="1.6" fill={palette.accent} />
            <rect x="18.5" y="24.2" width="27" height="3.6" rx="1.4" fill={`url(#${gradRim})`} />
            {/* 稳固底座 */}
            <path d="M15 48.8 H32 V55.5 H13 Z" fill={`url(#${gradLight})`} />
            <path d="M49 48.8 H32 V55.5 H51 Z" fill={`url(#${gradDark})`} />
            <rect x="12.5" y="54.2" width="39" height="2.8" rx="1.4" fill={`url(#${gradRim})`} />
            <path d="M32 24.5 V54" stroke="rgba(255,255,255,0.36)" strokeWidth="0.95" />
          </g>
        )}

        {kind === 'pawn' && (
          <g className="ds-chess-avatar__piece">
            {/* 极简立体球冠（双半圆受光切面） */}
            <path d="M32 9 A10.2 10.2 0 0 0 32 29.4 Z" fill={`url(#${gradLight})`} />
            <path d="M32 9 A10.2 10.2 0 0 1 32 29.4 Z" fill={`url(#${gradDark})`} />
            <circle cx="28.2" cy="15.2" r="2.2" fill="rgba(255,255,255,0.68)" />
            {/* 几何斜锥身 */}
            <path
              d="M25.5 32.5 H32 V48.8 H18.5 C21.8 44 24.2 38.6 25.5 32.5 Z"
              fill={`url(#${gradLight})`}
            />
            <path
              d="M38.5 32.5 H32 V48.8 H45.5 C42.2 44 39.8 38.6 38.5 32.5 Z"
              fill={`url(#${gradDark})`}
            />
            <rect x="20.5" y="29" width="23" height="3.6" rx="1.8" fill={`url(#${gradRim})`} />
            {/* 底座 */}
            <path d="M16 48.8 H32 V55.5 H14 Z" fill={`url(#${gradLight})`} />
            <path d="M48 48.8 H32 V55.5 H50 Z" fill={`url(#${gradDark})`} />
            <rect x="13.5" y="54.2" width="37" height="2.8" rx="1.4" fill={`url(#${gradRim})`} />
            <path d="M32 9.5 V54" stroke="rgba(255,255,255,0.36)" strokeWidth="0.95" />
          </g>
        )}
      </svg>
    </div>
  );
});

DatasetChessAvatar.displayName = 'DatasetChessAvatar';
