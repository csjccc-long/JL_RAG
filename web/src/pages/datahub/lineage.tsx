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

import { ChangeEvent, ReactNode, useCallback, useState } from 'react';
import { useSearchParams } from 'react-router';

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
import { useGetDataHubLineage } from '@/hooks/use-datahub-request';
import { IDataHubLineageEdge } from '@/interfaces/database/datahub';

import { DataHubShell } from './components/datahub-shell';

const DEPTH_OPTIONS = [1, 2, 3, 4];

/**
 * 血缘页。
 *
 * ref 接受两种写法：资产的 physical_ref（ry-vue.erp_purchase_order、kb:<id>）
 * 或指标 code（order_fulfillment_rate），后端 _resolve_ref 会把两者归一。
 * 查询串里带 ?ref=… 时直接出结果，方便从资产/指标页点进来。
 *
 * 这里只展示，不提供 rebuild：边由 rebuild_metric_edges（每晚血缘任务）、
 * SQL 解析（datahub_lineage_parse.py）和手工登记三种来源产生。
 */
export default function DataHubLineagePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const paramRef = searchParams.get('ref') ?? '';
  const paramDepth = Number(searchParams.get('depth') ?? '3');

  const [inputRef, setInputRef] = useState(paramRef);
  const [depth, setDepth] = useState(
    DEPTH_OPTIONS.includes(paramDepth) ? paramDepth : 3,
  );

  const { data, loading, error } = useGetDataHubLineage(paramRef, depth);

  const handleRefChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setInputRef(event.target.value);
    },
    [],
  );

  const handleDepthChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setDepth(Number(event.target.value));
      if (paramRef) {
        setSearchParams({ ref: paramRef, depth: event.target.value });
      }
    },
    [paramRef, setSearchParams],
  );

  const handleSubmit = useCallback(() => {
    const next = inputRef.trim();
    if (!next) {
      return;
    }
    setSearchParams({ ref: next, depth: String(depth) });
  }, [depth, inputRef, setSearchParams]);

  const upstream = data?.upstream ?? [];
  const downstream = data?.downstream ?? [];

  return (
    <DataHubShell
      title="血缘"
      description="一个资产/指标从哪来、被谁用。上游是数据来源，下游是消费方（指标、工具、报表）。"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="w-[420px]"
          placeholder="资产 physical_ref 或指标 code，例如 ry-vue.erp_purchase_order"
          value={inputRef}
          onChange={handleRefChange}
        />
        <select
          className="h-9 rounded-md border border-border-button bg-bg-base px-2 text-sm"
          value={depth}
          onChange={handleDepthChange}
        >
          {DEPTH_OPTIONS.map((item) => (
            <option key={item} value={item}>
              {item} 层
            </option>
          ))}
        </select>
        <Button size="sm" disabled={loading} onClick={handleSubmit}>
          {loading ? '查询中…' : '查询'}
        </Button>
        <span className="text-sm text-text-secondary">
          {loading ? '' : `上游 ${upstream.length} 条 / 下游 ${downstream.length} 条`}
        </span>
      </div>

      {error ? (
        <p className="mt-3 text-sm text-state-error">{error.message}</p>
      ) : null}

      {!paramRef ? (
        <p className="mt-4 text-sm text-text-secondary">
          输入资产或指标后查询；也可以从资产目录、指标卡点「血缘」直接跳进来。
        </p>
      ) : null}

      {paramRef && !loading && !error ? (
        <div className="mt-4 space-y-4">
          <div className="rounded-md border border-border-button bg-bg-card p-3 text-sm">
            {data?.answer || '没有找到血缘记录'}
          </div>

          {(data?.usage ?? []).length ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-text-secondary">
              <span>使用情况：</span>
              {(data?.usage ?? []).map((item) => (
                <Badge key={item.tool} variant="secondary">
                  {item.tool} · {item.calls} 次
                </Badge>
              ))}
            </div>
          ) : null}

          <EdgeSection title="上游（数据来源）" edges={upstream} empty="没有上游边" />
          <EdgeSection
            title="下游（消费方）"
            edges={downstream}
            empty="还没有下游边——指标一旦被 query_metric 调用，每晚的使用边任务会补上"
          />

          <Section title="相关资产的质量规则（最新一次运行结果）">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>规则</TableHead>
                  <TableHead>类型</TableHead>
                  <TableHead>列</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>检查时间</TableHead>
                  <TableHead>说明</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(data?.quality ?? []).map((row) => (
                  <TableRow key={row.rule_id}>
                    <TableCell>{row.name || row.rule_id}</TableCell>
                    <TableCell>{row.rule_type}</TableCell>
                    <TableCell>{row.column_name || '-'}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          row.status === 'PASS' ? 'secondary' : 'destructive'
                        }
                      >
                        {row.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-text-secondary">
                      {row.checked_at || '-'}
                    </TableCell>
                    <TableCell className="max-w-[320px] truncate text-text-secondary">
                      {row.message || '-'}
                    </TableCell>
                  </TableRow>
                ))}
                {(data?.quality ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="text-center text-text-secondary"
                    >
                      该资产没有质量规则，或规则还没跑过
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </Section>
        </div>
      ) : null}
    </DataHubShell>
  );
}

function EdgeSection({
  title,
  edges,
  empty,
}: {
  title: string;
  edges: IDataHubLineageEdge[];
  empty: string;
}) {
  return (
    <Section title={title}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>来源</TableHead>
            <TableHead>去向</TableHead>
            <TableHead>类型</TableHead>
            <TableHead>置信度</TableHead>
            <TableHead>依据</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {edges.map((edge, index) => (
            <TableRow key={`${edge.from_ref}-${edge.to_ref}-${index}`}>
              <TableCell>
                <div className="font-medium">{edge.from_ref}</div>
                <div className="text-xs text-text-secondary">{edge.from_type}</div>
              </TableCell>
              <TableCell>
                <div className="font-medium">{edge.to_ref}</div>
                <div className="text-xs text-text-secondary">{edge.to_type}</div>
              </TableCell>
              <TableCell>
                <Badge variant="secondary">{edge.edge_type}</Badge>
              </TableCell>
              <TableCell>{edge.confidence ?? '-'}</TableCell>
              <TableCell className="max-w-[420px] truncate text-text-secondary">
                {edge.evidence || '-'}
              </TableCell>
            </TableRow>
          ))}
          {edges.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={5}
                className="text-center text-text-secondary"
              >
                {empty}
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </Table>
    </Section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-md border border-border-button p-4">
      <h3 className="mb-2 text-sm font-medium text-text-secondary">{title}</h3>
      {children}
    </section>
  );
}