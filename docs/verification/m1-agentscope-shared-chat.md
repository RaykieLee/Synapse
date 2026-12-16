# M1 独立验证报告：AgentScope Shared Chat、模型凭据与独立数据面（`m1-agentscope-shared-chat`）

- **日期**：2026-12-15
- **分支**：`feat/fast-vben-on-synapse-ui`
- **验收角色**：Independent M1 Verification Engineer（严格只读产品代码，仅新建与更新本验证报告）
- **验证轮次**：第 2 轮独立复验（首轮发现 4 项前端 UX/状态缺陷判 `FAIL`；开发者修复后执行全量代码复核与回归命令复验）
- **参考规范**：[ADR 0004](../adr/0004-independent-data-plane-services.md)、[AgentScope 平台集成设计](../architecture/agentscope-platform-integration-design.md)、[tenancy-contract.md](../tenancy-contract.md)、[AgentScope M1 UX 与前后端契约规范](../ux/agentscope-m1-shared-chat.md)
- **参考格式**：[M0 验证报告](m0-platform-boundary-hardening.md)

---

## 一、总体结论与环境边界声明

### 1. 复验结论：**PASS（离线静态核查 + 合成/模拟环境范围内通过；真实 PG/AgentScope 2.0.12/Gateway/浏览器联调待实测）**

- **首轮发现的 4 项问题已全部完成代码核对与复验**：
  1. `ChatPage` 发送阶段在 `POST /ai/sessions/{id}/stream` 返回 HTTP `200`（`onOpen`）后才追加乐观用户气泡并清空草稿，首包前异常保留草稿且通过 `displayedComposerError` 在输入区上方渲染 `role="alert"` 与可复制 `X-Request-ID`；
  2. `ChatPage.handleInterrupt` 在非 `409` 中断失败分支派发 `INTERRUPT_FAILED` 将状态从 `'interrupting'` 恢复为 `'streaming'`；
  3. `ModelSelector` 在网关模型列表不再包含已选模型时通过 `queueMicrotask` 调用 `onModelChange('')` 同步清空父组件受控模型值，并保留“原绑定模型不可用”提示；
  4. `SessionsPage` 新增状态徽章 `renderSessionStatusBadge(item)`，`ChatPage.handleAgentSelection` 仅在凭据与模型成对非空时向 `PATCH /ai/sessions/{id}` 写入模型绑定。
- **后端控制面（`apps/api/app/modules/agentscope`）与独立数据面骨架（`apps/agent-service`）**：架构不变量、双层作用域隔离、Fernet 密文作用域绑定、HMAC-SHA256 双向签名一致性、`SynapseWorkspaceReadOnlyPolicy` 只读共享/编辑隔离、`enable_scheduler=False`、`session.close()` 在 SSE 建流前释放数据库连接，以及 Ruff 与离线单元测试/路由集成测试均复验通过。

### 2. 测试替身与环境边界声明

本轮全部实测均为**离线静态核查 + 合成/模拟运行环境**，不代表真实中间件或真实浏览器端到端验收：

