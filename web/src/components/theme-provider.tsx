/*
 *  Copyright 2026 The InfiniFlow Authors. All Rights Reserved.
 *
 *  Licensed under the Apache License, Version 2.0 (the "License");
 *  you may not use this file except in compliance with the License.
 *  You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 *  Unless required by applicable law or agreed to in writing, software
 *  distributed under the License is distributed on an "AS IS" BASIS,
 *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *  See the License for the specific language governing permissions and
 *  limitations under the License.
 */

import { ThemeEnum } from '@/constants/common';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';

type ThemeTransitionOrigin =
  | HTMLElement
  | { x: number; y: number }
  | null
  | undefined;

type ViewTransitionLike = {
  ready: Promise<void>;
  finished: Promise<void>;
};

type DocumentWithViewTransition = Document & {
  startViewTransition?: (updateCallback: () => void) => ViewTransitionLike;
};

const VT_STYLE_ID = 'app-theme-circle-vt-style';

function ensureCircleViewTransitionStyle() {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById(VT_STYLE_ID);
  if (existing) existing.remove();
  const style = document.createElement('style');
  style.id = VT_STYLE_ID;
  style.textContent = `
    ::view-transition-group(root) {
      z-index: 1;
    }
    ::view-transition-old(root),
    ::view-transition-new(root) {
      animation: none;
      mix-blend-mode: normal;
    }
    ::view-transition-old(root) {
      z-index: 1;
    }
    ::view-transition-new(root) {
      z-index: 2;
    }

    /* 必须通过独立的 view-transition-name 组置于 ::view-transition 内部，才能绘制在 root 快照之上 */
    ::view-transition-group(vt-theme-glow),
    ::view-transition-group(vt-theme-ring),
    ::view-transition-group(vt-theme-pulse),
    ::view-transition-group(vt-theme-burst) {
      animation: none;
      pointer-events: none;
      overflow: visible;
    }
    ::view-transition-group(vt-theme-glow) {
      z-index: 10;
    }
    ::view-transition-group(vt-theme-ring) {
      z-index: 11;
    }
    ::view-transition-group(vt-theme-pulse) {
      z-index: 12;
    }
    ::view-transition-group(vt-theme-burst) {
      z-index: 13;
    }
    ::view-transition-old(vt-theme-glow),
    ::view-transition-old(vt-theme-ring),
    ::view-transition-old(vt-theme-pulse),
    ::view-transition-old(vt-theme-burst) {
      display: none;
    }
    ::view-transition-new(vt-theme-glow),
    ::view-transition-new(vt-theme-ring),
    ::view-transition-new(vt-theme-pulse),
    ::view-transition-new(vt-theme-burst) {
      animation: none;
      mix-blend-mode: normal;
      overflow: visible;
    }

    .app-theme-vt-node {
      position: fixed;
      left: 50%;
      top: 50%;
      border-radius: 9999px;
      pointer-events: none;
      will-change: transform, opacity;
    }

    /* 主边缘彩虹棱镜折射环（高饱和光谱色散波前） */
    .app-theme-vt-ring {
      view-transition-name: vt-theme-ring;
      background: conic-gradient(
        from 0deg,
        #22d3ee 0deg,
        #3b82f6 52deg,
        #8b5cf6 112deg,
        #ec4899 172deg,
        #f97316 228deg,
        #facc15 268deg,
        #10b981 314deg,
        #22d3ee 360deg
      );
      -webkit-mask-image: radial-gradient(
        farthest-side,
        transparent calc(100% - 14px),
        rgba(0, 0, 0, 0.92) calc(100% - 6px),
        #000 calc(100% - 2px),
        transparent 100%
      );
      mask-image: radial-gradient(
        farthest-side,
        transparent calc(100% - 14px),
        rgba(0, 0, 0, 0.92) calc(100% - 6px),
        #000 calc(100% - 2px),
        transparent 100%
      );
      filter: saturate(1.75) contrast(1.15);
    }

    /* 外围柔光彩虹色散晕染层 */
    .app-theme-vt-glow {
      view-transition-name: vt-theme-glow;
      background: conic-gradient(
        from 24deg,
        rgba(34, 211, 238, 0.95) 0deg,
        rgba(99, 102, 241, 0.95) 68deg,
        rgba(236, 72, 153, 0.95) 146deg,
        rgba(251, 146, 60, 0.95) 216deg,
        rgba(16, 185, 129, 0.95) 292deg,
        rgba(34, 211, 238, 0.95) 360deg
      );
      -webkit-mask-image: radial-gradient(
        farthest-side,
        transparent calc(100% - 34px),
        rgba(0, 0, 0, 0.85) calc(100% - 11px),
        transparent 100%
      );
      mask-image: radial-gradient(
        farthest-side,
        transparent calc(100% - 34px),
        rgba(0, 0, 0, 0.85) calc(100% - 11px),
        transparent 100%
      );
      filter: blur(11px) saturate(1.6);
    }

    /* 前置脉冲能量环（亮白+青紫双层脉冲圈） */
    .app-theme-vt-pulse {
      view-transition-name: vt-theme-pulse;
      border: 2.5px solid rgba(255, 255, 255, 0.92);
      box-shadow:
        0 0 18px 4px rgba(56, 189, 248, 0.72),
        0 0 32px 8px rgba(168, 85, 247, 0.45),
        inset 0 0 16px 3px rgba(236, 72, 153, 0.48);
    }

    /* 原点脉冲涟漪爆发 */
    .app-theme-vt-burst {
      view-transition-name: vt-theme-burst;
      background: radial-gradient(
        circle,
        rgba(255, 255, 255, 0.95) 0%,
        rgba(56, 189, 248, 0.68) 36%,
        rgba(168, 85, 247, 0.34) 68%,
        transparent 100%
      );
      filter: blur(2px);
    }
  `;
  document.head.appendChild(style);
}

