# ADR 0004：独立数据面部署（Model Gateway 与 AgentScope）、双轨协议边界与主库权威隔离

状态：已接受（2026-12-15，修订 [ADR 0003](0003-strategic-ddd-modular-monolith.md) 中“AgentScope 内嵌同一 FastAPI 进程”条款；ADR 0003 其余战略 DDD 与模块化单体决策继续有效）。

## 背景

[ADR 0003](0003-strategic-ddd-modular-monolith.md) 确立了 Synapse 坚持战略 DDD、模块化单体、按需战术 DDD、Strangler Fig 渐进迁移与自动化边界治理的方向；其第 39–41 行原要求 AgentScope 内嵌运行在同一 FastAPI 进程中、拒绝另建独立 AI 后端服务。

随着 `feat/fast-vben-on-synapse-ui` 分支完成平台模块化底座（Python 3.14 + PostgreSQL 17 双层 RLS + Edition 清单/OpenAPI 代码生成）并引入 `model-gateway` 与 AgentScope 2.0.12 原生服务端，进程内强耦合暴露出以下结构性冲突：

1. **依赖与生命周期冲突**：`apps/api` 运行于 Python 3.14 且承载核心租户/RBAC/工作空间控制面，而 AgentScope 2.0.12 自带异步存储、消息总线、会话级工作目录沙箱（`K8sWorkspaceManager` / `LocalWorkspaceManager`）及独立依赖栈。将其内嵌进主进程会污染控制面依赖并放大故障半径。
2. **模型出口与流量治理隔离**：LLM 推理请求具有长连接、高延迟、流式吞吐与跨供应商路由特征，需独立于平台控制面数据库连接池运行（`model-gateway`）。
3. **快速复用与上游升级耦合的平衡**：此前 `6f1d9a6` 已将 AgentScope 拆为独立服务 `apps/agent-service`，但前端经由 `include_in_schema=False` 的 `/api/v1/ai/native/{path:path}` 通配透传原生接口与轮询，破坏了本分支的 OpenAPI 自动生成与 `build-manifest.ts` 契约校验；而若为了补齐空间共享和凭据加密去继承包装 AgentScope 的 `AsyncSQLAlchemyStorage`，又会在上游版本升级时引入高耦合风险。

因此，需要正式修订 AgentScope 的部署与集成契约，在“快速复用 AgentScope 2.0.12 原生能力”与“守住 Synapse DDD 边界、数据权威和可控升级”之间确立长期稳定的硬约束。

## 决策

### 1. 架构拓扑：核心业务模块化单体 + 独立数据面

- **核心业务不拆微服务**：身份、租户治理、Workspace、RBAC、组织目录、基础配置、文件、通信审计、`items` 及后续核心业务模块，继续留在 `apps/api` 单一模块化单体进程内，遵循 [apps/api/AGENTS.md](../../apps/api/AGENTS.md) 边界规范。
- **独立数据面引擎**：
  - `model-gateway` 作为唯一模型推理数据面（支持独立进程代理与嵌入式双模），负责供应商路由、故障转移、脱敏、RPM 限流与用量审计；
  - `apps/agent-service` 作为独立 AI 执行数据面运行官方 `agentscope==2.0.12`（`agentscope.app.create_app`），不暴露公网端口，仅接受来自 `apps/api` 的内网认证调用。
- **零反向依赖**：`apps/api` 禁止直接依赖 `agentscope` Python 包；`apps/agent-service` 禁止依赖 Synapse Python 代码。

### 2. 上游集成纪律：零 Fork、零 `Storage` 继承、仅用公开扩展点

- 不 Fork、不修改 AgentScope 源码，不访问其内部私有状态（如 `app.state` 私有属性或未公开方法）。
- 精确锁定上游版本（`agentscope==2.0.12`）与传递依赖，并为所有依赖的官方接口建立独立契约测试（`apps/agent-service/tests/contracts/`）。
- **禁止继承或包装 `AsyncSQLAlchemyStorage`**：`apps/agent-service` 直接使用官方原生 `AsyncSQLAlchemyStorage`；仅在确有必要时使用 `create_app` 公开扩展点（HTTP 中间件验签、极薄只读 `ResourceAccessPolicyBase`、`MiddlewareBase` 工具风控、`allowed_stdio_commands`、`workspace_manager`）。

