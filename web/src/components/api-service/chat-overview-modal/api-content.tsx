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

import { Button } from '@/components/ui/button';
import message from '@/components/ui/message';
import { useSetModalState } from '@/hooks/common-hooks';
import { useFetchTenantInfo } from '@/hooks/use-user-setting-request';
import { LangfuseCard } from '@/pages/user-setting/setting-model/langfuse';
import request from '@/utils/next-request';
import { useQuery } from '@tanstack/react-query';
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import ChatApiKeyModal from '../chat-api-key-modal';
import { useOperateApiKey } from '../hooks';
import './api-content.css';
import BackendServiceApi from './backend-service-api';

interface SimpleResource {
  id: string;
  name: string;
  extra?: string;
}

interface EndpointSpec {
  id: string;
  category: string;
  method: 'GET' | 'POST';
  path: string;
  title: string;
  description: string;
  body?: Record<string, unknown>;
  tryable?: boolean;
}

const CATEGORIES = [
  { id: 'dataset', label: '知识库与检索' },
  { id: 'chat', label: 'OpenAI 兼容对话' },
  { id: 'agent', label: '智能体与多智能体' },
  { id: 'datahub', label: '数据中台' },
  { id: 'ragas', label: 'RAGAS 自动化评测' },
  { id: 'langfuse', label: 'Langfuse 观测' },
  { id: 'system', label: '系统与状态码' },
];

const STATUS_CODES = [
  { code: '0', meaning: '请求成功', note: '所有业务接口正常返回时的标准 code' },
  { code: '100 / 101', meaning: '参数错误 / 校验失败', note: '缺少必填字段或参数类型不符合要求' },
  { code: '102', meaning: '业务数据错误', note: '资源不存在、模型未配置或上游返回异常' },
  { code: '401', meaning: '未鉴权 / Key 无效', note: '请检查 Authorization: Bearer <API_KEY> 或登录态' },
  { code: '403', meaning: '无访问权限', note: '当前账号无权操作目标知识库或团队资源' },
  { code: '500', meaning: '服务内部异常', note: '请查看后端日志定位具体堆栈信息' },
];

function extractArray(payload: unknown): any[] {
  const root = (payload as any)?.data ?? payload;
  if (Array.isArray(root)) return root;
  if (Array.isArray(root?.data)) return root.data;
  if (Array.isArray(root?.kbs)) return root.kbs;
  if (Array.isArray(root?.items)) return root.items;
  if (Array.isArray(root?.dialogs)) return root.dialogs;
  if (Array.isArray(root?.canvas)) return root.canvas;
  return [];
}

function maskToken(token: string) {
  if (!token || token.length <= 16) return token;
  return `${token.slice(0, 10)}••••${token.slice(-6)}`;
}