const VT_FX_CONTAINER_ATTR = 'data-app-theme-vt-fx';

function removePrismaticFxNodes() {
  if (typeof document === 'undefined') return;
  document
    .querySelectorAll(`[${VT_FX_CONTAINER_ATTR}="1"]`)
    .forEach((node) => node.remove());
}

/**
 * 在 View Transition 新状态 DOM 中挂载居中完整无裁切的光学节点，
 * 使浏览器将其捕获为独立的 ::view-transition-new(vt-theme-*) 顶层伪元素。
 */
function mountPrismaticFxNodes(baseSize: number) {
  removePrismaticFxNodes();
  const makeNode = (cls: string, size: number) => {
    const el = document.createElement('div');
    el.className = `app-theme-vt-node ${cls}`;
    el.setAttribute(VT_FX_CONTAINER_ATTR, '1');
    el.setAttribute('aria-hidden', 'true');
    el.style.width = `${size}px`;
    el.style.height = `${size}px`;
    el.style.marginLeft = `${-size * 0.5}px`;
    el.style.marginTop = `${-size * 0.5}px`;
    document.body.appendChild(el);
    return el;
  };

  makeNode('app-theme-vt-glow', baseSize);
  makeNode('app-theme-vt-ring', baseSize);
  makeNode('app-theme-vt-pulse', baseSize);
  makeNode('app-theme-vt-burst', 140);
}

/**
 * 驱动位于 ::view-transition 内部顶层的「边缘彩虹折射光 + 脉冲光环」动画，
 * 与 root 圆形 clip-path 保持完全一致的原点、半径与缓动曲线。
 */
