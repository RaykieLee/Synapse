# SaaS 导航模式隔离与 UI 交互重构（Phase 1–3）独立验证报告

- **验证角色**：独立验收（只读审查与测试执行，未修改任何产品代码）
- **验收依据**：
  - 权威多租户契约：[`docs/tenancy-contract.md`](../tenancy-contract.md)
  - 本次 UX 重构契约：[`docs/ux/saas-navigation-mode-isolation.md`](../ux/saas-navigation-mode-isolation.md)
- **基线提交**：`c50edf4`（`docs: clarify frontend acceptance follow-up`）上的工作区改动（22 files changed, 798 insertions(+), 910 deletions(-)）
- **总体结论**：**复验通过（全部阻塞项与测试隔离缺陷已修复闭环；7/7 测试文件、60/60 用例联合运行全绿，`pnpm build` 通过）**。四层导航模式隔离、权限边界、头像菜单唯一化、顶栏与面包屑精简、旧模板清理、英文可访问标题与生产构建均符合契约要求。

---

## 1. 改动范围核查（`git diff --stat`）

执行命令：
```bash
git status --short && git diff --stat
```

核查结果：
- 修改文件（13 个）：
  - `apps/web/src/components/layout/app-header.tsx`
  - `apps/web/src/components/layout/app-header.breadcrumbs.test.tsx`
  - `apps/web/src/components/layout/app-sidebar.tsx`
  - `apps/web/src/components/layout/data/sidebar-data.ts`
  - `apps/web/src/components/layout/data/sidebar-data.test.ts`
  - `apps/web/src/components/layout/header-messages.ts`
  - `apps/web/src/components/layout/nav-user.tsx`
  - `apps/web/src/components/layout/sidebar-messages.ts`
  - `apps/web/src/features/workspaces/directory.tsx`
  - `apps/web/src/features/workspaces/pages.tsx`
  - `apps/web/src/features/workspaces/workbench-messages.ts`
  - `apps/web/src/routes/_authenticated/index.tsx`
  - `apps/web/src/routes/_authenticated/-index.test.tsx`
- 删除文件（9 个）：
  - `apps/web/src/components/layout/team-switcher.tsx`
  - `apps/web/src/components/profile-dropdown.tsx`
  - `apps/web/src/features/dashboard/index.tsx`
  - `apps/web/src/features/dashboard/index.test.tsx`
  - `apps/web/src/features/dashboard/components/analytics.tsx`
  - `apps/web/src/features/dashboard/components/analytics-chart.tsx`
  - `apps/web/src/features/dashboard/components/empty-state.tsx`
  - `apps/web/src/features/dashboard/components/overview.tsx`
  - `apps/web/src/features/dashboard/components/workspace-activity.tsx`
- 后端 API 与现有路由路径均未被修改，符合 UX 契约约束。

---

## 2. 逐项核查与证据

### 2.1 四层导航模式隔离与多租户权限边界

