/**
 * 离线演示模式（vite build --mode demo，VITE_DEMO=1）。
 *
 * 部署到没有后端的环境时使用：所有 /api/v1 请求都由内置快照
 * （./fixtures.json）回答，聊天补全由本地 SSE 模拟。正常构建下
 * （VITE_DEMO 未设置）本模块只导入、不安装任何东西。
 */
import axios, {
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import request from '@/utils/next-request';
import { DEMO_AGENT_TEMPLATES } from './agent-templates-fixture';
import fixtures from './fixtures.json';

type Json = any;

const DEMO = (import.meta.env.VITE_DEMO as string | undefined) === '1';
const DEMO_TOKEN = 'demo-token';
const DEMO_USER = {
  avatar: null,
  name: 'csjccc.long',
  email: 'csj4fc@gmail.com',
};

const store: {
  datasets: Json[];
  chats: Json[];
  sessions: Record<string, Json[]>;
  agents: Json[];
} = {
  datasets: [...(fixtures as Json).datasets.data],
  chats: [...(fixtures as Json).chats.data.chats],
  sessions: {} as Record<string, Json[]>,
  agents: [...(fixtures as Json).agents.data.canvas],
};

for (const chatId of Object.keys((fixtures as Json).sessions)) {
  store.sessions[chatId] = [...(fixtures as Json).sessions[chatId].data];
}

// 演示第一屏就要看到"协作圆盘"：把投票决策台排到智能体列表最前面，协作台
// 默认选中的团队于是就是它（选了别的团队就没有中间那张圆盘）。
const VOTE_TEAM_ID = 'atdemo000000000000000002';
store.agents.sort((a, b) => (a?.id === VOTE_TEAM_ID ? -1 : 0) - (b?.id === VOTE_TEAM_ID ? -1 : 0));

const ok = (data: Json, extra: Json = {}) => ({ code: 0, data, ...extra });

/**
 * 演示环境里"能改"的设置（默认模型）落在这里：只存浏览器本地，刷新后仍然
 * 保持，否则页面会"提示保存成功、刷新后又变回原样"。
 */
const DEMO_STATE_KEY = 'ragflow-demo-state';

type DemoDefaultModel = {
  model_type: string;
  model_id: string;
  model_name: string;
  model_instance: string;
  model_provider: string;
};

const seedDefaultModels = (): DemoDefaultModel[] => [];

const readDemoState = (): Json => {
  try {
    return JSON.parse(localStorage.getItem(DEMO_STATE_KEY) || '{}');
  } catch {
    return {};
  }
};

const writeDemoState = (patch: Json) => {
  try {
    localStorage.setItem(
      DEMO_STATE_KEY,
      JSON.stringify({ ...readDemoState(), ...patch }),
    );
  } catch {
    // 隐私模式下 localStorage 可能不可用，演示态退回内存
  }
};

let demoDefaultModels: DemoDefaultModel[] =
  readDemoState().defaultModels ?? seedDefaultModels();

const resolveDefaultModelPatch = (body: Json): Json => {
  const modelType = body?.model_type;
  if (!modelType) {
    return { code: 400, message: 'model_type is required' };
  }
  const next = demoDefaultModels.filter((m) => m.model_type !== modelType);
  const modelId = String(body?.model_id ?? '');
  if (modelId) {
    const matched = ((fixtures as Json).models?.data ?? []).find(
      (model: Json) => model.model_id === modelId,
    ) as Json | undefined;
    if (matched) {
      next.push({
        model_type: modelType,
        model_id: modelId,
        model_name: matched.name,
        model_instance: matched.instance_name,
        model_provider: matched.provider_name,
      });
    }
  } else if (body?.model_provider && body?.model_instance && body?.model_name) {
    next.push({
      model_type: modelType,
      model_id: '',
      model_name: body.model_name,
      model_instance: body.model_instance,
      model_provider: body.model_provider,
    });
  }
  demoDefaultModels = next;
  writeDemoState({ defaultModels: demoDefaultModels });
  return ok(true);
};

/** 文件管理页用的演示数据：两个知识库里的文档 + 两个空文件夹。 */
const datasetNameById = (id: string): string =>
  store.datasets.find((item) => (item as Json)?.id === id)?.name ?? '金流知识库';

const DEMO_FOLDERS = [
  '合同与协议',
  '供应商资料',
].map((name, index) => ({
  id: 'demo-folder-' + index,
  name,
  location: name,
  size: 0,
  type: 'folder',
  source_type: 'local',
  parent_id: '',
  created_by: 'demo',
  tenant_id: 'demo',
  create_date: new Date(Date.now() - 86400000 * (index + 3)).toISOString(),
  create_time: Math.floor(Date.now() / 1000) - 86400 * (index + 3),
  update_date: new Date(Date.now() - 86400000 * (index + 3)).toISOString(),
  update_time: Math.floor(Date.now() / 1000) - 86400 * (index + 3),
  has_child_folder: true,
}));

const buildDemoFileList = (): Json[] => {
  const documentMap = (fixtures as Json).documents ?? {};
  const files: Json[] = [];
  for (const datasetId of Object.keys(documentMap)) {
    const docs = documentMap[datasetId]?.data?.docs ?? [];
    for (const doc of docs) {
      files.push({
        id: doc.id,
        name: doc.name,
        location: doc.location ?? doc.name,
        size: doc.size ?? 0,
        type: doc.type ?? 'doc',
        source_type: 'local',
        parent_id: '',
        created_by: 'demo',
        tenant_id: 'demo',
        create_date: doc.create_date,
        create_time: doc.create_time,
        update_date: doc.create_date,
        update_time: doc.create_time,
        kbs_info: [{ kb_id: datasetId, kb_name: datasetNameById(datasetId) }],
        has_child_folder: false,
      });
    }
  }
  return [...DEMO_FOLDERS, ...files];
};

const DEMO_MEMORIES = [
  {
    id: 'demo-memory-1',
    name: 'ERP 业务术语',
    avatar: null,
    description: '沉淀采购、仓储、财务核算与金流对账中的核心业务口径与长期语义记忆。',
    memory_type: ['semantic', 'episodic', 'procedural', 'raw'],
    owner_name: '演示用户',
    permissions: 'team',
    storage_type: 'table',
    forgetting_policy: 'LRU',
    memory_size: 4096,
    create_time: Date.now() - 86400_000 * 12,
    tenant_id: 'demo',
    embd_id: 'bge-large-zh-v1.5@BAAI',
    embd_name: 'bge-large-zh-v1.5',
    llm_id: 'deepseek-chat@DeepSeek',
  },
  {
    id: 'demo-memory-2',
    name: '审批流程偏好',
    avatar: null,
    description: '记录团队在请购、付款、报销与合同会签环节中的常用审批路径与风控偏好。',
    memory_type: ['procedural', 'raw'],
    owner_name: '演示用户',
    permissions: 'me',
    storage_type: 'table',
    forgetting_policy: 'FIFO',
    memory_size: 2048,
    create_time: Date.now() - 86400_000 * 5,
    tenant_id: 'demo',
    embd_id: 'bge-large-zh-v1.5@BAAI',
    embd_name: 'bge-large-zh-v1.5',
    llm_id: 'deepseek-chat@DeepSeek',
  },
];

const makeDemoEmbed = (seed: number, dims = 1024): number[] => {
  const out: number[] = [];
  for (let i = 0; i < dims; i += 1) {
    const v =
      Math.sin((i + 1) * 0.43 + seed * 1.9) * 0.55 +
      Math.cos((i + 1) * 1.17 - seed * 0.7) * 0.35 +
      Math.sin((i + 1) * 2.61 + seed * 3.1) * 0.1;
    out.push(Number(v.toFixed(4)));
  }
  return out;
};

const DEMO_MEMORY_MESSAGES: Record<
  string,
  Array<{
    message_id: number;
    message_type: 'semantic' | 'episodic' | 'procedural' | 'raw';
    agent_name: string;
    session_id: string;
    source_id: string;
    valid_at: string;
    status: boolean;
    content: string;
  }>
> = {
  'demo-memory-1': [
    {
      message_id: 1001,
      message_type: 'semantic',
      agent_name: '采购顾问 Agent',
      session_id: 'sess-erp-20261218-a',
      source_id: '《采购管理制度_2026》§4.2',
      valid_at: '2026-12-18 10:15',
      status: true,
      content:
        '【安全库存口径】常用 A/B 类生产物料的安全库存下限统一为 30 天滚动平均消耗量（含 5 天供应商在途缓冲）。\n\n当 ERP 实时可用库存跌破该阈值时，系统会自动标记为「低库存预警」，由仓储主管发起补货请购，采购部需在 3 个工作日内完成比价与下单。',
    },
    {
      message_id: 1002,
      message_type: 'episodic',
      agent_name: '金流对账助手',
      session_id: 'sess-erp-20261217-c',
      source_id: '月度结账复盘 #12',
      valid_at: '2026-12-17 18:40',
      status: true,
      content:
        '在 2026 年 11 月关账复盘中，财务团队确认将「蓝海项目」内部核算代号统一映射为「蓝鲸-2026」。所有跨部门分摊凭证与供应商预付款单均需在摘要前缀标注该代号，避免自动对账引擎误归入通用研发池。',
    },
    {
      message_id: 1003,
      message_type: 'procedural',
      agent_name: '财务合规 Agent',
      session_id: 'sess-erp-20261215-b',
      source_id: 'SOP-FIN-019',
      valid_at: '2026-12-15 14:22',
      status: true,
      content:
        '标准付款核销执行步骤：\n1. 校验三单匹配（采购订单 PO、入库验收单 GRN、增值税专用发票），允许单价尾差 ≤ ±0.05 元；\n2. 核对供应商银行联行号与白名单变更记录；\n3. 单笔超过 ¥50,000 自动触发财务总监与总经理双签；\n4. 银企直连回单回传后，自动生成红蓝冲回或核销凭证。',
    },
    {
      message_id: 1004,
      message_type: 'raw',
      agent_name: 'Unknown',
      session_id: 'sess-erp-20261214-d',
      source_id: '-',
      valid_at: '2026-12-14 09:08',
      status: true,
      content:
        '周明在早会补充：后续所有华东仓调拨单的结算币种默认跟随主体公司（CNY），仅保税区直发单保留 USD 计价并按发货日央行中间价折算。',
    },
  ],
  'demo-memory-2': [
    {
      message_id: 2001,
      message_type: 'procedural',
      agent_name: '审批流编排 Agent',
      session_id: 'sess-apr-20261216-a',
      source_id: 'OA 审批规则模板 v3',
      valid_at: '2026-12-16 11:30',
      status: true,
      content:
        '紧急采购通道偏好：金额在 ¥10,000 以内且命中年度框架协议的物料，可跳过三家比价直接由部门负责人一键放行；若超过 ¥50,000 则必须走完整比价会签并抄送法务。',
    },
  ],
};
const DEMO_ANSWERS: Array<{ match: RegExp; answer: string }> = [
  {
    match: /蓝海|代号/,
    answer:
      '根据知识库检索结果，蓝海项目的内部代号是「蓝鲸-2026」，项目负责人为周明，计划 2027 年 3 月上线。',
  },
  {
    match: /安全库存|库存/,
    answer:
      '依据《采购管理制度_2026》第 4.2 条，常用物料的安全库存不得低于 30 天平均消耗量；低于阈值时需由仓储部门发起补货申请，采购部在 3 个工作日内完成审批。',
  },
  {
    match: /采购|供应商/,
    answer:
      '采购流程为：需求部门提交采购申请 → 部门负责人审批 → 采购部询价比价（不少于三家供应商）→ 签订合同 → 到货验收 → 财务付款。单笔金额超过 5 万元需总经理审批。',
  },
  {
    match: /报销|发票/,
    answer:
      '报销需在费用发生后 30 天内提交，附发票原件与审批单；差旅报销还需附行程单。财务部每月 10 日前完成上一周期报销审核。',
  },
];

const pickAnswer = (question: string) => {
  const hit = DEMO_ANSWERS.find((item) => item.match.test(question));
  if (hit) {
    return hit.answer;
  }
  return (
    '这是离线演示环境的应答示例。当前问答结果由前端内置的演示数据生成，' +
    '真实部署时该问题会由 RAGFlow 检索知识库后回答。\n\n' +
    '你可以继续尝试：蓝海项目的内部代号是什么、安全库存阈值、采购审批流程。'
  );
};

const referenceBlock = (dataset: Json) => ({
  total: 1,
  chunks: [
    {
      id: 'demo-chunk-0001',
      content:
        '蓝海项目内部代号为蓝鲸-2026。项目负责人是周明，计划 2027 年 3 月上线。',
      document_id: 'demo-doc-0001',
      document_name: 'spaceA.txt',
      dataset_id: dataset?.id ?? '',
      dataset_name: dataset?.name ?? '金流知识库',
      similarity: 0.86,
      vector_similarity: 0.86,
      term_similarity: 0.72,
      positions: [],
    },
  ],
});

/** 从一个智能体的详情快照里取协作节点（多智能体团队）。 */
const teamOf = (agentId: string) => {
  const dsl = (fixtures as Json).agentDetails?.[agentId]?.data?.dsl;
  const components = dsl?.components ?? {};
  const key = Object.keys(components).find(
    (item) => components[item]?.obj?.component_name === 'AgentTeam',
  );
  if (!key) {
    return undefined;
  }
  return { key, params: components[key]?.obj?.params ?? {} };
};

const workerOf = (params: Json, workerId: string) =>
  (params?.workers ?? []).find((item: Json) => item?.id === workerId) ?? {
    id: workerId,
    name: workerId,
    role: 'participant',
    description: '',
  };

const workerResult = (worker: Json) => {
  const focus = String(worker?.description ?? '')
    .replace(/^你是[^，,]*[，,]/, '')
    .trim();
  const short = focus.length > 46 ? focus.slice(0, 46) + '…' : focus;
  return `已从「${worker?.name ?? worker?.id}」的角度完成这次分派${short ? '：' + short : '。'}`;
};

/**
 * 协作台运行期的假进度：后端在真实环境里每分派一个子任务就往 Redis 写一条，
 * 前端 1s 轮询 team-progress 驱动"待分发 → 分发中 → 已完成"。演示环境没有后端，
 * 这里按"运行开始到现在过了多久"现场推算，效果与真实轮询一致。
 */
const teamRuns: Record<string, { agentId: string; startedAt: number }> = {};

const TASK_DELAY = 0.8;
const TASK_DURATION = 1.0;

const buildTeamProgress = (taskId: string) => {
  const run = teamRuns[taskId];
  if (!run) {
    return [];
  }
  const team = teamOf(run.agentId);
  if (!team) {
    return [];
  }
  const tasks: Json[] = team.params.tasks ?? [];
  const elapsed = (Date.now() - run.startedAt) / 1000;
  return tasks.reduce((list: Json[], task, index) => {
    const start = TASK_DELAY + index * TASK_DURATION;
    if (elapsed < start) {
      return list;
    }
    const worker = workerOf(team.params, task.worker);
    const running = elapsed < start + TASK_DURATION;
    list.push({
      id: `${taskId}-task-${index}`,
      component_id: team.key,
      worker_id: worker.id,
      worker_name: worker.name,
      role: worker.role ?? 'participant',
      task: task.task ?? '',
      context: '',
      process: team.params.process ?? 'parallel',
      round: 1,
      task_index: index,
      sequence: index,
      status: running ? 'running' : 'ok',
      started_at: run.startedAt + Math.round(start * 1000),
      finished_at: running
        ? null
        : run.startedAt + Math.round((start + TASK_DURATION) * 1000),
      elapsed_ms: running ? null : Math.round(TASK_DURATION * 1000),
      error: '',
      result: running ? '' : workerResult(worker),
    });
    return list;
  }, []);
};

/** node_finished 里 AgentTeam 节点的输出：结果面板的结论/委派/投票都由它渲染。 */
const buildTeamOutputs = (team: Json, question: string) => {
  const params = team.params ?? {};
  const tasks: Json[] = params.tasks ?? [];
  const answer = pickAnswer(question);
  const delegations = tasks.map((task, index) => {
    const worker = workerOf(params, task.worker);
    return {
      sequence: index,
      worker_id: worker.id,
      task: task.task ?? '',
      status: 'ok',
      result: workerResult(worker),
      duration_ms: Math.round(TASK_DURATION * 1000) + index * 260,
      metadata: {
        role: worker.role ?? 'participant',
        round: 1,
        task_index: index,
      },
    };
  });
  const results = delegations.map((item, index) => ({
    worker_id: item.worker_id,
    name: workerOf(params, tasks[index]?.worker ?? '').name,
    result: item.result,
  }));
  const votes =
    params.process === 'vote'
      ? delegations.map((item, index) => ({
          worker_id: item.worker_id,
          worker_name: workerOf(params, tasks[index]?.worker ?? '').name,
          choice: index % 2 === 0 ? '建议直接推广' : '建议先小范围试点',
          reason: item.result,
        }))
      : [];
  return {
    content: answer,
    structured: { summary: answer.split('\n')[0], results, warning: '' },
    delegations,
    votes,
    consensus:
      params.process === 'vote'
        ? '多数成员建议先小范围试点，再依据试点数据决定是否全面推广。'
        : '',
    winner: params.process === 'vote' ? '小范围试点' : '',
  };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 智能体/协作台的 SSE：真实实现按具名事件推送（workflow_started / message /
 * node_finished …），协作台只认带 event 名的帧，所以这里也按具名事件组装。
 * 帧的间隔按团队任务的分派节奏排，让"分发中 → 已完成"在看板上真的流动一遍。
 */
const buildAgentStream = (body: Json) => {
  const question = String(body?.query ?? '').trim() || '（演示任务）';
  const agentId = String(body?.agent_id ?? '');
  const sessionId = String(body?.session_id ?? 'demo-task');
  const team = teamOf(agentId);
  const answer = pickAnswer(question);
  const encoder = new TextEncoder();
  const frames: Array<{ delay: number; text: string }> = [];
  const push = (payload: Json, delay = 28) =>
    frames.push({ delay, text: 'data: ' + JSON.stringify(payload) + '\n\n' });
  const envelope = (event: string, data: Json, delay?: number) =>
    push({ event, data, task_id: sessionId, session_id: sessionId }, delay);

  envelope('workflow_started', { id: sessionId }, 60);

  const tasks: Json[] = team?.params?.tasks ?? [];
  const pieces = answer.match(/[\s\S]{1,6}/g) ?? [answer];

  if (team) {
    // 每个子任务的开始/结束时间与 team-progress 完全对齐，看板与流不会互相打脸。
    let pieceIndex = 0;
    tasks.forEach((task, index) => {
      const worker = workerOf(team.params, task.worker);
      const start = TASK_DELAY + index * TASK_DURATION;
      while (pieceIndex < pieces.length && pieceIndex * 0.05 < start) {
        envelope('message', { content: pieces[pieceIndex] }, 50);
        pieceIndex += 1;
      }
      envelope(
        'node_started',
        {
          component_name: worker.name,
          component_id: `${team.key}:${worker.id}`,
          component_type: 'Agent',
          inputs: { query: task.task ?? '' },
          outputs: {},
          error: null,
          elapsed_time: 0,
          thoughts: '',
        },
        20,
      );
      envelope(
        'node_finished',
        {
          component_name: worker.name,
          component_id: `${team.key}:${worker.id}`,
          component_type: 'Agent',
          inputs: { query: task.task ?? '' },
          outputs: { content: workerResult(worker) },
          error: null,
          elapsed_time: TASK_DURATION,
          thoughts: '',
        },
        Math.round(TASK_DURATION * 1000) - 20,
      );
    });
    while (pieceIndex < pieces.length) {
      envelope('message', { content: pieces[pieceIndex] }, 50);
      pieceIndex += 1;
    }
    envelope(
      'node_finished',
      {
        component_name: team.key,
        component_id: team.key,
        component_type: 'AgentTeam',
        inputs: { query: question },
        outputs: buildTeamOutputs(team, question),
        error: null,
        elapsed_time: TASK_DELAY + tasks.length * TASK_DURATION,
        thoughts: '',
      },
      400,
    );
  } else {
    pieces.forEach((piece) => envelope('message', { content: piece }, 40));
  }

  envelope(
    'message_end',
    { reference: referenceBlock(store.datasets[1] ?? store.datasets[0]) },
    120,
  );
  frames.push({ delay: 40, text: 'data: [DONE]\n\n' });

  let index = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      if (index >= frames.length) {
        controller.close();
        return;
      }
      const frame = frames[index];
      await sleep(frame.delay);
      controller.enqueue(encoder.encode(frame.text));
      index += 1;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
};

const pathOf = (url?: string) =>
  (url || '')
    .replace(/^https?:\/\/[^/]+/, '')
    .split('?')[0]
    .replace(/\/+$/, '') || '/';

const byId = (list: Json[], id: string) => list.find((item) => item.id === id);

const datasetDocuments = (datasetId: string) =>
  (fixtures as Json).documents[datasetId] ?? {
    code: 0,
    data: { docs: [], total: 0 },
  };

const documentChunks = (datasetId: string, docId: string) =>
  (fixtures as Json).chunks[datasetId]?.[docId] ?? {
    code: 0,
    data: { chunks: [], total: 0, doc: {} },
  };

const newSession = (chatId: string) => {
  const id = 'demo-' + Date.now().toString(36);
  const session = {
    id,
    chat_id: chatId,
    name: '新对话',
    create_date: new Date().toISOString(),
    create_time: Date.now(),
    update_time: Date.now(),
    messages: [],
  };
  store.sessions[chatId] = store.sessions[chatId] ?? [];
  store.sessions[chatId].unshift(session);
  return session;
};

/** 解析一个 /api/v1 请求，返回响应体（未包装 HTTP 层）。 */
const resolveApi = (
  method: string,
  url: string,
  body: Json,
  params?: Record<string, Json>,
): Json => {
  const path = pathOf(url);
  const verb = method.toUpperCase();
  const f = fixtures as Json;

  if (verb === 'POST' && path === '/api/v1/auth/login') {
    return ok({
      access_token: DEMO_TOKEN,
      avatar: null,
      nickname: DEMO_USER.name,
      email: body?.email || DEMO_USER.email,
    });
  }
  if (path === '/api/v1/auth/logout') return ok(true);

  if (path === '/api/v1/users/me') {
    if (verb === 'GET') {
      return ok({
        ...(f.user?.data ?? {}),
        email: DEMO_USER.email,
        nickname: DEMO_USER.name,
        avatar: null,
      });
    }
    return ok(true);
  }
  if (path === '/api/v1/users/me/models') {
    // 演示环境不展示任何已配置的模型或 API 绑定，全部置空
    return ok({
      ...(f.tenantInfo?.data ?? {}),
      name: DEMO_USER.name,
      llm_id: '',
      embd_id: '',
      asr_id: '',
      img2txt_id: '',
      rerank_id: '',
      tts_id: '',
      ocr_id: '',
      tenant_llm_id: null,
      tenant_embd_id: null,
      tenant_asr_id: null,
      tenant_img2txt_id: null,
      tenant_rerank_id: null,
      tenant_tts_id: null,
      tenant_ocr_id: null,
    });
  }
  if (path === '/api/v1/tenants') {
    const list = Array.isArray(f.tenants?.data) ? f.tenants.data : [];
    return ok(
      list.map((t: Json) => ({
        ...t,
        nickname: DEMO_USER.name,
        email: DEMO_USER.email,
      })),
    );
  }
  if (path === '/api/v1/system/version') return f.systemVersion;
  if (path === '/api/v1/system/config') {
    return ok({ registerEnabled: 1, disablePasswordLogin: false });
  }
  if (path === '/api/v1/system/tokens') return ok([]);
  if (path === '/api/v1/langfuse/api-key') return ok(null);
  if (path === '/api/v1/auth/login/channels') return ok([]);
  // 演示环境：已配置模型与模型实例全部置空，不暴露任何模型 API 信息
  if (path === '/api/v1/models') return ok([]);
  if (path === '/api/v1/models/default') {
    if (verb === 'GET') {
      return ok({ models: [] });
    }
    return ok(true);
  }
  if (path === '/api/v1/providers') return f.providers;
  if (/^\/api\/v1\/providers\/[^/]+\/(instances|models)/.test(path)) {
    return ok([]);
  }
  if (path === '/api/v1/agents/templates') return ok(DEMO_AGENT_TEMPLATES);
  if (path === '/api/v1/datasets/metadata/flattened') return ok({});

  // 搜索应用与搜索历史演示数据
  if (path === '/api/v1/searches') {
    if (verb === 'GET') {
      const demoSearches = [
        {
          id: 'demo-search-1',
          name: '金流制度知识检索',
          description: '跨知识库检索采购、财务核算与安全库存规范，支持 AI 摘要。',
          avatar: '',
          create_time: Date.now() - 86400_000 * 6,
          update_time: Date.now() - 3600_000 * 2,
          search_config: {
            kb_ids: store.datasets.map((d) => d.id),
            similarity_threshold: 0.2,
            vector_similarity_weight: 0.3,
            top_k: 1024,
            summary: true,
            chat_id: '',
          },
        },
        {
          id: 'demo-search-2',
          name: '供应链与合规快查',
          description: '面向供应商评审与审批流程的高效文档检索引擎。',
          avatar: '',
          create_time: Date.now() - 86400_000 * 3,
          update_time: Date.now() - 3600_000 * 5,
          search_config: {
            kb_ids: store.datasets.slice(0, 1).map((d) => d.id),
            similarity_threshold: 0.2,
            vector_similarity_weight: 0.3,
            top_k: 1024,
            summary: false,
            chat_id: '',
          },
        },
      ];
      return ok({ search_apps: demoSearches, total: demoSearches.length });
    }
    return ok(true);
  }
  const searchHistoryMatch = path.match(/^\/api\/v1\/searches\/([\w-]+)\/history$/);
  if (searchHistoryMatch) {
    if (verb === 'GET') {
      return ok([
        {
          id: 'demo-sh-1',
          question: '蓝海项目的内部代号和上线计划是什么？',
          create_time: Date.now() - 3600_000 * 4,
        },
        {
          id: 'demo-sh-2',
          question: '常用生产物料的安全库存阈值是多少天？',
          create_time: Date.now() - 3600_000 * 12,
        },
      ]);
    }
    return ok(true);
  }
  const searchDetailMatch = path.match(/^\/api\/v1\/searches\/([\w-]+)$/);
  if (searchDetailMatch) {
    if (verb === 'GET') {
      return ok({
        id: searchDetailMatch[1],
        name: searchDetailMatch[1] === 'demo-search-2' ? '供应链与合规快查' : '金流制度知识检索',
        description: '演示环境知识检索应用（离线假数据）。',
        avatar: '',
        search_config: {
          kb_ids: store.datasets.map((d) => d.id),
          similarity_threshold: 0.2,
          vector_similarity_weight: 0.3,
          top_k: 1024,
          summary: true,
          chat_id: '',
        },
      });
    }
    return ok(true);
  }

  // Hindsight 长期记忆演示数据
  if (path === '/api/v1/hindsight/status') {
    return ok({ enabled: true, healthy: true, mode: 'demo' });
  }
  if (path === '/api/v1/hindsight/banks') {
    if (verb === 'GET') {
      return ok({
        banks: [
          {
            bank_id: 'demo-erp-core',
            name: 'ERP 核心业务记忆库',
            memory_count: 6,
            created_at: new Date(Date.now() - 86400_000 * 10).toISOString(),
          },
          {
            bank_id: 'demo-dev-arch',
            name: '研发架构与安全规范',
            memory_count: 4,
            created_at: new Date(Date.now() - 86400_000 * 4).toISOString(),
          },
        ],
      });
    }
    return ok(true);
  }
  if (/^\/api\/v1\/hindsight\/banks\/[^/]+\/memories\/list$/.test(path)) {
    const items = [
      {
        id: 'hs-m-01',
        text: '陈工是智流平台的首席架构师，负责「星河计划-Alpha」项目，该项目预算上限为210万元人民币，截止日期为 2027 年 Q2。',
        fact_type: 'observation',
        created_at: '2027-01-02T13:00:54Z',
        entities: ['陈工', '星河计划-Alpha'],
      },
      {
        id: 'hs-m-02',
        text: '蓝海项目内部核算代号统一映射为「蓝鲸-2026」，所有跨部门分摊凭证与供应商预付款单均需在摘要前缀标注。',
        fact_type: 'world',
        created_at: '2027-01-01T18:20:10Z',
        entities: ['蓝海项目', '蓝鲸-2026'],
      },
      {
        id: 'hs-m-03',
        text: '常用 A/B 类生产物料的安全库存下限统一为 30 天滚动平均消耗量（含 5 天供应商在途缓冲）。',
        fact_type: 'world',
        created_at: '2026-12-30T10:15:00Z',
        entities: ['安全库存', '采购部'],
      },
      {
        id: 'hs-m-04',
        text: '单笔付款超过 ¥50,000 自动触发财务总监与总经理双签，需校验三单匹配（PO/GRN/专票）。',
        fact_type: 'experience',
        created_at: '2026-12-28T14:40:22Z',
        entities: ['三单匹配', '付款审批'],
      },
      {
        id: 'hs-m-05',
        text: '华东仓调拨单默认以 CNY 结算，仅保税区直发单保留 USD 计价并按发货日央行中间价折算。',
        fact_type: 'world',
        created_at: '2026-12-25T09:05:18Z',
        entities: ['华东仓', 'CNY'],
      },
      {
        id: 'hs-m-06',
        text: '多智能体代码审查遵循零信任原则：所有自动生成代码需先通过 AST 安全扫描与强隔离沙盒测试。',
        fact_type: 'observation',
        created_at: '2026-12-22T16:30:00Z',
        entities: ['代码审查', '安全沙盒'],
      },
    ];
    return ok({ items, total: items.length });
  }
  if (/^\/api\/v1\/hindsight\/banks\/[^/]+\/stats$/.test(path)) {
    return ok({ total_memories: 6, world: 3, experience: 1, observation: 2 });
  }
  if (/^\/api\/v1\/hindsight\/banks\/[^/]+\/graph$/.test(path)) {
    return ok({ nodes: [], edges: [] });
  }

  // 知识库
  if (path === '/api/v1/datasets') {
    if (verb === 'GET') {
      return ok(store.datasets, { total_datasets: store.datasets.length });
    }
    if (verb === 'POST') {
      const created = {
        ...store.datasets[0],
        id: 'demo-ds-' + Date.now().toString(36),
        name: body?.name || '新建知识库',
        description: body?.description || '演示环境新建的知识库',
        document_count: 0,
        chunk_count: 0,
        create_time: Date.now(),
      };
      store.datasets.unshift(created);
      return ok(created);
    }
    if (verb === 'DELETE') {
      const ids: string[] = body?.ids ?? [];
      store.datasets = store.datasets.filter((item) => !ids.includes(item.id));
      return ok(true);
    }
  }
  const dsDetail = path.match(/^\/api\/v1\/datasets\/([\w-]+)$/);
  if (dsDetail) {
    const dataset = byId(store.datasets, dsDetail[1]) ?? f.datasetDetails[dsDetail[1]];
    if (verb === 'GET') return ok(dataset ?? {});
    return ok(true);
  }
  const dsDocs = path.match(/^\/api\/v1\/datasets\/([\w-]+)\/documents$/);
  if (dsDocs) {
    if (verb === 'GET') return datasetDocuments(dsDocs[1]);
    return ok(true);
  }
  const dsChunks = path.match(
    /^\/api\/v1\/datasets\/([\w-]+)\/documents\/([\w-]+)\/chunks$/,
  );
  if (dsChunks) {
    if (verb === 'GET') return documentChunks(dsChunks[1], dsChunks[2]);
    return ok(true);
  }
  const dsDoc = path.match(
    /^\/api\/v1\/datasets\/([\w-]+)\/documents\/([\w-]+)$/,
  );
  if (dsDoc) {
    if (verb === 'GET') {
      const docs = datasetDocuments(dsDoc[1]).data.docs as Json[];
      return ok(byId(docs, dsDoc[2]) ?? {});
    }
    return ok(true);
  }

  // 聊天
  if (path === '/api/v1/chats') {
    if (verb === 'GET') return ok({ chats: store.chats, total: store.chats.length });
    return ok(true);
  }
  const chatSessions = path.match(/^\/api\/v1\/chats\/([\w-]+)\/sessions$/);
  if (chatSessions) {
    const chatId = chatSessions[1];
    if (verb === 'GET') return ok(store.sessions[chatId] ?? []);
    if (verb === 'POST') return ok(newSession(chatId));
    if (verb === 'DELETE') {
      const ids: string[] = body?.ids ?? [];
      store.sessions[chatId] = (store.sessions[chatId] ?? []).filter(
        (item) => !ids.includes(item.id),
      );
      return ok(true);
    }
  }
  const chatSession = path.match(
    /^\/api\/v1\/chats\/([\w-]+)\/sessions\/([\w-]+)$/,
  );
  if (chatSession) {
    const list = store.sessions[chatSession[1]] ?? [];
    if (verb === 'GET') {
      const session = byId(list, chatSession[2]);
      return ok(
        session ?? {
          id: chatSession[2],
          chat_id: chatSession[1],
          name: '新对话',
          messages: [],
        },
      );
    }
    return ok(true);
  }
  const chatDetail = path.match(/^\/api\/v1\/chats\/([\w-]+)$/);
  if (chatDetail) {
    if (verb === 'GET') {
      return ok(byId(store.chats, chatDetail[1]) ?? f.chatDetails[chatDetail[1]] ?? {});
    }
    return ok(true);
  }

  // 智能体
  if (path === '/api/v1/agents') {
    if (verb === 'GET') {
      // 列表筛选栏（useFetchAgentFilters）走 ?type=filter，期望 { filter: { owner, canvas_category }, total }
      if (params?.type === 'filter') {
        const categories = [
          { id: 'agent_canvas', count: store.agents.length },
          { id: 'dataflow_canvas', count: 0 },
          { id: 'compilation_template_group', count: 0 },
        ];
        return ok({
          filter: {
            owner: [{ id: 'demo-owner', label: DEMO_USER.name, count: store.agents.length }],
            canvas_category: categories,
          },
          total: store.agents.length,
        });
      }
      return ok({ canvas: store.agents, total: store.agents.length });
    }
    return ok(true);
  }
  if (path === '/api/v1/agents/tags') return ok([]);

  // 文件管理
  if (path === '/api/v1/files') {
    if (verb === 'GET') {
      const files = buildDemoFileList();
      return ok({
        files,
        parent_folder: {
          id: '',
          name: '/',
          location: '/',
          size: 0,
          type: 'folder',
          source_type: 'local',
          parent_id: '',
          created_by: 'demo',
          tenant_id: 'demo',
          create_date: new Date().toISOString(),
          create_time: Math.floor(Date.now() / 1000),
          update_date: new Date().toISOString(),
          update_time: Math.floor(Date.now() / 1000),
        },
        total: files.length,
      });
    }
    return ok(true);
  }

  // 记忆
  if (path === '/api/v1/memories') {
    if (verb === 'GET') {
      return ok({ memory_list: DEMO_MEMORIES, total_count: DEMO_MEMORIES.length });
    }
    return ok(true);
  }
  const memConfigMatch = path.match(/^\/api\/v1\/memories\/([\w-]+)\/config$/);
  if (memConfigMatch && verb === 'GET') {
    const found =
      DEMO_MEMORIES.find((m) => m.id === memConfigMatch[1]) ?? DEMO_MEMORIES[0];
    return ok(found);
  }
  const memDetailMatch = path.match(/^\/api\/v1\/memories\/([\w-]+)$/);
  if (memDetailMatch) {
    const memId = memDetailMatch[1];
    if (verb === 'GET') {
      const kwRaw =
        (params && typeof params.keywords === 'string' ? params.keywords : '') ||
        new URL(url, 'http://localhost').searchParams.get('keywords') ||
        '';
      const kw = kwRaw.trim().toLowerCase();
      const all = DEMO_MEMORY_MESSAGES[memId] ?? [];
      const filtered = kw
        ? all.filter(
            (m) =>
              m.content.toLowerCase().includes(kw) ||
              m.agent_name.toLowerCase().includes(kw),
          )
        : all;
      return ok({
        messages: {
          message_list: filtered.map(({ content: _c, ...rest }) => rest),
          total_count: filtered.length,
        },
        storage_type: 'table',
      });
    }
    return ok(true);
  }
  const msgContentMatch = path.match(
    /^\/api\/v1\/messages\/([\w-]+):(\d+)\/content$/,
  );
  if (msgContentMatch && verb === 'GET') {
    const [, memId, msgIdStr] = msgContentMatch;
    const msgId = Number(msgIdStr);
    const found = (DEMO_MEMORY_MESSAGES[memId] ?? []).find(
      (m) => m.message_id === msgId,
    );
    return ok({
      content: found?.content ?? '',
      content_embed: found ? makeDemoEmbed(msgId) : [],
    });
  }
  const msgItemMatch = path.match(/^\/api\/v1\/messages\/([\w-]+):(\d+)$/);
  if (msgItemMatch) {
    const [, memId, msgIdStr] = msgItemMatch;
    const msgId = Number(msgIdStr);
    const list = DEMO_MEMORY_MESSAGES[memId];
    if (list) {
      const idx = list.findIndex((m) => m.message_id === msgId);
      if (idx >= 0) {
        if (verb === 'DELETE') {
          list.splice(idx, 1);
        } else if (verb === 'PUT') {
          const nextStatus =
            body && typeof (body as { status?: unknown }).status === 'boolean'
              ? (body as { status: boolean }).status
              : !list[idx].status;
          list[idx].status = nextStatus;
        }
      }
    }
    return ok(true);
  }
  const agentSessions = path.match(/^\/api\/v1\/agents\/([\w-]+)\/sessions$/);
  if (agentSessions) {
    if (verb === 'GET') return ok([]);
    if (verb === 'POST') {
      return ok({ id: 'demo-agent-session-' + Date.now().toString(36) });
    }
  }
  const teamProgress = path.match(/^\/api\/v1\/agents\/team-progress\/([\w-]+)$/);
  if (teamProgress) {
    return ok(buildTeamProgress(teamProgress[1]));
  }
  const agentDetail = path.match(/^\/api\/v1\/agents\/([\w-]+)$/);
  if (agentDetail) {
    if (verb === 'GET') {
      // 详情快照里带 dsl，画布与协作台（提取 AgentTeam 节点）都靠它；列表项
      // 只是摘要。之前优先返回列表项，导致 /agent/<id> 画布空白、协作台识别不
      // 到团队，所以必须优先取快照。
      const snapshot = f.agentDetails[agentDetail[1]];
      if (snapshot?.data) {
        return ok(snapshot.data);
      }
      return ok(byId(store.agents, agentDetail[1]) ?? {});
    }
    return ok(true);
  }

  return verb === 'GET' ? ok([], { total: 0, total_datasets: 0 }) : ok(true);
};

/** 组装聊天的 SSE 响应（真实实现里由 RAGFlow 流式推送）。 */
const buildCompletionStream = (body: Json) => {
  const messages: Json[] = body?.messages ?? [];
  const question =
    [...messages].reverse().find((item) => item.role === 'user')?.content ?? '';
  const answer = pickAnswer(String(question));
  const dataset = store.datasets[1] ?? store.datasets[0];
  const encoder = new TextEncoder();
  const frames: string[] = [];
  const pieces = answer.match(/[\s\S]{1,4}/g) ?? [answer];
  for (const piece of pieces) {
    frames.push('data: ' + JSON.stringify({ code: 0, data: { answer: piece } }) + '\n\n');
  }
  frames.push(
    'data: ' +
      JSON.stringify({
        code: 0,
        data: { final: true, reference: referenceBlock(dataset) },
      }) +
      '\n\n',
  );
  frames.push('data: ' + JSON.stringify({ code: 0, data: true }) + '\n\n');

  let index = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      if (index >= frames.length) {
        controller.close();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 18));
      controller.enqueue(encoder.encode(frames[index]));
      index += 1;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
};

const jsonResponse = (payload: Json, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const installAxiosAdapter = () => {
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    const url = config.url || '';
    const method = (config.method || 'get').toUpperCase();
    let body: Json = config.data;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = undefined;
      }
    }
    const isLogin = pathOf(url) === '/api/v1/auth/login';
    const payload = resolveApi(method, url, body, config.params as Record<string, Json>);
    const response: AxiosResponse = {
      data: payload,
      status: 200,
      statusText: 'OK',
      headers: new AxiosHeaders({
        'content-type': 'application/json',
        ...(isLogin
          ? { Authorization: 'Bearer ' + DEMO_TOKEN, authorization: 'Bearer ' + DEMO_TOKEN }
          : {}),
      }),
      config,
      request: {},
    };
    // 轻微延迟，避免页面切换时的空态闪烁
    await new Promise((resolve) => setTimeout(resolve, 30));
    return response;
  };

  request.defaults.adapter = adapter;
  axios.defaults.adapter = adapter;
};

