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
  if (document.getElementById(VT_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = VT_STYLE_ID;
  style.textContent = `
    ::view-transition-old(root),
    ::view-transition-new(root) {
      animation: none;
      mix-blend-mode: normal;
    }
    ::view-transition-old(root) {
      z-index: 1;
    }
    ::view-transition-new(root) {
      z-index: 9999;
    }
  `;
  document.head.appendChild(style);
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

        const transition = doc.startViewTransition(() => {
          applyRootThemeClass(nextTheme, persist);
          flushSync(() => {
            setThemeState(nextTheme);
          });
        });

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
                duration: 620,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                pseudoElement: '::view-transition-new(root)',
              },
            );
          })
          .catch(() => {
            // Fallback silently if transition is aborted
          });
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
