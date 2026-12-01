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

import { ReactNode } from 'react';
import { NavLink } from 'react-router';

import { cn } from '@/lib/utils';

/** 五个页面的路由与标题，导航和数据中台内的相对链接共用一份 */
export const DATAHUB_PAGES = [
  { path: '/datahub', label: '资产目录' },
  { path: '/datahub/metrics', label: '指标卡' },
  { path: '/datahub/lineage', label: '血缘' },
  { path: '/datahub/quality', label: '质量' },
  { path: '/datahub/operations', label: '运维' },
];

/**
 * 数据中台页面外壳。
 *
 * 只做三件事：标题、五页导航、内容容器。页面里的请求各自发起（每个视图
 * 自己 useQuery），切页即卸载，避免进入中台就把三个接口全打一遍。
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
  return (
    <div className="flex h-full flex-col bg-bg-base px-6 py-5 text-text-primary">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          {description ? (
            <p className="mt-1 text-sm text-text-secondary">{description}</p>
          ) : null}
        </div>
        <nav className="flex items-center gap-1 rounded-md border border-border-button p-1">
          {DATAHUB_PAGES.map((page) => (
            <NavLink
              key={page.path}
              to={page.path}
              end={page.path === '/datahub'}
              className={({ isActive }) =>
                cn(
                  'rounded px-3 py-1 text-sm',
                  isActive
                    ? 'bg-bg-card text-text-primary'
                    : 'text-text-secondary hover:text-text-primary',
                )
              }
            >
              {page.label}
            </NavLink>
          ))}
        </nav>
      </div>
      <div className="mt-4 min-h-0 flex-1 overflow-auto">{children}</div>
    </div>
  );
}
