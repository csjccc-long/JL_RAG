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

import { motion } from 'framer-motion';
import {
  LucideActivity,
  LucideBarChart3,
  LucideDatabase,
  LucideFlaskConical,
  LucideGitBranch,
  LucideShieldCheck,
} from 'lucide-react';
import { ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';

import { cn } from '@/lib/utils';
import './datahub.css';

/** 五个页面的相对路径与标题，在独立路由与个人中心路由下均可无缝切换 */
export const DATAHUB_PAGES = [
  { sub: '', label: '资产目录', icon: LucideDatabase },
  { sub: '/metrics', label: '指标卡', icon: LucideBarChart3 },
  { sub: '/lineage', label: '血缘', icon: LucideGitBranch },
  { sub: '/quality', label: '质量', icon: LucideShieldCheck },
  { sub: '/operations', label: '运维', icon: LucideActivity },
  { sub: '/evaluation', label: '自动化评测', icon: LucideFlaskConical },
];

/** Returns '/user-setting/datahub' inside Personal Center, or '/datahub' when standalone. */
export function useDataHubBasePath() {
  const { pathname } = useLocation();
  return pathname.startsWith('/user-setting/datahub')
    ? '/user-setting/datahub'
    : '/datahub';
}

/**
 * 数据中台页面外壳。
 *
 * 统一提供卡片化页头、五页丝滑胶囊导航与极光画布级内容容器；
 * 兼容个人中心内嵌路由（/user-setting/datahub/*）与独立路由（/datahub/*）。
 */
export function DataHubShell({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const basePath = useDataHubBasePath();
  const { pathname } = useLocation();

  const currentPage =
    DATAHUB_PAGES.find((page) =>
      page.sub === ''
        ? pathname === basePath || pathname === `${basePath}/`
        : pathname.startsWith(`${basePath}${page.sub}`),
    ) ?? DATAHUB_PAGES[0];
  const HeaderIcon = currentPage.icon;

  return (
    <div className="dh-shell">
      <header className="dh-header-card">
        <div className="dh-header-left">
          <div className="dh-header-icon" aria-hidden="true">
            <HeaderIcon className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="dh-header-eyebrow">DATAHUB GOVERNANCE</div>
            <h1 className="dh-header-title">数据中台 · {title}</h1>
            {description ? (
              <p className="dh-header-desc">{description}</p>
            ) : null}
          </div>
        </div>

        <nav className="dh-nav" aria-label="数据中台导航">
          {DATAHUB_PAGES.map((page) => {
            const Icon = page.icon;
            const to = `${basePath}${page.sub}`;
            return (
              <NavLink
                key={page.sub || 'root'}
                to={to}
                end={page.sub === ''}
                className={({ isActive }) =>
                  cn('dh-nav-link', isActive && 'dh-nav-link--active')
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <motion.span
                        layoutId="datahub-nav-pill"
                        className="dh-nav-pill"
                        transition={{
                          type: 'spring',
                          stiffness: 420,
                          damping: 36,
                        }}
                      />
                    )}
                    <span className="dh-nav-link__content">
                      <Icon className="size-3.5" />
                      <span>{page.label}</span>
                    </span>
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>
      </header>

      <div className="dh-body">{children}</div>
    </div>
  );
}