| 维度 | 本轮实测采用的方式（模拟 / 离线） | 真实环境待验收项（未覆盖） |
| --- | --- | --- |
| 数据库与 RLS | SQLite 内存库 + `schema_translate_map={"agentscope": None}` + 模拟 `set_config` 函数（见 `test_agentscope_m1.py` L73-98）；Alembic 单 head 静态结构检查 | 真实 PostgreSQL 17 执行 `agentscope_runtime_core` 升降级，及受限账号 `app_runtime` 下的 `ENABLE/FORCE ROW LEVEL SECURITY` 双层隔离实测（含被 `-k` 排除的 5 项 PG 集成测试） |
| AgentScope 数据面 | `_FakeRuntime` 替身（`test_agentscope_m1.py` L101-245）；`agentscope` 未安装于 `apps/api/.venv` | `agentscope==2.0.12` 容器构建与冷启动、`test_create_app_contract.py` 实跑、`RedisMessageBus` 与真实 `AsyncSQLAlchemyStorage` 持久化、中间件 `SYNAPSE_CONTEXT` 在 SSE 长连接期间的行为及 `Last-Event-ID` 真实恢复 |
| Model Gateway | `_FakeGateway` 替身（`test_agentscope_m1.py` L249-264）；离线合成环境变量 | 真实 `model-gateway` `GET /v1/models` 携带 `X-Synapse-Key-Tenant` + `X-Synapse-Key-Workspace` 鉴权、真实 LLM SSE 流式文本与工具调用端到端联调 |
| 前端与交互 | `tsc` + `vite build` + `eslint` + `vitest`（`fetch` mock 与 reducer/权限纯函数单元测试；React 页面组件行为为静态代码核查） | 真实浏览器（桌面 + `390px` 移动端）多角色登录交互、`403`/`404`/`409`/`422` 实时响应、键盘导航与屏幕阅读器（a11y）验收 |

---

## 二、首轮问题修复核对表（第 2 轮复验）

| 编号 | 原缺陷摘要 | 修复验证文件与行号 | 复验结果与核查细节 |
| --- | --- | --- | --- |
| #1（高） | `POST /ai/sessions/{id}/stream` 首包前报错静默吞错且丢失用户草稿 | `apps/web/src/modules/agentscope/api/stream.ts`（L31, L231-237）；`chat/chat-page.tsx`（L188, L542-611, L655, L708-729, L832-840, L1135-1144）；`__tests__/stream.test.ts`（L341-373） | **已修复并复验通过**：`onOpen` 仅在 `response.ok` 后调用；`handleSend` 将 `APPEND_OPTIMISTIC_USER` 与 `setDraftInput('')` 移入 `onStreamOpen` 回调；若 `!opened && params.initialContent` 报错直接写入 `submitError`，若已开流/重连无错误消息节点则回退读取 `streamState.lastError` 渲染 `displayedComposerError`（`role="alert"` + `RequestIdCopyLine`）；`stream.test.ts` 回归测试验证 `403` 时 `onOpen` 不触发且 `onError` 保留 `code`/`message`/`requestId` |
| #2（中） | `handleInterrupt` 非 `409` 失败时 UI 锁死在 `interrupting` 态 | `chat/stream-reducer.ts`（L155, L314-318）；`chat/chat-page.tsx`（L751-752）；`__tests__/stream.test.ts`（L330-340） | **已修复并复验通过**：新增 `INTERRUPT_FAILED` 将 `phase` 从 `'interrupting'` 恢复为 `'streaming'`，`handleInterrupt` 非 `409` catch 分支显式派发，单元测试覆盖状态迁移 |
| #3（中） | `ModelSelector` 失效绑定模型未同步清空父组件受控状态 | `apps/web/src/modules/agentscope/model-selector.tsx`（L48-50, L91-106, L175, L199, L237-247）；`chat/chat-page.tsx`（L506, L974-977）；`agents-page.tsx`（L323-331, L799-801） | **已修复并复验通过**：当 `credentialId && modelsQuery.isSuccess && model && !modelStillAvailable` 时通过 `queueMicrotask` 记录 `clearedInvalidModel` 并调用 `onModelChange('')`；同步清空 `ChatPage.resolvedModel`（使 `canSend=false` 且 `persistSessionModel` L506 不发送不完整绑定）及 `AgentsPage.form.defaultModel`，同时保留提示告警直至重选 |
| #4（低） | 会话列表缺少状态徽章；切换至无默认模型智能体触发 `422` | `apps/web/src/modules/agentscope/sessions-page.tsx`（L70-82, L426）；`chat/chat-page.tsx`（L473-484） | **已修复并复验通过**：`renderSessionStatusBadge(item)` 映射 `空闲`/`回复中`/`已停止`/`异常`；`handleAgentSelection` 仅在 `Boolean(nextCred && nextModel)` 为真时随 `PATCH` 提交 `credential_id` 与 `model`（注：列表接口 `list_sessions` 为避免 N+1 仍返回 `runtime_status=None`，列表卡片默认显示 `空闲` 或 `status != 'active'` 时的 `异常`，仅单会话详情查询实时 `runtime_status`） |

