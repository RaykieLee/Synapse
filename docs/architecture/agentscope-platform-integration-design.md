# Synapse 平台底座收口与 AgentScope 集成实施设计（M0–M2.5）

> **代码基线**：分支 `feat/fast-vben-on-synapse-ui`（HEAD `89817ea`）
> **权威依据**：[ADR 0003](../adr/0003-strategic-ddd-modular-monolith.md)、[ADR 0004](../adr/0004-independent-data-plane-services.md)、[tenancy-contract.md](../tenancy-contract.md)、[apps/api/AGENTS.md](../../apps/api/AGENTS.md)
> **协作纪律**：各功能阶段遵循「UX 契约 → 限域开发 → 独立验收」，验证报告统一落 `docs/verification/`，进度台账维护在 [development-status.md](../development-status.md)。

---

## 一、设计定位与核心边界

本方案用于在当前 `feat/fast-vben-on-synapse-ui` 分支上收口平台模块边界缺陷，并以**“快速复用 AgentScope 2.0.12 原生能力 + 守住 Synapse DDD 与隔离边界”**为目标，将现有的最小过渡代理（`/api/v1/ai/native/*` + 轮询页）演进为可长期维护的多租户/多空间 AI 工作台。

### 目标架构全景

```text
Synapse Web (React 19 + TanStack Router / Query)
  · 管理类 CRUD：消费 OpenAPI 自动生成的 Synapse 自有客户端 (/api/v1/ai/*)
  · 实时流对话：直接消费鉴权透传的 AgentScope 原生 SSE (/api/v1/ai/sessions/{id}/stream)
        │  Authorization: Bearer <JWT>  +  X-Workspace-ID  +  X-Request-ID
        ▼
apps/api（核心业务模块化单体 · Python 3.14 · 零 agentscope Python 依赖）
  ├── Platform 核心域 + public_api / web_api（认证/租户/Workspace/RBAC/目录/文件/邮件/审计）
  ├── items（Workspace 双层 RLS 样板模块）
  ├── gateway 控制面（/api/v1/gateway/*，仅通过 Platform public_api 交互）
  ├── modules/agentscope/（按 apps/api/AGENTS.md 标准 DDD 目录分层）
  │     ├── routes/        自有 REST（纳入 OpenAPI 与 manifest 校验）+ 原生 SSE 鉴权透传出口
  │     ├── application/   租户/空间共享权限裁决、薄 Runtime Port 与用例服务
  │     ├── domain/        资源归属、共享范围（workspace/personal）、工具与调度规则
  │     ├── infrastructure/
  │     │     ├── persistence/  主库新建 4 张双层 FORCE RLS 表（旧 9 表冻存）
  │     │     └── runtime/      HMAC 签名 HTTP 客户端 + 原生 SSE 流透传
  │     └── public_api/    对外契约与 Platform 事件消费声明
  └── Workers（outbox-worker 撤权联动 · schedule-worker 主库租约调度 · directory-worker）
        │                                          │
        ▼                                          ▼
model-gateway (:8011 · 独立数据面)        apps/agent-service（官方 create_app 极薄封装 · 2.0.12）
  · 唯一模型出口 (/v1/*)                    · 零 Storage 继承（原生 AsyncSQLAlchemyStorage）
  · X-Synapse-Key-Tenant/Workspace 校验     · 独立内网 agent-db / agent-redis（应用层隔离）
  · X-Request-ID 四跳追踪与日志关联         · security/signature.py（HMAC-SHA256 验签 + 防重放）
  · 路由/故障转移/脱敏/RPM 限流             · extensions/access_policy.py（极薄只读共享策略）
  · M2 新增短期作用域执行 Token             · extensions/tool_guard.py（M2 工具风控与审计）
```

### 六条工程硬边界

