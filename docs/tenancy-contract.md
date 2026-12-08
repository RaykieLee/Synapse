# Synapse 租户与 Workspace 数据/API 契约（`feat/fast-vben-platform`）

状态：权威契约（2026-12-04 更新，适用于基于 Fast-Vben-Admin 模块化底座的新分支）。本分支采用「共享数据库 + PostgreSQL 17 RLS + 模块化单体」架构，结合 Platform 租户级能力与 Workspace 空间级协作隔离。

## 1. 聚合根与作用域边界

系统存在四个核心聚合根，作用域相互独立，禁止跨作用域隐式推导权限：

1. **全局账号（`User`）**：唯一登录身份（UUID 主键），包含基础资料、密码凭据、MFA（TOTP + 恢复码）与登录会话（`UserSession`）。账号不因加入或离开租户/Workspace 而复制或删除。
2. **租户（`Tenant`）**：第一层组织与数据硬隔离边界（UUID 主键），关联 `TenantPlan`（套餐/配额/模块权益）、`TenantInitializationTemplate`（初始化模板）与 `TenantMembership`（`(tenant_id, user_id)` 唯一）。
   - 租户状态为冻结/过期/归档或 `is_active=false` 时，普通成员不可建立该租户上下文。
   - `TenantInitializationTemplate` 支持 `seed_default_workspace=true`，新建租户时自动初始化一个默认 Workspace 并将首位管理员加入为 `owner`。
3. **协作空间（`Workspace`，位于 `platform.core`）**：归属于单一租户的第二层业务协作边界。
   - 字段：`id` (UUID)、`tenant_id` (UUID)、`slug` (租户内唯一)、`name`、`icon`、`description`、`status` (`active|archived`)、`is_default`、`settings_json`、`created_by`、`created_at`、`updated_at`。
   - 数据库约束：`(tenant_id, slug)` 唯一，`(id, tenant_id)` 复合唯一键，供所有空间业务表建立复合外键，彻底阻断跨租户关联。
   - 聚合内实体 **`WorkspaceMembership`**：`(workspace_id, user_id)` 唯一，冗余 `tenant_id` 并通过复合外键 `(workspace_id, tenant_id)` 指向 `Workspace(id, tenant_id)`；字段含 `role` (`owner|admin|member|viewer`)、`status` (`active|suspended|removed`)、`joined_at`、`created_at`、`updated_at`。
4. **租户级组织与 RBAC（`Department` / `Post` / `Role` / `Menu`）**：沿用 Fast-Vben-Admin 原生设计，负责租户内功能菜单、按钮权限码与组织数据权限，与 Workspace 协作角色正交。

### 核心安全不变量

1. **租户成员前提**：任何用户成为 `WorkspaceMembership` 的前提是同时为该 `tenant_id` 下 active 的租户成员。
2. **最后 Owner 保护**：每个 Workspace 必须至少保留一名 `status=active` 且 `role=owner` 的成员；禁止暂停、移除或降权最后一位 active owner（支持显式所有权转移）。
3. **联动失效与不自动复活**：当用户在租户内被停用或移除时，服务端即时拒绝其在该租户下所有 Workspace 的访问（不依赖异步缓存）；重新加入/恢复租户成员资格后，**不自动恢复**原空间权限，必须显式重新授予。
4. **角色不跨层推导**：超级管理员/租户管理员管理目录不等于自动拥有未加入 Workspace 的私有业务读写权（除非显式加入或平台治理明确授权）；Workspace `owner` 不自动成为租户管理员。
5. **非超级用户运行角色**：API、Outbox Worker、Schedule Worker 统一使用受限角色 `app_runtime` 连接 PostgreSQL，所有隔离表强制开启 `ENABLE ROW LEVEL SECURITY` 与 `FORCE ROW LEVEL SECURITY`。

## 2. 归属与隔离分层