### 3. 协议与流式边界：管理类走 Synapse 自有 REST + 对话流复用 AgentScope 原生 SSE

- **管理类与业务契约归 Synapse**：前端面向 AI 的管理与业务请求统一走 `apps/api` 定义的类型化 `/api/v1/ai/*` 路由（如 `agents`、`credentials`、`models`、`sessions`、`schedules`、`resources`），纳入 FastAPI OpenAPI Schema、分模块 TypeScript 客户端生成与 `build-manifest.ts` 的 `openapi_sha256` 校验。现有 `/api/v1/ai/native/*` 仅保留为受控过渡/调试通道，在 M1 切换后逐步下线。
- **流式事件复用 AgentScope 原生 SSE**：为优先快速复用 AgentScope 2.0.12 原生流式能力（文本增量、思考过程、工具调用、HITL 审批与队列事件），本版本不在中间引入额外的流式事件协议转换层（如 AG-UI 映射）。`/api/v1/ai/sessions/{session_id}/stream` 在 `apps/api` 完成租户/空间/会话归属鉴权、附带 HMAC 签名上下文并释放平台数据库 `Session` 后，直接透传 `apps/agent-service` 的原生 `text/event-stream`（保留 `Last-Event-ID`、`Cache-Control: no-cache`、`X-Accel-Buffering: no` 与 `X-Request-ID`）。
- **连接池保护**：发起上游长连接或 SSE 订阅前，必须先完成主库鉴权并显式释放平台数据库 `Session`。

### 4. 数据归属与分层隔离边界（含 RLS 例外说明）

遵循 [tenancy-contract.md](../tenancy-contract.md) 的身份与作用域不变量，AI 相关数据按“控制面业务权威”与“数据面运行态”明确分层：

| 数据类别 | 权威归属 | 隔离机制 |
| --- | --- | --- |
| 租户、Workspace、成员与 RBAC | Synapse Platform 主库 | PostgreSQL 17 `FORCE RLS`（`app.tenant_id`）+ 服务端作用域校验 |
| AI 业务资源归属与共享策略、加密模型凭据、定时任务与租约 | Synapse 主库 `agentscope.runtime_*` 新表 | `WorkspaceUnitOfWork` + PostgreSQL 17 双层 `FORCE RLS`（`app.tenant_id` + `app.workspace_id`）+ `(workspace_id, tenant_id)` 复合外键 |
| 原生对话消息、Agent 运行状态、Checkpoint、队列与会话沙箱 | 独立内网 `agent-db` / `agent-redis` / Sandbox | **应用层隔离例外**：`apps/api` 强制鉴权 + HMAC 签名上下文 + 64 位 SHA-256 `scoped_owner_id` + 内网不可直连 |

- **历史表冻存**：`apps/api/app/modules/agentscope/infrastructure/models.py` 现有 9 张旧表（`workflow`、`conversation`、`credential`、`resource`、`schedule`、`schedule_dispatch`、`run`、`run_event`、`run_dispatch`）保持只读冻存用于回滚/导出，不做破坏性删除；新架构在 `agentscope` schema 下另建全新 `runtime_*` 表族。
- **RLS 例外透明化**：本 ADR 明确确认 `agent-db` 中的原生消息与运行态当前不具备数据库级 PostgreSQL RLS，属于受控应用层隔离域；本地 `LocalWorkspaceManager` 不构成多租户安全沙箱，仅允许在受信任本地开发环境通过显式开关启用，生产环境必须使用 `K8sWorkspaceManager` 与网络隔离策略。

### 5. 模型出口与凭据渐进安全策略

