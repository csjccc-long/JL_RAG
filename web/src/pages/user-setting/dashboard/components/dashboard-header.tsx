import { LucidePlus } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { RAGFlowAvatar } from '@/components/ragflow-avatar';
import { Button } from '@/components/ui/button';
import { useFetchUserInfo } from '@/hooks/use-user-setting-request';
import { IDataset } from '@/interfaces/database/dataset';
import { cn } from '@/lib/utils';
import { Routes } from '@/routes';

import { DashboardView, DashboardViewType, sortKnowledgeBases } from '../utils';

type DashboardHeaderProps = {
  view: DashboardViewType;
  knowledgeBases: IDataset[];
  total: number;
  onViewChange: (view: DashboardViewType) => void;
};

const DashboardTabs = [
  { value: DashboardView.Updated, labelKey: 'setting.dashboard.tabs.updated' },
  { value: DashboardView.Created, labelKey: 'setting.dashboard.tabs.created' },
];

const AvatarStackSize = 4;

export function DashboardHeader({
  view,
  knowledgeBases,
  total,
  onViewChange,
}: DashboardHeaderProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { data: userInfo } = useFetchUserInfo();
  const isZh = i18n.language?.toLowerCase().startsWith('zh');

  const tabHandlers = useMemo(
    () => ({
      [DashboardView.Updated]: () => onViewChange(DashboardView.Updated),
      [DashboardView.Created]: () => onViewChange(DashboardView.Created),
    }),
    [onViewChange],
  );

  const handleCreateClick = useCallback(() => {
    // The dataset list opens its creation dialog when this flag is present.
    navigate(Routes.Datasets + '?isCreate=true');
  }, [navigate]);

  const avatars = useMemo(
    () =>
      sortKnowledgeBases(knowledgeBases, DashboardView.Updated).slice(
        0,
        AvatarStackSize,
      ),
    [knowledgeBases],
  );

  const greeting = userInfo?.nickname
    ? t('setting.dashboard.welcome', { name: userInfo.nickname })
    : t('setting.dashboard.welcomeGuest');

  return (
    <header className="flex flex-wrap items-end justify-between gap-4 pb-1">
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium text-text-secondary">
          {greeting}
        </span>
        <h2 className="text-2xl font-semibold tracking-tight text-text-primary">
          {isZh ? '打造你的智能知识工作台' : "Let's customize your knowledge workspace!"}
        </h2>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <nav className="inline-flex items-center rounded-full border border-border-button bg-bg-base/70 p-1 backdrop-blur-md">
          {DashboardTabs.map((tab) => (
            <button
              key={tab.value}
              type="button"
              className={cn(
                'rounded-full px-3 py-1 text-xs font-medium transition-all',
                view === tab.value
                  ? 'bg-[rgb(var(--accent-primary))] text-white shadow-sm'
                  : 'text-text-secondary hover:text-text-primary',
              )}
              onClick={tabHandlers[tab.value]}
            >
              {t(tab.labelKey)}
            </button>
          ))}
        </nav>

        {avatars.length > 0 && (
          <div className="hidden items-center -space-x-2 sm:flex">
            {avatars.map((knowledgeBase) => (
              <RAGFlowAvatar
                key={knowledgeBase.id}
                name={knowledgeBase.name}
                avatar={knowledgeBase.avatar}
                className="size-7 ring-2 ring-bg-canvas"
              />
            ))}
          </div>
        )}

        <span className="whitespace-nowrap rounded-full border border-border-button bg-bg-base/70 px-3 py-1 text-xs text-text-secondary backdrop-blur-md">
          {t('setting.dashboard.bar.total', { value: total })}
        </span>

        <Button
          className="gap-1.5 rounded-full bg-[rgb(var(--accent-primary))] text-white shadow-sm hover:bg-[rgb(var(--accent-primary))]/90"
          onClick={handleCreateClick}
        >
          <LucidePlus className="size-4" />
          {t('setting.dashboard.actions.create')}
        </Button>
      </div>
    </header>
  );
}