function animatePrismaticThemeWave(
  pt: { x: number; y: number },
  endRadius: number,
  baseSize: number,
  duration: number,
) {
  const dx = pt.x - window.innerWidth * 0.5;
  const dy = pt.y - window.innerHeight * 0.5;
  const targetScale = (endRadius * 2) / baseSize;
  const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';

  // 1. 边缘彩虹折射主环（与 clip-path 使用完全一致的起止关键帧与缓动曲线，100% 咬合亮暗交界线）
  document.documentElement.animate(
    [
      {
        transform: `translate(${dx}px, ${dy}px) scale(0.005) rotate(0deg)`,
        opacity: 0.98,
      },
      {
        transform: `translate(${dx}px, ${dy}px) scale(${targetScale.toFixed(4)}) rotate(150deg)`,
        opacity: 0.15,
      },
    ],
    {
      duration,
      easing,
      fill: 'forwards',
      pseudoElement: '::view-transition-new(vt-theme-ring)',
    },
  );

  // 2. 外围柔光彩虹色散晕染层（贴合边界外侧并反向旋转增强棱镜折射纵深）
  document.documentElement.animate(
    [
      {
        transform: `translate(${dx}px, ${dy}px) scale(0.005) rotate(0deg)`,
        opacity: 0.9,
      },
      {
        transform: `translate(${dx}px, ${dy}px) scale(${(targetScale * 1.03).toFixed(4)}) rotate(-110deg)`,
        opacity: 0,
      },
    ],
    {
      duration: duration + 40,
      easing,
      fill: 'forwards',
      pseudoElement: '::view-transition-new(vt-theme-glow)',
    },
  );

  // 3. 前置脉冲能量环（略超前于波前并带二次呼吸脉冲闪烁）
  document.documentElement.animate(
    [
      {
        transform: `translate(${dx}px, ${dy}px) scale(0.02)`,
        opacity: 0.95,
      },
      {
        transform: `translate(${dx}px, ${dy}px) scale(${(targetScale * 0.34).toFixed(4)})`,
        opacity: 0.52,
        offset: 0.28,
      },
      {
        transform: `translate(${dx}px, ${dy}px) scale(${(targetScale * 0.7).toFixed(4)})`,
        opacity: 0.92,
        offset: 0.58,
      },
      {
        transform: `translate(${dx}px, ${dy}px) scale(${(targetScale * 1.1).toFixed(4)})`,
        opacity: 0,
      },
    ],
    {
      duration: Math.round(duration * 0.94),
      easing,
      fill: 'forwards',
      pseudoElement: '::view-transition-new(vt-theme-pulse)',
    },
  );

  // 4. 点击原点脉冲涟漪爆发
  document.documentElement.animate(
    [
      {
        transform: `translate(${dx}px, ${dy}px) scale(0.18)`,
        opacity: 0.98,
      },
      {
        transform: `translate(${dx}px, ${dy}px) scale(1.45)`,
        opacity: 0.55,
        offset: 0.42,
      },
      {
        transform: `translate(${dx}px, ${dy}px) scale(2.8)`,
        opacity: 0,
      },
    ],
    {
      duration: 460,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      fill: 'forwards',
      pseudoElement: '::view-transition-new(vt-theme-burst)',
    },
  );
}

function resolveOriginPoint(origin: ThemeTransitionOrigin): {
  x: number;
  y: number;
} | null {
  if (!origin) return null;
  if (origin instanceof HTMLElement) {
    const rect = origin.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return {
        x: rect.left + rect.width * 0.5,
        y: rect.top + rect.height * 0.5,
      };
    }
    return null;
  }
  if (typeof origin.x === 'number' && typeof origin.y === 'number') {
    return origin;
  }
  return null;
}

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: ThemeEnum;
  storageKey?: string;
};

type ThemeProviderState = {
  theme: ThemeEnum;
  setTheme: (
    theme: ThemeEnum,
    persist?: boolean,
    origin?: ThemeTransitionOrigin,
  ) => void;
};

const initialState: ThemeProviderState = {
  theme: ThemeEnum.Light,
  setTheme: () => null,
};

const ThemeProviderContext = createContext<ThemeProviderState>(initialState);