---

## 三、架构、租户/空间隔离与 UX 契约逐项核查证据表

### 1. 架构与安全隔离硬不变量

| 核查项 | 结论 | 核对文件与行号证据 | 核查说明 |
| --- | --- | --- | --- |
| `apps/api/` 零 `agentscope` 包导入 | **PASS** | 全量扫描 `apps/api/**/*.py`；`apps/api/app/modules/agentscope/infrastructure/runtime/http_client.py`（L65-606） | 0 处 `import agentscope` / `from agentscope`；`apps/api` 仅通过 `AgentRuntimePort` + HTTP/SSE 与独立数据面通信 |
| `apps/agent-service/` 零 `AsyncSQLAlchemyStorage` 子类化 | **PASS** | `apps/agent-service/main.py`（L6, L19-25）；扫描 `apps/agent-service/**/*.py` | 仅在 `storage()` 直接实例化原生 `AsyncSQLAlchemyStorage(url=..., create_tables=False, auto_migrate=migrate, ...)`，无子类继承 |
| `agent-service` 禁用调度与异步 Worker | **PASS** | `apps/agent-service/config.py`（L19-21, L40-43）；`apps/agent-service/main.py`（L61-63） | `enable_scheduler=False`、`enable_index_worker=False`、`enable_channel_worker=False` 硬编码关闭并透传至 `create_app(...)` |
| SSE / 外部 HTTP 调用前显式 `session.close()` | **PASS** | `apps/api/app/modules/agentscope/application/session_service.py`（L339, L418, L563, L625, L694-695）；`agent_service.py`（L359, L502, L564）；`credential_service.py`（L297, L427, L497, L536）；`proxy.py`（L215） | `_prepare_runtime_session_call` 在调用 `_runtime.send_message` 与 `_runtime.open_session_stream` 前执行 `db_session.close()`；`_SpySession` 测试断言 `db_closed_on_stream is True` |
| `.gitea_id_ed25519*` 保持未触动 | **PASS** | 根目录 `.gitea_id_ed25519`（419 B，2026/12/12 16:54:03）、`.gitea_id_ed25519.pub`（111 B，2026/12/12 16:54:03） | 未追踪原有密钥文件，时间戳与长度未变更 |

### 2. 后端控制面、双层作用域、RLS 与签名契约

