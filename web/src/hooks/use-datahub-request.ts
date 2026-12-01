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

import {
  IDataHubAsset,
  IDataHubAssetList,
  IDataHubJobRun,
  IDataHubLineage,
  IDataHubMetric,
  IDataHubMetricList,
  IDataHubCosts,
  IDataHubEvalRun,
  IDataHubEvalSuite,
  IDataHubMetricRun,
  IDataHubQualityItem,
  IDataHubQualityResult,
  IDataHubQualityRule,
  IDataHubQualityRun,
  IDataHubSpace,
  IDataHubQualityCoverage,
  IDataHubAutogenResult,
  IDataHubEvalCase,
  IDataHubEvalFromLogs,
} from '@/interfaces/database/datahub';
import datahubService from '@/services/datahub-service';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

/**
 * 数据中台的 query key 工厂。
 *
 * 资产/指标/血缘三页共用：任何一次 mutate 之后用同一个工厂 invalidate，
 * 避免手写数组出现结构和调用方不一致导致的缓存不刷新。
 */
export const DataHubKeys = {
  all: ['datahub'] as const,
  assets: (params: Record<string, unknown>) =>
    [...DataHubKeys.all, 'assets', params] as const,
  asset: (assetId: string) =>
    [...DataHubKeys.all, 'asset', assetId] as const,
  metrics: (params: Record<string, unknown>) =>
    [...DataHubKeys.all, 'metrics', params] as const,
  metric: (metricRef: string) =>
    [...DataHubKeys.all, 'metric', metricRef] as const,
  lineage: (ref: string, depth: number) =>
    [...DataHubKeys.all, 'lineage', ref, depth] as const,
  quality: (params: Record<string, unknown>) =>
    [...DataHubKeys.all, 'quality', params] as const,
  jobs: (params: Record<string, unknown>) =>
    [...DataHubKeys.all, 'jobs', params] as const,
  qualityRules: (params: Record<string, unknown>) =>
    [...DataHubKeys.all, 'quality-rules', params] as const,
  qualityResults: (params: Record<string, unknown>) =>
    [...DataHubKeys.all, 'quality-results', params] as const,
  evalRuns: (params: Record<string, unknown>) =>
    [...DataHubKeys.all, 'eval-runs', params] as const,
  costs: (params: Record<string, unknown>) =>
    [...DataHubKeys.all, 'costs', params] as const,
  spaces: () => [...DataHubKeys.all, 'spaces'] as const,
  qualityCoverage: () => [...DataHubKeys.all, 'quality-coverage'] as const,
  evalCases: (params: Record<string, unknown>) =>
    [...DataHubKeys.all, 'eval-cases', params] as const,
};

/** 资产目录列表（支持关键词、类型、连接、空间过滤） */
export const useListDataHubAssets = (params: Record<string, unknown>) => {
  const { data, isFetching } = useQuery<IDataHubAssetList>({
    queryKey: DataHubKeys.assets(params),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.listAssets(params);
      return data?.data ?? { total: 0, items: [], page: 1, page_size: 30 };
    },
  });

  return { data, loading: isFetching };
};

/** 单个资产（含列元数据与最近一次统计） */
export const useGetDataHubAsset = (assetId: string) => {
  const { data, isFetching } = useQuery<IDataHubAsset>({
    queryKey: DataHubKeys.asset(assetId),
    gcTime: 0,
    enabled: !!assetId,
    queryFn: async () => {
      const { data } = await datahubService.getAsset(assetId);
      return data?.data ?? ({} as IDataHubAsset);
    },
  });

  return { data, loading: isFetching };
};

/** 指标列表 */
export const useListDataHubMetrics = (params: Record<string, unknown>) => {
  const { data, isFetching } = useQuery<IDataHubMetricList>({
    queryKey: DataHubKeys.metrics(params),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.listMetrics(params);
      return data?.data ?? { total: 0, items: [], page: 1, page_size: 50 };
    },
  });

  return { data, loading: isFetching };
};

