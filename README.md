<div align="center">

<img src="apps/web/src/assets/brand/synapse-mark.png" alt="Synapse Logo" width="72" height="72" />

<h1 align="center">Synapse</h1>

**从一位数字员工开始，把团队的 AI 协作、模型密钥与执行过程都管明白。**

在同一个自托管工作台里管理组织成员、统一模型网关与 AgentScope 数字员工。<br>打开协作空间，就能发起对话、挂载知识库与工具、审批高风险动作、追踪每一次调用成本。<br>
<sub>面向企业与团队的开源数字员工工作台与统一模型网关 —— 按租户与协作空间双层隔离，开箱即可私有化部署。</sub>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-blue.svg?style=flat-square" alt="License" /></a>
  <a href="apps/agent-service/requirements.txt"><img src="https://img.shields.io/badge/AgentScope-2.0.13-0F766E?style=flat-square" alt="AgentScope 2.0.13" /></a>
  <a href="apps/api/pyproject.toml"><img src="https://img.shields.io/badge/Python-3.14_%C2%B7_FastAPI-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.14" /></a>
  <a href="apps/web/package.json"><img src="https://img.shields.io/badge/Web-React_19_%C2%B7_TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="React 19 + TypeScript" /></a>
  <a href="docs/tenancy-contract.md"><img src="https://img.shields.io/badge/PostgreSQL_17-Dual_RLS-336791?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 17 Dual RLS" /></a>
  <a href="docker-compose.yml"><img src="https://img.shields.io/badge/Deploy-Docker_Compose-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker Compose" /></a>
</p>