| 核查项 | 结论 | 核对文件与行号证据 | 核查说明 |
| --- | --- | --- | --- |
| 模块清单与路由注册 | **PASS** | `apps/api/app/modules/agentscope/module.py`（L13-36）；`routes/__init__.py`（L1-15） | `ModuleDefinition(code="agentscope", version="2.0.0", dependencies=("platform", "gateway"))` 挂载 `agents_router`、`credentials_router`、`models_router`、`sessions_router`、`native_proxy_router`，声明 `owned_tables` 含 `runtime_resource` 与 `runtime_credential` |
| 公开契约与 DDD 分层边界 | **PASS** | `apps/api/app/modules/agentscope/public_api/contracts.py`（L1-33）；`application/runtime_port.py`（L1-210） | `contracts.py` 为无框架 `dataclass`；`test_module_boundaries.py` 全部通过 |
| 双层作用域与权限/归属校验 | **PASS** | `domain/resource_scope.py`（L113-180）；`application/credential_service.py`（L172-240, L270-315）；`application/agent_service.py`（L178-318）；`application/session_service.py`（L98-145, L273-312） | `workspace` 分区使用 `sha256("workspace:{t}:{w}")`，`personal` 分区使用 `sha256("{t}:{w}:{u}")`；`personal` 会话严格校验 `resource_scope == "personal" and owner_user_id == workspace.user_id`；`workspace` 智能体禁止绑定 `personal` 凭据（L313-317）；越权/跨空间统一抛 `404` |
| 凭据加密绑定与掩码脱敏 | **PASS** | `domain/resource_scope.py`（L182-190）；`application/credential_service.py`（L60-105, L299-339, L429-466）；`routes/schemas.py`（L30-44） | `api_key` 使用 `get_sensitive_value_protector()`（Fernet）加密并绑定 `{tenant_id, workspace_id, credential_id}`，解密强校验一致性防跨范围密文替换；响应仅含 `key_prefix_masked`，保存前强制调用 Gateway `GET /v1/models`（4xx 映射为 `422`） |
| 路由写权限守卫与 `X-Request-ID` | **PASS** | `routes/dependencies.py`（L57-155）；`routes/credentials.py`（L49-196）；`routes/agents.py`（L40-188）；`routes/sessions.py`（L45-367） | Router 级强制 `require_module_access("agentscope", "agent:read")`；写端点调用 `enforce_write_permission` 检查活跃非 `viewer` 工作空间及 `agent:configure`/`agent:execute`；SSE 响应头含 `Cache-Control: no-cache`、`X-Accel-Buffering: no`、`X-Request-ID` |
| Alembic 迁移与双层 FORCE RLS | **PASS（静态/单 head）** | `infrastructure/persistence/runtime_models.py`（L29-144）；`migrations/versions/agentscope_runtime_core.py`（L9-190）；`migrations/env.py`（L6-33） | 复合外键 `(workspace_id, tenant_id) -> public.workspace(id, tenant_id) ON DELETE CASCADE`；开启 `ENABLE` + `FORCE ROW LEVEL SECURITY` 与 `app.tenant_id`/`app.workspace_id` 双条件策略；`WorkspaceUnitOfWork` 已注册双模型 |
| 控制面 ↔ 数据面 HMAC 双向校验 | **PASS** | `apps/api/app/modules/agentscope/infrastructure/runtime/signature.py`（L1-126）；`apps/agent-service/security/signature.py`（L1-179）；`apps/agent-service/main.py`（L70-102） | Bearer token + `X-User-ID`/`X-Synapse-Workspace-Owner-ID` 64 位 hex + tenant/workspace/actor/request-id/timestamp + 方法/路径/排序 query/body SHA-256 联合签名，±60s 防重放；非 `/livez` 全部校验 |
| 数据面共享读/编辑隔离扩展与容器镜像 | **PASS（离线静态与单测）** | `apps/agent-service/extensions/access_policy.py`（L91-149）；`apps/agent-service/Dockerfile`（L1-13） | `SynapseWorkspaceReadOnlyPolicy` 无 `SYNAPSE_CONTEXT` 或 `viewer_id` 不匹配时 fail-closed 返回 `[]`，仅对 `AGENT`/`CREDENTIAL` 授予 `workspace_owner_id` 只读引用，`can_edit` 严格要求 `viewer_id == owner_id`；Dockerfile 以非特权用户 `10001:10001` 运行 |

### 3. 前端实现与 UX 契约核查

