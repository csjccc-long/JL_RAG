// 从智能体画布的 DSL 中抽出多智能体团队节点。
//
// 后端 /v1/agents 列表接口不返回 dsl，所以团队信息只能逐个取详情后解析
// components 里的 AgentTeam 节点。这里保持纯函数，便于单测。

import {
  AgentTeamProcess,
  DSL,
  IAgentTeamForm,
  IAgentTeamTask,
  IAgentTeamWorker,
} from '@/interfaces/database/agent';

export const AGENT_TEAM_COMPONENT_NAME = 'AgentTeam';

export interface IAgentTeamNodeConfig {
  componentId: string;
  process: AgentTeamProcess;
  workers: IAgentTeamWorker[];
  tasks: IAgentTeamTask[];
  judge: string;
  managerLlmId: string;
  plannerName: string;
  plannerRole: string;
  hasPlanner: boolean;
  maxDelegations: number;
  maxDepth: number;
}

export interface IAgentTeamSummary extends IAgentTeamNodeConfig {
  agentId: string;
  agentTitle: string;
}

const DEFAULT_PROCESS: AgentTeamProcess = 'hierarchical';

const normalizeWorkers = (value: unknown): IAgentTeamWorker[] => {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (worker): worker is IAgentTeamWorker =>
      !!worker && typeof worker === 'object' && typeof (worker as any).id === 'string',
  );
};

const normalizeTasks = (value: unknown): IAgentTeamTask[] => {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (task): task is IAgentTeamTask =>
      !!task && typeof task === 'object' && typeof (task as any).task === 'string',
  );
};

const normalizeProcess = (value: unknown): AgentTeamProcess => {
  const processes: AgentTeamProcess[] = [
    'sequential',
    'hierarchical',
    'parallel',
    'vote',
    'debate',
    'consensus',
  ];
  return processes.includes(value as AgentTeamProcess)
    ? (value as AgentTeamProcess)
    : DEFAULT_PROCESS;
};

export const extractTeamNodes = (
  dsl?: Partial<DSL> | null,
): IAgentTeamNodeConfig[] => {
  const components = dsl?.components;
  if (!components || typeof components !== 'object') return [];

  return Object.entries(components).flatMap(([componentId, operator]) => {
    const obj = operator?.obj;
    if (!obj || obj.component_name !== AGENT_TEAM_COMPONENT_NAME) return [];

    const params = (obj.params ?? {}) as Partial<IAgentTeamForm>;
    const managerObj = (params.manager ?? {}) as Record<string, any>;
    const managerParams = (managerObj.params ?? managerObj) as Record<string, any>;
    const managerLlmId =
      typeof managerParams?.llm_id === 'string'
        ? (managerParams.llm_id as string)
        : '';
    const hasPlanner =
      !!managerParams &&
      typeof managerParams === 'object' &&
      Object.keys(managerParams).length > 0;
    const plannerName =
      (typeof managerObj.name === 'string' && managerObj.name.trim()) ||
      (typeof managerParams?.name === 'string' && managerParams.name.trim()) ||
      '规划统筹 Bot';
    const plannerRole =
      (typeof managerObj.role === 'string' && managerObj.role.trim()) ||
      '规划统筹 Bot';

    return [
      {
        componentId,
        process: normalizeProcess(params.process),
        workers: normalizeWorkers(params.workers),
        tasks: normalizeTasks(params.tasks),
        judge: typeof params.judge === 'string' ? params.judge : '',
        managerLlmId,
        plannerName,
        plannerRole,
        hasPlanner,
        maxDelegations:
          typeof params.max_delegations === 'number' ? params.max_delegations : 8,
        maxDepth: typeof params.max_depth === 'number' ? params.max_depth : 3,
      },
    ];
  });
};
