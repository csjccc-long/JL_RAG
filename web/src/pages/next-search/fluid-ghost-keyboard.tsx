import { useCallback, useEffect, useRef, useState } from 'react';
import './fluid-ghost-keyboard.css';

type KeyPalette =
  | 'ivory'
  | 'lavender'
  | 'cyan'
  | 'indigo'
  | 'obsidian'
  | 'violet'
  | 'magenta'
  | 'ink';

interface KeySpec {
  code: string;
  label: string;
  u?: number;
  variant: 'ghost' | 'shadow';
  palette: KeyPalette;
  mod?: boolean;
  isSpace?: boolean;
}

/**
 * 严格参照键盘参考图（5 行 65% 客制化 7 色系大理石流彩分布）：
 * 乳白/淡墨 → 薰衣草紫 → 冰川青蓝 → 星空靛蓝 → 炭黑烟墨 → 电光品紫 → 玫红粉紫 + 黑白水墨大键与流彩大空格
 */
const KEYBOARD_ROWS: KeySpec[][] = [
  [
    { code: 'ESCAPE', label: 'Esc', u: 1.05, variant: 'ghost', palette: 'ink', mod: true },
    { code: '1', label: '1', variant: 'ghost', palette: 'ivory' },
    { code: '2', label: '2', variant: 'ghost', palette: 'ivory' },
    { code: '3', label: '3', variant: 'ghost', palette: 'lavender' },
    { code: '4', label: '4', variant: 'ghost', palette: 'lavender' },
    { code: '5', label: '5', variant: 'ghost', palette: 'cyan' },
    { code: '6', label: '6', variant: 'shadow', palette: 'indigo' },
    { code: '7', label: '7', variant: 'shadow', palette: 'obsidian' },
    { code: '8', label: '8', variant: 'shadow', palette: 'violet' },
    { code: '9', label: '9', variant: 'shadow', palette: 'obsidian' },
    { code: '0', label: '0', variant: 'shadow', palette: 'magenta' },
    { code: '-', label: '-', variant: 'shadow', palette: 'obsidian' },
    { code: '=', label: '=', variant: 'shadow', palette: 'indigo' },
    { code: 'BACKSPACE', label: '⌫', u: 1.75, variant: 'shadow', palette: 'ink', mod: true },
  ],
  [
    { code: 'TAB', label: 'Tab', u: 1.45, variant: 'ghost', palette: 'ivory', mod: true },
    { code: 'Q', label: 'Q', variant: 'ghost', palette: 'ivory' },
    { code: 'W', label: 'W', variant: 'ghost', palette: 'lavender' },
    { code: 'E', label: 'E', variant: 'ghost', palette: 'lavender' },
    { code: 'R', label: 'R', variant: 'ghost', palette: 'cyan' },
    { code: 'T', label: 'T', variant: 'shadow', palette: 'indigo' },
    { code: 'Y', label: 'Y', variant: 'shadow', palette: 'obsidian' },
    { code: 'U', label: 'U', variant: 'shadow', palette: 'violet' },
    { code: 'I', label: 'I', variant: 'shadow', palette: 'obsidian' },
    { code: 'O', label: 'O', variant: 'shadow', palette: 'obsidian' },
    { code: 'P', label: 'P', variant: 'shadow', palette: 'indigo' },
    { code: '[', label: '[', variant: 'shadow', palette: 'magenta' },
    { code: ']', label: ']', variant: 'shadow', palette: 'obsidian' },
    { code: '\\', label: '\\', u: 1.35, variant: 'shadow', palette: 'ink', mod: true },
  ],
  [
    { code: 'CAPSLOCK', label: 'Caps', u: 1.7, variant: 'ghost', palette: 'ink', mod: true },
    { code: 'A', label: 'A', variant: 'ghost', palette: 'ivory' },
    { code: 'S', label: 'S', variant: 'ghost', palette: 'lavender' },
    { code: 'D', label: 'D', variant: 'ghost', palette: 'cyan' },
    { code: 'F', label: 'F', variant: 'shadow', palette: 'indigo' },
    { code: 'G', label: 'G', variant: 'shadow', palette: 'obsidian' },
    { code: 'H', label: 'H', variant: 'shadow', palette: 'obsidian' },
    { code: 'J', label: 'J', variant: 'shadow', palette: 'obsidian' },
    { code: 'K', label: 'K', variant: 'shadow', palette: 'indigo' },
    { code: 'L', label: 'L', variant: 'shadow', palette: 'magenta' },
    { code: ';', label: ';', variant: 'shadow', palette: 'obsidian' },
    { code: "'", label: "'", variant: 'shadow', palette: 'magenta' },
    { code: 'ENTER', label: 'Enter', u: 2.1, variant: 'ghost', palette: 'ink', mod: true },
  ],
  [
    { code: 'SHIFT_L', label: 'Shift', u: 2.1, variant: 'ghost', palette: 'ink', mod: true },
    { code: 'Z', label: 'Z', variant: 'ghost', palette: 'ivory' },
    { code: 'X', label: 'X', variant: 'ghost', palette: 'lavender' },
    { code: 'C', label: 'C', variant: 'ghost', palette: 'cyan' },
    { code: 'V', label: 'V', variant: 'ghost', palette: 'lavender' },
    { code: 'B', label: 'B', variant: 'shadow', palette: 'obsidian' },
    { code: 'N', label: 'N', variant: 'shadow', palette: 'violet' },
    { code: 'M', label: 'M', variant: 'shadow', palette: 'indigo' },
    { code: ',', label: ',', variant: 'shadow', palette: 'magenta' },
    { code: '.', label: '.', variant: 'shadow', palette: 'obsidian' },
    { code: '/', label: '/', variant: 'shadow', palette: 'violet' },
    { code: 'SHIFT_R', label: 'Shift', u: 1.7, variant: 'shadow', palette: 'ink', mod: true },
  ],
  [
    { code: 'CTRL', label: 'Ctrl', u: 1.25, variant: 'ghost', palette: 'ivory', mod: true },
    { code: 'WIN', label: 'Win', u: 1.2, variant: 'shadow', palette: 'ink', mod: true },
    { code: 'ALT_L', label: 'Alt', u: 1.2, variant: 'shadow', palette: 'violet' },
    {
      code: 'SPACE',
      label: 'SPACE',
      u: 6.2,
      variant: 'shadow',
      palette: 'violet',
      mod: true,
      isSpace: true,
    },
    { code: 'ALT_R', label: 'Alt', u: 1.25, variant: 'shadow', palette: 'obsidian' },
    { code: 'FN', label: 'Fn', u: 1.25, variant: 'shadow', palette: 'magenta' },
  ],
];

