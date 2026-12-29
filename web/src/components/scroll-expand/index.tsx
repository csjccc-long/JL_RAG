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

import { Maximize2, Minimize2, X } from 'lucide-react';
import {
  CSSProperties,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import './scroll-expand.css';

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
};

export type ScrollExpandAccent =
  | 'overview'
  | 'memories'
  | 'knowledge'
  | 'reflect'
  | 'governance';

export type ScrollExpandCardItem = {
  key: string;
  label: string;
  subtitle?: string;
};

type CardAnchor = {
  x: number;
  y: number;
};

/**
 * Compute percentage anchor coordinates directly ON the shrunk container's boundary edges.
 * - <= 3 cards: placed along the LEFT boundary edge (card center == left edge of shrunk frame).
 * - >= 4 cards: distributed cleanly around ALL boundary edges (left, right, top, bottom).
 */
function computeBoundaryAnchors(
  count: number,
  frameW: number,
  frameH: number,
): CardAnchor[] {
  const ix = Math.max(0, (100 - frameW) / 2);
  const iy = Math.max(0, (100 - frameH) / 2);
  const rx = 100 - ix;
  const by = 100 - iy;

  if (count <= 0) return [];
  if (count === 1) return [{ x: ix, y: 50 }];
  if (count === 2) {
    return [
      { x: ix, y: 36 },
      { x: ix, y: 64 },
    ];
  }
  if (count === 3) {
    return [
      { x: ix, y: 27 },
      { x: ix, y: 50 },
      { x: ix, y: 73 },
    ];
  }
  if (count === 4) {
    return [
      { x: ix, y: 36 },
      { x: ix, y: 64 },
      { x: rx, y: 36 },
      { x: rx, y: 64 },
    ];
  }
  if (count === 5) {
    return [
      { x: ix, y: 35 },
      { x: ix, y: 65 },
      { x: 50, y: iy },
      { x: rx, y: 35 },
      { x: rx, y: 65 },
    ];
  }
  if (count === 6) {
    return [
      { x: ix, y: 35 },
      { x: ix, y: 65 },
      { x: 50, y: iy },
      { x: rx, y: 35 },
      { x: rx, y: 65 },
      { x: 50, y: by },
    ];
  }
  if (count === 7) {
    return [
      { x: ix, y: 35 },
      { x: ix, y: 65 },
      { x: 38, y: iy },
      { x: 62, y: iy },
      { x: rx, y: 35 },
      { x: rx, y: 65 },
      { x: 50, y: by },
    ];
  }

  // Fallback for 8+ cards: distribute evenly along left, top, right, bottom perimeter
  const anchors: CardAnchor[] = [];
  const perSide = Math.ceil(count / 4);
  for (let i = 0; i < count; i += 1) {
    const side = i % 4;
    const slot = Math.floor(i / 4);
    const t = (slot + 1) / (perSide + 1);
    if (side === 0) anchors.push({ x: ix, y: iy + frameH * t });
    else if (side === 1) anchors.push({ x: ix + frameW * t, y: iy });
    else if (side === 2) anchors.push({ x: rx, y: iy + frameH * t });
    else anchors.push({ x: ix + frameW * t, y: by });
  }
  return anchors;
}

export type ScrollExpandProps = {
  /** The 3D humanoid subject (or any media) framed inside the shrinking container. */
  media: ReactNode;
  accent?: ScrollExpandAccent;
  /** Feature cards rendered along the shrunk container's boundary edge(s). */
  cards: ScrollExpandCardItem[];
  /** Currently expanded feature card key (shows interactive panel on the left). */
  activeCardKey: string | null;
  onSelectCard: (key: string | null) => void;
  /** Optional scroll prompt shown at bottom when expanded full-screen. */
  scrollHint?: string;
  /** Shrunk frame width in % of stage (default auto: 48% for <=3 cards, 46% for 4+ cards). */
  endWidth?: number;
  /** Shrunk frame height in % of stage (default auto: 62% for <=3 cards, 56% for 4+ cards). */
  endHeight?: number;
  endRadius?: number;
  mediaZoom?: number;
  scrollDistance?: number;
  holdDistance?: number;
  smoothing?: number;
  overlayScrim?: number;
  useWindowScroll?: boolean;
  enabled?: boolean;
  /** Mounted feature panels rendered inside the left floating card when a card is active. */
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
};

