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

import { useDebounce } from 'ahooks';
import { motion } from 'framer-motion';
import {
  BookOpen,
  Database,
  Layers,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import { ChangeEvent, useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useDeleteDataHubSpace,
  useGetDataHubAsset,
  useListDataHubAssets,
  useListDataHubSpaces,
  useSyncDataHubAsset,
  useUpdateDataHubAsset,
  useUpsertDataHubSpace,
} from '@/hooks/use-datahub-request';
import { IDataHubAsset, IDataHubSpace } from '@/interfaces/database/datahub';
import { RollingNumber } from '@/pages/user-setting/dashboard/components/rolling-number';

import { DataHubShell, useDataHubBasePath } from './components/datahub-shell';

const PAGE_SIZE = 20;

const ASSET_TYPES = [
  { value: 'ALL', label: '全部类型' },
  { value: 'TABLE', label: '物理表' },
  { value: 'DOCSET', label: '知识库' },
];

/**
 * 资产目录页。
 *
 * 数据来自 dh_asset：一条资产就是一个可问数对象，物理表存
 * ry-vue.erp_purchase_order 这种 physical_ref，知识库存 kb:<dataset_id>。
 * 页面只读——登记、同步、挂空间都走接口或种子脚本，避免业务方在页面上
 * 顺手改掉血缘的源头。
 */
export default function DataHubAssetsPage() {
  const [keyword, setKeyword] = useState('');
  const [assetType, setAssetType] = useState('ALL');
  const [spaceText, setSpaceText] = useState('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState('');
  const debouncedKeyword = useDebounce(keyword, { wait: 400 });

  const params = useMemo(
    () => ({
      page,
      page_size: PAGE_SIZE,
      q: debouncedKeyword.trim() || undefined,
      asset_type: assetType === 'ALL' ? undefined : assetType,
      space_ids: spaceText.trim() || undefined,
    }),
    [assetType, debouncedKeyword, page, spaceText],
  );

  const { data: list, loading } = useListDataHubAssets(params);
  const { data: asset } = useGetDataHubAsset(selectedId);
  const { data: allSpaces } = useListDataHubSpaces();

  const handleKeywordChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setKeyword(event.target.value);
      setPage(1);
    },
    [],
  );

  const handleTypeChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setAssetType(event.target.value);
      setPage(1);
    },
    [],
  );

  const handleSpaceChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setSpaceText(event.target.value);
      setPage(1);
    },
    [],
  );

  const handlePrevPage = useCallback(() => {
    setPage((current) => Math.max(1, current - 1));
  }, []);

  const handleNextPage = useCallback(() => {
    setPage((current) => current + 1);
  }, []);

  const handleRowSelect = useCallback((row: IDataHubAsset) => {
    setSelectedId(row.id);
  }, []);

  const handleCloseDetail = useCallback(() => {
    setSelectedId('');
  }, []);

  const total = list?.total ?? 0;
  const items = list?.items ?? [];
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const tableCount = items.filter((item) => item.asset_type === 'TABLE').length;
  const docsetCount = items.filter(
    (item) => item.asset_type === 'DOCSET',
  ).length;
  const spaceCount = (allSpaces ?? []).length;

  const statCards = [
    {
      key: 'total',
      label: '资产总数',
      value: total,
      hint: '当前筛选条件下的可问数对象',
      icon: Database,
      accent: true,
    },
    {
      key: 'table',
      label: '物理表',
      value: tableCount,
      hint: '当前页 ERP / 业务库结构化表',
      icon: Table2,
      accent: false,
    },
    {
      key: 'docset',
      label: '知识库',
      value: docsetCount,
      hint: '当前页 RAG 非结构化知识集',
      icon: BookOpen,
      accent: false,
    },
    {
      key: 'space',
      label: '空间部门映射',
      value: spaceCount,
      hint: '行级数据权限翻译规则数',
      icon: ShieldCheck,
      accent: false,
    },
  ];

  return (
    <DataHubShell
      title="资产目录"
      description="ERP 业务库与知识库里的可问数对象；每条资产带空间标签，决定谁能看到。"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map((card, idx) => {
          const Icon = card.icon;
          return (
            <motion.div
              key={card.key}
              initial={{ opacity: 0, y: 24, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{
                type: 'spring',
                stiffness: 260,
                damping: 24,
                delay: 0.06 + idx * 0.08,
              }}
              className={
                card.accent
                  ? 'dh-stat-card dh-stat-card--accent'
                  : 'dh-stat-card'
              }
            >
              <div className="dh-stat-card__top">
                <span className="dh-stat-card__label">{card.label}</span>
                <span className="dh-stat-card__icon">
                  <Icon className="size-4" />
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="dh-stat-card__value">
                  <RollingNumber value={card.value} delay={0.12 + idx * 0.08} />
                </span>
                <span className="dh-stat-card__hint">{card.hint}</span>
              </div>
            </motion.div>
          );
        })}
      </div>

      <div className="dh-toolbar">
        <Input
          className="w-64"
          placeholder="搜索表名、物理标识、描述"
          value={keyword}
          onChange={handleKeywordChange}
        />
        <select
          className="dh-select"
          value={assetType}
          onChange={handleTypeChange}
        >
          {ASSET_TYPES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <Input
          className="w-72"
          placeholder="空间过滤：space:dept-100,space:dept-101"
          value={spaceText}
          onChange={handleSpaceChange}
        />
        <span className="ml-auto text-xs text-text-secondary">
          共 {total} 条{loading ? ' · 加载中' : ''}
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.65fr_1fr]">
        <div className="dh-card">
          <div className="dh-card__head">
            <div>
              <h2 className="dh-card__title">资产清单</h2>
              <p className="dh-card__sub">点击任意一行查看列结构、敏感列与血缘</p>
            </div>
            <span className="text-xs text-text-secondary">
              第 {page} / {lastPage} 页
            </span>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>名称</TableHead>
                  <TableHead>物理标识</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>空间</TableHead>
                  <TableHead>列数</TableHead>
                  <TableHead>结构同步</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((row: IDataHubAsset) => (
                  <AssetRow
                    key={row.id}
                    row={row}
                    selected={row.id === selectedId}
                    onSelect={handleRowSelect}
                  />
                ))}
                {items.length === 0 && !loading ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="py-8 text-center text-text-secondary"
                    >
                      没有匹配的资产
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
          <div className="flex items-center justify-between border-t border-border-default px-4 py-2.5 text-xs text-text-secondary">
            <span>
              第 {page} / {lastPage} 页 · 共 {total} 条
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={handlePrevPage}
              >
                上一页
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= lastPage}
                onClick={handleNextPage}
              >
                下一页
              </Button>
            </div>
          </div>
        </div>

        <div className="dh-card">
          <div className="dh-card__head">
            <h2 className="dh-card__title">资产详情</h2>
          </div>
          <div className="dh-card__pad">
            {selectedId ? (
              <AssetDetail asset={asset} onClose={handleCloseDetail} />
            ) : (
              <div className="dh-empty-box">
                <span className="dh-empty-icon">
                  <Layers className="size-5" />
                </span>
                <p>点击左侧任意一行查看列结构、敏感列标记，以及该资产的上下游血缘。</p>
              </div>
            )}
          </div>
        </div>
      </div>

      <SpaceMapPanel />
    </DataHubShell>
  );
}