| 检查项 | 结论 | 代码与测试证据 |
| --- | --- | --- |
| 四层模式严格隔离（Workspace / 租户管理 / 平台管理后台 / 个人设置与目录） | **通过** | `apps/web/src/components/layout/data/sidebar-data.ts:36-53` 的 `resolveNavigationMode` 按路由精确划分 `workspace` / `tenant` / `platform` / `settings` / `directory`；`app-sidebar.tsx:383-419` 仅渲染当前模式的 `navGroups`，不再纵向堆叠多层菜单。`sidebar-data.test.ts` 相关用例通过。 |
| 平台管理后台权限隔离（普通成员不可见） | **通过（附 1 条非阻塞防御建议）** | `selectPlatformNavigationGroup(isPlatformAdmin)`（`sidebar-data.ts:349-354`）仅在 `platform_role === 'platform_admin'` 时返回平台菜单；`TeamSwitcher`（`directory.tsx:569-591`）仅对 `platform_admin` 显示“平台管理后台”，非平台管理员显示“我的租户”；`/users` 路由在 `routes/_authenticated/users/index.tsx:14-21` 通过 `beforeLoad` 拦截并重定向至 `/403`。 |
| 租户角色与空间角色相互独立、不互相推导 | **通过** | `buildTenantNavigationGroups`（`sidebar-data.ts:163-214`）仅依据 `tenantRole` 计算权限，普通 `member` 仅见 `组织管理 -> 成员与邀请`，`owner/admin` 才见部门/角色与租户系统配置；`buildWorkspaceNavigationGroups`（`sidebar-data.ts:228-306`）仅依据 `workspaceRole` 计算权限，仅 `owner/admin` 见 `空间设置`。`lib/permissions.ts` 保持三层作用域独立。 |
| Workspace 分组结构与模型/凭据命名 | **通过** | `buildWorkspaceNavigationGroups` 输出 5 个清晰分组：`概览`、`对话与智能体`、`知识与能力`、`自动化与接入`、`空间配置`（含 `模型配置 /models` 与 `运行时凭据 /credential`）。 |
| 动态菜单强校验与空状态静默 | **通过** | `app-sidebar.tsx:222-347, 393-402, 466-490` 维持 `actorId/tenantId/workspaceId/membershipVersion` 强校验；仅当 `candidates?.length` 且去重后 `extraLinks.length > 0` 时渲染“扩展功能”分组，空动态菜单时不再渲染技术状态提示，保留加载中与错误重试状态。 |
| 首页 `/` 自动进入上次 active Workspace，绝不自动进入归档/失权空间 | **通过（附 1 条契约语义说明）** | `routes/_authenticated/index.tsx:168-209` 仅在 `directoryReady`（租户与空间目录均成功）后匹配 `verifiedRecent.status === 'active'` 且 `directory.tenantById.has(verifiedRecent.tenant_id)` 才 `navigate({ replace: true })`；`-index.test.tsx:426-460` 验证了自动进入合法活跃空间、忽略失权和归档提示、唯一活跃空间自动进入均通过。 |
| 管理模式 `← 返回工作台` 导航 | **通过** | `app-sidebar.tsx:359-382, 518-531` 在 `tenant` / `platform` / `settings` / 非根 `directory` 模式下展示 `← 返回工作台`，优先跳转已验证的 `verifiedRecentActive`，其次唯一活跃空间，否则回 `/`，避免无限重定向。 |
| `CommandMenu` (`⌘K`) 复用新分组导航 | **通过** | `components/command-menu.tsx` 调用的 `buildWorkspaceNavigationGroup` 与 `buildTenantNavigationGroup` 内部已改为复用 `buildWorkspaceNavigationGroups` / `buildTenantNavigationGroups`；`src/context/search-provider.test.tsx` 22/22 全部通过。 |

### 2.2 头像菜单唯一化、顶栏清理与面包屑精简

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 左下角 `NavUser` 为唯一头像菜单 | **通过** | `authenticated-layout.tsx` 装配 `AppSidebar` + `AppHeader`；`AppSidebar` 底部渲染 `NavUser`（`app-sidebar.tsx:550`），`AppHeader` 无头像菜单。 |
| `NavUser` 清除 `Upgrade to Pro` 与 `Billing` | **通过** | `apps/web/src/components/layout/nav-user.tsx:88-121` 仅保留：`个人资料 (/settings)`、`账号安全 (/settings/account)`、`外观与显示 (/settings/appearance)`、`通知偏好 (/settings/notifications)`、`Sign out`。`rg "Billing|billing" apps/web/src/components/layout/` 返回空。注：`apps/web/src/lib/i18n/common.ts:163` 保留有一条未被引用的旧词典词条 `[34, "Upgrade to Pro", "升级到专业版"]`，不影响 UI。 |
| `AppHeader` 移除重复 `ProfileDropdown` 与 `ConfigDrawer` | **通过** | `apps/web/src/components/layout/app-header.tsx:291-302` 仅渲染 `RouteBackButton`、`BreadcrumbTrail`、`Search`、`LanguageSwitch`、`ThemeSwitch`。 |
| 面包屑精简 | **通过** | `routeBreadcrumbs`（`app-header.tsx:144-171`）对 `/w/workspace-1/chat` 输出 `['Tenant Alpha', 'Research Workspace', 'AI 对话']`，去除了冗余的 `Workspace 工作台` 层级。`app-header.breadcrumbs.test.tsx` 2/2 通过。 |

