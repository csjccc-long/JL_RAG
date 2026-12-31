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

import request from '@/utils/next-request';

/**
 * 数据中台接口前缀。
 *
 * 后端 datahub_api.py / datahub_metric_api.py / datahub_governance_api.py 由蓝图
 * 统一挂在 /api/v1/datahub 下，因此这里用同一个常量，新增端点只改这一处。
 */
export const DATAHUB_API = '/api/v1/datahub';

const datahubService = {
  listAssets: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/assets`, { params }),
  searchAssets: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/assets/search`, { params }),
  getAsset: (assetId: string) =>
    request.get(`${DATAHUB_API}/assets/${assetId}`),
  updateAsset: (assetId: string, body: Record<string, unknown>) =>
    request.put(`${DATAHUB_API}/assets/${assetId}`, body),
  syncAsset: (assetId: string) =>
    request.post(`${DATAHUB_API}/assets/${assetId}/sync`, {}),
  listMetrics: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/metrics`, { params }),
  getMetric: (metricRef: string) =>
    request.get(`${DATAHUB_API}/metrics/${metricRef}`),
  updateMetric: (metricRef: string, body: Record<string, unknown>) =>
    request.patch(`${DATAHUB_API}/metrics/${metricRef}`, body),
  runMetric: (metricRef: string, body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/metrics/${metricRef}/run`, body),
  previewMetric: (metricRef: string, body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/metrics/${metricRef}/preview`, body),
  addMetricVersion: (metricRef: string, body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/metrics/${metricRef}/versions`, body),
  activateMetricVersion: (metricRef: string, version: number) =>
    request.post(
      `${DATAHUB_API}/metrics/${metricRef}/versions/${version}/activate`,
      {},
    ),
  reconcileMetric: (metricRef: string, body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/metrics/${metricRef}/reconcile`, body),
  getLineage: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/lineage`, { params }),
  listQualityRules: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/quality/rules`, { params }),
  createQualityRule: (body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/quality/rules`, body),
  deleteQualityRule: (ruleId: string) =>
    request.delete(`${DATAHUB_API}/quality/rules/${ruleId}`),
  runQualityRules: (body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/quality/rules/run`, body),
  listQualityResults: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/quality/results`, { params }),
  getQualitySummary: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/quality/summary`, { params }),
  listEvalRuns: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/eval/runs`, { params }),
  runEval: (body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/eval/run`, body),
  listJobs: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/jobs`, { params }),
  runJob: (body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/jobs/run`, body),
  getCosts: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/costs`, { params }),
  listSpaces: () => request.get(`${DATAHUB_API}/spaces`),
  upsertSpace: (body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/spaces`, body),
  deleteSpace: (spaceId: string) =>
    request.delete(`${DATAHUB_API}/spaces/${encodeURIComponent(spaceId)}`),
  getQualityCoverage: () =>
    request.get(`${DATAHUB_API}/quality/coverage`),
  autogenQualityRules: (body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/quality/rules/autogen`, body),
  listEvalCases: (params: Record<string, unknown>) =>
    request.get(`${DATAHUB_API}/eval/cases`, { params }),
  evalCasesFromLogs: (body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/eval/cases/from_logs`, body),
  setEvalCaseStatus: (caseId: string, status: string) =>
    request.post(`${DATAHUB_API}/eval/cases/${caseId}/status`, { status }),
  bulkSetEvalCaseStatus: (body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/eval/cases/bulk_status`, body),
  listRagasBenchmarks: () => request.get(`${DATAHUB_API}/ragas/benchmarks`),
  listRagasRuns: () => request.get(`${DATAHUB_API}/ragas/runs`),
  getRagasRun: (runId: string) =>
    request.get(`${DATAHUB_API}/ragas/runs/${encodeURIComponent(runId)}`),
  startRagasRun: (body: Record<string, unknown>) =>
    request.post(`${DATAHUB_API}/ragas/runs`, body),
  deleteRagasRun: (runId: string) =>
    request.delete(`${DATAHUB_API}/ragas/runs/${encodeURIComponent(runId)}`),
};

export default datahubService;
