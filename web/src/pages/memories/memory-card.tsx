import { MoreButton } from '@/components/more-button';
import { ParticleField } from '@/components/memory-card/particles-field';
import { SharedBadge } from '@/components/shared-badge';
import { TruncatedText } from '@/components/truncated-text';
import { useNavigatePage } from '@/hooks/logic-hooks/navigate-hooks';
import { cn } from '@/lib/utils';
import { formatDate } from '@/utils/date';
import { CSSProperties } from 'react';
import { CorticalRegionSpec } from './brain-regions';
import { IMemory } from './interface';
import { MemoryDropdown } from './memory-dropdown';
import './memory-card.css';

interface IProps {
  data: IMemory;
  showMemoryRenameModal: (data: IMemory) => void;
  region?: CorticalRegionSpec;
  isFocused?: boolean;
  isDimmed?: boolean;
  onHoverChange?: (hovered: boolean) => void;
  onEnterMemory?: (id: string) => void;
}

/**
 * Memory tile: a field of dots draws the memory logo across the whole card, the
 * words sit on the gradient along its bottom edge; hovering highlights its
 * linked cortical region on the 3D brain and blurs sibling cards.
 */
export function MemoryCard({
  data,
  showMemoryRenameModal,
  region,
  isFocused = false,
  isDimmed = false,
  onHoverChange,
  onEnterMemory,
}: IProps) {
  const { navigateToMemory } = useNavigatePage();

  const handleOpen = () => {
    if (onEnterMemory && data?.id) {
      onEnterMemory(data.id);
    } else {
      navigateToMemory(data?.id)();
    }
  };

  return (
    <article
      data-testid="memory-card"
      data-region={region?.id}
      data-focused={isFocused ? 'true' : undefined}
      data-dimmed={isDimmed ? 'true' : undefined}
      tabIndex={0}
      role="link"
      onClick={handleOpen}
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
      onFocus={() => onHoverChange?.(true)}
      onBlur={() => onHoverChange?.(false)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          handleOpen();
        }
      }}
      style={
        region
          ? ({ '--mmem-region': region.color } as CSSProperties)
          : undefined
      }
      className={cn(
        'group mmem',
        isFocused && 'mmem--focused',
        isDimmed && 'mmem--dimmed',
      )}
    >
      <ParticleField />

      {region ? (
        <span className="mmem-region" aria-hidden="true">
          <span className="mmem-region__dot" />
          <span>{region.label}</span>
        </span>
      ) : null}

      <MemoryDropdown
        memory={data}
        showMemoryRenameModal={showMemoryRenameModal}
      >
        <MoreButton className="absolute right-2 top-2 z-20" />
      </MemoryDropdown>

      <div className="mmem-foot">
        <div className="mmem-title">
          <TruncatedText
            as="h3"
            className="min-w-0 flex-1 truncate text-[16px] font-bold leading-tight text-white/90"
            testId="memory-name"
            tooltip={data?.name}
          >
            {data?.name}
          </TruncatedText>
          <span className="mmem-led" />
        </div>
        <div className="mmem-meta">
          <span className="tabular-nums">{formatDate(data?.create_time)}</span>
          <SharedBadge>{data?.owner_name}</SharedBadge>
        </div>
      </div>
    </article>
  );
}