export interface FluidGhostKeyboardProps {
  /** 当前搜索输入内容，用于同步感知输入变化 */
  value: string;
  /** 点击虚拟键帽输入字符或删除 */
  onChange?: (next: string) => void;
  /** 点击回车键帽触发搜索 */
  onSubmit?: () => void;
}

function normalizeEventKey(rawKey: string): string | null {
  if (!rawKey) return null;
  if (rawKey === ' ') return 'SPACE';
  if (rawKey === 'Backspace') return 'BACKSPACE';
  if (rawKey === 'Enter') return 'ENTER';
  if (rawKey === 'Escape') return 'ESCAPE';
  if (rawKey === 'Tab') return 'TAB';
  if (rawKey === 'Shift') return 'SHIFT_L';
  if (rawKey === 'Control') return 'CTRL';
  const upper = rawKey.toUpperCase();
  if (/^[A-Z0-9\-\=\[\]\\;',\.\/]$/.test(upper)) return upper;
  return null;
}

export function FluidGhostKeyboard({
  value,
  onChange,
  onSubmit,
}: FluidGhostKeyboardProps) {
  const [pressedMap, setPressedMap] = useState<Record<string, number>>({});
  const timersRef = useRef<Map<string, number>>(new Map());
  const prevValueRef = useRef(value);

  const triggerKeyPress = useCallback((code: string, durationMs = 280) => {
    setPressedMap((prev) => ({ ...prev, [code]: Date.now() }));
    const oldTimer = timersRef.current.get(code);
    if (oldTimer) window.clearTimeout(oldTimer);
    const tid = window.setTimeout(() => {
      setPressedMap((prev) => {
        const next = { ...prev };
        delete next[code];
        return next;
      });
      timersRef.current.delete(code);
    }, durationMs);
    timersRef.current.set(code, tid);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const code = normalizeEventKey(e.key);
      if (code) {
        triggerKeyPress(code, 280);
      }
    };
    window.addEventListener('keydown', handleKeyDown, { passive: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current.clear();
    };
  }, [triggerKeyPress]);

  useEffect(() => {
    const prev = prevValueRef.current;
    prevValueRef.current = value;
    if (value.length > prev.length) {
      const added = value.slice(prev.length).trim().slice(-1);
      const code = normalizeEventKey(added);
      if (code) triggerKeyPress(code, 260);
    } else if (value.length < prev.length) {
      triggerKeyPress('BACKSPACE', 240);
    }
  }, [value, triggerKeyPress]);

  const handleVirtualPress = (spec: KeySpec) => {
    triggerKeyPress(spec.code, 300);
    if (spec.code === 'ENTER') {
      onSubmit?.();
      return;
    }
    if (!onChange) return;
    if (spec.code === 'BACKSPACE') {
      onChange(value.slice(0, -1));
    } else if (spec.code === 'SPACE') {
      onChange(`${value} `);
    } else if (!spec.mod) {
      onChange(`${value}${spec.label.toLowerCase()}`);
    }
  };

  let seq = 0;

  return (
    <div className="fgk-stage">
      <div
        className="fgk-dock"
        data-testid="fluid-ghost-keyboard"
        aria-label="幽灵流彩联动机械键盘"
      >
      <svg
        width="0"
        height="0"
        aria-hidden="true"
        className="absolute pointer-events-none"
      >
        <defs>
          <filter
            id="fgk-marble-filter"
            x="-20%"
            y="-20%"
            width="140%"
            height="140%"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.022 0.036"
              numOctaves={3}
              seed={7}
              result="noise"
            >
              <animate
                attributeName="baseFrequency"
                values="0.020 0.032;0.032 0.044;0.020 0.032"
                dur="8s"
                repeatCount="indefinite"
              />
            </feTurbulence>
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale={18}
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>

      <div className="fgk-plate">
        <div className="fgk-rows">
          {KEYBOARD_ROWS.map((row, rowIdx) => (
            <div key={rowIdx} className="fgk-row">
              {row.map((spec, colIdx) => {
                const isPressed = Boolean(pressedMap[spec.code]);
                const idx = seq++;
                // 让每颗键帽从外围不同方向错落逐颗飞入对应键位
                const fx = `${(colIdx - row.length * 0.5) * 26}px`;
                const fy = `${(rowIdx - 2) * 22 - 36}px`;

                // 错落流动相位，让整把键盘的流彩呈现此起彼伏的水波流动感
                const phase = `${-((idx * 0.37) % 4.5).toFixed(2)}s`;

                return (
                  <button
                    key={spec.code}
                    type="button"
                    data-key={spec.code}
                    data-variant={spec.variant}
                    className={[
                      'fgk-key',
                      `fgk-key--${spec.variant}`,
                      `fgk-key--palette-${spec.palette}`,
                      spec.mod ? 'fgk-key--mod' : '',
                      spec.isSpace ? 'fgk-key--space' : '',
                      isPressed ? 'is-pressed' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={
                      {
                        '--fgk-u': spec.u ?? 1,
                        '--fgk-idx': idx,
                        '--fgk-fx': fx,
                        '--fgk-fy': fy,
                        '--fgk-phase': phase,
                      } as React.CSSProperties
                    }
                    onClick={() => handleVirtualPress(spec)}
                  >
                    {!spec.mod && (
                      <>
                        <img
                          src={
                            spec.variant === 'ghost'
                              ? '/ghost-fluid-light.png'
                              : '/ghost-fluid-dark.png'
                          }
                          alt=""
                          draggable={false}
                          className="fgk-key__base"
                        />
                        <img
                          src={
                            spec.variant === 'ghost'
                              ? '/ghost-fluid-light-full.png'
                              : '/ghost-fluid-dark-full.png'
                          }
                          alt=""
                          draggable={false}
                          className="fgk-key__full"
                        />
                      </>
                    )}
                    <span className="fgk-key__flow-mask" aria-hidden="true">
                      <span className="fgk-key__flow-window">
                        <span className="fgk-key__marble-flow" />
                      </span>
                    </span>
                    <span className="fgk-key__letter">{spec.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      </div>
    </div>
  );
}
