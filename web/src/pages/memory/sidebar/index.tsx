import { RAGFlowAvatar } from '@/components/ragflow-avatar';
import { useSecondPathName } from '@/hooks/route-hook';
import { cn } from '@/lib/utils';
import { Routes } from '@/routes';
import { formatPureDate } from '@/utils/date';
import {
  ArrowLeft,
  Calendar,
  Database,
  Layers,
  MemoryStick,
  Settings,
} from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useFetchMemoryBaseConfiguration } from '../hooks/use-memory-setting';
import { useHandleMenuClick } from './hooks';

const MEMORY_TYPE_LABELS: Record<string, string> = {
  semantic: '语义',
  episodic: '情景',
  procedural: '程序',
  raw: '原始',
};

export function SideBar() {
  const pathName = useSecondPathName();
  const navigate = useNavigate();
  const { handleMenuClick } = useHandleMenuClick();
  const { data } = useFetchMemoryBaseConfiguration();
  const { t } = useTranslation();

  const items = useMemo(
    () => [
      {
        icon: <MemoryStick className="size-4 shrink-0" />,
        label: t('memory.sideBar.messages'),
        key: Routes.MemoryMessage,
      },
      {
        icon: <Settings className="size-4 shrink-0" />,
        label: t('memory.sideBar.configuration'),
        key: Routes.MemorySetting,
      },
    ],
    [t],
  );

  const memoryTypes = Array.isArray(data?.memory_type) ? data.memory_type : [];

  return (
    <aside className="memd-glass memd-rail">
      <button
        type="button"
        className="memd-back-btn"
        onClick={() => navigate(Routes.Memories)}
      >
        <ArrowLeft className="size-3.5 shrink-0" />
        <span className="truncate">返回记忆脑图</span>
      </button>

      <div className="memd-identity">
        <div className="flex items-center gap-3 min-w-0">
          <div className="memd-avatar-ring">
            <RAGFlowAvatar
              avatar={data?.avatar}
              name={data?.name || 'M'}
              className="size-12 rounded-[12px]"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-[var(--memd-ink-muted)]">
              Memory Vault
            </p>
            <h3
              className="truncate text-[15px] font-semibold tracking-tight text-[var(--memd-ink)]"
              title={data?.name}
            >
              {data?.name || '—'}
            </h3>
          </div>
        </div>

        {data?.description ? (
          <p className="line-clamp-2 text-[12px] leading-relaxed text-[var(--memd-ink-secondary)]">
            {data.description}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {data?.create_time ? (
            <span className="memd-pill">
              <Calendar className="size-2.5 opacity-70" />
              {formatPureDate(data.create_time)}
            </span>
          ) : null}
          {data?.storage_type ? (
            <span className="memd-pill memd-pill--mono uppercase">
              <Database className="size-2.5 opacity-70" />
              {data.storage_type}
            </span>
          ) : null}
        </div>
      </div>

      <nav className="flex flex-col gap-1.5" aria-label="Memory navigation">
        <span className="px-2 pb-1 text-[10px] font-medium uppercase tracking-[0.18em] text-[var(--memd-ink-muted)]">
          视图
        </span>
        {items.map((item) => {
          const active = '/' + pathName === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={handleMenuClick(item.key)}
              className={cn(
                'memd-nav-btn',
                active && 'memd-nav-btn--active',
              )}
              aria-current={active ? 'page' : undefined}
            >
              {item.icon}
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="mt-auto hidden md:flex flex-col gap-2.5 pt-3 border-t border-[var(--memd-hairline)]">
        {memoryTypes.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.16em] text-[var(--memd-ink-muted)]">
              <Layers className="size-3" />
              记忆维度
            </span>
            <div className="flex flex-wrap gap-1">
              {memoryTypes.map((mt) => (
                <span key={mt} className="memd-pill">
                  {MEMORY_TYPE_LABELS[mt] ?? mt}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {data?.forgetting_policy || data?.permissions ? (
          <div className="flex items-center justify-between text-[11px] text-[var(--memd-ink-muted)] px-0.5">
            <span>
              策略 ·{' '}
              <strong className="font-medium text-[var(--memd-ink-secondary)]">
                {data?.forgetting_policy || 'FIFO'}
              </strong>
            </span>
            <span>
              {data?.permissions === 'team' ? '团队共享' : '仅自己'}
            </span>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