| 层级 | 隔离机制 | 涵盖资源 |
| --- | --- | --- |
| **全局账号私有** | `user_id = current_user.id` | 账号资料、密码、MFA 配置、个人活跃会话、个人偏好 |
| **租户级（Platform）** | `PlatformTenantUnitOfWork` + ORM 过滤 + PG RLS `app.tenant_id` | 租户成员、部门、岗位、角色、菜单、字典、系统参数、文件、公告、站内信、邮件/短信、OAuth2、社交配置、登录/操作审计日志、模块治理 |
| **Workspace 级（业务模块）** | `WorkspaceUnitOfWork` + ORM 过滤 + PG 双层 RLS (`app.tenant_id` + `app.workspace_id`) + 复合外键 `(workspace_id, tenant_id)` | `items` 业务样板及后续协作型业务模块（如人脸库、知识库、任务等） |

## 3. URL、API 契约与请求上下文

- **API 前缀**：`/api/v1`，全部资源 ID 采用 UUID 字符串；分页统一 `page`、`page_size`（默认 1/20，最大 100）、`items`、`total`。
- **认证与租户切换**：采用 OAuth2 Bearer JWT（`Authorization: Bearer <token>`），JWT 载荷包含 `sub`、`jti`、`tenant_id` 并与 `UserSession` 绑定。调用 `POST /api/v1/tenants/switch` 签发新租户会话并使旧会话按策略失效。
- **Workspace 上下文传递**：
  - 空间管理端点：`/api/v1/workspaces`、`POST /api/v1/workspaces`、`GET/PATCH /api/v1/workspaces/{workspace_id}`、`GET/PUT/DELETE /api/v1/workspaces/{workspace_id}/members/{user_id}`、`POST /api/v1/workspaces/{workspace_id}/transfer-ownership`。
  - 空间所有者和管理员可通过 `GET /workspaces/{workspace_id}/member-organization` 读取当前租户的选人目录。部门包含本地及已同步的任职关系。树上勾选部门会选中该部门及下级部门的可添加成员。租户根节点同时包含未分配部门的成员。
  - `POST /workspaces/{workspace_id}/members/batch` 接收所选人员的 `user_ids` 和统一的 `role`。服务端去重并按当前资格添加尚未加入或已移除的活跃租户成员，返回 `added`、`skipped`。批量可分配 `admin`、`member`、`viewer`。活跃成员、暂停成员和已移除的所有者通过单人成员流程管理。
  - 空间业务端点（如 `/api/v1/items/*`）：必须携带请求头 `X-Workspace-ID: <workspace_uuid>`。若缺失返回 `400 WORKSPACE_CONTEXT_REQUIRED`；若 URL 同时包含 `workspace_id` 且与 Header 不一致返回 `400 CONTEXT_MISMATCH`；若空间不存在或不属于当前租户返回 `404 WORKSPACE_NOT_FOUND`；若空间已归档禁止写入返回 `409 WORKSPACE_INACTIVE`；若非空间 active 成员或租户成员已失效返回 `403 WORKSPACE_MEMBERSHIP_REQUIRED` / `403 MEMBERSHIP_INACTIVE`。
- **统一错误响应**：沿用 Fast-Vben-Admin 契约：

```json
{
  "code": "WORKSPACE_MEMBERSHIP_REQUIRED",
  "message": "Current user does not have active access to this workspace",
  "details": {}
}
```

## 4. 前端路由与缓存隔离

- **路由分层**：
  - 认证页：`/auth/login`、`/auth/register`、`/auth/forgot-password` 等；
  - 租户级管理与工作台：`/dashboard`、`/profile`、`/system/*`、`/tenants/*`、`/workspaces/*`、`/infra/*`、`/logs/*`、`/integrations/*`；
  - 空间级业务模块：`/w/$workspaceId/items` 及后续业务模块路由。
- **TanStack Query 缓存键**：
  ```ts
  ['synapse', actorUserId, tenantId ?? 'global', workspaceId ?? 'tenant', resourceType, ...normalizedParams]
  ```
  切换租户、切换 Workspace、登出或收到 `401/403` 撤权响应时，必须清理受影响作用域的查询缓存并刷新菜单与权限码。

## 5. 本地初始化与生产安全

- 本地开发与 Docker Compose 允许通过 `.env` 的 `FIRST_SUPERUSER` / `FIRST_SUPERUSER_PASSWORD` 自动初始化平台管理员、默认租户 `default` 与默认 Workspace `default`；
- 非 `local` 环境下强制禁止使用 `changethis` 等默认弱密码或弱 `SECRET_KEY`，且严禁将真实 `.env` 或密钥提交进版本库。