/** 单个指标（含版本与对账记录） */
export const useGetDataHubMetric = (metricRef: string) => {
  const { data, isFetching } = useQuery<IDataHubMetric>({
    queryKey: DataHubKeys.metric(metricRef),
    gcTime: 0,
    enabled: !!metricRef,
    queryFn: async () => {
      const { data } = await datahubService.getMetric(metricRef);
      return data?.data ?? ({} as IDataHubMetric);
    },
  });

  return { data, loading: isFetching };
};

/** 改指标元数据与访问规则（口径定义本身仍然只增不改） */
export const useUpdateDataHubMetric = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    IDataHubMetric,
    Error,
    { metricRef: string; body: Record<string, unknown> }
  >({
    mutationKey: [...DataHubKeys.all, 'metric-update'] as const,
    mutationFn: async ({ metricRef, body }) => {
      const { data } = await datahubService.updateMetric(metricRef, body);
      return (data?.data ?? {}) as IDataHubMetric;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: DataHubKeys.metric(variables.metricRef),
      });
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'metrics'],
      });
    },
  });

  return { loading: isPending, updateMetric: mutateAsync };
};

/** 执行指标（带调用方空间与行级权限） */
export const useRunDataHubMetric = () => {
  const { isPending, mutateAsync } = useMutation<
    IDataHubMetricRun,
    Error,
    { metricRef: string; body: Record<string, unknown> }
  >({
    mutationKey: [...DataHubKeys.all, 'run'] as const,
    mutationFn: async ({ metricRef, body }) => {
      const { data } = await datahubService.runMetric(metricRef, body);
      return data?.data ?? ({} as IDataHubMetricRun);
    },
  });

  return { loading: isPending, runMetric: mutateAsync };
};

/** 血缘：ref 可为资产 physical_ref 或指标 code */
export const useGetDataHubLineage = (ref: string, depth: number) => {
  const { data, isFetching, error } = useQuery<IDataHubLineage>({
    queryKey: DataHubKeys.lineage(ref, depth),
    gcTime: 0,
    enabled: !!ref,
    queryFn: async () => {
      const { data } = await datahubService.getLineage({ ref, depth });
      return data?.data ?? ({} as IDataHubLineage);
    },
  });

  return {
    data,
    loading: isFetching,
    error: error instanceof Error ? error : undefined,
  };
};

/** 质量规则最新状态 */
export const useGetDataHubQuality = (params: Record<string, unknown>) => {
  const { data, isFetching } = useQuery<IDataHubQualityItem[]>({
    queryKey: DataHubKeys.quality(params),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.getQualitySummary(params);
      return data?.data?.items ?? [];
    },
  });

  return { data, loading: isFetching };
};

/** 定时任务运行历史 + 手动触发 */
export const useListDataHubJobs = (params: Record<string, unknown>) => {
  const { data, isFetching } = useQuery<IDataHubJobRun[]>({
    queryKey: DataHubKeys.jobs(params),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.listJobs(params);
      return data?.data?.items ?? [];
    },
  });

  return { data, loading: isFetching };
};

/** 手动跑一次任务（运维排查用，日常由 Windows 计划任务驱动） */
export const useRunDataHubJob = () => {
  const { isPending, mutateAsync } = useMutation<
    IDataHubJobRun,
    Error,
    { job: string; limit?: number }
  >({
    mutationKey: [...DataHubKeys.all, 'job-run'] as const,
    mutationFn: async (body) => {
      const { data } = await datahubService.runJob(body);
      return data?.data ?? ({} as IDataHubJobRun);
    },
  });

  return { loading: isPending, runJob: mutateAsync };
};
/** 质量规则清单（按资产过滤时传 asset_id） */
export const useListDataHubQualityRules = (params: Record<string, unknown>) => {
  const { data, isFetching } = useQuery<IDataHubQualityRule[]>({
    queryKey: DataHubKeys.qualityRules(params),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.listQualityRules(params);
      return (data?.data?.items ?? []) as IDataHubQualityRule[];
    },
  });

  return { data, loading: isFetching };
};