const ScrollExpand = ({
  media,
  accent = 'overview',
  cards,
  activeCardKey,
  onSelectCard,
  scrollHint = '向下滚动收拢画框 · 查看数据卡片',
  endWidth,
  endHeight,
  endRadius = 24,
  mediaZoom = 1.12,
  scrollDistance = 1.2,
  holdDistance = 0.35,
  smoothing = 0.1,
  overlayScrim = 0.45,
  useWindowScroll = false,
  enabled = true,
  children,
  className = '',
  style,
}: ScrollExpandProps) => {
  const resolvedEndW = endWidth ?? (cards.length >= 4 ? 46 : 48);
  const resolvedEndH = endHeight ?? (cards.length >= 4 ? 56 : 62);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const borderRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const cardsRef = useRef<HTMLDivElement | null>(null);
  const hintRef = useRef<HTMLButtonElement | null>(null);
  const restoreRef = useRef<HTMLButtonElement | null>(null);

  const [cardsInteractive, setCardsInteractive] = useState(false);
  const [panelWide, setPanelWide] = useState(false);
  const interactiveRef = useRef(false);

  const propsRef = useRef({
    endWidth: resolvedEndW,
    endHeight: resolvedEndH,
    endRadius,
    mediaZoom,
    scrollDistance,
    holdDistance,
    smoothing,
    overlayScrim,
    useWindowScroll,
    enabled,
  });
  propsRef.current = {
    endWidth: resolvedEndW,
    endHeight: resolvedEndH,
    endRadius,
    mediaZoom,
    scrollDistance,
    holdDistance,
    smoothing,
    overlayScrim,
    useWindowScroll,
    enabled,
  };

  const anchors = useMemo(
    () => computeBoundaryAnchors(cards.length, resolvedEndW, resolvedEndH),
    [cards.length, resolvedEndW, resolvedEndH],
  );

  const applyProgress = useCallback((p: number) => {
    const frame = frameRef.current;
    const mediaEl = mediaRef.current;
    if (!frame || !mediaEl) return;
    const c = propsRef.current;

    const e = smoothstep(0, 1, p);

    // Shrink from full 100%x100% (r=0) -> framed endWidth% x endHeight% (r=endRadius)
    const w = 100 + (c.endWidth - 100) * e;
    const h = 100 + (c.endHeight - 100) * e;
    const ix = Math.max(0, (100 - w) / 2);
    const iy = Math.max(0, (100 - h) / 2);
    const r = c.endRadius * e;

    frame.style.clipPath = `inset(${iy}% ${ix}% ${iy}% ${ix}% round ${r}px)`;
    mediaEl.style.transform = `scale(${1 + (c.mediaZoom - 1) * e})`;

    if (borderRef.current) {
      borderRef.current.style.inset = `${iy}% ${ix}% ${iy}% ${ix}%`;
      borderRef.current.style.borderRadius = `${r}px`;
      borderRef.current.style.opacity = `${smoothstep(0.12, 0.85, p)}`;
    }

    if (scrimRef.current) {
      scrimRef.current.style.opacity = `${c.overlayScrim * e}`;
    }

    if (hintRef.current) {
      const gone = smoothstep(0, 0.28, p);
      hintRef.current.style.opacity = `${1 - gone}`;
      hintRef.current.style.pointerEvents = gone > 0.7 ? 'none' : 'auto';
      hintRef.current.style.transform = `translate3d(-50%, ${10 * gone}px, 0)`;
    }

    if (restoreRef.current) {
      const show = smoothstep(0.55, 0.92, p);
      restoreRef.current.style.opacity = `${show}`;
      restoreRef.current.style.pointerEvents = show > 0.4 ? 'auto' : 'none';
    }

    if (cardsRef.current) {
      const inn = smoothstep(0.42, 0.95, p);
      cardsRef.current.style.opacity = `${inn}`;
      cardsRef.current.style.transform = `scale(${0.92 + 0.08 * inn})`;
    }

    const canClick = p > 0.52;
    if (canClick !== interactiveRef.current) {
      interactiveRef.current = canClick;
      setCardsInteractive(canClick);
    }
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    const track = trackRef.current;
    const stage = stageRef.current;
    if (!root || !track || !stage) return;

    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    let raf = 0;
    let current = 0;
    let target = 0;
    let stageH = 0;
    let running = false;

    const measure = () => {
      const c = propsRef.current;
      stageH = c.useWindowScroll ? window.innerHeight : root.clientHeight;
      if (stageH <= 0) return;
      stage.style.height = `${stageH}px`;
      track.style.height = `${
        stageH * (1 + Math.max(0, c.scrollDistance) + Math.max(0, c.holdDistance))
      }px`;

      const w = root.clientWidth || stageH;
      stage.style.setProperty('--se-title-size', `${clamp(w * 0.075, 20, 84)}px`);
    };

    const readProgress = () => {
      const c = propsRef.current;
      if (!c.enabled) return 1;
      const span = stageH * Math.max(0.01, c.scrollDistance);
      if (c.useWindowScroll) {
        const top = track.getBoundingClientRect().top;
        return clamp(-top / span, 0, 1);
      }
      return clamp(root.scrollTop / span, 0, 1);
    };

    const tick = () => {
      const c = propsRef.current;
      const k = c.smoothing <= 0 ? 1 : 1 - Math.exp(-1 / (60 * c.smoothing));
      current += (target - current) * k;
      if (Math.abs(target - current) < 0.0004) {
        current = target;
        running = false;
      }
      applyProgress(current);
      raf = running ? requestAnimationFrame(tick) : 0;
    };

    const kick = () => {
      if (running) return;
      running = true;
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const onScroll = () => {
      target = readProgress();
      if (propsRef.current.smoothing <= 0 || reduceMotion) {
        current = target;
        applyProgress(current);
        return;
      }
      kick();
    };

    const onResize = () => {
      measure();
      target = readProgress();
      current = target;
      applyProgress(current);
    };

    measure();
    target = readProgress();
    current = target;
    applyProgress(current);

    const scroller: Window | HTMLElement = useWindowScroll ? window : root;
    scroller.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    const ro = new ResizeObserver(onResize);
    ro.observe(root);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      ro.disconnect();
    };
  }, [applyProgress, useWindowScroll]);

  // Escape closes the expanded interactive card panel
  useEffect(() => {
    if (!activeCardKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onSelectCard(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCardKey, onSelectCard]);

  const scrollToShrunk = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const span = root.clientHeight * Math.max(0.01, propsRef.current.scrollDistance);
    root.scrollTo({ top: span, behavior: 'smooth' });
  }, []);

  const scrollToExpanded = useCallback(() => {
    onSelectCard(null);
    const root = rootRef.current;
    if (!root) return;
    root.scrollTo({ top: 0, behavior: 'smooth' });
  }, [onSelectCard]);

  return (
    <div
      ref={rootRef}
      data-accent={accent}
      className={`scroll-expand ${useWindowScroll ? '' : 'scroll-expand--scroller'} ${className}`.trim()}
      style={style}
    >
      <div ref={trackRef} className="scroll-expand__track">
        <div ref={stageRef} className="scroll-expand__stage">
          <div ref={frameRef} className="scroll-expand__frame">
            <div ref={mediaRef} className="scroll-expand__media">
              {media}
            </div>
            <div ref={scrimRef} className="scroll-expand__scrim" />
          </div>

          <div ref={borderRef} className="scroll-expand__border" />

          <div
            ref={cardsRef}
            className="scroll-expand__cards"
            data-interactive={cardsInteractive ? 'on' : 'off'}
          >
            {cards.map((card, idx) => {
              const anchor = anchors[idx] ?? { x: 25, y: 50 };
              const isActive = activeCardKey === card.key;
              return (
                <button
                  key={card.key}
                  type="button"
                  className="scroll-expand__card"
                  data-active={isActive ? 'on' : 'off'}
                  style={{ left: `${anchor.x}%`, top: `${anchor.y}%` }}
                  onClick={() => onSelectCard(isActive ? null : card.key)}
                >
                  <div className="scroll-expand__card-head">
                    <span className="scroll-expand__card-title-row">
                      <span className="scroll-expand__card-dot" />
                      <span className="scroll-expand__card-title">
                        {card.label}
                      </span>
                    </span>
                    <span className="scroll-expand__card-arrow" aria-hidden="true">
                      →
                    </span>
                  </div>
                  {card.subtitle ? (
                    <p className="scroll-expand__card-sub">{card.subtitle}</p>
                  ) : null}
                </button>
              );
            })}
          </div>

          <button
            ref={hintRef}
            type="button"
            className="scroll-expand__hint-btn"
            onClick={scrollToShrunk}
          >
            <span className="scroll-expand__card-dot" />
            <span>{scrollHint}</span>
          </button>

          <button
            ref={restoreRef}
            type="button"
            className="scroll-expand__restore-btn"
            style={{ opacity: 0, pointerEvents: 'none' }}
            onClick={scrollToExpanded}
          >
            展开全屏
          </button>

          <div
            className="scroll-expand__panel-backdrop"
            data-open={activeCardKey ? 'on' : 'off'}
            onClick={() => onSelectCard(null)}
          />
          <div
            className="scroll-expand__panel"
            data-testid="hindsight-feature-panel"
            data-open={activeCardKey ? 'on' : 'off'}
            data-wide={panelWide ? 'on' : 'off'}
            role="dialog"
            aria-modal="false"
            onWheel={(e) => e.stopPropagation()}
          >
            <div className="scroll-expand__panel-header">
              <div className="scroll-expand__panel-tabs">
                {cards.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    className="scroll-expand__panel-tab"
                    data-active={activeCardKey === c.key ? 'on' : 'off'}
                    onClick={() => onSelectCard(c.key)}
                  >
                    <span className="scroll-expand__card-dot" />
                    <span>{c.label}</span>
                  </button>
                ))}
              </div>
              <div className="scroll-expand__panel-actions">
                <button
                  type="button"
                  className="scroll-expand__panel-icon-btn"
                  title={panelWide ? '恢复标准宽度' : '展开宽屏视图'}
                  aria-label={panelWide ? '恢复标准宽度' : '展开宽屏视图'}
                  onClick={() => setPanelWide((v) => !v)}
                >
                  {panelWide ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
                <button
                  type="button"
                  className="scroll-expand__panel-close"
                  aria-label="Close"
                  onClick={() => onSelectCard(null)}
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            <div className="scroll-expand__panel-body">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ScrollExpand;
