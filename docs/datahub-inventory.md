# 金流智能 ERP · Agent 数据中台功能与模块清单

> 生成时间：2026-12-01 17:00。所有数字来自容器内实测：`ragflowv26-ragflow-cpu-1` + MySQL `ragflowv26-mysql-1/rag_flow`。
> 设计文档见 [agent-data-hub-plan.md](./agent-data-hub-plan.md)；本文件只回答「加了什么、在哪、怎么用」。

## 0. 一句话

数据中台没有新建服务，全部长在 JL_RAG 里：把 ERP 的业务表、知识库、指标口径、血缘、质量、评测、成本统一成一套**可检索、可查询、可审计**的资产，并通过 HTTP API 与 MCP 工具同时暴露给人和 Agent。

规模：**19 张表 / 57 个 HTTP 接口 / 5 个 MCP 工具 / 10 个指标 / 116 个资产 / 5 个前端页面**。

---

## 1. 模块总览

| # | 模块 | 作用 | 关键文件 |
| --- | --- | --- | --- |
| 1 | 资产目录 | 表/知识库统一编目、列元数据、版本与指纹、敏感列标记、空间标签 | `api/db/services/datahub_service.py` |
| 2 | 只读连接器 | 连 MySQL 业务库，测试连接、发现表、导入表、只读会话 | `api/db/services/datahub_discover.py` |
| 3 | 语义层 | 逻辑模型（事实/维度/度量/过滤/时间列），把业务问题翻译成 SQL 片段 | `api/db/services/datahub_metric_service.py` |
| 4 | 指标层 | 指标定义、版本、绑定、编译、运行、对账、激活闸门 | 同上 + `datahub_metric_api.py` |
| 5 | 查询与权限 | 只读 SQL 执行、空间可见性、行级条件、查询台账 | `api/db/services/datahub_query.py` |
| 6 | 检索/SQL 路由 | 判断一个问题该查文档还是查库，灰区并发，事实块拼装 | `api/db/services/datahub_router.py` + `dialog_service.py` |
| 7 | 工具与 MCP | 5 个 Agent 工具（JSON Schema + 注册表 + 审计），经 MCP 暴露 | `api/apps/restful_apis/datahub_tool_api.py` + `mcp/server/server.py` |
| 8 | 血缘 | 指标→资产/列自动边、使用边、SQL 解析边、上下游查询 | `datahub_governance.py` + `datahub_lineage_parse.py` |
| 9 | 数据质量 | 7 类规则、自动生成、覆盖率、执行与结果 | `datahub_governance.py` |
| 10 | 评测 | 用例、候选（从被拒/空结果日志生成）、批量审核、整套运行 | 同上 + seed 脚本 |
| 11 | 成本与审计 | 每次查询/工具调用的台账与汇总 | `datahub_query.log_query` + `/costs` |
| 12 | 调度 | 容器内定时跑质量/新鲜度/血缘/画像/评测/空间同步 | `datahub_jobs.py` + `tools/scripts/datahub_scheduler.py` |
| 13 | 空间映射 | `space:dept-<id>` 与 ERP `sys_dept` 的映射及自动同步 | `datahub_service.py`（DhSpaceMapService） |
| 14 | 前端 | 资产、指标、血缘、质量、运营五个页面 | `web/src/pages/datahub/` |
| 15 | ERP 接入 | Java 把 `trace_id`、`user_id`、`space_ids` 透传给 RAGFlow | `JL_ERP/ruoyi-knowledge/.../KbAssistantServiceImpl.java` |

---

## 2. 数据表（19 张，全部 `dh_` 前缀）