/** 质量结果流水（最近 N 条，按规则取最新一条即为该规则当前状态） */
export const useGetDataHubQualityResults = (
  params: Record<string, unknown>,
) => {
  const { data, isFetching } = useQuery<IDataHubQualityResult[]>({
    queryKey: DataHubKeys.qualityResults(params),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.listQualityResults(params);
      return (data?.data?.items ?? []) as IDataHubQualityResult[];
    },
  });

  return { data, loading: isFetching };
};

/** 新建质量规则；成功后同时失效规则清单与结果流水 */
export const useCreateDataHubQualityRule = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    IDataHubQualityRule,
    Error,
    Record<string, unknown>
  >({
    mutationKey: [...DataHubKeys.all, 'quality-rule-create'] as const,
    mutationFn: async (body) => {
      const { data } = await datahubService.createQualityRule(body);
      return data?.data ?? ({} as IDataHubQualityRule);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'quality-rules'],
      });
    },
  });

  return { loading: isPending, createRule: mutateAsync };
};

/** 删除（逻辑下架）质量规则 */
export const useDeleteDataHubQualityRule = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    Record<string, unknown>,
    Error,
    string
  >({
    mutationKey: [...DataHubKeys.all, 'quality-rule-delete'] as const,
    mutationFn: async (ruleId) => {
      const { data } = await datahubService.deleteQualityRule(ruleId);
      return data?.data ?? {};
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'quality-rules'],
      });
    },
  });

  return { loading: isPending, deleteRule: mutateAsync };
};

/** 立即执行质量规则（全部或指定 rule_ids） */
export const useRunDataHubQualityRules = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    IDataHubQualityRun,
    Error,
    Record<string, unknown>
  >({
    mutationKey: [...DataHubKeys.all, 'quality-run'] as const,
    mutationFn: async (body) => {
      const { data } = await datahubService.runQualityRules(body);
      return (data?.data ?? {}) as IDataHubQualityRun;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'quality-results'],
      });
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'quality-rules'],
      });
    },
  });

  return { loading: isPending, runRules: mutateAsync };
};

/** 改资产的空间标签、描述或状态 */
export const useUpdateDataHubAsset = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    IDataHubAsset,
    Error,
    { assetId: string; body: Record<string, unknown> }
  >({
    mutationKey: [...DataHubKeys.all, 'asset-update'] as const,
    mutationFn: async ({ assetId, body }) => {
      const { data } = await datahubService.updateAsset(assetId, body);
      return data?.data ?? ({} as IDataHubAsset);
    },
    onSuccess: (asset) => {
      queryClient.invalidateQueries({
        queryKey: DataHubKeys.asset(asset.id ?? ''),
      });
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'assets'],
      });
    },
  });

  return { loading: isPending, updateAsset: mutateAsync };
};

/** 重新读取源表结构，指纹变化时升一个新 schema 版本 */
export const useSyncDataHubAsset = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    IDataHubAsset,
    Error,
    string
  >({
    mutationKey: [...DataHubKeys.all, 'asset-sync'] as const,
    mutationFn: async (assetId) => {
      const { data } = await datahubService.syncAsset(assetId);
      return data?.data ?? ({} as IDataHubAsset);
    },
    onSuccess: (asset) => {
      queryClient.invalidateQueries({
        queryKey: DataHubKeys.asset(asset.id ?? ''),
      });
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'assets'],
      });
    },
  });

  return { loading: isPending, syncAsset: mutateAsync };
};

/** 追加一个指标版本（编译校验通过才落库，激活是另一步） */
export const useAddDataHubMetricVersion = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    Record<string, unknown>,
    Error,
    { metricRef: string; body: Record<string, unknown> }
  >({
    mutationKey: [...DataHubKeys.all, 'metric-version-add'] as const,
    mutationFn: async ({ metricRef, body }) => {
      const { data } = await datahubService.addMetricVersion(metricRef, body);
      return data?.data ?? {};
    },
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({
        queryKey: DataHubKeys.metric(variables.metricRef),
      });
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'metrics'],
      });
    },
  });

  return { loading: isPending, addVersion: mutateAsync };
};