### 2.3 已删除旧模板文件残留引用检查

执行命令：
```bash
rg -n "team-switcher|profile-dropdown|ProfileDropdown|features/dashboard|Upgrade to Pro|upgradeToPro|ConfigDrawer|config-drawer" apps/web/src/
```

核查结果（**通过**）：
- 已删除文件 `components/layout/team-switcher.tsx`、`components/profile-dropdown.tsx`、`features/dashboard/*` 在 `apps/web/src/` 中 **0 处残留引用**。
- `components/config-drawer.tsx` 与 `components/config-drawer.test.tsx` 仍保留在仓库中（本次未删除），但已无任何产品布局引用它。

---

## 3. 构建与自动化测试执行记录

### 3.1 生产构建

命令（工作目录：`/home/antigravity/RaykieLee/Synapse/apps/web`）：
```bash
pnpm build
```
结果：**通过**（退出码 `0`，`✓ built in 3.60s`）。

### 3.2 导航 / 切换器 / 首页单测（联合运行）

命令（工作目录：`/home/antigravity/RaykieLee/Synapse/apps/web`）：
```bash
pnpm exec vitest run --browser.headless \
  src/components/layout/data/sidebar-data.test.ts \
  src/components/layout/app-header.breadcrumbs.test.tsx \
  src/routes/_authenticated/-index.test.tsx \
  src/features/workspaces/directory.team-switcher.test.tsx \
  src/features/workspaces/directory.quick-navigation.test.tsx \
  src/features/workspaces/directory.test.tsx \
  src/context/search-provider.test.tsx
```

结果：**失败**（Test Files: `2 failed | 5 passed (7)`；Tests: `4 failed | 56 passed (60)`，耗时 `79.61s`）：
- `src/components/layout/data/sidebar-data.test.ts`：**10 passed**
- `src/components/layout/app-header.breadcrumbs.test.tsx`：**2 passed**
- `src/features/workspaces/directory.team-switcher.test.tsx`：**9 passed**
- `src/features/workspaces/directory.quick-navigation.test.tsx`：**3 passed**
- `src/context/search-provider.test.tsx`：**22 passed**
- `src/routes/_authenticated/-index.test.tsx`：**10 passed, 1 failed**
  - 失败用例：`renders directory failures, tenant-name fallback, and accessible names in English`
  - 报错：`Cannot find element with locator: getByRole('heading', { name: 'Active Workspaces' })`（实际 DOM 渲染为 `<h2>活动 Workspace</h2>` 与 `<h2>已归档 Workspace</h2>`）。
- `src/features/workspaces/directory.test.tsx`：**3 failed**（联合运行时超时等待按钮 `/选择(?:工作区| Workspace)/`）。

### 3.3 失败测试文件隔离复跑

命令（工作目录：`/home/antigravity/RaykieLee/Synapse/apps/web`）：
```bash
pnpm exec vitest run --browser.headless src/features/workspaces/directory.test.tsx \
  && pnpm exec vitest run --browser.headless src/routes/_authenticated/-index.test.tsx
```

