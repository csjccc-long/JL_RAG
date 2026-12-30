import { memo } from 'react';
import './trend-ink-hover-wash.css';

type TrendInkHoverWashProps = {
  active: boolean;
};

/**
 * 累计 Token 卡片专属水墨画卷背景层：
 * - 常态：顶部温润清雅的宣纸松烟青墨晕染常驻呈现；
 * - Hover：在常驻水墨底韵之上，触发多股带宣纸纤维竖纹的水墨纹理自上而下错峰垂流渗开，
 *   伴随轻柔持续的下流墨韵，移开鼠标后平滑收隐归静（静息零后台动画开销）。
 */
export const TrendInkHoverWash = memo(function TrendInkHoverWash({
  active,
}: TrendInkHoverWashProps) {
  return (
    <div
      aria-hidden="true"
      className={`tiw-wash${active ? ' tiw-wash--active' : ''}`}
      data-testid="token-ink-hover-wash"
      data-active={active ? 'true' : 'false'}
    >
      {/* 1. 常态常驻：卡片顶沿落笔微润墨晕 + 宣纸水墨广域晕染 */}
      <div className="tiw-top-rim" />

      <svg
        className="tiw-svg"
        viewBox="0 0 600 480"
        preserveAspectRatio="none"
        fill="none"
      >
        <defs>
          {/* 宣纸广域渗墨滤镜（用于常驻柔和水墨晕染） */}
          <filter
            id="tiw-ink-bleed"
            x="-12%"
            y="-12%"
            width="124%"
            height="136%"
            colorInterpolationFilters="sRGB"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.014 0.022"
              numOctaves="3"
              seed="7"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="28"
              xChannelSelector="R"
              yChannelSelector="G"
              result="displaced"
            />
            <feGaussianBlur in="displaced" stdDeviation="6.5" />
          </filter>

          {/* 竖向宣纸水墨流纹滤镜（高频横向、低频纵向，塑造真实竖向垂流纤维水痕与墨筋！） */}
          <filter
            id="tiw-ink-veins"
            x="-10%"
            y="-10%"
            width="120%"
            height="130%"
            colorInterpolationFilters="sRGB"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.055 0.008"
              numOctaves="4"
              seed="19"
              result="streakNoise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="streakNoise"
              scale="18"
              xChannelSelector="R"
              yChannelSelector="G"
              result="veinDisp"
            />
            <feGaussianBlur in="veinDisp" stdDeviation="2.4" />
          </filter>

          {/* 常驻底晕渐变 */}
          <linearGradient id="tiw-grad-veil" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--tiw-ink-strong)" stopOpacity="0.96" />
            <stop offset="36%" stopColor="var(--tiw-ink-mid)" stopOpacity="0.58" />
            <stop offset="74%" stopColor="var(--tiw-ink-soft)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--tiw-ink-soft)" stopOpacity="0" />
          </linearGradient>

          <linearGradient id="tiw-grad-plume-l" x1="0.2" y1="0" x2="0.35" y2="1">
            <stop offset="0%" stopColor="var(--tiw-ink-deep)" stopOpacity="0.86" />
            <stop offset="44%" stopColor="var(--tiw-ink-teal)" stopOpacity="0.5" />
            <stop offset="84%" stopColor="var(--tiw-ink-teal)" stopOpacity="0.12" />
            <stop offset="100%" stopColor="var(--tiw-ink-teal)" stopOpacity="0" />
          </linearGradient>

          <linearGradient id="tiw-grad-plume-r" x1="0.75" y1="0" x2="0.6" y2="1">
            <stop offset="0%" stopColor="var(--tiw-ink-deep)" stopOpacity="0.84" />
            <stop offset="46%" stopColor="var(--tiw-ink-mid)" stopOpacity="0.48" />
            <stop offset="84%" stopColor="var(--tiw-ink-teal)" stopOpacity="0.1" />
            <stop offset="100%" stopColor="var(--tiw-ink-teal)" stopOpacity="0" />
          </linearGradient>

          {/* Hover 垂流水墨纹理脉络渐变（墨头略浓、尾部拉丝羽化） */}
          <linearGradient id="tiw-grad-streak-dark" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--tiw-streak-deep)" stopOpacity="0.15" />
            <stop offset="18%" stopColor="var(--tiw-streak-deep)" stopOpacity="0.92" />
            <stop offset="68%" stopColor="var(--tiw-streak-mid)" stopOpacity="0.58" />
            <stop offset="92%" stopColor="var(--tiw-streak-mid)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--tiw-streak-mid)" stopOpacity="0" />
          </linearGradient>

          <linearGradient id="tiw-grad-streak-teal" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--tiw-streak-teal)" stopOpacity="0.12" />
            <stop offset="22%" stopColor="var(--tiw-streak-teal)" stopOpacity="0.85" />
            <stop offset="72%" stopColor="var(--tiw-streak-teal)" stopOpacity="0.44" />
            <stop offset="100%" stopColor="var(--tiw-streak-teal)" stopOpacity="0" />
          </linearGradient>

          {/* 下流纹理软渐隐遮罩（保证墨流只在画幅中上部优雅流淌消融，绝不浑浊底部山水与刻度） */}
          <linearGradient id="tiw-flow-mask-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="56%" stopColor="#ffffff" stopOpacity="0.92" />
            <stop offset="82%" stopColor="#ffffff" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <mask id="tiw-flow-mask">
            <rect x="0" y="0" width="600" height="480" fill="url(#tiw-flow-mask-grad)" />
          </mask>
        </defs>

        {/* ====== 常驻层：卡片正常时即呈现雅致宣纸水墨晕染 ====== */}
        <g className="tiw-base-wash" filter="url(#tiw-ink-bleed)">
          <path
            fill="url(#tiw-grad-veil)"
            d="M -30 -30 L 630 -30 L 630 212 C 550 256 495 184 420 242 C 345 302 295 208 215 268 C 135 326 72 224 -30 258 Z"
          />
          <path
            fill="url(#tiw-grad-plume-l)"
            d="M -20 -30 L 385 -30 L 360 236 C 320 308 274 352 222 306 C 170 262 130 360 72 318 C 28 284 5 248 -20 222 Z"
          />
          <path
            fill="url(#tiw-grad-plume-r)"
            d="M 215 -30 L 630 -30 L 630 264 C 575 336 518 272 462 344 C 406 408 345 294 292 250 C 248 214 225 180 215 -30 Z"
          />
        </g>

        {/* ====== Hover 专属层：自上而下垂流的水墨纤维纹理与墨滴丝缕 ====== */}
        <g
          className="tiw-flow-root"
          mask="url(#tiw-flow-mask)"
          filter="url(#tiw-ink-veins)"
        >
          {/* 第一波：宽幅松烟水墨竖纹垂流（左、中、右三股错落流下） */}
          <g className="tiw-stream tiw-stream--a">
            <g className="tiw-stream-drift tiw-stream-drift--a">
              <path
                fill="url(#tiw-grad-streak-dark)"
                d="M 38 -40 C 56 45 48 155 64 252 C 74 312 96 322 104 258 C 112 192 106 80 122 -40 Z"
              />
              <path
                fill="url(#tiw-grad-streak-teal)"
                d="M 248 -40 C 264 62 256 178 276 284 C 288 344 314 340 322 274 C 330 202 324 85 338 -40 Z"
              />
              <path
                fill="url(#tiw-grad-streak-dark)"
                d="M 468 -40 C 482 55 474 166 496 276 C 510 342 538 332 544 262 C 550 185 544 72 560 -40 Z"
              />
            </g>
          </g>

          {/* 第二波：中细石青水墨丝缕下流（错峰略晚起流，勾出丰富纤维流痕！） */}
          <g className="tiw-stream tiw-stream--b">
            <g className="tiw-stream-drift tiw-stream-drift--b">
              <path
                fill="url(#tiw-grad-streak-teal)"
                d="M 146 -40 C 154 50 148 148 158 238 C 164 282 178 280 182 232 C 186 175 182 68 190 -40 Z"
              />
              <path
                fill="url(#tiw-grad-streak-dark)"
                d="M 366 -40 C 374 68 368 192 380 302 C 386 352 404 346 408 292 C 412 220 408 90 416 -40 Z"
              />
              <path
                fill="url(#tiw-grad-streak-teal)"
                d="M 556 -40 C 562 42 558 134 568 216 C 574 262 588 258 592 210 C 596 146 592 52 598 -40 Z"
              />
            </g>
          </g>

          {/* 第三波：纤细水墨纤维拉丝流脉（6 根细腻竖向墨筋，强化“纹理下流”触感！） */}
          <g className="tiw-stream tiw-stream--c">
            <g className="tiw-stream-drift tiw-stream-drift--c">
              <path
                stroke="url(#tiw-grad-streak-dark)"
                strokeWidth="7"
                strokeLinecap="round"
                d="M 24 -30 C 28 55 20 140 30 225"
              />
              <path
                stroke="url(#tiw-grad-streak-dark)"
                strokeWidth="5.5"
                strokeLinecap="round"
                d="M 116 -30 C 122 72 112 182 124 290"
              />
              <path
                stroke="url(#tiw-grad-streak-teal)"
                strokeWidth="6.5"
                strokeLinecap="round"
                d="M 212 -30 C 218 65 210 165 220 264"
              />
              <path
                stroke="url(#tiw-grad-streak-dark)"
                strokeWidth="5"
                strokeLinecap="round"
                d="M 334 -30 C 340 80 330 205 342 322"
              />
              <path
                stroke="url(#tiw-grad-streak-teal)"
                strokeWidth="6"
                strokeLinecap="round"
                d="M 438 -30 C 444 68 436 172 446 276"
              />
              <path
                stroke="url(#tiw-grad-streak-dark)"
                strokeWidth="5.5"
                strokeLinecap="round"
                d="M 526 -30 C 532 76 524 196 534 304"
              />
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
});

TrendInkHoverWash.displayName = 'TrendInkHoverWash';