1. **`apps/api` 零 `agentscope` 依赖**：核心业务留在单体，所有 AgentScope SDK 依赖仅存在于 `apps/agent-service`，且严格锁定 `agentscope==2.0.12`。
2. **零 Fork、零 `Storage` 继承**：不改上游源码、不碰私有状态、不继承或包装 `AsyncSQLAlchemyStorage`；`apps/agent-service` 只挂 `create_app` 公开扩展点。
3. **管理类自有 REST + 对话流复用原生 SSE**：管理接口走 Synapse 自有 `/api/v1/ai/*`（恢复 `scripts/generate-openapi.mjs` 与 `build-manifest.ts` 的 `openapi_sha256` 校验）；流式交互由 `apps/api` 完成鉴权、签名与释放 DB 连接后直接透传 AgentScope 原生 SSE，并在前端收口到单一流解析模块。
4. **主库权威 + 全新 `runtime_*` 表族**：业务归属、空间共享/个人私有权限、加密凭据与定时任务全部落 Synapse 主库新建的 4 张 `agentscope.runtime_*` 表（启用 PG 17 双层 `FORCE RLS`），既有 9 张历史表冻存归档不做破坏性删除。
5. **模型出口唯一 + 凭据渐进加固**：所有模型调用强制锁死走 `model-gateway`；主库 `runtime_credential` 为唯一权威（Fernet 加密，列表永不返回明文），M1 同步受控 Key 至内网 `agent-service` 快速跑通，M2 升级为网关短期作用域执行 Token。
6. **调度与撤权权威留在 Synapse**：`agent-service` 永久关闭 `enable_scheduler=False`；主库租约（`SELECT ... FOR UPDATE SKIP LOCKED`）+ 触发前实时权限复检 + `outbox-worker` 撤权/归档联动停任务并中断在途会话。

---

## 二、当前基线（`89817ea`）已核实的底座债务

在进入 AI 功能迭代（M1）前，M0 必须先消除以下在当前代码库中已确认的 4 项问题：

