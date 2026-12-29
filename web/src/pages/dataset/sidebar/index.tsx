import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';

import {
  LucideBookText,
  LucideCalendar,
  LucideCog,
  LucideFileText,
  LucideFolderOpen,
  LucideHardDrive,
  LucideListTree,
  LucideLogs,
  LucideNetwork,
  LucideSettings,
  LucideTextSearch,
} from 'lucide-react';

import { RAGFlowAvatar } from '@/components/ragflow-avatar';
import { useSecondPathName } from '@/hooks/route-hook';
import { IDataset } from '@/interfaces/database/dataset';
import { cn, formatBytes } from '@/lib/utils';
import { Routes } from '@/routes';
import { isGoDatasetBackend } from '@/utils/api-proxy-scheme';
import { getBackendLanguage } from '@/utils/backend-runtime';
import { formatPureDate } from '@/utils/date';

type PropType = {
  refreshCount?: number;
  dataset: IDataset;
};

export function SideBar({ dataset: data }: PropType) {
  const pathName = useSecondPathName();
  const { id } = useParams();
  const { t } = useTranslation();

  const items = useMemo(() => {
    const list = [
      {
        icon: <LucideFolderOpen className="size-4" />,
        label: t(`knowledgeDetails.subbarFiles`),
        key: Routes.Files,
      },
      {
        icon: <LucideTextSearch className="size-4" />,
        label: t(`knowledgeDetails.testing`),
        key: Routes.DatasetTesting,
      },
      {
        icon: <LucideLogs className="size-4" />,
        label: t(`knowledgeDetails.overview`),
        key: Routes.DataSetOverview,
      },
      {
        icon: <LucideNetwork className="size-4" />,
        label: t(`knowledgeDetails.knowledgeGraph`),
        key: Routes.KnowledgeGraph,
      },
      {
        icon: <LucideListTree className="size-4" />,
        label: t(`knowledgeDetails.structureGraph`),
        key: Routes.DatasetStructure,
      },
      ...(getBackendLanguage() === 'python'
        ? [
            {
              icon: <LucideSettings className="size-4" />,
              label: t(`knowledgeDetails.configuration`),
              key: Routes.DataSetSetting,
            },
          ]
        : []),
      ...(getBackendLanguage() === 'go'
        ? [
            {
              icon: <LucideCog className="size-4" />,
              label: t(`knowledgeDetails.configuration`),
              key: Routes.DataSetSettingNext,
            },
          ]
        : []),
      ...(isGoDatasetBackend()
        ? [
            {
              icon: <LucideBookText className="size-4" />,
              label: t('knowledgeDetails.artifacts'),
              key: Routes.Compilation,
            },
          ]
        : []),
    ];

    return list;
  }, [t]);

  return (
    <aside className="ds-sidebar">
      {/* 顶部知识库身份名片卡 */}
      <header className="ds-identity-card">
        <div className="flex items-center gap-3.5">
          <div className="ds-avatar-ring shrink-0">
            <RAGFlowAvatar
              avatar={data.avatar}
              name={data.name}
              className="size-12 rounded-[13px]"
            />
          </div>

          <div className="min-w-0 flex-1">
            <h3
              className="truncate text-[16px] font-semibold tracking-tight text-text-primary"
              title={data.name}
            >
              {data.name || t('knowledgeDetails.dataset')}
            </h3>
            <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-text-secondary">
              <LucideCalendar className="size-3 opacity-70" />
              <span className="truncate">
                {t('knowledgeDetails.created')}{' '}
                {formatPureDate(data.create_time)}
              </span>
            </div>
          </div>
        </div>

        {data.description && (
          <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-text-secondary/90">
            {data.description}
          </p>
        )}

        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          <span className="ds-metric-pill">
            <LucideFileText className="size-3.5 text-[#00beb4]" />
            <strong className="font-semibold text-text-primary">
              {data.document_count ?? 0}
            </strong>
            <span>{t('knowledgeDetails.files')}</span>
          </span>

          {Boolean(data.size) && (
            <span className="ds-metric-pill">
              <LucideHardDrive className="size-3.5 text-[#00beb4]" />
              <strong className="font-semibold text-text-primary">
                {formatBytes(data.size)}
              </strong>
            </span>
          )}
        </div>
      </header>

      {/* 下方模块导航卡片 */}
      <nav className="ds-nav-card overflow-y-auto scrollbar-auto">
        <ul className="space-y-1.5">
          {items.map((item) => {
            const active = '/' + pathName === item.key;

            return (
              <li key={item.key}>
                <Link
                  to={`${Routes.DatasetBase}${item.key}/${id}`}
                  className={cn(
                    'ds-nav-item',
                    active && 'ds-nav-item--active',
                  )}
                >
                  <span className="ds-nav-item__icon">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}