const installFetchBridge = () => {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const path = pathOf(url);
    const method = (init?.method || 'GET').toUpperCase();

    if (path === '/api/v1/agents/chat/completions') {
      let body: Json = undefined;
      try {
        body = JSON.parse(String(init?.body ?? '{}'));
      } catch {
        body = undefined;
      }
      // 记下这次运行，team-progress 才能按时间推算出分派进度。
      const sessionId = String(body?.session_id ?? '');
      if (sessionId) {
        teamRuns[sessionId] = {
          agentId: String(body?.agent_id ?? ''),
          startedAt: Date.now(),
        };
      }
      return buildAgentStream(body);
    }

    if (path === '/api/v1/chat/completions') {
      let body: Json = undefined;
      try {
        body = JSON.parse(String(init?.body ?? '{}'));
      } catch {
        body = undefined;
      }
      return buildCompletionStream(body);
    }

    if (path.startsWith('/api/v1/') || path.startsWith('/v1/')) {
      let body: Json = undefined;
      try {
        body = JSON.parse(String(init?.body ?? '{}'));
      } catch {
        body = undefined;
      }
      const payload = resolveApi(method, path, body);
      const isLogin = path === '/api/v1/auth/login';
      return jsonResponse(
        payload,
        isLogin
          ? { Authorization: 'Bearer ' + DEMO_TOKEN, authorization: 'Bearer ' + DEMO_TOKEN }
          : {},
      );
    }

    return originalFetch(input, init);
  };
};

const seedSession = () => {
  // 演示模式不自动跳过登录页：保留登录页并由表单默认预填演示账号，用户点击登录即可进入
  // 语言代码用源码里的 LanguageAbbreviation.Zh（zh-Hans），写 'zh' 会匹配不到语言包
  if (!localStorage.getItem('lng')) {
    localStorage.setItem('lng', 'zh-Hans');
  }
};

export const installDemo = () => {
  if (!DEMO) {
    return;
  }
  seedSession();
  installAxiosAdapter();
  installFetchBridge();
  // 便于在控制台确认当前处于演示模式
  console.info('[demo] 离线演示模式已启用：所有接口由内置快照数据响应');
};

export default installDemo;
