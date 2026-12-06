# 模型网关（`gateway`）迁入 Synapse 架构与 DDD 设计方案

来源项目：`RaykieLee/magpie-python-gateway`（FastAPI + LiteLLM + React/shadcn/ui，已保留开源来源说明；不复制 `.env`、SQLite 运行库、密钥与 `.git`）。

## 1. 架构定位（DDD 子模块 + 双模式独立部署）

- **后端代码位置**：`apps/api/app/modules/gateway/`，采用 DDD 四层结构：
  - `domain/`：领域异常、Fernet 加密与 HMAC 占位符、15 条内置脱敏规则与可逆流式反脱敏（`StreamUnredactor`）、上下文窗口与分段分析器、多厂商余额查询解析器、`AlertMailDispatcher` / `RuntimeStateStore` 端口。
  - `infrastructure/`：`gateway` schema 下的 11 张表（UUID 主键 + `tenant_id` + PG 17 强制 RLS）、独立 Alembic 迁移命名空间（`alembic_version_gateway`）、Redis 8 运行态存储（滑窗 RPM 限流、上游冷却、轮询计数、加密脱敏 TTL Vault，单测可自动降级内存）、Synapse 邮箱派发适配器、租户级幂等初始化器。
  - `application/`：路由与首 Token 故障转移引擎（`StreamGate` + LiteLLM + Mock）、告警触发与冷却去重服务、控制面全量用例服务与 Pydantic DTO。
  - `interfaces/`：
    - 独立部署 ASGI 入口：`apps/api/app/modules/gateway/standalone_app.py`（默认监听 `:8010`，暴露 `/health`、数据面 `/v1/models` & `/v1/chat/completions`、内部管理面 `/internal/admin/*`）。
    - 主后端控制面入口：`/api/v1/gateway/*`（受 Synapse JWT、租户上下文、RBAC 权限码 `gateway:*` 与 `TenantModule` 模块治理开关保护）。
    - 双模式配置：`GATEWAY_MODE=proxy|embedded`（默认 `proxy`）。`proxy` 模式下主后端通过 `httpx` 携带内部签名头（`X-Gateway-Internal-Secret`、`X-Tenant-ID`、`X-Actor-User-ID`、`X-Workspace-ID`）转发到 `GATEWAY_BASE_URL`；`embedded` 模式下在同进程直接调用 `application` 用例层。
- **前端代码位置**：`apps/web/src/modules/gateway/`，合并至统一前端应用，使用 TanStack Router、TanStack Query、统一 i18n 与 `panelClass`/shadcn 视觉体系。

## 2. 多租户与 Workspace 归属边界（对齐 `docs/tenancy-contract.md`）

- **租户级核心边界**：11 张表均位于 PostgreSQL `gateway` schema，所有表携带 `tenant_id UUID NOT NULL` 并强制开启 `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`（策略绑定 `current_setting('app.tenant_id', true)::uuid`）。
- **Workspace 级关联**：`gateway.api_keys` 与 `gateway.gateway_requests` 额外提供可空字段 `workspace_id UUID NULL`：
  - `workspace_id IS NULL` 表示租户共享 API Key / 请求；
  - `workspace_id` 非空表示绑定指定协作空间，支持按空间筛选用量与审计。
- **数据面 `/v1/*` 无泄露租户解析**：通过 `gateway.resolve_api_key_tenant(p_key_hash text)`（`SECURITY DEFINER` 受控函数，仅返回 `tenant_id` 与启用状态）先定位租户，再在事务内执行 `SET LOCAL app.tenant_id = :tenant_id` 加载该租户的 Provider、路由组、脱敏规则与请求落库。

## 3. 基础设施与能力复用

- **数据库**：默认共用 Synapse PostgreSQL 17（独立 `gateway` schema + `app_runtime` 受限角色），独立部署时可通过 `GATEWAY_DATABASE_URL` 切换至独立库。
- **Redis 8**：复用 Synapse Redis 8 承载滑动窗口 RPM 限流、Provider/Key 冷却、轮询计数与加密脱敏 TTL Vault；Redis 不可用或单元测试场景自动回退内存实现。
- **邮件告警复用 Synapse 平台邮箱**：去除原网关独立 SMTP 表单与密码存储，`gateway.alert_config` 仅保留告警开关、收件人列表、冷却时间、触发条件（故障转移 / 全部失败 / 低余额）与可选 `mail_account_id`（关联 Synapse `MailAccount`）。发信时通过 `AlertMailDispatcher` 端口走 Synapse 平台邮箱并记录至 `MailLog`（`standalone` 模式经受签名内部接口 `/api/v1/mail/internal/dispatch` 调用主后端，`embedded` 模式直调服务函数）。
- **凭据加密**：复用 Fernet 对称加密（支持 `GATEWAY_MASTER_KEY`，未配置时回退基于 `SECRET_KEY` 的 SHA-256 派生密钥）。

## 4. 前端导航、权限与保留可视化组件

- 侧边栏新增独立一级目录 **模型网关**（`/gateway`），受租户模块治理（`gateway`）控制，包含 6 个子页面：
  1. `/gateway/providers`（`gateway:provider:list`）— 供应商与多 Key 池、余额查询、连通性测试（保留 `VendorIcon` 本地厂商图标）
  2. `/gateway/groups`（`gateway:group:list`）— 路由组与故障转移策略（保留 `RelaySquadStage` 接力可视化）
  3. `/gateway/keys`（`gateway:key:list`）— 网关 API Key（含租户共享 / Workspace 绑定）与流式 Playground
  4. `/gateway/usage`（`gateway:usage:list`）— 用量统计、请求重试明细、CSV 导出与 `ContextMapCard` 上下文分布图
  5. `/gateway/masking`（`gateway:masking:list`）— 15 条内置 + 自定义隐私脱敏规则、Fail-Closed 策略、实时加/还原沙盒与 Vault 缓存清理
  6. `/gateway/alerts`（`gateway:alert:list`）— 复用 Synapse 平台邮箱账号的告警规则、测试发送与告警日志