| 表 | 模型（db_models.py） | 说明 |
| --- | --- | --- |
| `dh_connection` | DhConnection:1394 | 只读连接：host/port/db/user/secret_ref/read_only/max_rows/timeout |
| `dh_asset` | DhAsset:1427 | 资产主表：physical_ref、asset_type、source_type、space_ids、status |
| `dh_asset_version` | DhAssetVersion:1461 | 结构版本 + fingerprint（结构不变不升版） |
| `dh_asset_column` | DhAssetColumn:1483 | 列名/类型/可空/注释/敏感级别/sample_values |
| `dh_asset_stat` | DhAssetStat:1503 | 行数、大小、空值率等画像 |
| `dh_semantic_model` | DhSemanticModel:1525 | 逻辑模型：事实表/维度表/join/度量/过滤/时间列 |
| `dh_metric` | DhMetric:1549 | 指标主表：code/name/unit/aliases/tags/space_ids/row_level_condition |
| `dh_metric_version` | DhMetricVersion:1579 | 版本只增不改：definition、status、激活时间 |
| `dh_metric_binding` | DhMetricBinding:1600 | 指标→资产/列的绑定 |
| `dh_metric_reconcile` | DhMetricReconcile:1618 | 逐月对账：expected/actual/diff/status |
| `dh_lineage_edge` | DhLineageEdge:1643 | from/to + edge_type(DERIVES/USED_BY) + source(AUTO/MANUAL/SQL_PARSE) |
| `dh_quality_rule` | DhQualityRule:1666 | 7 类规则及 params_json |
| `dh_quality_result` | DhQualityResult:1685 | 每次执行结果 PASS/FAIL/ERROR |
| `dh_eval_case` | DhEvalCase:1705 | 评测用例：问题、期望路由、期望指标、状态 |
| `dh_eval_run` | DhEvalRun:1726 | 逐用例运行结果 |
| `dh_query_log` | DhQueryLog:1743 | 路由/工具/SQL/行数/拒绝/耗时/问题/trace_id |
| `dh_space_map` | DhSpaceMap:1767 | space_id ↔ dept_id 映射 |
| `dh_job_run` | DhJobRun:1787 | 定时/手动任务台账 |

> 迁移：`db_models.py` 的 `DATAHUB_COLUMN_MIGRATIONS` + `migrate_datahub_columns()` 在 `init_database_tables` 末尾补列（已补 `dh_metric.aliases`、`dh_query_log.question`）。

---

## 3. HTTP 接口（57 个，前缀 `/api/v1/datahub`）

### 3.1 资产与连接（18）
`GET /assets/search`、`GET|POST /assets`、`GET|PUT|DELETE /assets/<id>`、`POST /assets/<id>/sync`、`GET|POST /connections`、`DELETE /connections/<id>`、`POST /connections/<id>/test`、`GET /connections/<id>/tables`、`POST /connections/<id>/import`、`POST /backfill/knowledgebases`、`GET|POST /spaces`、`DELETE /spaces/<space_id>`、`GET /stats`。

### 3.2 语义与指标（11）
`GET|POST /semantic_models`、`GET|POST /metrics`、`GET|PATCH /metrics/<code>`、`POST /metrics/<code>/versions`、`POST /metrics/<code>/versions/<n>/activate`、`POST /metrics/<code>/preview`、`POST /metrics/<code>/run`、`POST /metrics/<code>/reconcile`、`GET /metrics/<code>/reconciliations`。

### 3.3 治理（26）
- 质量：`GET|POST /quality/rules`、`GET|DELETE /quality/rules/<id>`、`POST /quality/rules/run`、`GET /quality/results`、`GET /quality/summary`、`GET /quality/coverage`、`POST /quality/rules/autogen`；
- 画像：`POST /assets/<id>/profile`、`GET /assets/<id>/stat`；
- 血缘：`GET /lineage`、`POST /lineage/rebuild`、`POST /lineage/usage`、`POST /lineage/parse`；
- 评测：`GET|POST /eval/cases`、`POST /eval/cases/seed`、`POST /eval/cases/from_logs`、`POST /eval/cases/bulk_status`、`POST /eval/cases/<id>/status`、`POST /eval/run`、`GET /eval/runs`；
- 任务与成本：`GET /jobs`、`POST /jobs/run`、`GET /costs`。

### 3.4 工具（2）
`GET /tools` 返回 5 个工具的 JSON Schema；`POST /tools/<name>` 执行，body 即参数（可带 `space_ids`/`user_id`/`trace_id`），结果在 `data.result`。

---

## 4. MCP 工具（5）

MCP server 动态读取 `GET /datahub/tools`，注册为 `datahub_search_asset`、`datahub_query_metric`、`datahub_get_lineage`、`datahub_list_assets`、`datahub_profile_asset`。Agent 侧新增工具不需要改代码，只需后端注册表新增。