| 核查项 | 结论 | 核对文件与行号证据 | 核查说明 |
| --- | --- | --- | --- |
| 旧版文件清理与 `_legacy` 隔离 | **PASS** | `git status`（`D native-page.tsx` 等）；`apps/web/src/modules/agentscope/_legacy/*`（25 文件）；`tsconfig.app.json`（L31）；`eslint.config.js`（L17） | `native-page.tsx` 已删除且 `apps/web/src` 零残留引用；`_legacy/` 完整保留并被 TS/ESLint 排除 |
| 12 个工作空间路由与重置边界 | **PASS** | `apps/web/src/routes/_authenticated/w/$workspaceId/{agents,agent-library,chat,sessions,credential,sop,knowledge,mcp,skills,schedule,channel,voice-profile}.tsx`、`route.tsx`（L4-15） | 全部 12 路由均受 `WorkspaceGuard` 保护，以 `${tenantId}/${workspaceId}/${userId}` 作为组件 `key`，`beforeLoad` 校验 `isModuleEnabled('agentscope')`；5 个活跃页 + 7 个 `UnsupportedFeatureNotice` 页分离清晰 |
| `AgentPagesNav` 与 `UnsupportedFeatureNotice` | **PASS** | `agent-pages-nav.tsx`（L4-46）；`unsupported-notice.tsx`（L21-122） | 子导航仅含 5 个可见页，带 `aria-label="智能体工作区导航"`、`aria-current="page"`、`min-h-11`、`flex-wrap`；7 个延后页面诚实展示里程碑与原因并禁用假表单，提供安全出口按钮 |
| 作用域徽章、权限守卫、凭据弹窗与脱敏 | **PASS** | `permissions.ts`（L19-88）；`shared-badges.tsx`（L16-109）；`credentials-page.tsx`（L105-914）；`agents-page.tsx`（L108-891） | `ScopeBadge` 图标+文字双通道；缺失 `agent:read` 时 5 个页面均阻断 API 请求并展示 `MissingReadPermissionCard`；凭据编辑锁死 `scope`、`422` 保留表单并内联错误+`RequestIdCopyLine`、`409` 绑定名称、`404` 关窗清缓存、删除用 `AlertDialog` |
| Gateway 模型下拉与五态契约 | **PASS** | `model-selector.tsx`（L48-332）；`chat-page.tsx`（L506, L974-977）；`agents-page.tsx`（L323-331, L799-801） | 五态 UI 完整且无假模型兜底；原绑定模型失效时自动重置父组件模型值并保留提示 |
| 原生 SSE 流式解析、重连与对话页面状态机 | **PASS（离线静态与单测）** | `api/stream.ts`（L12-327）；`chat/stream-reducer.ts`（L146-666）；`chat/chat-page.tsx`（L163-1207） | `onOpen` 延后清空草稿、`displayedComposerError` 兜底展示、中断失败恢复 `'streaming'`、`Last-Event-ID` 有界退避重连、`401/403/404/409/422` 零重试、`AbortController` 清理与离散 `aria-live` 均完整对齐 |
| 会话管理页与列表状态 | **PASS** | `sessions-page.tsx`（L70-82, L91-656） | URL 参数 `?q=&page=&page_size=`、状态徽章渲染、重命名/删除确认及 `409` 运行中引导跳转均已实现 |

---

## 四、第 2 轮复验实测命令与逐项观测结果

全部命令均在最近一次代码修复之后重新执行（使用指定 Windows 工具链与合成离线环境变量：`POSTGRES_SERVER=localhost`、`POSTGRES_PORT=1`、`POSTGRES_USER=u`、`FIRST_SUPERUSER=a@b.c`、`FIRST_SUPERUSER_PASSWORD=password123`）：

