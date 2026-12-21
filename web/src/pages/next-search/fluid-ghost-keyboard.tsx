import { useCallback, useEffect, useRef, useState } from 'react';
import './fluid-ghost-keyboard.css';

interface KeySpec {
  code: string;
  label: string;
  wide?: 'wide' | 'space';
}

const KEYBOARD_ROWS: KeySpec[][] = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'].map((ch) => ({
    code: ch,
    label: ch,
  })),
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'].map((ch) => ({
    code: ch,
    label: ch,
  })),
  [
    ...['Z', 'X', 'C', 'V', 'B', 'N', 'M'].map((ch) => ({
      code: ch,
      label: ch,
    })),
    { code: 'BACKSPACE', label: '⌫', wide: 'wide' },
  ],
  [
    { code: 'SPACE', label: 'SPACE', wide: 'space' },
    { code: 'ENTER', label: '↵ 搜索', wide: 'wide' },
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
  const upper = rawKey.toUpperCase();
  if (/^[A-Z]$/.test(upper)) return upper;
  return null;
}

/**
 * 具体搜索页矩形流动晕染幽灵键盘：
 * - 常态：严格按参考图「右侧流彩晕染 + 顶面字母」
 * - 按动：对应键帽机械下压且流彩迅速扩散至全键帽流动晕染
 * - 支持物理键盘输入实时联动与鼠标点击虚拟键帽输入
 */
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

  // 监听全局物理键盘按键（包括在搜索输入框打字时的每一个字母/空格/退格/回车）
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const code = normalizeEventKey(e.key);
      if (code) {
        triggerKeyPress(code, 260);
      }
    };
    window.addEventListener('keydown', handleKeyDown, { passive: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current.clear();
    };
  }, [triggerKeyPress]);

  // 兼容中文输入法/粘贴等未触发单字母 keydown 的输入变化：同步按动新增字符对应键帽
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
    } else {
      onChange(`${value}${spec.code.toLowerCase()}`);
    }
  };

  let seq = 0;

  return (
    <div
      className="fgk-dock"
      data-testid="fluid-ghost-keyboard"
      aria-label="幽灵流彩联动键盘"
    >
      {/* 共享 SVG 流体大理石扭曲滤镜，赋予流彩晕染真实流动纹理 */}
      <svg width="0" height="0" aria-hidden="true" className="absolute pointer-events-none">
        <defs>
          <filter id="fgk-marble-filter" x="-20%" y="-20%" width="140%" height="140%">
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

      <div className="fgk-rows">
        {KEYBOARD_ROWS.map((row, rowIdx) => (
          <div key={rowIdx} className={`fgk-row fgk-row--${rowIdx + 1}`}>
            {row.map((spec, colIdx) => {
              const variant: 'ghost' | 'shadow' =
                (rowIdx + colIdx) % 2 === 0 ? 'ghost' : 'shadow';
              const isPressed = Boolean(pressedMap[spec.code]);
              const idx = seq++;

              return (
                <button
                  key={spec.code}
                  type="button"
                  data-key={spec.code}
                  data-variant={variant}
                  className={[
                    'fgk-key',
                    `fgk-key--${variant}`,
                    spec.wide ? `fgk-key--${spec.wide}` : '',
                    isPressed ? 'is-pressed' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={{ '--fgk-idx': idx } as React.CSSProperties}
                  onClick={() => handleVirtualPress(spec)}
                >
                  <img
                    src={
                      variant === 'ghost'
                        ? '/ghost-keycap-light.png'
                        : '/ghost-keycap-dark.png'
                    }
                    alt=""
                    draggable={false}
                    className="fgk-key__base"
                  />
                  <span className="fgk-key__dye-mask" aria-hidden="true">
                    <span className="fgk-key__dye-window">
                      <span className="fgk-key__fluid" />
                    </span>
                  </span>
                  <span className="fgk-key__letter">{spec.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="fgk-footer-hint">
        <span>在上方输入框键入字母或直接点击幽灵键帽，按动时全键帽流彩晕染</span>
        <span>GHOST · SHADOW FLUID KEYS</span>
      </div>
    </div>
  );
}
