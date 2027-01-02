'use client';

import { cn } from '@/lib/utils';

import { ParticleField } from './particles-field';
import './memory-card.css';

export type MemoryCardProps = {
  /** Card heading, e.g. 记忆01 — the sleeve number of the card. */
  heading: string;
  /** The memory itself, printed over the field. */
  title: string;
  /** Timestamp line at the very bottom. */
  meta: string;
  /** Small mono caption next to the timestamp, e.g. the memory type. */
  badge?: string;
  removeLabel?: string;
  onRemove?: () => void;
  removePending?: boolean;
  onClick?: () => void;
  className?: string;
};

/**
 * A memory rendered as a dot field that fills the whole card: the dots are the
 * artwork, the words sit on the gradient at the bottom, and a press throws the
 * dots out before they regroup.
 */
export const MemoryCard = ({
  heading,
  title,
  meta,
  badge,
  removeLabel,
  onRemove,
  removePending = false,
  onClick,
  className,
}: MemoryCardProps) => (
  <article
    className={cn('mcard', onClick && 'cursor-pointer', className)}
    onClick={onClick}
    role={onClick ? 'button' : undefined}
    tabIndex={onClick ? 0 : undefined}
    onKeyDown={
      onClick
        ? (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onClick();
            }
          }
        : undefined
    }
  >
    <ParticleField />
    <div className="mcard-head">
      <div className="mcard-tags">
        <span className="mcard-heading">{heading}</span>
        {badge ? <span className="mcard-badge">{badge}</span> : null}
      </div>
      {onRemove && removeLabel ? (
        <button
          type="button"
          className="mcard-remove"
          disabled={removePending}
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          {removeLabel}
        </button>
      ) : null}
    </div>
    <div className="mcard-foot">
      <p className="mcard-title" title={title}>
        {title}
      </p>
      {meta ? (
        <div className="mcard-row">
          <span className="mcard-meta">{meta}</span>
        </div>
      ) : null}
    </div>
  </article>
);

export default MemoryCard;
