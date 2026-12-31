/*
 *  Copyright 2026 The InfiniFlow Authors. All Rights Reserved.
 *
 *  Licensed under the Apache License, Version 2.0 (the "License");
 *  you may not use this file except in compliance with the License.
 *  You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 *  Unless required by applicable law or agreed to in writing, software
 *  distributed under the License is distributed on an "AS IS" BASIS,
 *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *  See the License for the specific language governing permissions and
 *  limitations under the License.
 */

import { IconFontFill } from '@/components/icon-font';
import { RAGFlowAvatar } from '@/components/ragflow-avatar';
import ThemeSwitch from '@/components/theme-switch';
import { Domain } from '@/constants/common';
import { useLogout } from '@/hooks/use-login-request';
import {
  useFetchSystemVersion,
  useFetchUserInfo,
} from '@/hooks/use-user-setting-request';
import { cn } from '@/lib/utils';
import { Routes } from '@/routes';
import { TFunction } from 'i18next';
import {
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  LucideActivity,
  LucideBox,
  LucideDatabase,
  LucideFlaskConical,
  LucideLayoutDashboard,
  LucideLogOut,
  LucideMessagesSquare,
  LucideServer,
  LucideUnplug,
  LucideUser,
  LucideUsers,
} from 'lucide-react';
import { ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BranchedMenu } from './branched-menu';
import { useHandleMenuClick } from './hooks';

interface SidebarNavItem {
  key: Routes;
  label: string;
  icon: ReactNode;
  badgeClass?: string;
  'data-testid'?: string;
}

interface SidebarNavGroup {
  id: string;
  title?: string;
  variant: 'primary' | 'badges' | 'tree';
  items: SidebarNavItem[];
}

const buildMenuGroups = (t: TFunction): SidebarNavGroup[] => [
  {
    id: 'overview',
    variant: 'primary',
    items: [
      {
        icon: <LucideLayoutDashboard className="size-[15px] stroke-[1.8]" />,
        label: t('setting.dashboard.menu'),
        key: Routes.Dashboard,
      },
      {
        icon: <LucideDatabase className="size-[15px] stroke-[1.8]" />,
        label: '数据中台',
        key: Routes.DataHub,
      },
      {
        icon: <LucideFlaskConical className="size-[15px] stroke-[1.8]" />,
        label: '自动化评测',
        key: Routes.Evaluation,
      },
      {
        icon: <LucideActivity className="size-[15px] stroke-[1.8]" />,
        label: 'Langfuse 观测',
        key: Routes.Langfuse,
      },
    ],
  },
  {
    id: 'capabilities',
    title: '能力与集成',
    variant: 'badges',
    items: [
      {
        icon: <LucideBox className="size-3 stroke-[2]" />,
        label: t('setting.model'),
        key: Routes.Model,
        badgeClass:
          'bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-900',
        'data-testid': 'settings-nav-model-providers',
      },
      {
        icon: <LucideServer className="size-3 stroke-[2]" />,
        label: t('setting.dataSources'),
        key: Routes.DataSource,
        badgeClass: 'bg-blue-500 text-white',
      },
      {
        icon: <LucideMessagesSquare className="size-3 stroke-[2]" />,
        label: t('setting.chatChannels'),
        key: Routes.ChatChannel,
        badgeClass: 'bg-amber-500 text-white',
      },
      {
        icon: <IconFontFill name="mcp" className="size-3" />,
        label: 'MCP',
        key: Routes.Mcp,
        badgeClass: 'bg-emerald-500 text-white',
      },
    ],
  },
  {
    id: 'account',
    title: '账户与工作区',
    variant: 'tree',
    items: [
      {
        icon: <LucideUsers className="size-[14px] stroke-[1.8]" />,
        label: t('setting.team'),
        key: Routes.Team,
      },
      {
        icon: <LucideUser className="size-[14px] stroke-[1.8]" />,
        label: t('setting.profile'),
        key: Routes.Profile,
      },
      {
        icon: <LucideUnplug className="size-[14px] stroke-[1.8]" />,
        label: t('setting.api'),
        key: Routes.Api,
      },
    ],
  },
];

