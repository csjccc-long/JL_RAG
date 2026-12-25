import { motion } from 'framer-motion';
import { useEffect, useState } from 'react';

type RollingNumberProps = {
  /** 要展示的数值或格式化字符串（如 "1,892"、"359K"、"28%"、"0"） */
  value: string | number;
  className?: string;
  /** 首次入场额外延迟（秒） */
  delay?: number;
};

/** 纵向滚轮刻度：两轮 0-9，让入场时即使是 0 也能拨动一圈落定 */
const WHEEL_DIGITS = [
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
];

function DigitWheel({
  digit,
  index,
  baseDelay,
  mounted,
}: {
  digit: number;
  index: number;
  baseDelay: number;
  mounted: boolean;
}) {
  // 入场前停在第一圈的偏置位，挂载后统一滚轮拨动至第二圈的目标数字位（确保 0 也有清晰拨动感）
  const startSlot = (digit + 5 + index * 2) % 10;
  const targetSlot = 10 + digit;
  const activeSlot = mounted ? targetSlot : startSlot;

  return (
    <span
      className="relative inline-block h-[1em] overflow-hidden align-baseline leading-none"
      aria-hidden="true"
    >
      <motion.span
        className="flex flex-col"
        initial={{ y: `${-startSlot}em` }}
        animate={{ y: `${-activeSlot}em` }}
        transition={{
          duration: 0.85 + index * 0.06,
          delay: baseDelay + index * 0.045,
          ease: [0.16, 1.12, 0.3, 1],
        }}
      >
        {WHEEL_DIGITS.map((d, slotIdx) => (
          <span
            key={slotIdx}
            className="inline-flex h-[1em] items-center justify-center leading-none"
          >
            {d}
          </span>
        ))}
      </motion.span>
    </span>
  );
}

/**
 * 机械滚轮拨动数字组件：
 * - 首次加载时逐位滚轮拨动到位（含 0 值也能看到拨动落位）
 * - 数值变更时平滑滚轮切换
 */
export function RollingNumber({
  value,
  className = '',
  delay = 0.06,
}: RollingNumberProps) {
  const text = String(value);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  let digitOrdinal = 0;

  return (
    <span
      className={`inline-flex items-baseline tabular-nums ${className}`}
      aria-label={text}
    >
      {text.split('').map((ch, i) => {
        if (ch >= '0' && ch <= '9') {
          const order = digitOrdinal++;
          return (
            <DigitWheel
              key={`d-${text.length - i}`}
              digit={Number(ch)}
              index={order}
              baseDelay={delay}
              mounted={mounted}
            />
          );
        }
        return (
          <span key={`s-${i}`} className="inline-block leading-none">
            {ch}
          </span>
        );
      })}
    </span>
  );
}
