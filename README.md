<div align="center">

<p>
  <img src="docs/assets/boot-logo-animation.gif" alt="智流 RAG · 开机 Logo 动画" width="820" />
</p>

<p>
  <img src="docs/assets/logo.svg" alt="智流 RAG 纯白矢量 Logo" width="52" />
</p>

# 智流 RAG · JL_RAG

**企业级知识引擎、多智能体协作台与长期记忆中台 —— 文档深度解析、混合检索、安全代码沙盒与流式工作台**

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Base](https://img.shields.io/badge/base-RAGFlow%20v0.26.4-4e6b99.svg)](https://github.com/infiniflow/ragflow)
[![Web](https://img.shields.io/badge/web-React%2018%20%2B%20TypeScript-61dafb.svg)](web)
[![Engine](https://img.shields.io/badge/engine-Python%20%2B%20Go-3776ab.svg)](rag)
[![Deploy](https://img.shields.io/badge/deploy-One--Click%20Docker-00BEB4.svg)](deploy.sh)

</div>

---

## 项目简介

`JL_RAG`（**智流 RAG**）是基于 [RAGFlow v0.26.4](https://github.com/infiniflow/ragflow) 深度定制的企业级知识引擎与多智能体工作台，面向金流智能 ERP 及独立企业知识管理场景，提供从**文档解析入库 → 混合检索溯源 → 长期记忆沉淀 → 多智能体协作执行 → 安全沙盒代码验证**的完整闭环。

- **检索口径**：检索结果 = 空间权限（ACL）∩ 业务对象可见性 ∩ 文档 `READY` 且 `is_current`；
- **问答留痕**：ERP 侧 `kb_query_audit` 记录每次问答的追踪 ID、状态、耗时与引用，支持全链路回看审计。

---

## 最低配置与推荐配置

部署前请确认服务器或本机资源满足对应模式的要求（下表已结合实际容器空载实测内存统计）：

| 部署模式 | CPU（最低） | 内存（最低） | 磁盘空间（最低） | 适用场景 |
| :--- | :---: | :---: | :---: | :--- |
| **纯前端离线演示模式（`demo`）** | **1 核** | **1 GiB**（建议 2 GiB） | **2 GiB** | 仅展示前端界面、3D 动效与内置假数据（仅需 Nginx，2C2G 云服务器流畅运行） |
| **完整服务 · 最低可用（纯云端 API）** | **4 核** | **8 GiB**（建议配 4~8G Swap） | **80 GiB** | 个人测试 / 轻度使用，所有大模型走云端 API，限制 ES 堆内存或切换轻量引擎 |
| **完整服务 · 推荐生产（纯云端 API）** | **4 核+** | **16 GiB+** | **100 GiB+** | 完整稳定运行：DeepDoc 解析 + 混合检索 + 多智能体 + Hindsight 记忆 + Docker 沙盒 |
| **完整服务 · 含本地大模型（Ollama）** | **8 核+** | **32 GiB+**（建议配 GPU 显存 ≥ 12 GiB） | **150 GiB+** | 完全离线内网部署，同时运行本地 LLM / Embedding 模型 |

<details>
<summary>📊 完整版各容器空载实测内存参考（不含本地大模型，合计约 6.6 GiB）</summary>

| 容器组件 | 用途 | 空载实测内存 |
| :--- | :--- | :---: |
| `elasticsearch:8.11.3` | 文档全文 + 向量混合检索核心 | ~3.05 GiB |
| `ragflow-cpu` | Python 检索引擎 + DeepDoc 文档解析 + Web 服务 | ~2.66 GiB |
| `mysql:8.0.40` | 业务元数据与账号权限库 | ~510 MiB |
| `minio / silo` | 原始文档与附件对象存储 | ~149 MiB |
| `valkey / redis` | 任务队列与多智能体实时进度缓存 | ~140 MiB |
| `pgvector:pg16` | Hindsight 长期记忆向量库 | ~38 MiB |
| `sandbox-executor-manager` | 强隔离一次性代码执行沙盒调度器 | ~31 MiB |

> **说明**：文档解析（PDF/OCR）与多智能体并发期间内存峰值可达 **8~10 GiB**；2 核 2 GiB 服务器无法运行完整后端，请改用 `--mode demo` 纯前端演示模式或升配至 **4 核 8 GiB / 4 核 16 GiB**。

</details>

---

## 一键部署（自动检测并下载安装 Docker 等依赖）

仓库内置跨平台一键部署脚本 [`deploy.sh`](deploy.sh)（Linux / macOS）与 [`deploy.ps1`](deploy.ps1)（Windows），脚本会自动完成：

1. **硬件配置预检**：自动检测 CPU / 内存 / 磁盘是否达到所选模式的最低要求，避免在低配机器上直接爆盘或 OOM；
2. **外部依赖自动检测与下载安装**：
   - 未安装 `curl` / `git` 时自动通过系统包管理器（`apt` / `dnf` / `yum` / `brew` / `winget`）安装；
   - **未安装 `Docker` / `Docker Compose` 时自动下载并安装**（Linux 默认使用阿里云镜像加速，Windows 自动调用 `winget` 或拉取官方 Docker Desktop 安装包），并在未启动时自动拉起守护进程；
   - 演示模式下未安装 `Node.js` 时自动下载安装 Node.js LTS；
3. **自动调优与健康检查**：Linux 自动配置 Elasticsearch 必需的 `vm.max_map_count=262144`，拉起容器后自动轮询 `/api/v1/system/version` 直到就绪。

### Linux / macOS

```bash
# 1. 一键部署完整版（默认端口 18081，需 >= 4C 8G + 80G 盘）
bash deploy.sh

# 2. 自定义端口部署完整版
bash deploy.sh --mode full --port 18081

# 3. 低配服务器（如 2C 2G）部署纯前端离线演示版（默认端口 80）
bash deploy.sh --mode demo --port 80

# 如硬件略低于最低标准但已配好 Swap，可加 --force 强制执行
bash deploy.sh --mode full --force
```

### Windows（PowerShell）

```powershell
# 1. 一键部署完整版（自动检测并安装 Docker Desktop / Git）
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy.ps1

# 2. 部署纯前端离线演示版
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy.ps1 -Mode demo -WebPort 8088

# 3. 随金流 ERP 一起启动（在父目录 E:\金流epr 下）
powershell -NoProfile -ExecutionPolicy Bypass -File ..\start-all.ps1
```

部署完成后访问：
- **工作台**：<http://127.0.0.1:18081/>（演示模式默认为 <http://127.0.0.1:80/>）
- **API 健康检查**：<http://127.0.0.1:9380/api/v1/system/version>

首次部署完整版后，请在控制台注册管理员账号并在「模型供应商」中配置 LLM / Embedding / Rerank 模型。

---

## 核心特性与升级亮点

| 方向 | 核心能力与交互体验 |
| :--- | :--- |
| **品牌与 3D 视觉** | 全站「智流 RAG」品牌体系、最新六瓣液滴旋流 Logo 与登录 3D 开机启动动画、首页 3D 花瓣动效、个人中心液体流转棋子看板 |
| **多智能体协作台 (`/agent-team`)** | 支持 **7 种协作模式**（串行流水线 / 并发执行 / 层级委派 / 规划执行 DAG / 投票决策 / 辩论对抗 / 共识收敛）；全套黑白极简纯色流式动效（感叹号、思考气泡、阅读扫描、折纸飞机头像直飞）、18 款 3D 毛绒原生表情驱动与右侧加粗中轴左右交错 **Git 执行提交图** |
| **强隔离代码沙盒与安全审查** | 内置一次性 Docker 强隔离沙盒（`--network=none`、`--read-only`、`--cap-drop=ALL`、`user=nobody`、`env -i` 白名单零密钥泄露）；底层 AST 代码安全硬规则自动阻断高危漏洞，配套 `secure-coding` 与 `code-review` Skills |
| **长期记忆与 Hindsight** | 同时支持原生 RAGFlow 记忆库与 **Hindsight** 长期记忆引擎，分库分表管理，支持详情查看与 **Hairline Riffle** 3D 等距卡片堆叠浏览 |
| **对话与语音交互** | 支持 Agent 模式 / LLM 模式自由切换并按需挂载记忆库；思考态 3D 立体点阵球体；输入框内嵌实时流式语音转文字粒子动效；左侧历史消息定位栏与思考过程折叠容器 |
| **搜索与文件管理** | 扑克牌花色随机设计头像、搜索历史自动持久化与左侧历史栏、内嵌 AI 总结与清晰分组模型选择器；文件管理支持 `.skills` / `skills` 目录直接浏览 |
| **离线纯前端演示模式** | 通过 `vite build --mode demo`（`VITE_DEMO=1`）零后端运行，登录页默认预填演示账号，所有模型 API Key 等敏感配置自动置空 |

---

## 在系统中的位置

| 层 | 组件 | 默认地址 | 说明 |
| :--- | :--- | :--- | :--- |
| ERP 前端 | `JL_ERP/ruoyi-ui`（Vue 3 + Vite） | <http://127.0.0.1:8081/> | 业务工作台，`/dev-api` 代理到后端 |
| ERP 后端 | `JL_ERP`（Spring Boot） | <http://127.0.0.1:18085> | `ruoyi-knowledge` 模块调用本仓库 HTTP API |
| RAG 工作台 | 本仓库 `web/`（React 18） | <http://127.0.0.1:18081/> | 知识库、聊天、搜索、多智能体、记忆、文件管理 |
| RAGFlow API | 本仓库 `rag/` + `api/` + `agent/` | <http://127.0.0.1:9380> | `/api/v1/system/version` 健康检查 |
| 代码执行沙盒 | `agent/sandbox/` | Docker 内网 `:9385` | `sandbox-executor-manager` 强隔离容器执行服务 |
| 依赖组件 | MySQL 8 / ES 8.11 / MinIO / Valkey / pgvector | Docker 内网 | 由 `docker/docker-compose.yml` 统一编排 |

---

## 目录结构

```text
JL_RAG/
├── deploy.sh                   # Linux / macOS 一键部署脚本（自动检测与安装 Docker 等依赖）
├── deploy.ps1                  # Windows PowerShell 一键部署脚本
├── web/                        # React 18 + TS + Vite 前端工作台（含 VITE_DEMO 离线演示模式）
├── rag/                        # Python 检索引擎：DeepDoc 解析、分块、混合检索、LLM 调用
├── agent/                      # 多智能体编排、AST 安全审查、强隔离 Docker 代码沙盒
├── memory/                     # 原生记忆与 Hindsight 长期记忆集成
├── api/                        # 后端 RESTful API 服务
├── internal/ & cmd/            # Go 服务层与任务调度
├── deepdoc/                    # 深度文档理解与版面分析
├── docker/                     # docker-compose、环境变量模板、Nginx 与初始化 SQL
├── docs/                       # 使用指南、管理手册、开发文档及品牌 Logo 资产 (docs/assets/)
├── .agents/skills/             # 内置工程 Skills（secure-coding / code-review / contract-review 等）
└── sdk/ & mcp/                 # Python / Go SDK 与 MCP Server
```

---

## 文档导航

- 使用指南：[`docs/guides/`](docs/guides/)（数据集、文件、聊天、智能体、记忆、团队权限）
- 管理手册：[`docs/administrator/`](docs/administrator/)（配置、备份与迁移、CLI）
- 开发指南：[`docs/develop/`](docs/develop/)（源码启动、MCP、文档引擎切换、Agent 团队委派）
- 品牌资产：[`docs/assets/boot-logo-animation.gif`](docs/assets/boot-logo-animation.gif)（登录页 3D 开机 Logo 动画）、[`docs/assets/logo.svg`](docs/assets/logo.svg)（纯白矢量 Logo）

## 致谢与许可

本项目基于 [RAGFlow](https://github.com/infiniflow/ragflow) 二次开发，遵循 **Apache License 2.0**，`LICENSE` 与原始版权声明一并保留。感谢 RAGFlow 团队与所有上游贡献者。
