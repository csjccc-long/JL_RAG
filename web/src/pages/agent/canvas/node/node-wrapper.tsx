import { cn } from '@/lib/utils';
import { Loader } from 'lucide-react';
import { HTMLAttributes, useContext } from 'react';
import { AgentInstanceContext } from '../../context';

type IProps = HTMLAttributes<HTMLDivElement> & { selected?: boolean };

export function NodeWrapper({ children, className, selected, id }: IProps) {
  const { currentSendLoading, startButNotFinishedNodeIds = [] } =
    useContext(AgentInstanceContext);
  return (
    <section
      className={cn(
        'relative rounded-xl p-3 w-[224px] text-xs group transition-all duration-200',
        'bg-white/95 dark:bg-[#141821]/95 backdrop-blur-md',
        'border border-black/[0.09] dark:border-white/[0.1]',
        'shadow-[0_2px_10px_-4px_rgba(15,23,42,0.12),0_1px_2px_rgba(15,23,42,0.04)]',
        'dark:shadow-[0_6px_20px_-8px_rgba(0,0,0,0.65)]',
        'hover:border-black/[0.18] dark:hover:border-white/[0.2] hover:shadow-[0_10px_26px_-12px_rgba(15,23,42,0.22)]',
        {
          '!border-[rgb(var(--accent-primary))] ring-2 ring-[rgb(var(--accent-primary))]/25 shadow-[0_10px_28px_-10px_rgba(0,190,180,0.28)]':
            selected,
        },
        className,
      )}
    >
      {id &&
        startButNotFinishedNodeIds.indexOf(id as string) > -1 &&
        currentSendLoading && (
          <div className="absolute right-0 left-0 top-0 flex items-start justify-end p-2.5">
            <Loader
              size={13}
              className="animate-spin text-[rgb(var(--accent-primary))]"
            />
          </div>
        )}
      {children}
    </section>
  );
}
