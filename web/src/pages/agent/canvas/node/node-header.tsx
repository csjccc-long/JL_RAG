import { cn } from '@/lib/utils';
import { memo } from 'react';
import { Operator } from '../../constant';
import OperatorIcon from '@/components/operator-icon';
interface IProps {
  id: string;
  label: string;
  name: string;
  gap?: number;
  className?: string;
  wrapperClassName?: string;
  icon?: React.ReactNode;
}

const InnerNodeHeader = ({
  label,
  name,
  className,
  wrapperClassName,
  icon,
}: IProps) => {
  return (
    <section
      className={cn(
        'pb-2.5 mb-1 border-b border-black/[0.06] dark:border-white/[0.07]',
        wrapperClassName,
      )}
    >
      <div className={cn('flex items-center gap-2', className)}>
        {icon || <OperatorIcon name={label as Operator}></OperatorIcon>}
        <span className="truncate font-semibold text-[13px] tracking-[-0.01em] text-text-primary">
          {name}
        </span>
      </div>
    </section>
  );
};

const NodeHeader = memo(InnerNodeHeader);

export default NodeHeader;