结果：
- `src/features/workspaces/directory.test.tsx`：**单独运行 3/3 全部通过**（`4.02s`）。证实其在联合运行中的失败源自 `directory.team-switcher.test.tsx` 在 `beforeEach` 调用 `setLocale('en')` 写入 `localStorage` 后未在 `afterEach` 还原为 `zh-CN`，导致共享浏览器上下文的后续测试渲染为英文 `Select Workspace` 而未匹配中文正则。
- `src/routes/_authenticated/-index.test.tsx`：**单独运行仍稳定 10 passed / 1 failed**（`20.01s`），确认英文分组标题缺失是真实产品代码缺陷。

---

## 4. 发现的问题与建议清单

### 阻塞 / 待修复项（需开发者修复后复验）

1. **首页 `/` 英文 locale 下分组标题未翻译，导致 `-index.test.tsx` 稳定失败（阻塞项）**
   - **位置**：`apps/web/src/routes/_authenticated/index.tsx:108-110, 310, 318, 396, 402` 及 `apps/web/src/features/workspaces/workbench-messages.ts` / `apps/web/src/lib/i18n/`
   - **现象**：英文环境下 `<WorkspaceSection title='活动 Workspace' />` 与 `<WorkspaceSection title='已归档 Workspace' />` 仍输出中文 `活动 Workspace` / `已归档 Workspace`，导致 `-index.test.tsx` 中 `renders directory failures, tenant-name fallback, and accessible names in English` 断言 `Active Workspaces` / `Archived Workspaces` 失败。
   - **修复方向**：为 `'活动 Workspace'` -> `'Active Workspaces'`、`'已归档 Workspace'` -> `'Archived Workspaces'` 补充英文映射（在 `workbench-messages.ts` 或 `lib/i18n/` 中），使首页英文可访问标题完整。

### 待改进 / 非阻塞观察项

2. **浏览器单测跨文件 locale 污染导致 `directory.test.tsx` 联合运行失败（测试隔离缺陷）**
   - **位置**：`apps/web/src/features/workspaces/directory.team-switcher.test.tsx`、`apps/web/src/features/workspaces/directory.test.tsx`
   - **现象**：前者调用 `setLocale('en')` 未在 `afterEach` 复原，后者未在 `beforeEach` 显式 `setLocale('zh-CN')`，导致多文件联合运行失败。
   - **建议**：在 `directory.team-switcher.test.tsx` 的 `afterEach` 中重置 `setLocale('zh-CN')`，并在 `directory.test.tsx` 的 `beforeEach` 中显式设置 locale。

3. **`TeamSwitcher` 触发器在 `/users` 路径上的防御深度（低风险）**
   - **位置**：`apps/web/src/features/workspaces/directory.tsx:301-313`
   - **现象**：`pathname === '/users' || pathname.startsWith('/users/')` 分支未附加 `isPlatformAdmin &&` 判断即显示 `平台管理后台`（虽有 `/users` 路由 `beforeLoad` 重定向 `/403` 兜底，但加上 `isPlatformAdmin &&` 可避免过渡态或组件直挂时向非平台管理员展示该标题）。

4. **首页“唯一活跃空间”自动进入条件与 UX 契约表述的轻微差异（需确认/同步文档）**
   - **位置**：`apps/web/src/routes/_authenticated/index.tsx:188-194` vs `docs/ux/saas-navigation-mode-isolation.md` §1.2、§3.5
   - **现象**：实现中 `soleActiveWorkspace` 额外要求 `archivedWorkspaces.length === 0`（当存在 1 个 active + 1 个 archived 时停留在 `/` 以方便显式管理归档空间），而契约仅写了 `activeWorkspaces.length === 1`。建议在契约中补充“且无已归档空间”说明以保持文档与实现一致。

5. **低优先级清理项**
   - `NavUser`（`nav-user.tsx:101-106`）额外保留了 `外观与显示 (/settings/appearance)`（UX 契约 §3.3 仅列出了资料、账号安全、通知偏好与退出登录；该项属于个人设置合理入口，无权限问题，可按需确认是否同步更新契约）。
   - `apps/web/src/lib/i18n/common.ts:163` 仍存在未使用的词条 `[34, "Upgrade to Pro", "升级到专业版"]`，可择机清理。