const EMPTY_SPACE = { space_id: '', dept_id: '', name: '', note: '' };

/**
 * 空间 → 部门映射。
 *
 * 行级规则写的是"这一列要等于调用者的部门"，中台据此把调用方的 space_ids 翻译成
 * dept_id。这张表就是翻译表：没有它，规则只能靠 space:dept-<id> 这种命名约定。
 */
function SpaceMapPanel() {
  const [form, setForm] = useState(EMPTY_SPACE);
  const [message, setMessage] = useState('');
  const { data: spaces } = useListDataHubSpaces();
  const { upsertSpace, loading: saving } = useUpsertDataHubSpace();
  const { deleteSpace } = useDeleteDataHubSpace();

  const handleSpaceIdChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setForm((current) => ({ ...current, space_id: event.target.value }));
    },
    [],
  );

  const handleDeptIdChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setForm((current) => ({ ...current, dept_id: event.target.value }));
    },
    [],
  );

  const handleNameChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setForm((current) => ({ ...current, name: event.target.value }));
    },
    [],
  );

  const handleSave = useCallback(async () => {
    setMessage('');
    if (!form.space_id.trim() || !form.dept_id.trim()) {
      setMessage('space_id 与 dept_id 都要填');
      return;
    }
    try {
      await upsertSpace({
        space_id: form.space_id.trim(),
        dept_id: form.dept_id.trim(),
        name: form.name.trim() || undefined,
      });
      setForm(EMPTY_SPACE);
      setMessage('映射已保存');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败');
    }
  }, [form, upsertSpace]);

  const handleDelete = useCallback(
    async (spaceId: string) => {
      setMessage('');
      try {
        await deleteSpace(spaceId);
        setMessage('映射已删除');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '删除失败');
      }
    },
    [deleteSpace],
  );

  return (
    <section className="dh-card">
      <div className="dh-card__head">
        <div>
          <h2 className="dh-card__title">空间 → 部门映射</h2>
          <p className="dh-card__sub">
            行级规则要求&ldquo;被调用者所属部门&rdquo;时，中台用这张表把 space_ids 翻译成 dept_id；
            没有映射且空间名不是 space:dept-&lt;id&gt; 形式时，查询会被拒绝而不是放开。
          </p>
        </div>
        {message ? (
          <span className="text-xs font-medium text-accent-primary">
            {message}
          </span>
        ) : null}
      </div>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>空间</TableHead>
              <TableHead>部门</TableHead>
              <TableHead>名称</TableHead>
              <TableHead>备注</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(spaces ?? []).map((row: IDataHubSpace) => (
              <SpaceMapRow key={row.id} row={row} onDelete={handleDelete} />
            ))}
            {(spaces ?? []).length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-text-secondary">
                  还没有映射。行级规则会退回到 space:dept-&lt;id&gt; 命名约定。
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border-default px-4 py-3">
        <Input
          className="w-56"
          placeholder="space:dept-103"
          value={form.space_id}
          onChange={handleSpaceIdChange}
        />
        <Input
          className="w-32"
          placeholder="dept_id，如 103"
          value={form.dept_id}
          onChange={handleDeptIdChange}
        />
        <Input
          className="w-40"
          placeholder="名称（可空）"
          value={form.name}
          onChange={handleNameChange}
        />
        <Button size="sm" onClick={handleSave} disabled={saving}>
          {saving ? '保存中…' : '新增 / 更新映射'}
        </Button>
      </div>
    </section>
  );
}