[快速开始](#quickstart) · [Agent 一键部署](#agent-deploy) · [为什么需要 Synapse](#why-synapse) · [核心亮点](#highlights) · [核心流程](#workflow) · [架构与开发](#architecture) · [常见问题](#faq)

</div>

<p align="center">
  <img src="docs/images/login-desktop.png" alt="Synapse 桌面登录页" width="960" />
</p>
<p align="center">
  <sub><b>Synapse 数字员工工作台</b>：一套账号打通组织治理、模型路由脱敏与空间级智能体协作。</sub>
</p>

<details>
<summary>查看移动端登录页预览</summary>

<p align="center">
  <img src="docs/images/login-mobile.png" alt="Synapse 移动端登录页" width="380" />
</p>

</details>

---

<a id="why-synapse"></a>

## 💡 为什么需要 Synapse

团队刚开始用 AI 时，往往是每个人自己配一个聊天工具、买几张 API Key。但只要多几个人、多几个项目一起用，现实问题很快就会冒出来：谁把客户资料或内网密钥发给了外部模型？月底账单是谁烧掉的？法务和财务的资料能不能别让其他项目组搜到？智能体半夜跑定时任务到底干了什么？

Synapse 把**组织与空间权限**、**统一模型网关**和 **AgentScope 智能体运行时**收进同一套自托管系统里，解决三件最实际的事：

- **密钥不散落，敏感数据先脱敏再出境。** 团队共用统一模型入口，请求发往上游模型前自动把密码、API Key、手机号、身份证、银行卡和内网 IP 替换为会话级占位符，收到回复后再透明还原。
- **组织和项目分开管，不靠前端“藏按钮”。** 按公司/组织划租户（Tenant），按部门/项目划协作空间（Workspace），从接口作用域一路落到 PostgreSQL 双层行级安全策略（RLS）。
- **干活过程全摊开，关键动作人类拍板。** 对话实时展示思考链、知识检索来源与工具调用卡片；高风险操作可拦截等待人工确认（HITL），所有会话、调用耗时与后台任务留痕可查。

| 你想做什么 | 从这里开始 |
| --- | --- |
| 5 分钟在本机或服务器上拉起整套工作台 | [Docker Compose 快速开始](#quickstart) |
| 把部署任务直接交给 Claude Code / Codex / Cursor 自动完成 | [复制 Agent 一键部署提示词](#agent-deploy) |
| 了解从建空间、配网关到让数字员工上岗的完整路径 | [6 步核心使用流程](#workflow) |
| 在本地联调前后端与独立 AgentScope 服务 | [架构与本地源码开发](#architecture) |

---

<a id="highlights"></a>

## ✨ 核心亮点

- 🧑‍💼 **数字员工构建与团队协作（AgentScope 2.0.13）**：按岗位定制人设提示词、模型路由、回复预算、工具策略与 **ReMe 长期记忆**；支持智能体模板库复用、多智能体团队分工、中途追问（AskUser）与后台任务队列。
- 🛡️ **自带脱敏、容灾与成本洞察的模型网关**：一套 OpenAI 兼容接口统一对接 OpenAI、Anthropic、阿里云通义千问（DashScope）、DeepSeek、OpenRouter 及各类兼容中转站；支持多 Key 池权重轮询、故障自动切换、Prompt 上下文构成拆解、智能体表现评分与低余额/故障邮件告警。
- 📚 **空间隔离的知识库、MCP、Skills 与 SOP**：基于 **Qdrant** 向量检索与重排（Rerank）构建空间专属知识库；支持挂载远端 MCP 工具、从 Skill Hub 一键安装技能包、编排 SOP 标准流程，并在受控工作区中读写与预览文件。
- 📡 **多模态交互、定时巡检与 IM 渠道接入**：支持图文理解与语音收发（ASR / TTS），内置 Cron 定时调度 Worker，并可将数字员工接入**飞书、钉钉、Discord** 等团队常用沟通渠道。
- 🏢 **开箱即用的企业级多租户后台**：内置租户配额、部门岗位、自定义角色、动态菜单、字典参数、文件存储（本地 / S3）、消息中心（站内信 / 邮件 / 短信）以及登录与操作审计日志；支持 MFA 双因素认证、OAuth2 与企业 OIDC / Keycloak 目录同步。

---

<a id="agent-deploy"></a>

## 🤖 Agent 一键部署

如果你在使用 Claude Code、Codex、Cursor 或其他编程 Agent，直接把下面这段提示词发给它即可自动完成本地或服务器部署：

```text
请阅读仓库根目录的 README.md 与 .env.example，帮我在当前环境部署 Synapse：
1. 若尚未克隆代码，克隆 https://github.com/RaykieLee/Synapse.git 并进入仓库根目录；
2. 将 .env.example 复制为 .env，使用 Python secrets 生成强随机字符串替换 SECRET_KEY、POSTGRES_PASSWORD、APP_RUNTIME_DB_PASSWORD 和 FIRST_SUPERUSER_PASSWORD（严禁保留示例值 change-me）；如需自定义管理员邮箱请先向我确认 FIRST_SUPERUSER；
3. 检查 Docker 与 Docker Compose 可用后，执行 docker compose --profile agentscope up -d --build 启动完整平台、模型网关与 AgentScope 智能体服务；
4. 等待容器全部健康后，请求 http://127.0.0.1:8000/api/v1/utils/health-check 与 http://127.0.0.1:5173 验证服务就绪，最后向我汇报访问地址与初始管理员登录方式。
```

---

<a id="quickstart"></a>

## 🚀 快速开始

### 环境要求

- 支持 Linux、macOS、WSL2 或 Windows PowerShell
- **Docker Engine / Docker Desktop**（含 Docker Compose v2）与 **Git**
- 任一 OpenAI 兼容模型接口地址与 API Key（启动后在界面中配置即可）
- **无需本地 GPU**：Synapse 本身不跑本地大模型推理，硬件开销取决于你所接入的模型服务

### 1. 克隆仓库并准备配置

```bash
git clone https://github.com/RaykieLee/Synapse.git
cd Synapse
cp .env.example .env
```

> Windows PowerShell 请将最后一行替换为：`Copy-Item .env.example .env`

编辑 `.env`，将以下 4 项默认值 `change-me` 替换为你自己的强随机密码：

```dotenv
SECRET_KEY="替换为至少32字节的随机密钥"
POSTGRES_PASSWORD="替换为数据库管理员强密码"
APP_RUNTIME_DB_PASSWORD="替换为应用受限运行角色强密码"
FIRST_SUPERUSER_PASSWORD="替换为初始超级管理员登录密码"
```

可以用一行 Python 快速生成随机密钥：

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

> 初始管理员登录邮箱由 `.env` 中的 `FIRST_SUPERUSER` 指定（默认 `admin@example.com`）。`SECRET_KEY` 用于签发会话与加密网关密钥，后续重启升级请保持不变。

### 2. 启动服务

| 部署模式 | 启动命令 | 包含组件 |
| --- | --- | --- |
| **完整工作台（推荐）** | `docker compose --profile agentscope up -d --build` | 平台控制面、模型网关、Web 前端、PostgreSQL 17、Redis 8、Mailpit + **AgentScope 2.0.13 服务、Qdrant 向量库、渠道 Worker** |
| **仅平台底座 + 模型网关** | `docker compose up -d --build` | 平台控制面、模型网关、Web 前端、PostgreSQL 17、Redis 8、Mailpit |
| **附加本地对象存储** | 追加 `--profile storage` | 额外启动本地 MinIO S3 兼容存储 |

### 3. 验证安装与访问

等待 `prestart` 完成数据库自动迁移与初始化后，检查后端探活接口：

```bash
curl http://127.0.0.1:8000/api/v1/utils/health-check
```

> Windows PowerShell 可运行 `curl.exe http://127.0.0.1:8000/api/v1/utils/health-check`。

预期输出：

```json
true
```

随后在浏览器打开 [http://localhost:5173](http://localhost:5173)，使用 `.env` 中配置的 `FIRST_SUPERUSER` 和 `FIRST_SUPERUSER_PASSWORD` 登录即可。

| 服务入口 | 默认地址 | 用途 |
| --- | --- | --- |
| **Web 工作台** | `http://localhost:5173` | 组织治理、模型网关与数字员工协作界面（Nginx 自动代理 `/api`） |
| **API 交互文档** | `http://localhost:8000/docs` | Synapse 控制面 OpenAPI / Swagger 文档 |
| **API 健康检查** | `http://localhost:8000/api/v1/utils/health-check` | 容器与反向代理探活接口 |
| **模型网关入口** | `http://localhost:8011` | OpenAI 兼容 `/v1/*` 统一模型调用端口 |
| **Mailpit 邮箱面板** | `http://localhost:1080` | 本地环境查看测试邮件与告警邮件 |

### 常用运维命令

| 操作 | 命令 |
| --- | --- |
| 查看容器运行与健康状态 | `docker compose ps` |
| 查看后端 / 智能体实时日志 | `docker compose logs -f api` / `docker compose logs -f agent-service` |
| 停止服务（保留全部数据卷） | `docker compose down` |
| 停止并清空所有持久化数据（慎用） | `docker compose down -v` |

---

<a id="workflow"></a>

## 🧭 核心流程：6 步让数字员工上岗

1. **建立组织与协作空间**：用管理员账号登录，按公司或业务线创建租户，再按部门或项目创建 Workspace，邀请成员并分配角色（Owner / Admin / Member / Viewer）。
2. **接入模型网关**：进入「模型网关」，添加模型供应商与 API Key 池，按需组合成主备容灾或权重轮询路由组，并确认敏感信息脱敏规则开关。
3. **创建数字员工**：切换到目标协作空间，从模板库选用或新建智能体，配置岗位职责提示词、模型凭据、回复预算，按需开启 ReMe 长期记忆或智能体团队协作。
4. **赋予业务知识与工具**：在空间内创建 Qdrant 知识库并上传文档（支持 Rerank 重排），挂载远端 MCP 工具、从 Hub 安装 Skills 或编排 SOP 作业流程。
5. **发起会话与人工把关**：进入对话页开展工作，实时查看推理过程、知识引用与工具输入输出；涉及高风险动作时在界面上确认批准或驳回。
6. **配置定时巡检与 IM 渠道**：将成熟的数字员工绑定到 Cron 定时任务，或接入飞书、钉钉、Discord 机器人，让团队在日常群聊中直接调用并统一留存记录。

---

<a id="architecture"></a>

## 🏗️ 架构与开发

Synapse 采用**控制面模块化单体 + 独立 AI 数据面**架构：认证、多租户权限、审计与配置统一收口在 `apps/api` 控制面；高并发的模型流式代理与带沙箱的工具执行分别运行在独立的 `model-gateway` 与 `apps/agent-service` 中。

| 层次 | 核心技术栈 | 核心职责 |
| --- | --- | --- |
| **前端工作台（`apps/web`）** | React 19、TypeScript、Vite、TanStack Router / Query / Table、Tailwind CSS v4、Radix UI | 多租户/多空间切换、动态权限导航、流式智能体对话与网关观测面板 |
| **平台控制面（`apps/api`）** | Python 3.14（`uv`）、FastAPI、SQLModel、Alembic | 账号与企业 OIDC、租户/空间双层治理、Edition 清单装配、统一鉴权与签名转发 |
| **模型网关（`model-gateway`）** | FastAPI、LiteLLM、Redis | `/v1/*` 多厂商路由、多 Key 池负载均衡、敏感信息脱敏还原、用量统计与告警 |
| **智能体服务（`apps/agent-service`）** | AgentScope 2.0.13、ReMe、Qdrant | 智能体运行时、受控工作区文件与工具沙箱、RAG 检索、长期记忆与 IM 渠道 Worker |
| **数据与基础设施** | PostgreSQL 17（`app_runtime` + 双层 RLS）、Redis 8、Qdrant、MinIO / RustFS | 租户与空间强隔离存储、事件 Outbox / 定时任务调度、容器与 K8s 部署 |

### 项目结构

```text
Synapse/
├── apps/
│   ├── web/              # 前端工作台：modules/{platform,gateway,agentscope,items}
│   ├── api/              # 控制面模块化单体与模型网关代码
│   └── agent-service/    # 独立 AgentScope 2.0.13 运行时与 IM 渠道 Worker
├── editions/             # Edition 模块装配定义（base.yaml / items.yaml）
├── scripts/              # Edition 构建清单与分模块 OpenAPI 客户端生成脚本
├── deploy/               # 共享基础设施、RustFS 与 AgentScope K8s 部署模板
├── docs/                 # 架构决策（ADR）、多租户契约、部署手册与验收记录
├── docker-compose.yml    # 本地与自托管编排文件
└── CONTEXT.md            # 工程规范与模块边界约定
```

<a id="local-dev"></a>

<details>
<summary><b>展开查看：本地源码开发与联调命令（API + Agent Service + Web）</b></summary>

本地源码联调需预先准备：**Node.js 22 + pnpm 9**、**Python 3.14 + uv**、**PostgreSQL 17**、**Redis 8**（联调知识库另需 **Qdrant**），并在仓库根目录复制 `.env.example` 为 `.env` 完成数据库连接配置。

**1. 启动平台后端（`apps/api`）**

```bash
cd apps/api
uv sync --locked --extra dev
uv run python -m app.platform.provision_db_roles
uv run python -m app.modules.migrate --edition items
uv run python -m app.initial_data
uv run fastapi dev app/main.py
```

默认监听 `http://127.0.0.1:8000`。如需在本地同时以独立进程运行模型网关，可另开终端执行：

```bash
cd apps/api
uv run uvicorn app.modules.gateway.standalone_app:app --host 127.0.0.1 --port 8011
```

**2. 启动独立智能体服务（`apps/agent-service`，按需）**

建议使用 Python 3.12+ 独立虚拟环境：

```bash
cd apps/agent-service
pip install -r requirements.txt
python migrate.py
uvicorn main:create --factory --host 127.0.0.1 --port 8080
```

**3. 启动前端应用（`apps/web`）**

```bash
cd apps/web
pnpm install --frozen-lockfile
pnpm dev
```

前端默认将 `/api` 代理至 `http://127.0.0.1:8000`；若后端地址不同，可复制 `apps/web/.env.example` 为 `.env.local` 修改 `VITE_API_PROXY_TARGET`。

**4. 代码质量与测试命令**

```bash
# 后端检查与测试（在 apps/api 下）
uv run ruff check app tests
uv run pytest -q

# 前端类型检查、单测、Lint、构建与 OpenAPI 同步（在 apps/web 下）
pnpm exec tsc -b --noEmit
pnpm test
pnpm lint
pnpm build
pnpm openapi:generate
```

</details>

---

<a id="faq"></a>

## ❓ 常见问题

<details>
<summary><strong>没有本地显卡（GPU）可以部署运行吗？</strong></summary>

可以。Synapse 本身不绑定本地 GPU 推理，你可以通过内置模型网关接入任何云端大模型（OpenAI、Anthropic、通义千问、DeepSeek 等）或企业内网已部署的 vLLM / Ollama 等 OpenAI 兼容接口。
</details>

<details>
<summary><strong>为什么不让智能体直接连上游模型，而要经过内置的模型网关？</strong></summary>

把调用统一收口到模型网关有三点直接收益：一是**安全**，提示词里的密钥、密码、手机号、身份证和内网 IP 会在出境前自动脱敏、返回后自动还原；二是**稳定**，支持多 Key 池轮询和上游 429/5xx 自动切备；三是**算得清账**，每个智能体和路由组的 Token 消耗、延迟与上下文健康度一目了然。
</details>

<details>
<summary><strong>多个部门或外部客户共用一套部署，数据会互相串吗？</strong></summary>

不会。账号、租户成员、协作空间成员三层身份相互独立；业务表与运行时通过应用层工作单元（Unit of Work）和 PostgreSQL `app_runtime` 受限角色的双层行级安全策略（RLS）共同强校验，即使直接拼 URL 或调接口也无法越权访问其他租户与空间的私有资源。
</details>

<details>
<summary><strong>重启或更新 Docker 容器后，账号、知识库和聊天记录会丢吗？</strong></summary>

不会。PostgreSQL、Redis、Qdrant、上传附件以及 AgentScope 工作区数据均保存在 Docker 命名卷（Named Volumes）中。日常执行 `docker compose down` 或重新构建镜像不会影响已有数据；只有显式执行 `docker compose down -v` 才会销毁数据卷。
</details>

---

## 🛡️ 安全与使用边界

- 大模型输出可能存在幻觉或偏差；执行轨迹与知识库引用有助于核查来源，但不能替代法律、医疗、金融、生产变更等高风险场景的人工复核。
- 挂载外部 MCP 服务、技能包或工作区工具会产生真实副作用，请遵循最小权限原则配置凭据，并为高风险工具开启人工确认（HITL）。
- 定时调度任务与飞书 / 钉钉 / Discord 渠道依赖对应 Worker 容器持续在线，并需在外部平台正确配置回调或机器人凭据。
- 请妥善保管 `.env` 中的 `SECRET_KEY` 与数据库密码，切勿将真实密钥、证书或生产备份提交进 Git 仓库。

---

## 📚 文档导航

| 想了解什么 | 入口文档 |
| --- | --- |
| 全部设计、接口与验收文档索引 | [docs/README.md](docs/README.md) |
| 工程目录规范与前后端协作约定 | [CONTEXT.md](CONTEXT.md) |
| 认证、多租户与协作空间权限契约 | [docs/auth-contract.md](docs/auth-contract.md) · [docs/tenancy-contract.md](docs/tenancy-contract.md) |
| AgentScope 独立数据面集成设计 | [docs/architecture/agentscope-platform-integration-design.md](docs/architecture/agentscope-platform-integration-design.md) |
| Docker 自托管与 GitHub Actions 自动部署 | [docs/docker-deployment.md](docs/docker-deployment.md) · [docs/github-actions-deployment.md](docs/github-actions-deployment.md) |

---

## 许可证

本项目基于 [Apache License 2.0](LICENSE) 开源。
