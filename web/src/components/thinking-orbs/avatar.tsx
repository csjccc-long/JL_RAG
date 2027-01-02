import { cn } from '@/lib/utils';
import { useState } from 'react';
import { Orb, type OrbLook } from './index';

/** Every look reads as "the agent is busy", so a new answer gets one of them at random. */
const LOOKS: OrbLook[] = [
  { state: 'working' },
  { state: 'working', variant: 'gyro' },
  { state: 'reasoning' },
  { state: 'reasoning', variant: 'twins' },
  { state: 'searching' },
  { state: 'searching', variant: 'lighthouse' },
  { state: 'background' },
  { state: 'background', variant: 'spiral' },
  { state: 'retrying' },
  { state: 'retrying', variant: 'surge' },
  { state: 'compacting' },
  { state: 'compacting', variant: 'squeeze' },
  { state: 'compacting', variant: 'fuse' },
  { state: 'waiting' },
];

const pickLook = () => LOOKS[Math.floor(Math.random() * LOOKS.length)];

interface ThinkingAvatarProps {
  size?: number;
  className?: string;
}

/**
 * 助手思考与生成期间的 3D 点阵球体头像：
 * - 外层配高对比深邃微光球面底托，彻底消除浅色背景下青色点阵发虚的问题；
 * - 黄金点阵密度（density=0.58）+ 锐利微点（dotSize=0.96）+ geometricPrecision，
 *   让 36-40px 小尺寸头像依然颗颗分明、3D 纵深清晰立体。
 */
export function ThinkingAvatar({ size = 38, className }: ThinkingAvatarProps) {
  const [look] = useState<OrbLook>(pickLook);
  const orbSize = Math.max(24, Math.round(size - 4));

  return (
    <span
      className={cn(
        'relative flex shrink-0 items-center justify-center rounded-full',
        'bg-[radial-gradient(circle_at_35%_30%,rgba(0,190,180,0.18)_0%,rgba(8,28,36,0.92)_68%,rgba(4,12,18,0.98)_100%)]',
        'ring-1 ring-[rgb(var(--accent-primary))]/35 shadow-[0_4px_14px_-4px_rgba(0,190,180,0.45),inset_0_1px_1px_rgba(255,255,255,0.28)]',
        'text-[#5ef2e6]',
        className,
      )}
      style={{ width: size, height: size }}
      data-thinking-orb={look.state}
    >
      <Orb
        {...look}
        size={orbSize}
        density={0.58}
        dotSize={0.96}
        label="Thinking"
        className="drop-shadow-[0_0_2.5px_rgba(94,242,230,0.55)]"
      />
    </span>
  );
}