function SpaceMapRow({
  row,
  onDelete,
}: {
  row: IDataHubSpace;
  onDelete: (spaceId: string) => void;
}) {
  const handleDeleteClick = useCallback(() => {
    onDelete(row.space_id);
  }, [onDelete, row.space_id]);

  return (
    <TableRow>
      <TableCell className="font-mono text-xs">{row.space_id}</TableCell>
      <TableCell>{row.dept_id}</TableCell>
      <TableCell className="text-text-secondary">{row.name || '-'}</TableCell>
      <TableCell className="text-text-secondary">{row.note || '-'}</TableCell>
      <TableCell>
        <Button variant="ghost" size="sm" onClick={handleDeleteClick}>
          删除
        </Button>
      </TableCell>
    </TableRow>
  );
}

function AssetRow({
  row,
  selected,
  onSelect,
}: {
  row: IDataHubAsset;
  selected: boolean;
  onSelect: (row: IDataHubAsset) => void;
}) {
  const handleClick = useCallback(() => {
    onSelect(row);
  }, [onSelect, row]);

  return (
    <TableRow
      className={selected ? 'dh-row-active cursor-pointer' : 'cursor-pointer'}
      onClick={handleClick}
    >
      <TableCell className="font-medium">{row.name}</TableCell>
      <TableCell className="text-text-secondary">{row.physical_ref}</TableCell>
      <TableCell>
        <Badge variant="secondary">{row.asset_type}</Badge>
      </TableCell>
      <TableCell className="text-text-secondary">
        {(row.space_ids ?? []).join(', ') || '租户内公开'}
      </TableCell>
      <TableCell>{row.column_count ?? 0}</TableCell>
      <TableCell className="text-text-secondary">
        {row.last_synced_at ?? '-'}
      </TableCell>
    </TableRow>
  );
}

