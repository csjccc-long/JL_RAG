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

import { ChangeEvent, useCallback, useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useBulkSetDataHubEvalCaseStatus,
  useGenerateDataHubEvalCases,
  useGetDataHubCosts,
  useListDataHubEvalCases,
  useListDataHubEvalRuns,
  useListDataHubJobs,
  useRunDataHubEval,
  useRunDataHubJob,
  useSetDataHubEvalCaseStatus,
} from '@/hooks/use-datahub-request';
import { IDataHubEvalCase } from '@/interfaces/database/datahub';
import { formatDate } from '@/utils/date';

import { DataHubShell } from './components/datahub-shell';

const JOBS = [
  'quality',
  'freshness',
  'lineage',
  'profile',
  'spaces',
  'eval',
  'all',
];

const DAY_OPTIONS = [7, 30, 90];

interface EvalSuiteRow {
  runId: string;
  total: number;
  passed: number;
  lastDate?: string;
}

/**
 * 运维页。
 *
 * 三块都靠"台账"而不是"当前状态"：任务看 dh_job_run（谁在什么时候跑过、
 * 成功没有），评测看 dh_eval_run（每轮用例通过率），成本看 dh_query_log
 * 的聚合（调用次数、被拒次数、慢在哪）。没有这些表，"每天在跑""评测通过"
 * 就只是口头承诺。
 */
