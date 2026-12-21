import React from 'react';

export interface GhostKeycapProps {
  /** 'ghost' 对应亮模式白色幽灵键帽；'shadow' 对应暗模式黑色幽灵键帽 */
  variant: 'ghost' | 'shadow';
  /** 是否处于被按压瞬间 */
  pressed?: boolean;
  /** 可选自定义类名 */
  className?: string;
}

export const GHOST_KEYCAP_ASSETS = {
  ghost: '/ghost-keycap-light.png',
  shadow: '/ghost-keycap-dark.png',
} as const;

/**
 * 严格使用用户参考图抠取的透明背景高清键帽素材（亮白 GHOST / 暗黑 SHADOW），
 * 搭配动态接触阴影与 Q 弹按压形变。
 */
export const GhostKeycap: React.FC<GhostKeycapProps> = ({
  variant,
  pressed = false,
  className = '',
}) => {
  const isShadow = variant === 'shadow';
  const src = GHOST_KEYCAP_ASSETS[variant];

  return (
    <div
      className={`ghost-keycap ${isShadow ? 'ghost-keycap--shadow' : 'ghost-keycap--ghost'} ${pressed ? 'is-pressed' : ''} ${className}`}
      aria-hidden="true"
    >
      <span className="ghost-keycap__contact-shadow" />
      <img
        src={src}
        alt=""
        draggable={false}
        className="ghost-keycap__img"
      />
    </div>
  );
};