function AssetDetail({
  asset,
  onClose,
}: {
  asset?: IDataHubAsset;
  onClose: () => void;
}) {
  const basePath = useDataHubBasePath();
  if (!asset || !asset.id) {
    return <p className="text-sm text-text-secondary">加载中…</p>;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{asset.name}</h2>
          <p className="text-sm text-text-secondary">{asset.physical_ref}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          关闭
        </Button>
      </div>
      <div className="flex flex-wrap gap-1">
        <Badge variant="secondary">{asset.asset_type}</Badge>
        <Badge variant="secondary">{asset.source_type}</Badge>
        <Badge variant="secondary">{asset.status}</Badge>
      </div>
      <p className="text-sm text-text-secondary">
        {asset.description || '暂无描述'}
      </p>
      <Link
        className="inline-block text-sm text-accent-primary underline"
        to={`${basePath}/lineage?ref=${encodeURIComponent(asset.physical_ref)}`}
      >
        查看该资产的血缘与使用方
      </Link>
      <AssetEditPanel key={asset.id} asset={asset} />
      <div className="max-h-96 overflow-auto rounded border border-border-button">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>列</TableHead>
              <TableHead>类型</TableHead>
              <TableHead>敏感</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(asset.columns ?? []).map((column) => (
              <TableRow key={column.column_name}>
                <TableCell>
                  {column.column_name}
                  {column.is_primary_key ? ' · PK' : ''}
                </TableCell>
                <TableCell className="text-text-secondary">
                  {column.data_type}
                </TableCell>
                <TableCell>
                  {column.sensitivity && column.sensitivity !== 'NONE' ? (
                    <Badge variant="destructive">{column.sensitivity}</Badge>
                  ) : (
                    '-'
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
/**
 * 资产的空间标签与结构同步。
 *
 * 空间标签决定"谁能看到这条资产"：空数组等于租户内公开，写上 space:dept-100
 * 之后只有带该空间的调用方能在列表、检索和工具里看见它。结构同步会重新读源表，
 * 指纹变了才升 schema 版本，否则只是刷新 last_synced_at。
 */
function AssetEditPanel({ asset }: { asset: IDataHubAsset }) {
  const [spaceText, setSpaceText] = useState((asset.space_ids ?? []).join(','));
  const [message, setMessage] = useState('');
  const { updateAsset, loading: saving } = useUpdateDataHubAsset();
  const { syncAsset, loading: syncing } = useSyncDataHubAsset();

  const handleSpaceChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setSpaceText(event.target.value);
    },
    [],
  );

  const handleSave = useCallback(async () => {
    setMessage('');
    const spaceIds = spaceText
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    try {
      await updateAsset({ assetId: asset.id, body: { space_ids: spaceIds } });
      setMessage('空间标签已保存');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '保存失败');
    }
  }, [asset.id, spaceText, updateAsset]);

  const handleSync = useCallback(async () => {
    setMessage('');
    try {
      const next = await syncAsset(asset.id);
      setMessage(
        next.column_count
          ? `结构已同步，当前 ${next.column_count} 列`
          : '结构无变化',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '同步失败');
    }
  }, [asset.id, syncAsset]);

  return (
    <div className="rounded-md border border-border-button p-3">
      <p className="text-xs text-text-secondary">空间标签（逗号分隔）</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Input
          className="w-72"
          placeholder="space:dept-100,space:dept-101"
          value={spaceText}
          onChange={handleSpaceChange}
        />
        <Button size="sm" onClick={handleSave} disabled={saving}>
          {saving ? '保存中…' : '保存空间'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={handleSync}
          disabled={syncing}
        >
          {syncing ? '同步中…' : '同步结构'}
        </Button>
        {message ? (
          <span className="text-sm text-accent-primary">{message}</span>
        ) : null}
      </div>
    </div>
  );
}