export function ThemeProvider({
  children,
  defaultTheme = ThemeEnum.Dark,
  storageKey = 'vite-ui-theme',
  ...props
}: ThemeProviderProps) {
  const [theme, setThemeState] = useState<ThemeEnum>(
    () => (localStorage.getItem(storageKey) as ThemeEnum) || defaultTheme,
  );
  const persistRef = useRef(true);

  const applyRootThemeClass = useCallback(
    (nextTheme: ThemeEnum, persist: boolean) => {
      const root = window.document.documentElement;
      root.classList.remove(ThemeEnum.Light, ThemeEnum.Dark);
      if (persist) {
        localStorage.setItem(storageKey, nextTheme);
      }
      root.classList.add(nextTheme);
    },
    [storageKey],
  );

  const setTheme = useCallback(
    (
      nextTheme: ThemeEnum,
      persist = true,
      origin?: ThemeTransitionOrigin,
    ) => {
      persistRef.current = persist;

      const pt = resolveOriginPoint(origin);
      const doc = document as DocumentWithViewTransition;
      const reducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (
        pt &&
        !reducedMotion &&
        typeof doc.startViewTransition === 'function' &&
        nextTheme !== theme
      ) {
        ensureCircleViewTransitionStyle();
        const endRadius = Math.hypot(
          Math.max(pt.x, window.innerWidth - pt.x),
          Math.max(pt.y, window.innerHeight - pt.y),
        );
        const baseSize = Math.max(
          220,
          Math.min(480, window.innerWidth - 32, window.innerHeight - 32),
        );
        const duration = 740;

        const transition = doc.startViewTransition(() => {
          applyRootThemeClass(nextTheme, persist);
          mountPrismaticFxNodes(baseSize);
          flushSync(() => {
            setThemeState(nextTheme);
          });
        });

        const fallbackCleanup = window.setTimeout(
          removePrismaticFxNodes,
          duration + 350,
        );
        const cleanup = () => {
          window.clearTimeout(fallbackCleanup);
          removePrismaticFxNodes();
        };

        transition.ready
          .then(() => {
            document.documentElement.animate(
              {
                clipPath: [
                  `circle(0px at ${pt.x}px ${pt.y}px)`,
                  `circle(${endRadius}px at ${pt.x}px ${pt.y}px)`,
                ],
              },
              {
                duration,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                pseudoElement: '::view-transition-new(root)',
              },
            );
            animatePrismaticThemeWave(pt, endRadius, baseSize, duration);
          })
          .catch(() => {
            cleanup();
          });
        transition.finished?.finally(cleanup);
        return;
      }

      setThemeState(nextTheme);
    },
    [applyRootThemeClass, theme],
  );

  useEffect(() => {
    applyRootThemeClass(theme, persistRef.current);
  }, [applyRootThemeClass, theme]);

  return (
    <ThemeProviderContext.Provider
      {...props}
      value={{
        theme,
        setTheme,
      }}
    >
      {children}
    </ThemeProviderContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined)
    throw new Error('useTheme must be used within a ThemeProvider');

  return context;
};

export const useIsDarkTheme = () => {
  const { theme } = useTheme();

  return theme === ThemeEnum.Dark;
};

export function useSwitchToDarkThemeOnMount() {
  const { setTheme } = useTheme();

  useEffect(() => {
    setTheme(ThemeEnum.Dark);
  }, [setTheme]);
}

export function useSyncThemeFromParams(theme: string | null) {
  const { theme: contextTheme, setTheme } = useTheme();
  const originalThemeRef = useRef<ThemeEnum | null>(null);

  useEffect(() => {
    if (theme && (theme === ThemeEnum.Light || theme === ThemeEnum.Dark)) {
      if (originalThemeRef.current === null) {
        originalThemeRef.current = contextTheme;
      }
      setTheme(theme as ThemeEnum, false);
    }
  }, [theme, contextTheme, setTheme]);

  useEffect(() => {
    return () => {
      if (originalThemeRef.current !== null) {
        setTheme(originalThemeRef.current, false);
      }
    };
  }, [setTheme]);
}