const ApiContent = ({ id, idKey }: { id?: string; idKey: string }) => {
  const {
    visible: apiKeyVisible,
    hideModal: hideApiKeyModal,
    showModal: showApiKeyModal,
  } = useSetModalState();

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const { tokenList = [] } = useOperateApiKey(idKey, id);
  const { data: tenantInfo } = useFetchTenantInfo();

  const { data: datasets = [], refetch: refetchDatasets } = useQuery({
    queryKey: ['api-console', 'datasets'],
    queryFn: async () => {
      const res = await request.get('/api/v1/datasets', {
        params: { page: 1, page_size: 20 },
      });
      return extractArray(res).map(
        (d: any): SimpleResource => ({
          id: String(d.id || ''),
          name: String(d.name || d.id || ''),
          extra: `${d.document_count ?? d.doc_num ?? 0} 篇文档`,
        }),
      );
    },
  });

  const { data: chats = [], refetch: refetchChats } = useQuery({
    queryKey: ['api-console', 'chats'],
    queryFn: async () => {
      const res = await request.get('/api/v1/chats', {
        params: { page: 1, page_size: 20 },
      });
      return extractArray(res).map(
        (c: any): SimpleResource => ({
          id: String(c.id || ''),
          name: String(c.name || c.id || ''),
        }),
      );
    },
  });

  const { data: agents = [], refetch: refetchAgents } = useQuery({
    queryKey: ['api-console', 'agents'],
    queryFn: async () => {
      const res = await request.get('/api/v1/agents', {
        params: { page: 1, page_size: 20 },
      });
      return extractArray(res).map(
        (a: any): SimpleResource => ({
          id: String(a.id || ''),
          name: String(a.title || a.name || a.id || ''),
        }),
      );
    },
  });

  const [selectedToken, setSelectedToken] = useState<string>('');
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [selectedChatId, setSelectedChatId] = useState<string>('');
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [activeCategory, setActiveCategory] = useState<string>('dataset');
  const [copiedId, setCopiedId] = useState<string>('');
  const [tryingId, setTryingId] = useState<string>('');
  const [responses, setResponses] = useState<
    Record<string, { status: number; elapsedMs: number; body: string }>
  >({});

  const activeToken = selectedToken || tokenList[0]?.token || '';
  const activeDatasetId = selectedDatasetId || datasets[0]?.id || '';
  const activeChatId = selectedChatId || id || chats[0]?.id || '';
  const activeAgentId = selectedAgentId || agents[0]?.id || '';
  const activeModel = tenantInfo?.llm_id || '';

  const endpoints = useMemo<EndpointSpec[]>(() => {
    const dsPath = activeDatasetId || '{dataset_id}';
    const chatPath = activeChatId || '{chat_id}';
    const agentPath = activeAgentId || '{agent_id}';
    return [
      {
        id: 'list-datasets',
        category: 'dataset',
        method: 'GET',
        path: '/api/v1/datasets?page=1&page_size=20',
        title: '获取当前账号知识库列表',
        description: '分页返回当前工作区全部知识库元数据、文档数量与切片统计。',
        tryable: true,
      },
      {
        id: 'list-dataset-docs',
        category: 'dataset',
        method: 'GET',
        path: `/api/v1/datasets/${dsPath}/documents?page=1&page_size=20`,
        title: '获取知识库文档列表',
        description: '查看指定知识库下所有已上传文档的解析状态、切片数与分块方法。',
        tryable: Boolean(activeDatasetId),
      },
      {
        id: 'retrieval',
        category: 'dataset',
        method: 'POST',
        path: '/api/v1/retrieval',
        title: '多路召回与重排检索',
        description: '使用当前账号默认 Embedding 与 Rerank 模型对指定知识库执行混合检索。',
        body: {
          question: '请检索该知识库的核心结论与关键指标',
          dataset_ids: activeDatasetId ? [activeDatasetId] : [],
          top_k: 6,
          similarity_threshold: 0.2,
        },
      },
      {
        id: 'openai-chat',
        category: 'chat',
        method: 'POST',
        path: `/api/v1/openai/${chatPath}/chat/completions`,
        title: 'OpenAI 协议对话补全',
        description:
          '完全兼容 OpenAI SDK，可直接接入现有客户端或脚本，自动绑定该助手的知识库与提示词配置。',
        body: {
          model: activeModel || 'default',
          messages: [{ role: 'user', content: '你好，请基于知识库介绍一下核心内容' }],
          stream: false,
        },
      },
      {
        id: 'list-chats',
        category: 'chat',
        method: 'GET',
        path: '/api/v1/chats?page=1&page_size=20',
        title: '获取聊天助手列表',
        description: '查询当前工作区全部已创建的对话助手 ID、名称与绑定模型信息。',
        tryable: true,
      },
      {
        id: 'create-session',
        category: 'chat',
        method: 'POST',
        path: `/api/v1/chats/${chatPath}/sessions`,
        title: '新建对话会话',
        description: '为指定聊天助手创建一个新的多轮上下文会话。',
        body: { name: 'API 新建会话' },
      },
      {
        id: 'list-agents',
        category: 'agent',
        method: 'GET',
        path: '/api/v1/agents?page=1&page_size=20',
        title: '获取智能体 / 多智能体列表',
        description: '返回当前账号已创建的全部单智能体工作流与多智能体协作团队。',
        tryable: true,
      },
      {
        id: 'run-agent',
        category: 'agent',
        method: 'POST',
        path: `/api/v1/agents/${agentPath}/completions`,
        title: '触发智能体执行',
        description: '向指定智能体或多智能体团队发送任务指令，支持流式或非流式返回结果。',
        body: {
          question: '请拆解任务并给出分析结论',
          stream: false,
        },
      },
      {
        id: 'dh-spaces',
        category: 'datahub',
        method: 'GET',
        path: '/api/v1/datahub/spaces',
        title: '获取数据中台空间列表',
        description: '查询数据中台已注册的业务数据空间配置。',
        tryable: true,
      },
      {
        id: 'dh-assets',
        category: 'datahub',
        method: 'GET',
        path: '/api/v1/datahub/assets?page=1&page_size=20',
        title: '获取数据资产目录',
        description: '分页检索数据中台已纳管的表、视图与资产元数据。',
        tryable: true,
      },
      {
        id: 'dh-metrics',
        category: 'datahub',
        method: 'GET',
        path: '/api/v1/datahub/metrics?page=1&page_size=20',
        title: '获取指标卡列表',
        description: '查询数据中台语义层定义的业务指标与版本信息。',
        tryable: true,
      },
      {
        id: 'dh-quality',
        category: 'datahub',
        method: 'GET',
        path: '/api/v1/datahub/quality/rules',
        title: '获取数据质量规则',
        description: '查看当前工作区已配置的数据质量校验规则列表。',
        tryable: true,
      },
      {
        id: 'ragas-benchmarks',
        category: 'ragas',
        method: 'GET',
        path: '/api/v1/datahub/ragas/benchmarks',
        title: '获取内置 RAGAS 中文评测集',
        description: '返回 AAAI 2024 中文 RGB 基准与 AI 学术论文评测集以及当前账号可用知识库。',
        tryable: true,
      },
      {
        id: 'ragas-runs',
        category: 'ragas',
        method: 'GET',
        path: '/api/v1/datahub/ragas/runs',
        title: '获取自动化评测历史记录',
        description: '查询当前账号全部 RAGAS 自动化评测任务与四维评分摘要。',
        tryable: true,
      },
      {
        id: 'ragas-start',
        category: 'ragas',
        method: 'POST',
        path: '/api/v1/datahub/ragas/runs',
        title: '启动 RAGAS 自动化评测',
        description: '使用当前账号默认模型异步执行权威中文基准或知识库端到端 RAGAS 评测。',
        body: {
          mode: activeDatasetId ? 'dataset' : 'benchmark',
          benchmark_id: activeDatasetId ? 'ai_papers_zh' : 'rgb_zh_refine',
          dataset_id: activeDatasetId || '',
          sample_count: 3,
          top_k: 4,
        },
      },
      {
        id: 'lf-overview',
        category: 'langfuse',
        method: 'GET',
        path: '/api/v1/langfuse/overview?days=7',
        title: '获取 Langfuse 观测总览',
        description: '由后端代理请求当前账号已配置的 Langfuse 实例，聚合 Traces、Token、延迟与费用数据。',
        tryable: true,
      },
      {
        id: 'lf-traces',
        category: 'langfuse',
        method: 'GET',
        path: '/api/v1/langfuse/traces?page=1&limit=20',
        title: '分页查询 Langfuse Traces',
        description: '实时拉取已配置 Langfuse 项目的调用链路追踪列表。',
        tryable: true,
      },
      {
        id: 'sys-health',
        category: 'system',
        method: 'GET',
        path: '/api/v1/system/healthz',
        title: '服务健康检查',
        description: '检查当前智流RAG 后端服务运行状态与存活探针。',
        tryable: true,
      },
    ];
  }, [activeAgentId, activeChatId, activeDatasetId, activeModel]);

  const buildCurl = useCallback(
    (ep: EndpointSpec) => {
      const authHeader = activeToken
        ? `Bearer ${activeToken}`
        : 'Bearer <请先在上方创建API_KEY>';
      const lines = [
        `curl --request ${ep.method} \\`,
        `  --url "${origin}${ep.path}" \\`,
        `  --header "Authorization: ${authHeader}"`,
      ];
      if (ep.method === 'POST' && ep.body) {
        lines[lines.length - 1] += ' \\';
        lines.push('  --header "Content-Type: application/json" \\');
        lines.push(`  --data '${JSON.stringify(ep.body, null, 2)}'`);
      }
      return lines.join('\n');
    },
    [activeToken, origin],
  );

  const handleCopy = useCallback(async (epId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(epId);
      message.success('已复制真实请求命令');
      setTimeout(() => setCopiedId(''), 1600);
    } catch {
      message.error('复制失败，请手动选中复制');
    }
  }, []);

  const handleTryEndpoint = useCallback(async (ep: EndpointSpec) => {
    setTryingId(ep.id);
    const t0 = performance.now();
    try {
      const res = await request.get(ep.path);
      const elapsedMs = Math.round(performance.now() - t0);
      setResponses((prev) => ({
        ...prev,
        [ep.id]: {
          status: res?.status ?? 200,
          elapsedMs,
          body: JSON.stringify(res?.data ?? res, null, 2),
        },
      }));
    } catch (err: any) {
      const elapsedMs = Math.round(performance.now() - t0);
      setResponses((prev) => ({
        ...prev,
        [ep.id]: {
          status: err?.response?.status ?? 500,
          elapsedMs,
          body: JSON.stringify(
            err?.response?.data ?? { error: String(err?.message || err) },
            null,
            2,
          ),
        },
      }));
    } finally {
      setTryingId('');
    }
  }, []);

  const handleRefreshResources = useCallback(() => {
    refetchDatasets();
    refetchChats();
    refetchAgents();
  }, [refetchAgents, refetchChats, refetchDatasets]);

  const filteredEndpoints = useMemo(
    () => endpoints.filter((ep) => ep.category === activeCategory),
    [activeCategory, endpoints],
  );

  return (
    <div className="zl-api-wrap">
      <BackendServiceApi show={showApiKeyModal} />

      {/* 当前账号真实资源上下文（自动代入下方所有真实接口示例） */}
      <section className="zl-api-card">
        <div className="zl-api-section-head">
          <div>
            <div className="zl-api-title">
              <KeyRound className="size-4 text-[#00beb4]" />
              <span>当前项目实时接入参数</span>
            </div>
            <p className="zl-api-subtitle">
              以下参数全部实时读取自当前登录工作区，切换后下方接口路径与 curl 命令将自动同步为真实值
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={handleRefreshResources}>
            <RefreshCw className="size-3.5 mr-1.5" />
            刷新真实资源
          </Button>
        </div>

        <div className="zl-api-ctx-grid">
          <div className="zl-api-ctx-field">
            <label className="zl-api-ctx-label">
              <span>API Key（共 {tokenList.length} 个）</span>
            </label>
            {tokenList.length > 0 ? (
              <select
                className="zl-api-select"
                value={activeToken}
                onChange={(e) => setSelectedToken(e.target.value)}
              >
                {tokenList.map((tk) => (
                  <option key={tk.token} value={tk.token}>
                    {maskToken(tk.token)}
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                className="zl-api-readonly cursor-pointer hover:border-[#00beb4]"
                onClick={showApiKeyModal}
              >
                <span>尚未创建 API Key，点击前往生成</span>
              </button>
            )}
          </div>

          <div className="zl-api-ctx-field">
            <label className="zl-api-ctx-label">
              <span>知识库（共 {datasets.length} 个）</span>
            </label>
            {datasets.length > 0 ? (
              <select
                className="zl-api-select"
                value={activeDatasetId}
                onChange={(e) => setSelectedDatasetId(e.target.value)}
              >
                {datasets.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.name} ({ds.extra})
                  </option>
                ))}
              </select>
            ) : (
              <div className="zl-api-readonly">当前账号尚未创建知识库</div>
            )}
          </div>

          <div className="zl-api-ctx-field">
            <label className="zl-api-ctx-label">
              <span>聊天助手（共 {chats.length} 个）</span>
            </label>
            {chats.length > 0 ? (
              <select
                className="zl-api-select"
                value={activeChatId}
                onChange={(e) => setSelectedChatId(e.target.value)}
              >
                {chats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="zl-api-readonly">当前账号尚未创建聊天助手</div>
            )}
          </div>

          <div className="zl-api-ctx-field">
            <label className="zl-api-ctx-label">
              <span>默认对话模型</span>
            </label>
            <div className="zl-api-readonly" title={activeModel || '未配置默认模型'}>
              {activeModel || '未配置默认模型'}
            </div>
          </div>
        </div>
      </section>

      {/* 当前项目真实接口手册与在线实测 */}
      <section className="zl-api-card">
        <div className="zl-api-section-head">
          <div>
            <div className="zl-api-title">
              <Terminal className="size-4 text-[#00beb4]" />
              <span>智流RAG 真实 REST API 目录</span>
            </div>
            <p className="zl-api-subtitle">
              仅展示当前项目已部署并可调用的真实接口，GET 接口支持直接在线发起实测请求查看实时返回
            </p>
          </div>
        </div>

        <div className="zl-api-tabs" role="tablist">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={activeCategory === cat.id}
              data-active={String(activeCategory === cat.id)}
              className="zl-api-tab"
              onClick={() => setActiveCategory(cat.id)}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="zl-api-endpoints">
          {filteredEndpoints.map((ep) => {
            const curlText = buildCurl(ep);
            const resp = responses[ep.id];
            return (
              <div key={ep.id} className="zl-ep-item">
                <div className="zl-ep-header">
                  <div className="zl-ep-left">
                    <span className={`zl-method-badge zl-method-badge--${ep.method}`}>
                      {ep.method}
                    </span>
                    <code className="zl-ep-path">{ep.path}</code>
                    <span className="zl-ep-name">· {ep.title}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {ep.tryable ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={tryingId === ep.id}
                        onClick={() => handleTryEndpoint(ep)}
                      >
                        {tryingId === ep.id ? (
                          <Loader2 className="size-3.5 mr-1 animate-spin" />
                        ) : (
                          <Play className="size-3.5 mr-1" />
                        )}
                        在线实测
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleCopy(ep.id, curlText)}
                    >
                      {copiedId === ep.id ? (
                        <Check className="size-3.5 mr-1 text-[#00beb4]" />
                      ) : (
                        <Copy className="size-3.5 mr-1" />
                      )}
                      复制 curl
                    </Button>
                  </div>
                </div>

                <p className="zl-ep-desc">{ep.description}</p>
                <pre className="zl-ep-code">{curlText}</pre>

                {resp ? (
                  <div className="zl-ep-response">
                    <div className="zl-ep-response-meta">
                      <span>实时响应 · HTTP {resp.status}</span>
                      <span>耗时 {resp.elapsedMs} ms</span>
                    </div>
                    <pre>{resp.body}</pre>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        {activeCategory === 'system' ? (
          <div className="mt-4 overflow-x-auto">
            <table className="zl-status-table">
              <thead>
                <tr>
                  <th>业务状态码</th>
                  <th>含义</th>
                  <th>排查说明</th>
                </tr>
              </thead>
              <tbody>
                {STATUS_CODES.map((row) => (
                  <tr key={row.code}>
                    <td>
                      <code>{row.code}</code>
                    </td>
                    <td>{row.meaning}</td>
                    <td>{row.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <LangfuseCard />

      {apiKeyVisible && (
        <ChatApiKeyModal
          hideModal={hideApiKeyModal}
          dialogId={id}
          idKey={idKey}
        />
      )}
    </div>
  );
};

export default ApiContent;
