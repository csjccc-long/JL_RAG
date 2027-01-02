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
 * 纯粹无背景框的 3D 点阵思考球头像：
 * 黄金点阵密度（density=0.58）+ 锐利微点（dotSize=0.98）+ geometricPrecision，
 * 零背景色、零边框、零多余装饰，直接透出页面底色。
 */
export function ThinkingAvatar({ size = 38, className }: ThinkingAvatarProps) {
  const [look] = useState<OrbLook>(pickLook);

  return (
    <span
      className={cn('flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
      data-thinking-orb={look.state}
    >
      <Orb
        {...look}
        size={size}
        density={0.58}
        dotSize={0.98}
        label="Thinking"
      />
    </span>
  );
}
