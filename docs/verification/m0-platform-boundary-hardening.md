# M0 平台底座收口与边界修复验证报告

- **日期**：2026-12-15
- **分支与基线**：`feat/fast-vben-on-synapse-ui`（基线 `89817ea`）
- **参考文档**：[ADR 0004](../adr/0004-independent-data-plane-services.md)、[平台底座收口与 AgentScope 集成实施设计](../architecture/agentscope-platform-integration-design.md)
- **执行口径**：本轮由主智能体直接实施与验证，**未安排独立 `gpt-6-luna` 子智能体复验**；无实时 PostgreSQL 17 / Redis 8 / 浏览器联调，受限部分已明确标记。

---

## 一、改动清单

| 范围 | 文件 | 改动说明 |
| --- | --- | --- |
| 架构决策与文档对齐 | `docs/adr/0004-independent-data-plane-services.md`、`docs/adr/0003-strategic-ddd-modular-monolith.md`、`docs/architecture/agentscope-platform-integration-design.md`、`docs/README.md`、`CONTEXT.md`、`AGENTS.md`、`README.md` | 正式确立独立数据面（`model-gateway` + `apps/agent-service`）、管理类自有 REST + 透传原生 SSE、主库 `runtime_*` 双层 RLS 新表、零 `Storage` 继承及 M0–M2.5 路线 |
| Platform 公开契约与适配器 | `apps/api/app/platform/public_api/mail.py`、`apps/api/app/platform/public_api/workspaces.py`、`apps/api/app/platform/public_api/__init__.py`、`apps/api/app/platform/infra/mail_directory.py`、`apps/api/app/platform/workspace_directory.py`、`apps/api/app/platform/web_api.py` | 新增 `MailAccountSummary`、`TenantMailService`、`WorkspaceDirectory` 及 SQL 适配器 `SqlTenantMailService`、`SqlWorkspaceDirectory` 并经 `web_api.py` 导出 |
| Gateway DDD 边界与反向耦合修复 | `apps/api/app/modules/gateway/interfaces/control_plane_routes.py`、`apps/api/app/modules/gateway/infrastructure/alert_dispatcher.py`、`apps/api/app/platform/infra/mail_router.py` | 清除 `gateway` 对 `app.api.deps`、ORM 模型、`mail`、`tenant_uow` 的 6 处越界导入；清除 `mail_router.py` 对 `gateway` 的反向导入 |
| 菜单查重与权限收口 | `apps/api/app/platform/bootstrap_navigation.py` | 修复 `ensure_menu` 在 `type == "menu"` 且有 `route_path` 时先按 `route_path` 查重（回退 `(permission_code, route_name)`）并回填 `permission_code`；为 11 个 `agent_pages` 补齐 `agent:read`，将暂未开放的 7 个页面（`sop`、`knowledge`、`mcp`、`skills`、`schedule`、`channel`、`voice-profile`）置 `is_visible=False` |
| Gateway `X-Request-ID` 贯穿 | `apps/api/app/modules/gateway/interfaces/openai_routes.py` | 在 `/v1/models` 和 `/v1/chat/completions`（非流式、流式及 `GatewayHttpError`）读取并校验透传 `X-Request-ID`（缺失/非法时生成），写入响应头与结构化日志，保留独立 `GatewayRequest.id` 主键不冲突 |
| 前端契约同步与基线修复 | `apps/web/src/modules/build-manifest.ts`、`apps/web/src/modules/agentscope/api/generated/openapi.ts`、`apps/web/src/modules/agentscope/_legacy/*`、`apps/web/tsconfig.app.json`、`apps/web/eslint.config.js`、`apps/web/src/modules/agentscope/native-page.tsx` | 隔离 `6f1d9a6` 遗留未引用的 v1 归档文件至 `_legacy/`（保留供 M1/M2 复用）；同步 `build-manifest.ts`（`source_revision=89817ea...`、`platform` head=`f0d7c2b9e4a6`、`agentscope` v2.0.0）；修复 `native-page.tsx` 既有 5 处 ESLint 错误 |
| 自动化测试补齐 | `apps/api/tests/platform/test_bootstrap.py`、`apps/api/tests/modules/test_alert_dispatcher.py`、`apps/api/tests/modules/test_gateway.py`、`apps/api/tests/modules/test_manifest.py` | 新增 SQLite `seed_menus` 幂等与回填测试、`SqlTenantMailService`/`SqlWorkspaceDirectory` 隔离单元测试、`X-Request-ID` 贯穿测试，并更新 `test_manifest.py` 对当前 `items` 路由装配的公共断言 |

---

## 二、验证命令与实测结果

### 1. Edition 清单生成与前端构建

从仓库根目录运行（使用本地 `node` / `pnpm` / `uv` 工具链）：

```powershell
node scripts/build-edition.mjs --edition items
```

- **结果**：退出码 `0`，生成 `artifacts/items/build-manifest.json`、更新 `apps/web/src/modules/build-manifest.ts` 与分模块 OpenAPI 类型，并完成 `tsc -b && vite build`（2583 modules built）。