- 所有 Agent 模型推理必须经过 `model-gateway`，禁止客户端任意指定上游 `base_url`。
- 长期 Gateway API Key 的唯一权威存储位于 Synapse 主库 `agentscope.runtime_credential`（Fernet 加密 + 双层 RLS，任何列表/详情接口永不返回明文）。
- 实施采用两阶段渐进收口：
  - **M1 阶段**：由 `apps/api` 在校验租户/空间权限与网关 `/v1/models` 验权后，将受控空间级/个人级 Key 同步至内网 `agent-service`（可通过主库随时轮换/删除），不引入 `Storage` 包装层；
  - **M2 阶段**：在 `model-gateway` 增加短期作用域执行 Token（绑定 `tenant_id`、`workspace_id`、`key_id` 与短 TTL），替换同步至 `agent-service` 的长期 Key，使 `agent-db` 不再留存长期明文 Key。

### 6. 调度、撤权与跨边界治理权威留在 Synapse

- `apps/agent-service` 永久关闭内置调度器（`enable_scheduler=False`）。
- 定时任务定义与分布式租约派发（`SELECT ... FOR UPDATE SKIP LOCKED`）留在 Synapse 主库，由 `schedule-worker` 触发前实时复检 `workspace_actor_has_module_access(..., "agent:execute", write=True)`；成员撤权或空间归档经 Platform Outbox 事件由 `outbox-worker` 自动停用关联任务（`paused_revoked`）并中断 `agent-service` 在途会话。
- `apps/api/app/modules/agentscope/` 按 [apps/api/AGENTS.md](../../apps/api/AGENTS.md) 的 `module.py` / `public_api/` / `domain/` / `application/` / `infrastructure/` / `routes/` / `migrations/` 组织；所有跨模块调用仅通过 `public_api` / `web_api`，并由自动化架构边界测试守卫。

## 后果

### 正面收益

- `apps/api` 保持 Python 3.14 单体纯净性，无 AgentScope 依赖污染，且恢复 OpenAPI 自动生成与 `build-manifest.ts` 契约漂移检测。
- `apps/agent-service` 退化为极薄的官方 `create_app` 运行时封装（零 `Storage` 继承），最大程度降低后续跟随 `agentscope` 2.x 小版本升级的维护成本。
- 前端直接复用 AgentScope 2.0.12 原生 SSE 流式事件（由前端单一流消费模块封装解析），无需维护中间事件转换协议，交付链路更短。
- 业务归属、空间共享、加密凭据与调度撤权全部享有 PostgreSQL 17 双层 `FORCE RLS` 与单一事实来源。

### 代价与限制

- 系统增加独立部署单元（`model-gateway`、`agent-service` 及专属 `agent-db`/`agent-redis`）与四跳链路追踪（需贯通 `X-Request-ID`）。
- `apps/api` 与 `agent-service` 之间需维护资源映射一致性（主库 `runtime_resource` ↔ 原生 `runtime_resource_id`）及 M1→M2 的凭据演进。
- **原生 SSE 升级耦合**：由于本版本直接透传 AgentScope 原生 SSE 事件，当 `agentscope` 上游变更流式事件结构时，前端的 SSE 解析适配层需要同步调整并通过契约测试回归（不扩散到业务页面布局与主库结构）。
- `agent-db` 会话消息采用应用层隔离而非数据库级 RLS，在面对极高合规要求客户时需触发下方升级条件。

## 后续升级触发条件

当出现以下任一硬性需求时，应另立新 ADR 评估替换 `apps/agent-service` 内部运行时或存储实现：

1. 客户或合规审计强制要求 **AI 对话消息、运行态与 Checkpoint 也必须具备数据库级 PG `FORCE RLS` 或按租户物理分库**；
2. 明确需要自研独立于 AgentScope 的复杂多智能体编排状态机，且要求跨执行引擎大版本对在途任务无损恢复；
3. 计划将底层执行引擎从 AgentScope 替换为其他智能体框架。