/** 激活某个版本（对账闸门没过会被后端拒绝） */
export const useActivateDataHubMetricVersion = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    Record<string, unknown>,
    Error,
    { metricRef: string; version: number }
  >({
    mutationKey: [...DataHubKeys.all, 'metric-version-activate'] as const,
    mutationFn: async ({ metricRef, version }) => {
      const { data } = await datahubService.activateMetricVersion(
        metricRef,
        version,
      );
      return data?.data ?? {};
    },
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({
        queryKey: DataHubKeys.metric(variables.metricRef),
      });
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'metrics'],
      });
    },
  });

  return { loading: isPending, activateVersion: mutateAsync };
};

/** 登记一期对账（口径值必须由人给出，不能自己算自己） */
export const useReconcileDataHubMetric = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    Record<string, unknown>,
    Error,
    { metricRef: string; body: Record<string, unknown> }
  >({
    mutationKey: [...DataHubKeys.all, 'metric-reconcile'] as const,
    mutationFn: async ({ metricRef, body }) => {
      const { data } = await datahubService.reconcileMetric(metricRef, body);
      return data?.data ?? {};
    },
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({
        queryKey: DataHubKeys.metric(variables.metricRef),
      });
    },
  });

  return { loading: isPending, reconcile: mutateAsync };
};

/** 评测运行历史 */
export const useListDataHubEvalRuns = (params: Record<string, unknown>) => {
  const { data, isFetching } = useQuery<IDataHubEvalRun[]>({
    queryKey: DataHubKeys.evalRuns(params),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.listEvalRuns(params);
      return (data?.data?.items ?? []) as IDataHubEvalRun[];
    },
  });

  return { data, loading: isFetching };
};

/** 跑一遍评测套件（或单条 case） */
export const useRunDataHubEval = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    IDataHubEvalSuite,
    Error,
    Record<string, unknown>
  >({
    mutationKey: [...DataHubKeys.all, 'eval-run'] as const,
    mutationFn: async (body) => {
      const { data } = await datahubService.runEval(body);
      return (data?.data ?? {}) as IDataHubEvalSuite;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'eval-runs'],
      });
    },
  });

  return { loading: isPending, runEval: mutateAsync };
};

/** 用量与成本报表 */
export const useGetDataHubCosts = (params: Record<string, unknown>) => {
  const { data, isFetching } = useQuery<IDataHubCosts>({
    queryKey: DataHubKeys.costs(params),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.getCosts(params);
      return (data?.data ?? {}) as IDataHubCosts;
    },
  });

  return { data, loading: isFetching };
};

/** 空间 → 部门映射清单，行级规则按它取 dept_id */
export const useListDataHubSpaces = () => {
  const { data, isFetching } = useQuery<IDataHubSpace[]>({
    queryKey: DataHubKeys.spaces(),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.listSpaces();
      return (data?.data?.items ?? []) as IDataHubSpace[];
    },
  });

  return { data, loading: isFetching };
};

/** 新增或修改一条空间映射（同一 space_id 覆盖） */
export const useUpsertDataHubSpace = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    IDataHubSpace,
    Error,
    Record<string, unknown>
  >({
    mutationKey: [...DataHubKeys.all, 'space-upsert'] as const,
    mutationFn: async (body) => {
      const { data } = await datahubService.upsertSpace(body);
      return (data?.data ?? {}) as IDataHubSpace;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DataHubKeys.spaces() });
    },
  });

  return { loading: isPending, upsertSpace: mutateAsync };
};