| 序号 | 检查项与执行命令 | 退出码 | 实测输出摘要与精确计数 |
| --- | --- | --- | --- |
| 1 | `apps/api/.venv/Scripts/ruff.exe check apps/api/app/modules/agentscope apps/api/tests/modules/test_agentscope_m1.py apps/api/tests/modules/test_manifest.py apps/agent-service` | `0` | `All checks passed!` |
| 2 | `apps/api/.venv/Scripts/pytest.exe -q -r s apps/api/tests/modules/test_agentscope_m1.py apps/api/tests/modules/test_module_boundaries.py apps/api/tests/modules/test_agentscope_native_proxy.py apps/api/tests/modules/test_manifest.py apps/api/tests/platform/test_bootstrap.py apps/api/tests/modules/test_alert_dispatcher.py apps/api/tests/modules/test_gateway.py apps/agent-service/tests/contracts -k "not (test_runtime_validation_rejects_enabled_module_absent_from_manifest or test_init_db_invalidates_access_caches or test_alert_mail_logs_commit_inside_platform_scope or test_standalone_internal_auth_and_multi_tenant_isolation_e2e or test_tenant_rls_rebinds_only_when_next_transaction_starts)"` | `0` | **`51 passed, 1 skipped, 5 deselected, 34 warnings in 17.81s`**<br>• **Skipped (1)**：`apps/agent-service/tests/contracts/test_create_app_contract.py:11: could not import 'agentscope': No module named 'agentscope'`<br>• **Deselected (5)**：`test_runtime_validation_rejects_enabled_module_absent_from_manifest`、`test_init_db_invalidates_access_caches`、`test_alert_mail_logs_commit_inside_platform_scope`、`test_standalone_internal_auth_and_multi_tenant_isolation_e2e`、`test_tenant_rls_rebinds_only_when_next_transaction_starts` |
| 3 | `node scripts/build-edition.mjs --edition items` | `0` | `Generated OpenAPI types and manifest for edition "items" (modules: platform, items, gateway, agentscope)`；`tsc -b && vite build`（`2598 modules transformed.`，`built in 908ms`）；输出 `artifacts/items/build-manifest.json` |
| 4 | `apps/web`: `pnpm.cmd run build` | `0` | `tsc -b && vite build`；`✓ 2598 modules transformed.`，`✓ built in 926ms`（含既有单 chunk > 1000 kB 提示） |
| 5 | `apps/web`: `pnpm.cmd run lint` | `0` | `eslint .` -> **`93 problems (0 errors, 93 warnings)`**（均为既有 `react-refresh/only-export-components` 警告，0 errors） |
| 6 | `apps/web`: `pnpm.cmd run test` | `0` | `vitest run` -> **`Test Files 24 passed (24)`、`Tests 122 passed (122)`、`Duration 1.23s`**（含 `permissions.test.ts` 3 tests、`stream.test.ts` 8 tests，均为 mock `fetch`/reducer 单元测试） |
| 7 | `git diff --check` | `0` | 无输出（无空白/冲突标记错误） |

---

## 五、未覆盖限制与真实环境待验收清单

以下项目受限于当前离线无中间件环境或需容器/浏览器联调，未在本轮实测，须在后续集成/预发环境补齐验证：

1. **PostgreSQL 17 双层 `FORCE ROW LEVEL SECURITY` 实库验证**：执行 `apps/api/app/modules/agentscope/migrations/versions/agentscope_runtime_core.py` 的 `upgrade`/`downgrade`/`upgrade`，并以 `app_runtime` 非超级用户实测跨租户/跨工作空间/跨 `personal` 用户的读写隔离（含被 `-k` 排除的 5 项 PG 集成测试）。
2. **`agentscope==2.0.12` 独立容器启动与 `test_create_app_contract.py`**：构建并启动 `apps/agent-service/Dockerfile`，验证 `create_app(...)` 签名兼容性、`migrate.py` 建表、Redis `RedisMessageBus` 连接，以及 `main.py` 的 `SYNAPSE_CONTEXT` 在 FastAPI `StreamingResponse` 生命周期内对 `resource_access_policy` 的实际行为。
3. **Model Gateway 真实调用与 SSE 全链路端到端验证**：连接真实 `model-gateway` 验证 `X-Synapse-Key-Tenant` + `X-Synapse-Key-Workspace` 鉴权及真实模型列表拉取，并发起真实 LLM 流式对话，验证文本增量、工具调用块折叠、主动中断与断线 `Last-Event-ID` 恢复。
4. **真实浏览器多角色与移动端/a11y 验收**：在真实浏览器（含组件渲染层面）验证 `owner`/`member`/`viewer`/`archived` 及租户/工作空间撤权场景（`403`/`404`/`409`）、`390px` 零水平溢出、中文 IME 组词回车防误发及屏幕阅读器读屏效果。
