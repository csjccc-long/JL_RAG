import { useCallback, useEffect, useRef, useState } from 'react';
import './fluid-ghost-keyboard.css';

interface KeySpec {
  code: string;
  label: string;
  u?: number;
  variant: 'ghost' | 'shadow';
  tone?: 'aqua';
  mod?: boolean;
  isSpace?: boolean;
}

/**
 * 严格参照键盘参考图（5 行 65% 客制化布局）：
 * 左侧珠光白 GHOST → 中间冰蓝/紫流彩过渡 → 右侧黑曜石 SHADOW + 超长乳白-紫-黑大理石空格键
 */
const KEYBOARD_ROWS: KeySpec[][] = [
  [
    { code: 'ESCAPE', label: 'Esc', u: 1.05, variant: 'ghost', mod: true },
    { code: '1', label: '1', variant: 'ghost' },
    { code: '2', label: '2', variant: 'ghost' },
    { code: '3', label: '3', variant: 'ghost' },
    { code: '4', label: '4', variant: 'ghost' },
    { code: '5', label: '5', variant: 'ghost', tone: 'aqua' },
    { code: '6', label: '6', variant: 'shadow' },
    { code: '7', label: '7', variant: 'shadow' },
    { code: '8', label: '8', variant: 'shadow' },
    { code: '9', label: '9', variant: 'shadow' },
    { code: '0', label: '0', variant: 'shadow' },
    { code: '-', label: '-', variant: 'shadow' },
    { code: '=', label: '=', variant: 'shadow' },
    { code: 'BACKSPACE', label: '⌫', u: 1.75, variant: 'shadow', mod: true },
  ],
  [
    { code: 'TAB', label: 'Tab', u: 1.45, variant: 'ghost', mod: true },
    { code: 'Q', label: 'Q', variant: 'ghost' },
    { code: 'W', label: 'W', variant: 'ghost' },
    { code: 'E', label: 'E', variant: 'ghost', tone: 'aqua' },
    { code: 'R', label: 'R', variant: 'ghost', tone: 'aqua' },
    { code: 'T', label: 'T', variant: 'shadow' },
    { code: 'Y', label: 'Y', variant: 'shadow' },
    { code: 'U', label: 'U', variant: 'shadow' },
    { code: 'I', label: 'I', variant: 'shadow' },
    { code: 'O', label: 'O', variant: 'shadow' },
    { code: 'P', label: 'P', variant: 'shadow' },
    { code: '[', label: '[', variant: 'shadow' },
    { code: ']', label: ']', variant: 'shadow' },
    { code: '\\', label: '\\', u: 1.35, variant: 'shadow', mod: true },
  ],
  [
    { code: 'CAPSLOCK', label: 'Caps', u: 1.7, variant: 'ghost', mod: true },
    { code: 'A', label: 'A', variant: 'ghost' },
    { code: 'S', label: 'S', variant: 'ghost' },
    { code: 'D', label: 'D', variant: 'ghost', tone: 'aqua' },
    { code: 'F', label: 'F', variant: 'shadow' },
    { code: 'G', label: 'G', variant: 'shadow' },
    { code: 'H', label: 'H', variant: 'shadow' },
    { code: 'J', label: 'J', variant: 'shadow' },
    { code: 'K', label: 'K', variant: 'shadow' },
    { code: 'L', label: 'L', variant: 'shadow' },
    { code: ';', label: ';', variant: 'shadow' },
    { code: "'", label: "'", variant: 'shadow' },
    { code: 'ENTER', label: 'Enter', u: 2.1, variant: 'ghost', mod: true },
  ],
  [
    { code: 'SHIFT_L', label: 'Shift', u: 2.1, variant: 'ghost', mod: true },
    { code: 'Z', label: 'Z', variant: 'ghost' },
    { code: 'X', label: 'X', variant: 'ghost' },
    { code: 'C', label: 'C', variant: 'ghost', tone: 'aqua' },
    { code: 'V', label: 'V', variant: 'ghost' },
    { code: 'B', label: 'B', variant: 'shadow' },
    { code: 'N', label: 'N', variant: 'shadow' },
    { code: 'M', label: 'M', variant: 'shadow' },
    { code: ',', label: ',', variant: 'shadow' },
    { code: '.', label: '.', variant: 'shadow' },
    { code: '/', label: '/', variant: 'shadow' },
    { code: 'SHIFT_R', label: 'Shift', u: 1.7, variant: 'shadow', mod: true },
  ],
  [
    { code: 'CTRL', label: 'Ctrl', u: 1.25, variant: 'ghost', mod: true },
    { code: 'WIN', label: 'Win', u: 1.2, variant: 'shadow', mod: true },
    { code: 'ALT_L', label: 'Alt', u: 1.2, variant: 'shadow' },
    {
      code: 'SPACE',
      label: 'SPACE',
      u: 6.2,
      variant: 'shadow',
      mod: true,
      isSpace: true,
    },
    { code: 'ALT_R', label: 'Alt', u: 1.25, variant: 'shadow' },
    { code: 'FN', label: 'Fn', u: 1.25, variant: 'shadow' },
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

                return (
                  <button
                    key={spec.code}
                    type="button"
                    data-key={spec.code}
                    data-variant={spec.variant}
                    className={[
                      'fgk-key',
                      `fgk-key--${spec.variant}`,
                      spec.tone ? `fgk-key--${spec.tone}` : '',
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
  );
}