---

## 5. 验证局限性

1. **模拟数据局限**：本次所有 Vitest 浏览器测试均基于 mock/fixture API 与本地状态模拟，未连接真实 FastAPI 后端或数据库执行端到端联调（后端真实鉴权、真实 `membership_version` 递增与跨租户拒绝仍依赖既有后端测试与集成验证）。
2. **组件测试覆盖局限**：`AppSidebar` 的四层模式切换、空动态菜单静默渲染与 `← 返回工作台` 交互主要通过 `sidebar-data.test.ts` 的纯函数单测与代码静态审查验证，尚未新增直接挂载 `<AppSidebar />` 的浏览器组件测试。

---

## 6. 复验记录（修复后闭环验收）

### 6.1 修复核查
1. **阻塞项 1 已闭环**：`apps/web/src/features/workspaces/workbench-messages.ts` 已补齐 `'活动 Workspace' -> 'Active Workspaces'`、`'已归档 Workspace' -> 'Archived Workspaces'`、`'进入 Workspace' -> 'Open Workspace'` 映射，`apps/web/src/routes/_authenticated/index.tsx` 中 `WorkspaceSection` 与 `WorkspaceCard` 已接入 `useWorkbenchMessage`。
2. **测试隔离缺陷 2 已闭环**：`apps/web/src/features/workspaces/directory.team-switcher.test.tsx:126-128` 已增加 `afterEach(() => { setLocale('zh-CN') })`，消除跨文件 `localStorage` locale 污染。
3. **防御深度建议 3 已闭环**：`apps/web/src/features/workspaces/directory.tsx:301-313` 已收拢为 `inPlatformConsole = isPlatformAdmin && (...)`，非平台管理员不会在 `/users*` 路由触发 `平台管理后台` 标题。
4. **契约文档一致性 4 已闭环**：`docs/ux/saas-navigation-mode-isolation.md` §1.2 已更新明确“仅有 1 个 active Workspace 且无归档空间”时才自动进入，与实现一致。

### 6.2 复验构建与联合测试命令及结果

执行命令（工作目录：`/home/antigravity/RaykieLee/Synapse/apps/web`）：
```bash
pnpm build && pnpm exec vitest run --browser.headless \
  src/components/layout/data/sidebar-data.test.ts \
  src/components/layout/app-header.breadcrumbs.test.tsx \
  src/features/workspaces/directory.team-switcher.test.tsx \
  src/features/workspaces/directory.test.tsx \
  src/routes/_authenticated/-index.test.tsx \
  src/features/workspaces/directory.quick-navigation.test.tsx \
  src/context/search-provider.test.tsx
```

执行结果（退出码 `0`）：
- `pnpm build`：**通过**（`✓ built in 2.21s`）
- `vitest` 联合运行：**Test Files `7 passed (7)`，Tests `60 passed (60)`**（耗时 `18.82s`）：
  - `src/components/layout/data/sidebar-data.test.ts`：**10/10 passed**
  - `src/components/layout/app-header.breadcrumbs.test.tsx`：**2/2 passed**
  - `src/features/workspaces/directory.team-switcher.test.tsx`：**9/9 passed**
  - `src/features/workspaces/directory.test.tsx`：**3/3 passed**
  - `src/routes/_authenticated/-index.test.tsx`：**11/11 passed**
  - `src/features/workspaces/directory.quick-navigation.test.tsx`：**3/3 passed**
  - `src/context/search-provider.test.tsx`：**22/22 passed**

### 6.3 复验最终结论
- **通过**。所有阻塞项与建议修复项均已验证闭环，满足 Phase 1–3 SaaS 导航模式隔离与 UI 交互重构验收标准（真实后端联调与 `<AppSidebar />` 直接挂载组件测试保留为第 5 节所述局限）。