| 工具 | 参数 | 用途 |
| --- | --- | --- |
| search_asset | query、asset_type、limit | 找表/列/描述 |
| query_metric | metric、start、end、dimensions、filters、limit | 跑治理指标 |
| get_lineage | ref、depth | 查上游/下游/被谁调用 |
| list_assets | page、page_size、filters | 浏览目录 |
| profile_asset | asset_id | 触发行数/空值画像 |

---

## 5. 指标（10 个，全部 ACTIVE/v1）

| code | 名称 | 类型 | 单位 | 备注 |
| --- | --- | --- | --- | --- |
| purchase_order_amount | 采购下单金额 | SIMPLE | CNY | 对账 42800/45900/87000 |
| avg_order_amount | 平均订单金额(客单价) | DERIVED | CNY | 只绑订单主表，避免 JOIN 放大 |
| order_fulfillment_rate | 订单履约率 | DERIVED | ratio | 绑定 space:dept-100；对账 1.0/0.888889/0.0 |
| overdue_order_rate | 订单逾期率 | DERIVED | ratio | 0/1/1 |
| request_approval_rate | 采购申请审批通过率 | DERIVED | ratio | 1/1/0.3333 |
| inventory_amount | 库存金额 | SIMPLE | CNY | |
| contract_amount | 合同签约金额 | SIMPLE | CNY | |
| approval_pass_rate | 审批通过率 | DERIVED | ratio | |
| purchase_request_amount | 采购申请金额 | SIMPLE | CNY | |
| receipt_rejection_rate | 收货不合格率 | DERIVED | ratio | 行级规则按 dept_id |

对账：30 条（10 指标 × 3 个月）全 PASS，闸门 `ready=true, consecutive_passed=3`。

---

## 6. 调度任务

| job | 频率 | 内容 |
| --- | --- | --- |
| quality | 每小时 | 跑全部 ACTIVE 质量规则 |
| freshness | 每日 03:10 | 只跑 FRESHNESS 规则 |
| lineage | 每日 03:30 | 重建指标边 + 使用边 + SQL 解析 |
| profile | 每日 04:00 | 按最久未采样排序做画像（时间预算 240s） |
| eval | 每日 02:30 | 跑 ACTIVE 评测用例 |
| spaces | 每日 04:20 | 从 `sys_dept` 同步空间映射 |

实现：`tools/scripts/datahub_scheduler.py` 在容器 entrypoint 里 nohup 启动；`due()` 依据 `dh_job_run` 最近 `started_at`，重启不会重复跑。

---

## 7. 权限模型（三层）

1. **空间级**：`dh_asset.space_ids` 与调用方 `space_ids` 求交；空表示租户内公开；无权资产在列表/检索/指标候选里直接消失。
2. **指标级**：`dh_metric.space_ids` 限定指标只能被特定空间查询；不满足返回 `denied=true, rows=0`，不报错。
3. **行级**：`dh_metric.row_level_condition`（JSON）只允许 `dept_id`/`user_id`/`space_dept` 三种来源，编译成绑定参数的 SQL 谓词；治理动作（对账/评测）跳过。

`space:dept-<id>` → `dept_id` 的解析优先查 `dh_space_map`，没有再退回前缀约定。

---

## 8. 质量与评测现状

- 质量规则 150 条：ROW_COUNT 115 / RANGE 12 / NOT_NULL 8 / UNIQUE 7 / FRESHNESS 4 / RECONCILE 3 / ENUM 1；覆盖率 100%（116/116 资产至少一条规则，指标绑定表 8/8）。
- 最近一轮：150 条结果，119 PASS / 31 FAIL / 0 ERROR。FAIL 主要是空表 ROW_COUNT 与真实陈旧的 FRESHNESS（`order_date` 最新 2026-10-18）。
- 评测用例 44（42 ACTIVE / 1 CANDIDATE / 1 ARCHIVED），历史 616 次运行、615 通过；路由回归 50/50。
- 候选用例来源：`dh_query_log` 中 `denied=1` 或 `row_count=0` 的工具调用，去重后写 CANDIDATE，人工批量启用后才进回归。