1. **ADR 与文档漂移**：[ADR 0003](../adr/0003-strategic-ddd-modular-monolith.md#L39-L41) 原文与当前已拆分 `apps/agent-service` 的事实不一致（本轮已由 [ADR 0004](../adr/0004-independent-data-plane-services.md) 正式修订，M0 阶段同步更新 `AGENTS.md`、`CONTEXT.md`、`README.md`）。
2. **`gateway` 存在 6 处 DDD 模块边界违规**（违反 `apps/api/tests/modules/test_module_boundaries.py`）：
   - `apps/api/app/modules/gateway/interfaces/control_plane_routes.py` 直接导入 `app.api.deps`、`app.platform.core.workspace_models`；
   - `apps/api/app/modules/gateway/infrastructure/alert_dispatcher.py` 直接导入 `app.platform.infra.mail`、`app.platform.infra.mail_models`、`app.platform.tenant_uow`。
   - 需在 `apps/api/app/platform/public_api/` 补齐 `mail.py` 与 `workspaces.py` 契约，经 `app/platform/web_api.py` 注入。
3. **`bootstrap_navigation.py` 的 `ensure_menu` 存在覆盖 Bug 且 11 个 Agent 菜单缺权限码**：
   - `apps/api/app/platform/bootstrap_navigation.py` 第 24–31 行在传入 `permission_code` 时优先按 `Menu.permission_code == permission_code` 查重，而非先按 `route_path` 区分同权限的不同页面；若直接为第 611–634 行的 11 个 `agent_pages` 补上 `permission_code="agent:read"`，会全部命中 `agent_workbench` 行并互相覆盖。
   - 同时更新字段字典漏掉了 `"permission_code"`，老库重跑无法回填。
4. **Manifest 漂移与 `X-Request-ID` 断点**：
   - `apps/web/src/modules/build-manifest.ts` 的 `source_revision` 仍停留在 `2ec43ae`，与当前分支 HEAD 不一致；
   - `apps/api/app/modules/gateway/interfaces/openai_routes.py` 目前只生成并返回 `X-Gateway-Request-Id`，尚未读取并透传上游 `X-Request-ID` 以串联四跳链路。

---

## 三、核心契约与数据模型设计

### 3.1 目标目录结构

**后端模块（`apps/api/app/modules/agentscope/`，严格遵循 `apps/api/AGENTS.md`）**：

```text
apps/api/app/modules/agentscope/
├── module.py                        # 模块声明：路由、权限、迁移、事件消费、ScheduleHandler
├── public_api/
│   ├── contracts.py                 # 对外稳定 DTO / 协议（不导入内部实现或 FastAPI/SQLModel）
│   └── events.py                    # 消费的 Platform 事件声明（归档/撤权）
├── domain/
│   ├── resource_scope.py            # workspace / personal 归属与读写不变量
│   ├── execution_policy.py          # 工具策略（allow / ask / deny）与 MCP SSRF 规则
│   └── schedule.py                  # 定时任务状态机（active / paused / paused_revoked）
├── application/
│   ├── runtime_port.py              # 轻量 Protocol（便于 FakeRuntime 单测与隔离上游变化）
│   ├── agent_service.py             # Agent CRUD、共享授权与原生运行时同步
│   ├── credential_service.py        # 凭据 Fernet 加密、网关 /v1/models 验权、模型下拉
│   ├── session_service.py           # 会话列表/创建/中断与原生 SSE 鉴权透传编排
│   ├── resource_service.py          # MCP / Skills / 知识库绑定用例（M2 / M2.5）
│   └── schedule_service.py          # 定时任务 CRUD、主库租约触发与撤权停用（M2）
├── infrastructure/
│   ├── models.py                    # 既有 9 张历史表（冻存归档，仅供历史迁移/回滚参考）
│   ├── persistence/
│   │   ├── runtime_models.py        # 新建 4 张主库双层 FORCE RLS 表
│   │   └── schedule_lease.py        # SELECT ... FOR UPDATE SKIP LOCKED 抢占实现
│   └── runtime/
│       ├── signature.py             # HMAC-SHA256 签名与防重放构造
│       └── http_client.py           # AgentRuntimePort 的 AgentScope HTTP / SSE 透传实现
├── routes/
│   ├── agents.py                    # /api/v1/ai/agents
│   ├── credentials.py               # /api/v1/ai/credentials & /api/v1/ai/models
│   ├── sessions.py                  # /api/v1/ai/sessions & 原生 SSE /stream & /interrupt
│   ├── resources.py                 # /api/v1/ai/resources/*（M2 / M2.5）
│   └── schedules.py                 # /api/v1/ai/schedules（M2）
├── proxy.py                         # 旧 /api/v1/ai/native/* 过渡路由（M1 切换后逐步下线）
└── migrations/
```

**独立执行数据面（`apps/agent-service/`，保持极薄）**：

```text
apps/agent-service/
├── main.py                          # 组装官方 create_app + 注册极薄公开扩展点
├── config.py                        # 环境变量校验（内部 Token、DB/Redis、沙箱策略）
├── migrate.py                       # 独立迁移入口
├── requirements.txt                 # 精确锁定 agentscope==2.0.12 与传递依赖约束
├── security/
│   └── signature.py                 # HMAC-SHA256 验签 + ±60s 防重放 + ContextVar
├── extensions/
│   ├── access_policy.py             # 极薄只读 ResourceAccessPolicyBase（同空间共享读取）
│   └── tool_guard.py                # M2: MiddlewareBase 工具风控与结构化审计
└── tests/
    └── contracts/                   # 上游 2.0.12 公开扩展点、原生 API、SSE 契约测试
```

### 3.2 主库新建表族（`agentscope` schema · 双层 `FORCE RLS`）

既有 9 张表（`workflow`、`conversation`、`credential`、`resource`、`schedule`、`schedule_dispatch`、`run`、`run_event`、`run_dispatch`）**全部冻存不动**。新表均强制建立 `(workspace_id, tenant_id)` 复合外键指向 `workspace(id, tenant_id)`、注册至 `register_workspace_scoped_model(...)`、开启 `ENABLE/FORCE ROW LEVEL SECURITY`（校验 `app.tenant_id` 与 `app.workspace_id`）并授予 `app_runtime` 最小权限：

1. **`agentscope.runtime_resource`**（业务资源权威归属与映射）
   - 核心字段：`id` (UUID PK)、`tenant_id`、`workspace_id`、`owner_user_id`、`resource_type` (`agent` | `mcp` | `skill` | `knowledge_base`)、`scope` (`workspace` | `personal`)、`name`、`description`、`config_json` (JSONB，不含敏感凭据明文)、`runtime_provider` (默认 `agentscope`)、`runtime_resource_id` (对应 `agent-service` 原生 ID，可空)、`status` (`active` | `archived`)、`version`、`created_at`、`updated_at`。
   - 权限规则：`scope=personal` 仅 `owner_user_id` 可读写；`scope=workspace` 同空间活跃成员（含 `agent:read`）只读可用，仅非 Viewer 且具 `agent:configure` 可写。
2. **`agentscope.runtime_credential`**（模型网关凭据权威存储）
   - 核心字段：`id` (UUID PK)、`tenant_id`、`workspace_id`、`owner_user_id`、`scope` (`workspace` | `personal`)、`name`、`key_prefix_masked` (仅存脱敏前后缀供展示)、`gateway_key_encrypted` (Fernet 加密并绑定 `tenant_id:workspace_id:id` 防止密文替换)、`runtime_credential_id` (M1 同步给 `agent-service` 的受控内部引用 ID；M2 切短期 Token 后逐步清空/废弃)、`status` (`active` | `revoked`)、`created_at`、`updated_at`。
   - 录入前强制携带 `X-Synapse-Key-Tenant` + `X-Synapse-Key-Workspace` 调用 `model-gateway` 的 `GET /v1/models`，非 `200` 直接返回 `422`。
3. **`agentscope.runtime_schedule`**（主库定时任务权威定义，M2）
   - 核心字段：`id`、`tenant_id`、`workspace_id`、`owner_user_id`、`agent_resource_id` (复合外键指向 `runtime_resource`)、`credential_id` (复合外键指向 `runtime_credential`)、`name`、`cron_expr`、`timezone`、`prompt`、`status` (`active` | `paused` | `paused_revoked`)、`pause_reason`、`last_run_at`、`last_status`、`last_error`、`created_at`、`updated_at`。
4. **`agentscope.runtime_schedule_dispatch`**（主库分布式租约派发表，M2）
   - 核心字段：`schedule_id` (PK，复合外键指向 `runtime_schedule`)、`tenant_id`、`workspace_id`、`next_due_at`、`lease_owner`、`lease_expires_at`、`attempt_id`、`updated_at`。
   - `schedule-worker` 使用 `SELECT ... FOR UPDATE SKIP LOCKED` 抢占到期行并更新租约，保证多副本 Worker 并发仅触发一次。

### 3.3 内部 HMAC 签名上下文与隔离约定

`apps/api` 调用 `apps/agent-service` 时不再仅传静态 Bearer Token，而是统一附带以下不可伪造头并释放平台主库 `Session` 后再发起网络 I/O：

- `Authorization: Bearer <AGENTSCOPE_INTERNAL_TOKEN>`
- `X-User-ID`：`sha256(f"{tenant_id}:{workspace_id}:{user_id}")`（64 位十六进制，保障个人会话/消息/运行锁严格隔离）
- `X-Workspace-Owner-ID`：`sha256(f"ws:{tenant_id}:{workspace_id}")`（仅在 `apps/api` 完成空间权限校验后下发，供 `agent-service` 的极薄只读 `ResourceAccessPolicyBase` 允许同空间成员使用共享 Agent/凭据；写空间共享资源时由 `apps/api` 在通过 `agent:configure` 鉴权后以 `X-User-ID = workspace_owner_id` 调用）
- `X-Tenant-ID`、`X-Workspace-ID`、`X-Actor-User-ID`、`X-Workspace-Role`、`X-Request-ID`
- `X-Agent-Timestamp`（Unix 秒，`agent-service` 校验 ±60s 防重放）
- `X-Agent-Signature`：`HMAC_SHA256(AGENTSCOPE_INTERNAL_TOKEN, f"{method}\n{path}\n{canonical_query}\n{ts}\n{canonical_ctx_headers}\n{sha256(body)}")`

> **后台任务与异步恢复约束**：HTTP `ContextVar` 仅用于当前请求链路（验签、只读共享查询与同步审计），绝不作为后台异步恢复或定时任务的身份载体。定时任务触发、HITL 恢复与撤权中断均由 `apps/api` 在主库重新鉴权并重新构造签名上下文发起。

### 3.4 Synapse 自有 REST 与原生 SSE 透传契约

1. **类型化 REST 路由（`/api/v1/ai/*`，全部 `include_in_schema=True`）**：
   - `GET/POST /api/v1/ai/agents`、`GET/PATCH/DELETE /api/v1/ai/agents/{agent_id}`
   - `GET/POST /api/v1/ai/credentials`、`PATCH/DELETE /api/v1/ai/credentials/{credential_id}`
   - `GET /api/v1/ai/models?credential_id=...`（服务端解密校验后的凭据调 `model-gateway` 返回可用模型列表供前端下拉）
   - `GET/POST /api/v1/ai/sessions`、`GET/PATCH/DELETE /api/v1/ai/sessions/{session_id}`、`GET /api/v1/ai/sessions/{session_id}/messages`
   - `POST /api/v1/ai/sessions/{session_id}/chat`（发起本轮对话）、`POST /api/v1/ai/sessions/{session_id}/interrupt`
   - `GET /api/v1/ai/sessions/{session_id}/stream`（支持 `Last-Event-ID`，鉴权后透传 `agent-service` 原生 `text/event-stream`）
   - M2/M2.5 增量：`POST /api/v1/ai/sessions/{session_id}/approvals/{approval_id}`（HITL 确认回传）、`/api/v1/ai/resources/{kind}`、`/api/v1/ai/schedules`
2. **原生 SSE 透传与前端解析收口**：
   - 后端在打开上游流连接前必须完成租户/空间/会话归属校验并调用 `session.close()` 释放平台主库连接池；
   - 透传响应头固定 `Cache-Control: no-cache`、`X-Accel-Buffering: no` 与 `X-Request-ID`，透传客户端 `Last-Event-ID` 支持断线续传；
   - 前端将原生 AgentScope SSE 帧解析统一收口到单一客户端模块（`apps/web/src/modules/agentscope/api/stream.ts`），业务组件只消费解析后的前端视图状态（文本增量、思考块、工具调用、HITL 确认与错误态），切换租户/空间或卸载页面时由 `AbortController` 立即中止流。

---

## 四、分阶段实施里程碑与验收门禁（M0–M2.5）

### M0：底座收口与踩雷修复（约 1.5 天）

1. **文档与 ADR 对齐**：同步 `AGENTS.md`、`CONTEXT.md`、`README.md` 与 [ADR 0004](../adr/0004-independent-data-plane-services.md)（本轮已完成 ADR 0004 与本设计文档落盘）。
2. **修复 `gateway` 6 处 DDD 边界违规**：
   - 在 `apps/api/app/platform/public_api/` 新增 `mail.py`（`MailAccountSummary`、`TenantMailService` Protocol，实现落 `app/platform/infra/mail_directory.py`）与 `workspaces.py`（`WorkspaceDirectory.exists_in_tenant` Protocol，实现落 `app/platform/workspace_directory.py`），通过 `app/platform/web_api.py` 导出；
   - 清理 `control_plane_routes.py` 与 `alert_dispatcher.py` 对 `app.api.deps`、`app.platform.core.workspace_models`、`app.platform.infra.mail*`、`app.platform.tenant_uow` 的直接导入。
3. **修复 `ensure_menu` 覆盖 Bug 与菜单权限收口**：
   - 修正 `apps/api/app/platform/bootstrap_navigation.py` 中 `ensure_menu`：当 `type == "menu"` 且传入 `route_path` 时优先按 `Menu.route_path == route_path` 查重，并将 `"permission_code"` 纳入字段更新集合；
   - 为 11 个 `agent_pages` 补齐 `permission_code="agent:read"`；将 M1 暂未开放的 7 个菜单（`sop`/`knowledge`/`mcp`/`skills`/`schedule`/`channel`/`voice-profile`）置 `is_visible=False`，随 M2/M2.5 逐项点亮。
4. **`X-Request-ID` 贯通与 Manifest 同步**：
   - 在 `apps/api/app/modules/gateway/interfaces/openai_routes.py` 读取上游 `X-Request-ID`（缺失时生成），写入响应头与请求日志；
   - 运行 `node scripts/build-edition.mjs --edition items` 同步 `apps/web/src/modules/build-manifest.ts`。
5. **M0 验收门禁**：
   - `pytest apps/api/tests/architecture/ apps/api/tests/modules/test_module_boundaries.py apps/api/tests/modules/test_gateway.py apps/api/tests/modules/test_alert_dispatcher.py` 全绿；
   - 新增 `ensure_menu` 幂等回归：重复 bootstrap 后 12 个 AgentScope 菜单行独立存在、无互相覆盖且 `permission_code == "agent:read"`；
   - `apps/web` 的 `pnpm build` / `pnpm lint` / `pnpm test` 全绿，登录无 Manifest 漂移横幅。

---

### M1：主库新表 + 共享资产 + 网关模型下拉 + 原生 SSE 流式对话（约 3.5–4.5 天）

> **前置 UX 契约**：独立 UX 审视并输出 `docs/ux/agentscope-m1-shared-chat.md`（空间共享 vs 个人私有标识、模型下拉与测试、Viewer/归档空间只读态、原生 SSE 流式渲染/中断/重连与切空间停流提示）。

1. **主库新表与双层 RLS 迁移**：新建 `agentscope.runtime_resource`、`agentscope.runtime_credential` 及对应 Alembic revision、双层 `FORCE RLS` policy 与 `app_runtime` 授权，冻存旧 9 表。
2. **`apps/api/app/modules/agentscope/` 按 DDD 结构落地**：
   - 落地 `domain/`、`application/`（`runtime_port.py`、`agent_service.py`、`credential_service.py`、`session_service.py`）、`infrastructure/{persistence,runtime}/`（含 `signature.py`、`http_client.py` 原生 SSE 透传）与 `routes/{agents,credentials,sessions}.py`；
   - 凭据录入强制走 `model-gateway` `GET /v1/models` 验权并锁定 `base_url`；M1 阶段由服务端同步受控 Key 至内网 `agent-service`；
   - 运行 `scripts/generate-openapi.mjs --edition items` 生成 `apps/web/src/modules/agentscope/api/generated/` 并更新 `build-manifest.ts`。
3. **`apps/agent-service/` 极薄扩展与契约测试**：
   - 落地 `security/signature.py`（HMAC + ±60s 防重放）与极薄只读 `extensions/access_policy.py`（零 `Storage` 继承）；
   - 单机复用主 PG 实例时支持独立 `agentscope` database，不与主库 `agentscope` schema 混用；
   - 建立 `apps/agent-service/tests/contracts/`（覆盖 `create_app`、`ResourceAccessPolicyBase`、原生 Agent/Credential/Session/SSE 接口行为）。
4. **前端改造复用成熟对话与凭据组件**：
   - 新增 `apps/web/src/modules/agentscope/api/stream.ts`（统一封装原生 AgentScope SSE 消费、`AbortController` 切空间停流与 `Last-Event-ID` 指数退避重连）；
   - 改造复用现有 `credentials-page.tsx`（增加空间共享/个人私有标识与模型下拉测试）、`chat/conversations-page.tsx`、`chat/conversation-thread.tsx`、`chat/streaming-answer.tsx`，下线临时轮询页 `native-page.tsx`。
5. **M1 验收门禁**：
   - 管理员测试 + `app_runtime` 双层 RLS 回归全绿；`apps/agent-service` 契约与 HMAC 防篡改/防重放单测全绿；
   - 2 租户 × 2 空间 × 4 角色浏览器 E2E（模拟/真实模型分别标明）：管理员配一次共享凭据与共享智能体 → 普通成员零配置下拉模型流式开聊、不可见明文 Key、不可编辑共享智能体；跨租户/跨空间 Key 返 `422`；同空间不同成员会话隔离；切空间立即中止 SSE；Viewer 与归档空间禁止写入。

---

### M2：网关短期执行 Token + 工具风控/安全 MCP + 主库定时任务与撤权联动（约 4–5 天）

> **前置 UX 契约**：独立 UX 审视并输出 `docs/ux/agentscope-m2-governance.md`（高危工具调用与 HITL 确认卡片、MCP 白名单与安全错误提示、定时任务撤权停用状态展示）。

1. **网关短期作用域执行 Token（凭据安全终态）**：
   - 在 `model-gateway` 增加短期执行 Token 签发与校验（限定 `tenant_id`、`workspace_id`、`key_id` 与短 TTL）；
   - `apps/api` 在会话/执行路径按需签发短期 Token 交由 `agent-service` 调网关，逐步清理 M1 同步至 `agent-db` 的长期 Key。
2. **工具风控与安全 MCP**：
   - 在 `apps/agent-service/extensions/tool_guard.py` 实现 `MiddlewareBase`（`on_check_permission` 按空间工具策略 `allow`/`ask`/`deny` 放行、触发原生 HITL 或拒绝，输出含 `X-Request-ID` 与租户/空间/用户标识的结构化审计日志）；
   - 前端 `stream.ts` 补齐原生工具调用与 HITL 审批事件解析；`create_app` 配置 `allowed_stdio_commands` 白名单（无沙箱生产环境默认 `[]`）；远端 HTTP/SSE MCP 录入前执行 DNS + 内网/环回/链路本地 IP 段 SSRF 校验并加密鉴权头；
   - 点亮 `mcp`、`skills` 菜单，改造复用 `resources/resources-page.tsx`。
3. **主库定时任务租约与 Outbox 撤权联动**：
   - 新建 `agentscope.runtime_schedule` 与 `agentscope.runtime_schedule_dispatch`（双层 `FORCE RLS` + `SELECT ... FOR UPDATE SKIP LOCKED` 分布式租约），在 `module.py` 注册 `ScheduleHandler`；
   - 每次触发前实时调用 `workspace_actor_has_module_access(..., "agent:execute", write=True)`，失败自动置 `paused_revoked`、零上游触发；
   - 在 `apps/api/app/modules/platform_events.py` 新增 `WorkspaceArchivedV1`（`platform.workspace.archived`）与 `WorkspaceMemberRevokedV1`（`platform.workspace_member.revoked`），由 `outbox-worker` 消费后自动停用相关任务并调用 `agent-service` 中断在途会话；
   - 点亮 `schedule` 菜单，改造复用 `schedule-page.tsx`。
4. **M2 验收门禁**：
   - `agent-db` 无长期明文 Key；高危工具触发 HITL 确认卡片，拒绝工具留审计日志；私网/环回 MCP URL 返 `422`；
   - 双 `schedule-worker` 并发压测同一到期任务仅执行 1 次；撤权成员或归档空间后任务自动变为 `paused_revoked` 且上游 0 触发；同一 `X-Request-ID` 贯通四跳日志。

---

### M2.5（按需推进）：权限知识库与双模部署收尾（约 2–3 天）

1. **空间/行级权限知识库（基于 Platform `FileAsset`）**：
   - 扩展 `apps/api/app/platform/public_api/files.py` 增加受控签名下载契约，并在绑定知识库时强制校验 `tenant_id + workspace_id` 归属，文档计入租户文件配额；
   - 若启用向量检索，在 `apps/api/app/modules/gateway/interfaces/openai_routes.py` 补齐 `POST /v1/embeddings`；
   - 通过 `create_app(..., extra_agent_tools=...)` 注入受权限过滤的检索工具；点亮 `knowledge` 菜单。
2. **双模部署加固与清理**：
   - 集群模式完善 `deploy/agentscope/kubernetes.yaml`（`K8sWorkspaceManager` `PER_SESSION`、`NetworkPolicy`、资源限额与双副本会话锁验证）；
   - 单机模式完善 `docker-compose.yml`（同 PG 独立 `agentscope` 库与独立 Redis DB，无 K8s 沙箱时强制关闭高危本地代码/Shell 工具与 `stdio` MCP）；
   - 下线并清理 `apps/web/src/modules/agentscope/` 历史归档废弃文件，补齐前后端全量构建/测试与验收报告并更新 `docs/development-status.md`。

---

## 五、上游版本升级SOP（精确锁版本 + 契约守护）

1. 始终精确锁定 `agentscope==2.0.12` 及容器构建版本，不放宽为 `>=`。
2. 上游发布新版本时：① 升级分支运行 `apps/agent-service/tests/contracts/` 验证 `create_app`、`ResourceAccessPolicyBase`、`MiddlewareBase`、原生 API 与 SSE 事件格式；② 运行 `apps/api` 的 `http_client` / 权限安全回归与前端 `stream.ts` SSE 解析单元测试；③ 使用备份库演练 `migrate.py` 与恢复方案；④ 若存在在途任务或库结构不兼容，先停接新请求并排空在途任务后再发布。
3. 只要后端 `/api/v1/ai/*` 管理契约与前端单一流消费模块 `stream.ts` 保持边界清晰，AgentScope 升级影响会被收敛在 `http_client.py`、`apps/agent-service/extensions/` 与前端 `stream.ts`，不扩散到核心业务表与平台模块。