export default function DataHubOperationsPage() {
  const [job, setJob] = useState('quality');
  const [days, setDays] = useState(30);
  const [caseStatus, setCaseStatus] = useState('CANDIDATE');
  const [message, setMessage] = useState('');

  const { data: jobs, loading: jobsLoading } = useListDataHubJobs({ limit: 20 });
  const { data: evalRuns } = useListDataHubEvalRuns({ limit: 300 });
  const { data: costs } = useGetDataHubCosts({ days });
  const caseParams = useMemo(
    () => ({ status: caseStatus || undefined }),
    [caseStatus],
  );
  const { data: cases, loading: casesLoading } =
    useListDataHubEvalCases(caseParams);
  const { runJob, loading: jobRunning } = useRunDataHubJob();
  const { runEval, loading: evalRunning } = useRunDataHubEval();
  const { generateCases, loading: generating } =
    useGenerateDataHubEvalCases();
  const { setCaseStatus: setEvalCaseStatus } =
    useSetDataHubEvalCaseStatus();
  const { bulkSetCaseStatus, loading: bulkUpdating } =
    useBulkSetDataHubEvalCaseStatus();

  const suites = useMemo(() => {
    const map: Record<string, EvalSuiteRow> = {};
    for (const row of evalRuns ?? []) {
      const suite = map[row.run_id] ?? {
        runId: row.run_id,
        total: 0,
        passed: 0,
      };
      suite.total += 1;
      suite.passed += row.passed ? 1 : 0;
      suite.lastDate = row.create_date ?? suite.lastDate;
      map[row.run_id] = suite;
    }
    return Object.values(map).sort((left, right) =>
      String(right.lastDate ?? '').localeCompare(String(left.lastDate ?? '')),
    );
  }, [evalRuns]);

  const handleJobChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setJob(event.target.value);
    },
    [],
  );

  const handleDaysChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setDays(Number(event.target.value));
    },
    [],
  );

  const handleRunJob = useCallback(async () => {
    setMessage('');
    try {
      const result = await runJob({ job });
      setMessage(
        `任务 ${job} 完成：${(result as { status?: string }).status ?? 'OK'}`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '任务失败');
    }
  }, [job, runJob]);

  const handleRunEval = useCallback(async () => {
    setMessage('');
    try {
      const suite = await runEval({});
      setMessage(
        `评测完成：${suite.passed ?? 0}/${suite.total ?? 0} 通过（run_id=${suite.run_id ?? '-'}）`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '评测失败');
    }
  }, [runEval]);

  const handleCaseStatusChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      setCaseStatus(event.target.value);
    },
    [],
  );

  const handleGenerateCases = useCallback(async () => {
    setMessage('');
    try {
      const result = await generateCases({ limit: 20 });
      setMessage(
        `候选生成：新增 ${result.created_count ?? 0} 条，跳过 ${result.skipped_count ?? 0} 条，候选共 ${result.candidate_total ?? 0} 条`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '生成失败');
    }
  }, [generateCases]);

  const handleCaseActivate = useCallback(
    async (caseId: string) => {
      setMessage('');
      try {
        await setEvalCaseStatus({ caseId, status: 'ACTIVE' });
        setMessage('已启用，下一轮评测会执行');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '启用失败');
      }
    },
    [setEvalCaseStatus],
  );

  const handleCaseArchive = useCallback(
    async (caseId: string) => {
      setMessage('');
      try {
        await setEvalCaseStatus({ caseId, status: 'ARCHIVED' });
        setMessage('已归档');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '归档失败');
      }
    },
    [setEvalCaseStatus],
  );


  const handleBulkActivate = useCallback(async () => {
    setMessage('');
    try {
      const result = await bulkSetCaseStatus({
        status: 'ACTIVE',
        fromStatus: caseStatus || undefined,
      });
      setMessage(`批量启用：${result.updated ?? 0} 条`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '批量启用失败');
    }
  }, [bulkSetCaseStatus, caseStatus]);

  const handleBulkArchive = useCallback(async () => {
    setMessage('');
    try {
      const result = await bulkSetCaseStatus({
        status: 'ARCHIVED',
        fromStatus: caseStatus || undefined,
      });
      setMessage(`批量归档：${result.updated ?? 0} 条`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '批量归档失败');
    }
  }, [bulkSetCaseStatus, caseStatus]);

  const totals = costs?.totals;

  return (
    <DataHubShell
      title="运维与成本"
      description="定时任务台账、问答评测通过率，以及中台工具被调用/被拒绝的用量统计。"
    >
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-9 rounded-md border border-border-button bg-bg-base px-2 text-sm"
          value={job}
          onChange={handleJobChange}
        >
          {JOBS.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <Button size="sm" onClick={handleRunJob} disabled={jobRunning}>
          {jobRunning ? '执行中…' : '立即执行任务'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={handleRunEval}
          disabled={evalRunning}
        >
          {evalRunning ? '评测中…' : '跑一遍评测套件'}
        </Button>
        {message ? (
          <span className="text-sm text-accent-primary">{message}</span>
        ) : null}
      </div>

      <section className="mt-4">
        <h2 className="text-sm font-semibold">定时任务（最近 20 次）</h2>
        <div className="mt-2 rounded-md border border-border-button">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>任务</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>开始</TableHead>
                <TableHead>结束</TableHead>
                <TableHead>错误</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(jobs ?? []).map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-medium">{row.job}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        row.status === 'SUCCESS' ? 'secondary' : 'destructive'
                      }
                    >
                      {row.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-text-secondary">
                    {row.started_at ? formatDate(row.started_at) : '-'}
                  </TableCell>
                  <TableCell className="text-text-secondary">
                    {row.finished_at ? formatDate(row.finished_at) : '-'}
                  </TableCell>
                  <TableCell className="text-text-secondary">
                    {row.error_message || '-'}
                  </TableCell>
                </TableRow>
              ))}
              {(jobs ?? []).length === 0 && !jobsLoading ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-text-secondary">
                    还没有任务记录。容器内的 datahub_scheduler 会在整点/凌晨触发。
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="mt-4">
        <h2 className="text-sm font-semibold">评测套件</h2>
        <div className="mt-2 rounded-md border border-border-button">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>run_id</TableHead>
                <TableHead>通过 / 总数</TableHead>
                <TableHead>通过率</TableHead>
                <TableHead>时间</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {suites.map((suite) => (
                <TableRow key={suite.runId}>
                  <TableCell className="font-mono text-xs">
                    {suite.runId}
                  </TableCell>
                  <TableCell>
                    {suite.passed} / {suite.total}
                  </TableCell>
                  <TableCell>
                    {suite.total > 0
                      ? `${Math.round((suite.passed / suite.total) * 100)}%`
                      : '-'}
                  </TableCell>
                  <TableCell className="text-text-secondary">
                    {suite.lastDate ? formatDate(suite.lastDate) : '-'}
                  </TableCell>
                </TableRow>
              ))}
              {suites.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-text-secondary">
                    还没有评测记录。
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">评测用例</h2>
          <div className="flex items-center gap-2">
            <select
              className="h-8 rounded-md border border-border-button bg-bg-base px-2 text-sm"
              value={caseStatus}
              onChange={handleCaseStatusChange}
            >
              <option value="CANDIDATE">候选（待确认）</option>
              <option value="ACTIVE">已启用</option>
              <option value="ARCHIVED">已归档</option>
              <option value="">全部</option>
            </select>
            {caseStatus && caseStatus !== 'ACTIVE' ? (
              <Button
                size="sm"
                variant="outline"
                onClick={handleBulkActivate}
                disabled={bulkUpdating}
              >
                批量启用当前列表
              </Button>
            ) : null}
            {caseStatus && caseStatus !== 'ARCHIVED' ? (
              <Button
                size="sm"
                variant="outline"
                onClick={handleBulkArchive}
                disabled={bulkUpdating}
              >
                批量归档当前列表
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              onClick={handleGenerateCases}
              disabled={generating}
            >
              {generating ? '生成中…' : '从真实问题生成候选用例'}
            </Button>
          </div>
        </div>
        <p className="mt-1 text-xs text-text-secondary">
          候选来自 dh_query_log 里被拒或查不到数据的问题——这些正是问题本身，
          确认后再点“启用”，下一轮评测才会执行。
        </p>
        <div className="mt-2 rounded-md border border-border-button">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>问题</TableHead>
                <TableHead>期望</TableHead>
                <TableHead>来源</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>创建</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(cases ?? []).map((item: IDataHubEvalCase) => (
                <EvalCaseRow
                  key={item.id}
                  item={item}
                  onActivate={handleCaseActivate}
                  onArchive={handleCaseArchive}
                />
              ))}
              {(cases ?? []).length === 0 && !casesLoading ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-text-secondary">
                    没有用例。先积累一些问答，再点“从真实问题生成候选用例”。
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="mt-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">用量与成本</h2>
          <select
            className="h-8 rounded-md border border-border-button bg-bg-base px-2 text-sm"
            value={days}
            onChange={handleDaysChange}
          >
            {DAY_OPTIONS.map((item) => (
              <option key={item} value={item}>
                最近 {item} 天
              </option>
            ))}
          </select>
        </div>
        <div className="mt-2 grid gap-2 md:grid-cols-3 xl:grid-cols-6">
          <StatCard label="调用次数" value={totals?.calls ?? 0} />
          <StatCard label="返回行数" value={totals?.rows ?? 0} />
          <StatCard label="被拒次数" value={totals?.denied ?? 0} />
          <StatCard label="平均耗时" value={`${totals?.avg_latency_ms ?? 0} ms`} />
          <StatCard label="最大耗时" value={`${totals?.max_latency_ms ?? 0} ms`} />
          <StatCard label="使用者数" value={totals?.distinct_users ?? 0} />
        </div>
        <div className="mt-2 grid gap-4 xl:grid-cols-2">
          <div className="rounded-md border border-border-button">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>工具</TableHead>
                  <TableHead>调用</TableHead>
                  <TableHead>行数</TableHead>
                  <TableHead>被拒</TableHead>
                  <TableHead>平均耗时</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(costs?.by_tool ?? []).map((row) => (
                  <TableRow key={row.tool}>
                    <TableCell className="font-medium">{row.tool}</TableCell>
                    <TableCell>{row.calls}</TableCell>
                    <TableCell>{row.rows ?? 0}</TableCell>
                    <TableCell>{row.denied ?? 0}</TableCell>
                    <TableCell className="text-text-secondary">
                      {row.avg_latency_ms ?? 0} ms
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="rounded-md border border-border-button">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>被问最多的对象</TableHead>
                  <TableHead>工具</TableHead>
                  <TableHead>次数</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(costs?.top_targets ?? []).map((row) => (
                  <TableRow key={`${row.tool}-${row.target}`}>
                    <TableCell className="text-text-secondary">
                      {row.target || '-'}
                    </TableCell>
                    <TableCell>{row.tool}</TableCell>
                    <TableCell>{row.calls}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </section>
    </DataHubShell>
  );
}

function EvalCaseRow({
  item,
  onActivate,
  onArchive,
}: {
  item: IDataHubEvalCase;
  onActivate: (caseId: string) => void;
  onArchive: (caseId: string) => void;
}) {
  const handleActivateClick = useCallback(() => {
    onActivate(item.id);
  }, [item.id, onActivate]);

  const handleArchiveClick = useCallback(() => {
    onArchive(item.id);
  }, [item.id, onArchive]);

  const expected = item.expected_metric_code
    ? `指标 ${item.expected_metric_code}`
    : item.expected_asset_ref
      ? `资产 ${item.expected_asset_ref}`
      : '-';

  return (
    <TableRow>
      <TableCell className="max-w-md">{item.question}</TableCell>
      <TableCell className="text-text-secondary">{expected}</TableCell>
      <TableCell className="text-xs text-text-secondary">
        {(item.tags ?? []).join(' · ') || '-'}
      </TableCell>
      <TableCell>
        <Badge variant={item.status === 'ACTIVE' ? 'secondary' : 'outline'}>
          {item.status}
        </Badge>
      </TableCell>
      <TableCell className="text-text-secondary">
        {item.create_date ? formatDate(item.create_date) : '-'}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {item.status !== 'ACTIVE' ? (
          <Button variant="ghost" size="sm" onClick={handleActivateClick}>
            启用
          </Button>
        ) : null}
        {item.status !== 'ARCHIVED' ? (
          <Button variant="ghost" size="sm" onClick={handleArchiveClick}>
            归档
          </Button>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

function StatCard({
  label,
  value,
}: {
  label: string;
  value: number | string;
}) {
  return (
    <div className="rounded-md border border-border-button bg-bg-card px-3 py-2">
      <p className="text-xs text-text-secondary">{label}</p>
      <p className="mt-1 text-lg font-semibold">{value}</p>
    </div>
  );
}