### 2. 后端 Ruff 与定向 Pytest（离线合成环境变量）

在 `apps/api` 运行（使用合成 offline PG/Redis 环境变量：`POSTGRES_SERVER=localhost`、`POSTGRES_PORT=1`、`REDIS_URL=""`）：

```powershell
uv run --no-sync ruff check app/platform/public_api/mail.py app/platform/public_api/workspaces.py app/platform/public_api/__init__.py app/platform/infra/mail_directory.py app/platform/infra/mail_router.py app/platform/workspace_directory.py app/platform/web_api.py app/platform/bootstrap_navigation.py app/modules/gateway/interfaces/control_plane_routes.py app/modules/gateway/interfaces/openai_routes.py app/modules/gateway/infrastructure/alert_dispatcher.py tests/platform/test_bootstrap.py tests/modules/test_alert_dispatcher.py tests/modules/test_gateway.py tests/modules/test_manifest.py
```

- **结果**：`All checks passed!`（退出码 `0`）。

```powershell
uv run --no-sync pytest tests/architecture/test_import_boundaries.py tests/modules/test_module_boundaries.py tests/modules/test_agentscope_native_proxy.py tests/modules/test_manifest.py tests/platform/test_bootstrap.py tests/modules/test_alert_dispatcher.py tests/modules/test_gateway.py -k "not test_alert_mail_logs_commit_inside_platform_scope and not test_init_db_invalidates_access_caches and not test_tenant_rls_rebinds_only_when_next_transaction_starts and not test_standalone_internal_auth_and_multi_tenant_isolation_e2e and not test_runtime_validation_rejects_enabled_module_absent_from_manifest" -q
```

- **结果**：**`56 passed, 5 deselected, 29 warnings`**（退出码 `0`）。
- **覆盖重点**：
  - `test_import_boundaries.py` 与 `test_module_boundaries.py` 全部通过，确认 `gateway` 6 处越界导入与 `mail_router.py` 反向导入已清零；
  - `test_bootstrap.py::test_seed_menus_idempotent_for_shared_agent_permission_and_backfill` 在 SQLite 内存库验证 12 个 AgentScope 菜单行均独立存在、`permission_code == "agent:read"`、5 个活跃项可见、7 个待开放项 `is_visible == False` 且老库无 `permission_code` 行可幂等回填；
  - `test_alert_dispatcher.py` 验证空收件人拦截、`alert_dispatcher` 委托、`SqlTenantMailService` 租户隔离与 HTML 转义落库及 `SqlWorkspaceDirectory` 跨租户隔离；
  - `test_gateway.py` 验证 `_resolve_request_id` 合法性校验及 `/v1/models`、非流式/流式 `/v1/chat/completions` 和 `GatewayHttpError` 均透传并日志记录 `X-Request-ID`，同时保留独立 `X-Gateway-Request-Id`；
  - `test_manifest.py` 与 `test_agentscope_native_proxy.py` 验证 `base` 与 `items` 版本路由装配与原生代理拦截契约。
- **按 `-k` 排除的 5 项实时 PG 集成测试**：`test_alert_mail_logs_commit_inside_platform_scope`、`test_init_db_invalidates_access_caches`、`test_tenant_rls_rebinds_only_when_next_transaction_starts`、`test_standalone_internal_auth_and_multi_tenant_isolation_e2e`、`test_runtime_validation_rejects_enabled_module_absent_from_manifest`。

### 3. 前端构建、Lint 与单元测试

在 `apps/web` 运行：

```powershell
pnpm.cmd run build
pnpm.cmd run lint
pnpm.cmd run test
```

- **`pnpm.cmd run build`**：退出码 `0`（`tsc -b && vite build`，2583 modules built）。
- **`pnpm.cmd run lint`**：退出码 `0`（**0 errors**，92 条既有的 `react-refresh/only-export-components` 警告）。
- **`pnpm.cmd run test`**：退出码 `0`（**22 个测试文件，111/111 项测试通过**）。

### 4. Git 空白与状态核验

```powershell
git diff --check
```

- **结果**：退出码 `0`，无空白或行尾格式错误。

---

## 三、未覆盖项与后续待办

1. **独立验收与实时中间件未运行**：本报告为主线程验证结果，未连接实时 PostgreSQL 17（含 `app_runtime` 受限角色与 RLS 事务）、Redis 8、`agent-service` 或真实模型供应商；上述 5 项 PG 集成测试需在具备 PostgreSQL 环境的 CI 或联调库补跑。
2. **前端 `_legacy/` 临时隔离**：`apps/web/src/modules/agentscope/_legacy/` 暂时从 `tsconfig.app.json` 与 `eslint.config.js` 排除，供 M1（`credentials-page.tsx`、`chat/*`）和 M2（`resources/*`、`schedule-page.tsx`）按新契约迁回改造，并计划于 M2.5 彻底清理。
3. **浏览器交互未实测**：M0 菜单显隐收口与 `native-page.tsx` 的调整未在本轮启动真实浏览器页面点击验证，将并入 M1 前后端端到端验收。