---

## 9. 前端页面（5）

| 路由 | 文件 | 内容 |
| --- | --- | --- |
| /datahub | pages/datahub/index.tsx | 资产列表/搜索/详情、连接管理、空间映射、同步结构 |
| /datahub/metrics | pages/datahub/metrics.tsx | 指标列表、别名编辑、版本新建/激活、对账、运行 |
| /datahub/lineage | pages/datahub/lineage.tsx | 上下游图/列表、重建、使用边 |
| /datahub/quality | pages/datahub/quality.tsx | 规则表、新建/停用/执行、覆盖率、自动生成 |
| /datahub/operations | pages/datahub/operations.tsx | 任务台账、评测运行、候选批量审核、成本 |

共享外壳 `components/datahub-shell.tsx`，服务层 `services/datahub-service.ts`，hooks `hooks/use-datahub-request.ts`，类型 `interfaces/database/datahub.ts`。

---

## 10. 检索/SQL 路由（Python 链）

`dialog_service.async_chat` 在检索前先算路由：

1. **L0 词典打分**：code/name 精确 0.60、别名 0.50、4 字片段 0.35、3 字片段 0.15；聚合词 +0.20、时间/维度 +0.10、实体 +0.10、文档意图 −0.35；≥0.60 走 SQL，0.25–0.60 灰区并发，否则检索。
2. **L1 模型兜底**：L0 判检索/灰区且问题含数据信号时，让租户默认模型从可见指标中二选一（JSON，48 token，6s 超时），命中则改走 SQL/混合。
3. **执行**：SQL 结果拼成 `[数据事实]` 块（指标/单位/表/区间/行/来源），与文档块一起交给模型；`denied` 明确告知无权，不伪装成没数据。
4. **审计**：每次决策写 `dh_query_log`（tool=route），并沿用同一个 `trace_id` 进 Langfuse。

---

## 11. ERP 接入

- `KbAssistantServiceImpl.java` 在请求体里带 `trace_id`、`user_id`、`space_ids=["space:dept-"+deptId]`。
- Java 侧原 `com.ruoyi.knowledge.datahub` 包（Client/ContextService/Properties/Exception）已整体删除，避免两套事实块重复。
- 实测：ERP 问「2026年10月采购订单金额是多少」→ 87000，`dh_query_log` 只有一条 route + 一条 query_metric。

---

## 12. 测试与脚本

- 单测 4 个文件、75 passed：`test_datahub_service.py`、`test_datahub_p1_p3.py`、`test_datahub_lineage_parse.py`、`test_datahub_router.py`。
- 路由回归：`tools/scripts/datahub_route_eval.py`（50 条，脚本内置 sql/retrieval/mixed 三类）。
- 种子：`tools/scripts/datahub_seed.py`（幂等）。
- 任务 CLI：`tools/scripts/datahub_jobs.py --job quality|freshness|lineage|profile|spaces|eval|all`。
- SQL 血缘 CLI：`tools/scripts/datahub_lineage_parse.py`。

部署：无 bind mount，改 Python 必须 `docker cp` 后 `docker restart ragflowv26-ragflow-cpu-1`；前端 `npm run build` 后把 `dist` 拷到 `/ragflow/web/dist`。

---

## 13. 已知边界（不粉饰）

1. ENUM 自动规则没做：列元数据里没有取值枚举，需要先采样低基数列。
2. L1 只做单指标二选一，不做多指标/参数抽取；模型弱时会挑错，超时静默回退。
3. 质量规则是启发式（列名/类型/可空性），覆盖率按「有没有规则」算，不代表规则深度。
4. 评测用例大部分由指标生成，不是线上真实 badcase；真实候选要靠 from_logs 慢慢积累。
5. FRESHNESS 恒 FAIL 是数据陈旧（最新 2026-10-18），不是规则 bug。
6. 任务台账里 15:06 的 quality 仍是 RUNNING（当时网络不可达）；`recover_stale` 会在超过 120 分钟后自动标 FAILED，不影响新任务。
7. 前端以只读浏览为主：资产编辑、指标建版、权限配置仍需接口或 JSON 编辑。