/** 删除一条空间映射 */
export const useDeleteDataHubSpace = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    Record<string, unknown>,
    Error,
    string
  >({
    mutationKey: [...DataHubKeys.all, 'space-delete'] as const,
    mutationFn: async (spaceId) => {
      const { data } = await datahubService.deleteSpace(spaceId);
      return data?.data ?? {};
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DataHubKeys.spaces() });
    },
  });

  return { loading: isPending, deleteSpace: mutateAsync };
};

/** 质量规则覆盖率（多少资产有规则盯着） */
export const useGetDataHubQualityCoverage = () => {
  const { data, isFetching } = useQuery<IDataHubQualityCoverage>({
    queryKey: DataHubKeys.qualityCoverage(),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.getQualityCoverage();
      return (data?.data ?? {}) as IDataHubQualityCoverage;
    },
  });

  return { data, loading: isFetching };
};

/** 由 schema 推荐质量规则；apply=false 只出建议，apply=true 直接落库 */
export const useAutogenDataHubQualityRules = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    IDataHubAutogenResult,
    Error,
    Record<string, unknown>
  >({
    mutationKey: [...DataHubKeys.all, 'quality-autogen'] as const,
    mutationFn: async (body) => {
      const { data } = await datahubService.autogenQualityRules(body);
      return (data?.data ?? {}) as IDataHubAutogenResult;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'quality-rules'],
      });
      queryClient.invalidateQueries({
        queryKey: DataHubKeys.qualityCoverage(),
      });
    },
  });

  return { loading: isPending, autogenRules: mutateAsync };
};

/** 评测用例清单（含待确认的 CANDIDATE） */
export const useListDataHubEvalCases = (params: Record<string, unknown>) => {
  const { data, isFetching } = useQuery<IDataHubEvalCase[]>({
    queryKey: DataHubKeys.evalCases(params),
    gcTime: 0,
    queryFn: async () => {
      const { data } = await datahubService.listEvalCases(params);
      return (data?.data?.items ?? []) as IDataHubEvalCase[];
    },
  });

  return { data, loading: isFetching };
};

/** 从真实查询台账生成候选用例（denied 或 0 行的真实问题） */
export const useGenerateDataHubEvalCases = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    IDataHubEvalFromLogs,
    Error,
    Record<string, unknown>
  >({
    mutationKey: [...DataHubKeys.all, 'eval-from-logs'] as const,
    mutationFn: async (body) => {
      const { data } = await datahubService.evalCasesFromLogs(body);
      return (data?.data ?? {}) as IDataHubEvalFromLogs;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'eval-cases'],
      });
    },
  });

  return { loading: isPending, generateCases: mutateAsync };
};

/** 启用/归档一条评测用例 */
export const useSetDataHubEvalCaseStatus = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    Record<string, unknown>,
    Error,
    { caseId: string; status: string }
  >({
    mutationKey: [...DataHubKeys.all, 'eval-case-status'] as const,
    mutationFn: async ({ caseId, status }) => {
      const { data } = await datahubService.setEvalCaseStatus(caseId, status);
      return data?.data ?? {};
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'eval-cases'],
      });
    },
  });

  return { loading: isPending, setCaseStatus: mutateAsync };
};
/** 批量启用/归档评测用例（按当前筛选状态一次性处理） */
export const useBulkSetDataHubEvalCaseStatus = () => {
  const queryClient = useQueryClient();
  const { isPending, mutateAsync } = useMutation<
    Record<string, unknown>,
    Error,
    { status: string; fromStatus?: string; caseIds?: string[] }
  >({
    mutationKey: [...DataHubKeys.all, 'eval-case-bulk-status'] as const,
    mutationFn: async ({ status, fromStatus, caseIds }) => {
      const { data } = await datahubService.bulkSetEvalCaseStatus({
        status,
        from_status: fromStatus,
        case_ids: caseIds ?? [],
      });
      return data?.data ?? {};
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [...DataHubKeys.all, 'eval-cases'],
      });
    },
  });

  return { loading: isPending, bulkSetCaseStatus: mutateAsync };
};

