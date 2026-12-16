# Synapse 工程上下文

本文记录 Synapse 的代码组织与架构约定，当前对应 `feat/fast-vben-on-synapse-ui`。产品默认名称使用 Synapse；后端模块化底座来源于 `Fast-Vben-Admin`（MIT），保留 `Workspace` 聚合根与双层隔离能力。上游来源、版权和历史记录见 `THIRD_PARTY_NOTICES.md` 与 `docs/source-provenance.md`。

## 后端架构（`apps/api`）

- **运行基线**：Python 3.14（`uv` 维护 `apps/api/.venv`）、FastAPI、SQLModel、Alembic（模块编排迁移）、PostgreSQL 17（RLS + 受限运行角色 `app_runtime`）、Redis 8、`outbox-worker`、`schedule-worker`。
- **Edition 模块组合**：`editions/base.yaml`（`platform`）、`editions/items.yaml`（`platform` + `items` + `gateway` + `agentscope`，默认开发版）。Build Manifest 由构建脚本生成，驱动后端模块注册、迁移编排、OpenAPI 导出与前端模块装配。
- **AgentScope 集成与演进**：依据 [ADR 0004](docs/adr/0004-independent-data-plane-services.md) 与 [实施设计](docs/architecture/agentscope-platform-integration-design.md)，`apps/agent-service` 运行官方 `agentscope==2.0.12`（零 Fork、零 `AsyncSQLAlchemyStorage` 继承），`model-gateway` 作为唯一模型数据面运行。当前 `89817ea` 基线通过 [proxy.py](apps/api/app/modules/agentscope/proxy.py) 提供 `/api/v1/ai/native/` 过渡代理，M1–M2.5 逐步演进为 Synapse 自有 `/api/v1/ai/*` REST + 鉴权透传原生 SSE + 主库 `agentscope.runtime_*` 双层 `FORCE RLS` 表族。当前开放范围与待验收项见 `docs/architecture/agentscope-native-service.md` 与 `docs/architecture/agentscope-platform-integration-design.md`。
- **双层隔离边界**：
  - **租户级 Platform 运营数据**：`PlatformTenantUnitOfWork` + ORM `with_loader_criteria` + PostgreSQL RLS (`app.tenant_id`)。
  - **空间级业务数据（`items` 及后续业务模块）**：`WorkspaceUnitOfWork` + ORM 自动过滤 + PostgreSQL 双层 RLS (`app.tenant_id` + `app.workspace_id`) + `(workspace_id, tenant_id)` 复合外键。
- **API 契约**：统一挂在 `/api/v1`，主键采用 UUID，认证使用 Bearer JWT（绑定 `UserSession`），错误响应采用 `{code, message, details}`；空间级业务接口必须校验 `X-Workspace-ID`。

## 前端架构（`apps/web`）

- **技术栈**：React 19 + Vite + TypeScript + TanStack Router + TanStack Query + TanStack Table + Shadcn/Radix + Tailwind v4 + Zustand + Zod。
- **模块化机制**（参考 Fast-Vben-Admin）：
  1. `apps/web/src/modules/build-manifest.ts` 与模块页面注册表由 Edition 构建命令生成，启动时与 `/api/v1/platform/modules/manifest` 核验兼容性；
  2. OpenAPI 按 `platform`（`src/api/generated`）和业务模块（`src/modules/<mod>/api/generated`）分别生成 TypeScript 类型与客户端；
  3. 业务与平台模块按 `src/modules/platform/` 与 `src/modules/items/` 自包含组织；
  4. 侧边栏导航和按钮权限由后端动态菜单 + 权限码驱动，顶栏/侧边栏提供「租户 + Workspace」双切换器。
- **路由与缓存**：租户级系统页走 `/system/*`、`/tenants/*`、`/workspaces/*`；空间级业务页走 `/w/$workspaceId/<module>`。TanStack Query 缓存键必须包含 `actorUserId`、`tenantId` 与 `workspaceId`，切换租户或空间时清理旧上下文缓存。
- **浏览器偏好兼容**：主题默认 Cookie 为 `synapse-theme`，回退读取历史 `vite-ui-theme`，确认新值写入后再删除旧值；网关上下文视图写入 `synapse.gateway.contextLook`，回退读取历史 `magpie.ctxLook`。自定义主题存储键保持隔离，保存失败沿用回滚与错误反馈。

## 开发与验收约定

1. 每个功能点遵循「独立 UX 审视 → 限域开发 → 独立验证」流程，验证报告写入 `docs/verification/`。
2. 禁止复制真实 `.env`、运行数据库、密钥、上游 `.git` 或 `node_modules`。
3. 模拟外部服务（如 Mailpit、本地存储、模拟短信/OIDC）必须在验证报告中明确标注为模拟。
