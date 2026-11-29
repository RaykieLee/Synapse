# Synapse SaaS 导航模式隔离与 UI 交互重构契约

状态：已确认（用户拍板定稿），作为 Phase 1–3 实施与独立验收的 UX 依据。本契约遵守 [租户与 Workspace 契约](../tenancy-contract.md)，不改动后端 API 与现有路由路径。

## 1. 已确认产品决策

1. **个人头像菜单位置**：唯一保留在**侧边栏左下角（`NavUser`）**；移除顶部栏右上角重复的 `ProfileDropdown` 与模板调试抽屉 `ConfigDrawer`，移除主侧边栏冗余的“个人 -> 个人设置”分组，删除模板残留假菜单 `Upgrade to Pro` 与 `Billing`。
2. **首页 `/` 进入策略**：在可访问目录验证成功后，**默认自动进入上次访问的 active Workspace**（读取本地 `recent` 提示后，必须匹配已验证的 active Workspace 与 active Tenant，绝不跳过鉴权，绝不自动进入已归档或已失权的 Workspace）；若无有效上次访问记录且用户可访问列表中仅有 1 个 active Workspace 且无归档空间，可自动进入该空间；其余情况（多个空间且无最近记录、存在需显式区分的归档空间、无空间、或目录加载失败）停留在 `/` 工作台入口页供用户显式选择或重试。
3. **模型与凭据入口**：Phase 1 保持两个独立页面路由，通过清晰命名放入 Workspace 的“空间配置”分组：`模型配置`（`/w/$workspaceId/models`）与 `运行时凭据`（`/w/$workspaceId/credential`）。

## 2. 四层作用域“模式隔离”导航模型

左侧边栏在任意时刻仅渲染**当前所处模式**的导航，不再将平台管理、租户管理、Workspace 业务与个人设置纵向堆叠在同一侧边栏中：

| 模式 | 路由范围 | 侧边栏结构 | 返回路径 |
| :--- | :--- | :--- | :--- |
| **Workspace 工作台（默认）** | `/w/$workspaceId/*` | 左上角上下文切换器 + 4 个分组的 Workspace 业务菜单（概览 / 对话与智能体 / 知识与能力 / 自动化与接入 / 空间配置）+（仅当后端返回非空额外动态菜单时渲染“扩展功能”分组） | 通过左上角切换器切换空间或进入管理模式 |
| **租户管理模式** | `/tenants/$tenantId/*` | 顶部 `← 返回工作台` + 当前租户名称标识 + 组织管理（成员与邀请、部门管理、角色管理）+ 租户系统配置（菜单管理、字典管理、参数配置、系统任务，仅 `owner/admin` 可见） | 点击 `← 返回工作台` 回到最近可访问 Workspace 或 `/` |
| **平台管理后台** | `/tenants`（`platform_admin` 视图）、`/users` | 顶部 `← 返回工作台` + 平台管理后台菜单（平台租户目录、全局用户） | 点击 `← 返回工作台` 回到最近可访问 Workspace 或 `/` |
| **个人设置 / 目录入口** | `/settings/*`、`/`、普通用户 `/tenants` | 顶部 `← 返回工作台`（`/settings/*` 页面内已有二级导航，主侧边栏不重复展开 5 个子项；`/` 与普通用户 `/tenants` 仅展示简洁上下文与切换器） | 点击 `← 返回工作台` 或从切换器进入 Workspace |

## 3. 各组件改造细则（Phase 1）

### 3.1 `TeamSwitcher`（`apps/web/src/features/workspaces/directory.tsx`）
- 展示当前上下文（Workspace 名称 + 所属 Tenant 名称；处于租户/平台模式时亦清晰标示）。
- 下拉面板包含：搜索框、按 Tenant 分组的可访问 Workspace 列表、以及分隔线后的按权限管理入口：
  - `管理当前租户`（存在已验证当前租户上下文时，进入 `/tenants/$tenantId`）；
  - `我的租户`（非平台管理员，进入 `/tenants`）；
  - `新建 Workspace`（在至少一个租户具备 `owner/admin` 权限时可用）；
  - `平台管理后台`（仅 `platform_admin` 可见，进入 `/tenants`）。

### 3.2 `AppSidebar` & `sidebar-data.ts`
- `buildWorkspaceNavigationGroups(workspaceId, workspaceRole)` 返回分组结构：
  - **概览**：空间概览 (`/w/:id`)
  - **对话与智能体**：AI 对话 (`/chat`)、智能体 (`/agents`)、子智能体团队 (`/teams`)、会话历史 (`/sessions`)
  - **知识与能力**：知识库 (`/knowledge`)、附件文件 (`/attachments`)、Skills (`/skills`)、MCP 工具 (`/mcp`)
  - **自动化与接入**：SOP 流程 (`/sop`)、定时调度 (`/schedule`)、外部渠道 (`/channel`)
  - **空间配置**：模型配置 (`/models`)、运行时凭据 (`/credential`)、空间成员 (`/members`)、空间设置 (`/settings`，仅 `manageWorkspaceSettings` 可见)
- 动态菜单（`/tenants/{tenantId}/menus/visible-tree`）：继续做 `actorId/tenantId/workspaceId/membershipVersion` 强校验；**空动态菜单时不渲染“没有额外动态菜单”的技术状态提示**，仅在加载中/出错/上下文恢复失败时展示状态与重试操作。
- 租户模式与平台模式顶部提供 `← 返回工作台` 导航按钮。

### 3.3 `AppHeader` & `NavUser`
- `AppHeader`：移除 `ProfileDropdown` 与 `ConfigDrawer`，保留返回按钮、精简面包屑、`Search`、`LanguageSwitch`、`ThemeSwitch`。
- 面包屑精简：Workspace 子页面由 `租户 > Workspace > Workspace 工作台 > 当前页` 简化为 `租户 > Workspace > 当前页`。
- `NavUser`：删除 `Upgrade to Pro`、`Billing`；保留 `个人资料 (/settings)`、`账号安全 (/settings/account)`、`通知偏好 (/settings/notifications)`、`退出登录`。

### 3.4 `CommandMenu` (`⌘K`)
- 复用新的分组导航结构，保证快捷搜索仍可直达当前 Workspace 分组页面、租户管理页面、平台管理页面与个人设置页面。

### 3.5 首页 `/` 自动进入上次 Workspace
- 目录加载成功后，若 `recent` 指向一个当前用户仍有权访问且 `status === 'active'` 的 Workspace，自动 `navigate({ to: '/w/$workspaceId', replace: true })`。
- 若无有效 `recent` 且 `activeWorkspaces.length === 1`，同样自动进入该唯一活跃空间。
- 若存在目录加载失败、无活跃空间、仅有归档空间、或多个活跃空间且无 `recent` 时，停留在 `/` 渲染工作台选择页。
- 为避免用户从管理模式点“返回工作台”又被无限重定向，从管理模式返回时优先跳转最近有效 Workspace，若无则回 `/`（若仅有 0 个或多于 1 个活跃空间则稳定停留在 `/`）。