export function SideBar() {
  const { data: userInfo } = useFetchUserInfo();
  const { handleMenuClick, active: activeItemKey } = useHandleMenuClick();
  const { version, fetchSystemVersion } = useFetchSystemVersion();
  const { t } = useTranslation();
  const { logout } = useLogout();

  const [collapsed, setCollapsed] = useState(false);
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (location.host !== Domain) {
      fetchSystemVersion();
    }
  }, [fetchSystemVersion]);

  const toggleGroup = (id: string) => {
    setClosedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const groups = buildMenuGroups(t);
  const displayName = userInfo?.nickname || userInfo?.email || '个人中心';

  return (
    <aside
      data-testid="user-setting-sidebar"
      data-collapsed={String(collapsed)}
      className={cn(
        'shrink-0 flex flex-col h-full overflow-hidden select-none',
        'bg-[#f7f8fa] dark:bg-[#101218]',
        'border-r border-black/[0.07] dark:border-white/[0.08]',
        'transition-[width] duration-200 ease-out',
        collapsed ? 'w-[64px]' : 'w-[64px] md:w-[303px]',
      )}
    >
      {/* 顶部用户信息与折叠开关 */}
      <header
        className={cn(
          'h-[52px] shrink-0 flex items-center border-b border-black/[0.06] dark:border-white/[0.07]',
          collapsed
            ? 'justify-center px-2'
            : 'justify-center md:justify-between px-2 md:px-3.5 gap-2',
        )}
      >
        {!collapsed ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <RAGFlowAvatar
              avatar={userInfo?.avatar}
              name={userInfo?.nickname}
              isPerson
              className="size-7 shrink-0"
            />
            <div className="hidden md:flex flex-col min-w-0 leading-tight">
              <span className="text-[13px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-slate-100 truncate">
                {displayName}
              </span>
              {userInfo?.nickname && userInfo?.email ? (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {userInfo.email}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          title={collapsed ? '展开侧边栏' : '收起侧边栏'}
          aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
          className={cn(
            'hidden md:inline-flex items-center justify-center rounded-md shrink-0',
            collapsed ? 'size-8' : 'size-6',
            'border border-black/[0.08] bg-white/80 text-slate-500 hover:text-slate-900 hover:bg-white',
            'dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-white/[0.1]',
            'transition-colors',
          )}
        >
          {collapsed ? (
            <ChevronsRight className="size-4" />
          ) : (
            <ChevronsLeft className="size-3.5" />
          )}
        </button>
      </header>

      {/* 导航分组列表 */}
      <nav className="flex-1 min-h-0 overflow-y-auto px-2.5 py-3">
        {groups.map((group, groupIndex) => {
          const isClosed = Boolean(closedGroups[group.id]);
          const isTree = group.variant === 'tree';

          return (
            <div
              key={group.id}
              className={cn(groupIndex > 0 && (collapsed ? 'mt-3' : 'mt-4'))}
            >
              {/* 账户与工作区在宽屏展开态使用 BranchedMenu 树枝绘制展开动效 */}
              {isTree && !collapsed ? (
                <div className="hidden md:block">
                  <BranchedMenu
                    items={[
                      {
                        label: group.title || '账户与工作区',
                        children: group.items.map((item) => ({
                          value: item.key,
                          label: item.label,
                          icon: item.icon,
                        })),
                      },
                    ]}
                    defaultOpen={[0]}
                    activeValue={activeItemKey ?? ''}
                    onSelect={(value) => handleMenuClick(value as Routes)()}
                    rowHeight={34}
                    indent={34}
                    trunk={12}
                    radius={9}
                    lineWidth={1.5}
                    fontSize={13}
                    drawDuration={400}
                    foldDuration={300}
                  />
                </div>
              ) : null}

              {/* 窄屏或折叠态，以及非 tree 分组的标准导航渲染 */}
              <div className={cn(isTree && !collapsed && 'md:hidden')}>
                {/* 分组标题（仅展开态显示；收起态用极细短线分隔） */}
                {group.title ? (
                  collapsed ? (
                    <div className="mx-auto mb-2 h-px w-6 bg-black/[0.08] dark:bg-white/[0.08]" />
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.id)}
                      aria-expanded={!isClosed}
                      className={cn(
                        'hidden md:flex items-center gap-1 w-full px-2.5 mb-1.5',
                        'text-[11.5px] font-medium text-slate-400 hover:text-slate-600',
                        'dark:text-slate-500 dark:hover:text-slate-300 transition-colors',
                      )}
                    >
                      <span>{group.title}</span>
                      <ChevronDown
                        className={cn(
                          'size-3 transition-transform duration-150',
                          isClosed && '-rotate-90',
                        )}
                      />
                    </button>
                  )
                ) : null}

                {!isClosed || collapsed ? (
                  <ul className="flex flex-col gap-0.5">
                    {group.items.map((item) => {
                      const { key, icon, label, badgeClass, ...rest } = item;
                      const isActive = activeItemKey === key;

                      return (
                        <li key={key}>
                          <button
                            {...rest}
                            type="button"
                            aria-label={label}
                            title={collapsed ? label : undefined}
                            aria-current={isActive ? 'page' : undefined}
                            onClick={handleMenuClick(key)}
                            className={cn(
                              'group relative flex items-center w-full h-[34px] rounded-lg text-[13px] transition-all duration-150',
                              collapsed
                                ? 'justify-center px-0'
                                : 'justify-center md:justify-start px-0 md:px-2.5 gap-2.5',
                              isActive
                                ? 'bg-white text-slate-900 font-medium shadow-[0_1px_2px_rgba(15,23,42,0.06)] ring-1 ring-black/[0.06] dark:bg-white/[0.09] dark:text-white dark:shadow-none dark:ring-1 dark:ring-white/[0.09]'
                                : 'text-slate-600 hover:text-slate-900 hover:bg-black/[0.04] dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-white/[0.05]',
                            )}
                          >
                            {group.variant === 'badges' ? (
                              <span
                                className={cn(
                                  'inline-flex items-center justify-center size-5 rounded-[6px] shrink-0 shadow-[0_1px_1px_rgba(0,0,0,0.08)]',
                                  badgeClass,
                                )}
                              >
                                {icon}
                              </span>
                            ) : (
                              <span
                                className={cn(
                                  'inline-flex items-center justify-center size-5 shrink-0 transition-colors',
                                  isActive
                                    ? 'text-slate-900 dark:text-white'
                                    : 'text-slate-400 group-hover:text-slate-600 dark:text-slate-500 dark:group-hover:text-slate-300',
                                )}
                              >
                                {icon}
                              </span>
                            )}

                            {!collapsed ? (
                              <span className="hidden md:inline truncate">
                                {label}
                              </span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            </div>
          );
        })}
      </nav>

      {/* 底部版本号、主题切换与退出登录 */}
      <footer
        className={cn(
          'shrink-0 border-t border-black/[0.06] dark:border-white/[0.07]',
          collapsed ? 'p-2' : 'p-2 md:px-3 md:py-2.5',
        )}
      >
        {!collapsed ? (
          <div className="hidden md:flex items-center justify-between gap-2 px-2 mb-2">
            <span className="text-[11px] font-medium tabular-nums text-slate-400 dark:text-slate-500 truncate">
              {version || '智流RAG'}
            </span>
            <ThemeSwitch />
          </div>
        ) : null}

        <button
          type="button"
          aria-label={t('setting.logout')}
          title={collapsed ? t('setting.logout') : undefined}
          onClick={() => logout()}
          className={cn(
            'flex items-center w-full h-8 rounded-lg text-[13px] font-medium transition-colors',
            collapsed
              ? 'justify-center px-0'
              : 'justify-center md:justify-start px-0 md:px-2.5 gap-2.5',
            'text-slate-500 hover:text-rose-600 hover:bg-rose-500/[0.08]',
            'dark:text-slate-400 dark:hover:text-rose-400 dark:hover:bg-rose-500/[0.12]',
          )}
        >
          <LucideLogOut className="size-[15px] shrink-0 stroke-[1.8]" />
          {!collapsed ? (
            <span className="hidden md:inline truncate">
              {t('setting.logout')}
            </span>
          ) : null}
        </button>
      </footer>
    </aside>
  );
}
