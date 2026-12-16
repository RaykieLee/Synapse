# M2.5 阶段验证报告：权限知识库、网关 Embeddings、双模部署加固与 `_legacy/` 清理

- **验收日期**：2026-12-15（本地离线基线）；2026-12-16（`langfuse-2` 真实环境补测与当前分支替换部署）
- **工作分支**：`feat/fast-vben-on-synapse-ui`
- **工作区路径**：`D:\Projects\Synapse`
- **核验方式**：**主线程自验（未启用独立 UX / 开发 / 验收子智能体）**
- **真实环境补测**：`aegixwork-langfuse-2`（先使用隔离验证库与临时容器补测；随后按用户要求将 `03361af` 构建镜像部署并替换原 `synapse-*` 服务，详见 [部署记录](deployment-2026-12-16-03361af.md)）
- **依据指令**：用户明确指示 *“不用启动 M2 验收子智能体。后续所有任务不需要去走 UX-开发 -验收子智能体这个流程了”*。

> **重要范围与局限声明**
> 第 2、3 节记录 2026-12-15 的**本地离线与模拟替身环境**验证（内存 SQLite 配合 `schema_translate_map`、`_FakeGateway`、`_FakeRuntime`、Gateway `mock` 协议与前端 Vitest / Vite 构建），用于验证逻辑正确性、权限边界、OpenAPI 契约、静态安全配置与构建产物；第 5 节记录 2026-12-16 在 `langfuse-2` 的真实 PostgreSQL 17、Redis 8、AgentScope 2.0.12 与 Worker/Outbox 补测，以及当前分支 `03361af` 的替换部署验证。离线测试中的模拟替身不冒充真实模型供应商联调，本轮也未安排独立子智能体复验；仍存在的 Pending 项以第 6 节为准。

---

## 1. 交付范围核对与改动文件清单

1. **Platform 签名文件下载与目录查询扩展**
   - [files.py](file:///D:/Projects/Synapse/apps/api/app/platform/public_api/files.py)、[public_api/__init__.py](file:///D:/Projects/Synapse/apps/api/app/platform/public_api/__init__.py)：扩展 `FileAssetDirectory` 协议与 `SignedFileDownload` 数据类，暴露 `list_accessible_files` 与 `issue_signed_download`。
   - [file_directory.py](file:///D:/Projects/Synapse/apps/api/app/platform/infra/file_directory.py)、[files_router.py](file:///D:/Projects/Synapse/apps/api/app/platform/infra/files_router.py)：实现基于 `settings.SECRET_KEY` 的 HMAC-SHA256 签名计算/校验（绑定 `tenant_id + file_id + exp`）；`GET /api/v1/files/{file_id}/download` 支持有效短期签名 `exp`/`sig` 访问私有文件并拦截篡改、过期或跨租户请求（403）。

2. **Model Gateway `/v1/embeddings`**
   - [routing_service.py](file:///D:/Projects/Synapse/apps/api/app/modules/gateway/application/routing_service.py)、[openai_routes.py](file:///D:/Projects/Synapse/apps/api/app/modules/gateway/interfaces/openai_routes.py)：新增 `execute_embeddings`（支持 `mock` 确定性向量与 `litellm.aembedding` 上游故障切换）与 `POST /v1/embeddings`（同时支持长期 `ApiKey` 与短期 `syn_exec_v1.` 执行令牌鉴权，校验 workspace/tenant 作用域与速率限制）。

3. **权限知识库后端、`knowledge` 菜单与 AgentScope 检索工具**
   - [runtime_models.py](file:///D:/Projects/Synapse/apps/api/app/modules/agentscope/infrastructure/persistence/runtime_models.py)、[persistence/__init__.py](file:///D:/Projects/Synapse/apps/api/app/modules/agentscope/infrastructure/persistence/__init__.py)、[migrations/env.py](file:///D:/Projects/Synapse/apps/api/app/modules/agentscope/migrations/env.py)：新增 `RuntimeKnowledgeBase` 与 `RuntimeKnowledgeDocument` 并注册至工作空间隔离清单。
   - [agentscope_m2_5_knowledge.py](file:///D:/Projects/Synapse/apps/api/app/modules/agentscope/migrations/versions/agentscope_m2_5_knowledge.py)：新增迁移 `agentscope_m2_5_knowledge`（`down_revision = "agentscope_m2_governance"`），对两张表启用 `ENABLE` + `FORCE ROW LEVEL SECURITY` 与 `public.workspace` 复合外键。
   - [contracts.py](file:///D:/Projects/Synapse/apps/api/app/modules/agentscope/public_api/contracts.py)、[knowledge_service.py](file:///D:/Projects/Synapse/apps/api/app/modules/agentscope/application/knowledge_service.py)、[routes/knowledge.py](file:///D:/Projects/Synapse/apps/api/app/modules/agentscope/routes/knowledge.py)、[routes/schemas.py](file:///D:/Projects/Synapse/apps/api/app/modules/agentscope/routes/schemas.py)、[routes/__init__.py](file:///D:/Projects/Synapse/apps/api/app/modules/agentscope/routes/__init__.py)、[module.py](file:///D:/Projects/Synapse/apps/api/app/modules/agentscope/module.py)：落地 `/api/v1/ai/knowledge/{files,bases,bases/{kb_id},bases/{kb_id}/documents,bases/{kb_id}/documents/{doc_id},bases/{kb_id}/documents/{doc_id}/download,search}`，强制空间共享知识库仅可绑定空间共享凭据（422）、创建后不可修改 `scope`（422）、个人私有知识库不可写入空间共享文档（422）、跨租户 `file_asset_id` 拒绝（404）以及工作空间+行级过滤检索。
   - [bootstrap_navigation.py](file:///D:/Projects/Synapse/apps/api/app/platform/bootstrap_navigation.py)、[test_bootstrap.py](file:///D:/Projects/Synapse/apps/api/tests/platform/test_bootstrap.py)：启用第 9 个智能体菜单 `knowledge`（`/w/:workspaceId/knowledge`，`is_visible=True`）。
   - [apps/agent-service/extensions/knowledge_tool.py](file:///D:/Projects/Synapse/apps/agent-service/extensions/knowledge_tool.py)、[apps/agent-service/main.py](file:///D:/Projects/Synapse/apps/agent-service/main.py)、[tests/contracts/test_knowledge_tool_contract.py](file:///D:/Projects/Synapse/apps/agent-service/tests/contracts/test_knowledge_tool_contract.py)：实现 `SynapseKnowledgeSearchTool`，基于请求期签名 `X-Synapse-*` 上下文回调主后端 `POST /api/v1/ai/knowledge/search` 按当前成员权限检索片段。

4. **双模部署与无沙箱防御加固**
   - [apps/agent-service/config.py](file:///D:/Projects/Synapse/apps/agent-service/config.py)、[extensions/tool_guard.py](file:///D:/Projects/Synapse/apps/agent-service/extensions/tool_guard.py)、[tests/contracts/test_tool_guard_contract.py](file:///D:/Projects/Synapse/apps/agent-service/tests/contracts/test_tool_guard_contract.py)：当 `workspace_backend != "k8s"` 或开启 `disable_local_dangerous_tools` 时强制拒绝本地 Shell/代码/文件高危工具与 `stdio` 命令执行。
   - [deploy/agentscope/kubernetes.yaml](file:///D:/Projects/Synapse/deploy/agentscope/kubernetes.yaml)：配置独立 `agentscope-workspaces` 命名空间、最小权限 Role/RoleBinding、非 root 只读根文件系统 Deployment（`AGENTSCOPE_WORKSPACE_BACKEND=k8s`、`AGENTSCOPE_ALLOWED_STDIO_COMMANDS=""`、`AGENTSCOPE_ENABLE_SCHEDULER="false"`）、`PodDisruptionBudget` 与 `NetworkPolicy`。
   - [docker-compose.yml](file:///D:/Projects/Synapse/docker-compose.yml)：为 `outbox-worker`、`schedule-worker` 与 `agent-service` 补齐 AgentScope/Gateway 环境变量与 `AGENTSCOPE_DISABLE_LOCAL_DANGEROUS_TOOLS="true"`。

5. **前端 OpenAPI 同步、知识库界面、`_legacy/` 清理与 M2 阻塞缺陷修复**
   - 清理：完整删除已不再被引用的 `apps/web/src/modules/agentscope/_legacy/`（25 个历史兼容文件），并同步收口 [tsconfig.app.json](file:///D:/Projects/Synapse/apps/web/tsconfig.app.json) 与 [eslint.config.js](file:///D:/Projects/Synapse/apps/web/eslint.config.js)；完整保留根目录 `.gitea_id_ed25519` 与 `.gitea_id_ed25519.pub`。
   - 新增与更新前端：[knowledge.ts](file:///D:/Projects/Synapse/apps/web/src/modules/agentscope/api/knowledge.ts)、[knowledge-page.tsx](file:///D:/Projects/Synapse/apps/web/src/modules/agentscope/knowledge-page.tsx)、[routes/_authenticated/w/$workspaceId/knowledge.tsx](file:///D:/Projects/Synapse/apps/web/src/routes/_authenticated/w/$workspaceId/knowledge.tsx)、[workbench-hub-page.tsx](file:///D:/Projects/Synapse/apps/web/src/modules/agentscope/workbench-hub-page.tsx)、[agent-pages-nav.tsx](file:///D:/Projects/Synapse/apps/web/src/modules/agentscope/agent-pages-nav.tsx)、[unsupported-notice.tsx](file:///D:/Projects/Synapse/apps/web/src/modules/agentscope/unsupported-notice.tsx)、[m2-governance.test.ts](file:///D:/Projects/Synapse/apps/web/src/modules/agentscope/__tests__/m2-governance.test.ts)。
   - 同步修复 M2 阻塞缺陷（详见 [m2-agentscope-governance.md](file:///D:/Projects/Synapse/docs/verification/m2-agentscope-governance.md#L225-L246)）：`stream-reducer.ts`/`chat-page.tsx` HITL `409` 收敛、`tool_policy_service.py`/`routes/sessions.py` HITL 审批前刷新短期 `syn_exec_v1.` 令牌、`schedule_service.py` `run_due_schedule_handler` 释放 DB 事务（并附回归测试）。

---

## 2. 最新离线/模拟全量验证命令与结果

以下全部命令均在最终产品与测试代码编辑完成之后直接执行，最新实测输出如下：

| 检查项 | 命令与作用域 | 最新输出（实测） | 结论与局限 |
| --- | --- | --- | --- |
| 后端 Ruff (`apps/api`) | `.venv\Scripts\ruff.exe check app/platform app/modules/agentscope app/modules/gateway app/core/cache.py tests/modules/test_agentscope_m1.py tests/modules/test_agentscope_m2.py tests/modules/test_agentscope_m2_5.py tests/modules/test_manifest.py tests/platform/test_bootstrap.py` | 退出码 `0`：`All checks passed!` | 静态代码风格通过 |
| 数据面 Ruff (`apps/agent-service`) | `.venv\Scripts\ruff.exe check ..\agent-service\config.py ..\agent-service\main.py ..\agent-service\security ..\agent-service\extensions\__init__.py ..\agent-service\extensions\tool_guard.py ..\agent-service\extensions\knowledge_tool.py ..\agent-service\tests\contracts` | 退出码 `0`：`All checks passed!` | 静态代码风格通过 |
| 后端 11 套件 Pytest | `test_agentscope_m1.py`, `test_agentscope_m2.py`, `test_agentscope_m2_5.py`, `test_module_boundaries.py`, `test_agentscope_native_proxy.py`, `test_manifest.py`, `test_bootstrap.py`, `test_alert_dispatcher.py`, `test_gateway.py`, `test_sensitive_values.py`, `..\agent-service\tests\contracts`（`-k "not (...)" -r s -q`） | 退出码 `0`：**`76 passed, 1 skipped, 5 deselected, 54 warnings in 32.25s`** | 2026-12-15 离线基线为 `74 passed`，2026-12-16 真环境适配后补充契约回归后最新复跑为 `76 passed`；**1 skipped**：`test_create_app_contract.py`（当前本地离线环境未安装 `agentscope`）；**5 deselected**：需要实时 PostgreSQL/数据库 fixture 的测试；其余均用内存 SQLite / `_FakeGateway` / `_FakeRuntime` / Gateway `mock` 执行 |
| Edition OpenAPI 与清单生成 | `node scripts/build-edition.mjs --edition items` | 退出码 `0`：`Generated OpenAPI types and manifest for edition "items"` + `2606 modules transformed`, `✓ built in 1.47s` | 生成 `openapi.ts` 与 `artifacts/items/build-manifest.json`；Gateway 迁移 head 已同步为 `gateway_api_key_resolver_rls` |
| 前端 TypeScript + Vite Build | `apps/web`: `pnpm.cmd run build` | 退出码 `0`：`✓ 2606 modules transformed.`, `✓ built in 1.21s` | 清除 `_legacy/` 后全量类型与打包通过 |
| 前端 ESLint | `apps/web`: `pnpm.cmd run lint` | 退出码 `0`：`97 problems (0 errors, 97 warnings)` | `0` 新增警告、`0` errors |
| 前端 Vitest 单元测试 | `apps/web`: `pnpm.cmd run test` | 退出码 `0`：**`Test Files  25 passed (25)` / `Tests  127 passed (127)`** | Mock `fetch` 与 reducer / 权限 / helper 单测 |
| 架构硬边界 AST 扫描 | 扫描 `apps/api/app/**/*.py` | `BAD_AGENTSCOPE_IMPORTS= []`；`BAD_PLATFORM_EVENTS_IMPORTS= []` | 主后端严格零 `agentscope` 导入 |
| 资产与空白检查 | 根目录检查与 `git diff --check` | `DIFF_CHECK=0`；`LEGACY_EXISTS=False`；`KEY_EXISTS=True` | `_legacy/` 已清除，`.gitea_id_ed25519*` 完整保留 |

---

## 3. 已验证契约明细（M2.5）

1. **Alembic 单主线与双重 RLS**：[test_agentscope_m2_5.py](file:///D:/Projects/Synapse/apps/api/tests/modules/test_agentscope_m2_5.py)（`test_alembic_m2_5_single_head_and_dual_rls_migration`）确认唯一 head 为 `agentscope_m2_5_knowledge`，`down_revision == "agentscope_m2_governance"`，DDL 包含 `ENABLE ROW LEVEL SECURITY` 与 `FORCE ROW LEVEL SECURITY`。
2. **文件签名下载防跨租户与防篡改**：`test_platform_signed_file_directory_and_download_route` 验证 `list_accessible_files` 租户隔离、`/api/v1/files/{id}/download` 有效签名返回 `200`、签名尾部篡改与过期 `exp` 返回 `403`。
3. **Gateway `/v1/embeddings`**：`test_gateway_v1_embeddings_mock_and_execution_token_isolation` 走 FastAPI 真实路由验证长期 Key 与短期 `syn_exec_v1.` 执行令牌均可获取 `mock` Embedding 向量，错误 workspace 请求头返回 `403`（真实上游 `litellm.aembedding` 未连外网实测）。
4. **知识库作用域、凭据隔离、签名下发与检索**：`test_knowledge_base_document_crud_signed_download_and_permission_search` 验证 `workspace` KB 拒绑 `personal` 凭据（422）、`scope` PATCH 不可变（422）、`personal` KB 拒建 `workspace` 文档（422）、跨租户 `file_asset_id`（404）、成员间私有库/私有文档完全隔离且按行+工作空间过滤搜索结果；`test_edition_schemas_expose_m2_5_knowledge_routes` 验证 7 个 `/api/v1/ai/knowledge/*` 路径仅在 `items` 版暴露、`base` 版不可见。
5. **AgentScope 无沙箱保护与知识检索工具契约**：`apps/agent-service/tests/contracts/test_tool_guard_contract.py` 与 `test_knowledge_tool_contract.py` 验证非 `k8s` 模式强制屏蔽本地危险工具，以及检索工具按签名头透传身份调用后端检索接口（`test_create_app_contract.py` 因离线缺失 `agentscope` 包跳过）。

---

## 4. 2026-12-15 离线基线保留的待实测项（历史）

> 以下为 2026-12-15 离线提交时的原始 Pending 清单，保留作追踪基线。2026-12-16 已在 `langfuse-2` 关闭第 1、2 项及第 4 项中的 Redis / Worker 部分；未关闭项及最新结论以第 5、6 节为准。

以下各项受当时本地运行环境限制，**均未执行真机联调，继续保留 Pending 状态**：
1. **PostgreSQL 17 实库集成**：执行 `agentscope_m2_5_knowledge` 真实 `upgrade`/`downgrade`、以 `app_runtime` 账号实测 `ENABLE` + `FORCE ROW LEVEL SECURITY` 跨租户与跨空间隔离，并运行本次 `-k` 排除的 5 项实时 PG 测试（含 `test_tenant_rls_rebinds_only_when_next_transaction_starts`）。
2. **`agentscope==2.0.12` 真实容器运行**：在安装 `agentscope==2.0.12` 的 `apps/agent-service` 容器中解除 `test_create_app_contract.py` 跳过状态，实测 `SynapseKnowledgeSearchTool`、HITL SSE 恢复及工具拦截链。
3. **真实 Model Gateway 上游联调**：连同支持 Embedding 与工具调用的真实模型供应商，实测 `litellm.aembedding`（`/v1/embeddings`）与 `/v1/chat/completions`、短期执行令牌跨容器交互。
4. **真实 Redis 8 与后台多 Worker 联调**：实测双实例 `schedule-worker`、真实 `outbox-worker` 退租/归档事件投递以及定时任务触发后 `agent-service` 执行全链路。
5. **Kubernetes 集群模式沙箱与浏览器 E2E**：在 K8s 集群中部署 [kubernetes.yaml](file:///D:/Projects/Synapse/deploy/agentscope/kubernetes.yaml) 实测 `agentscope-workspaces` 每会话 Pod 隔离、NetworkPolicy 与存储卷；在真实浏览器开展多角色（Member / Viewer / Archived）、`390px` 移动端适配与键盘/焦点可访问性 E2E 测试。

---

## 5. 2026-12-16 `langfuse-2` 真实环境补测

### 5.1 环境与安全边界

- 目标环境：`aegixwork-langfuse-2`；使用隔离验证库 `synapse_m25_verify`、`synapse_worker_verify`、`agentscope_smoke` 及临时容器 `synapse-m25-agent-pg`、`synapse-m25-redis`、`synapse-m25-agent-smoke`。
- 实测版本：PostgreSQL 17.12、Redis 8.12.2、AgentScope 2.0.12；API 镜像 `synapse/api:9dc4439`，Agent 临时镜像 `synapse-agent-service-m25:verify`。
- 隔离补测阶段未对当时的线上 `synapse-*` 服务、线上数据库或 `.env` 执行写入；隔离验证凭据仅存于远端 `0600` 临时 env 文件，未写入仓库或本报告。验证完成后已删除隔离库、临时容器与验证目录。后续替换部署事实见第 5.8 节和 [部署记录](deployment-2026-12-16-03361af.md)。

### 5.2 PostgreSQL 17.12 迁移、PG 测试与 FORCE RLS

- 5 项实时 PostgreSQL 测试在隔离库实际运行通过：`5 passed, 4 warnings in 2.69s`（含 `test_tenant_rls_rebinds_only_when_next_transaction_starts`、`test_init_db_invalidates_access_caches` 等），不再处于 `-k` 排除状态。
- `agentscope_m2_5_knowledge` 实库 downgrade / upgrade 通过：降级后 head 为 `agentscope_m2_governance`，升级后回到 `agentscope_m2_5_knowledge`；知识库两张表均确认 `ENABLE + FORCE ROW LEVEL SECURITY`；`synapse_migrator` 与 `synapse_runtime` 两个角色均 `rolsuper=false`、`rolbypassrls=false`。
- 受限角色实测：无作用域查询返回 0 行；跨租户/跨空间插入与更新触发 `42501`；跨范围删除影响 0 行。
- **发现并修复真实缺陷**：FORCE RLS 下，非 bypassrls 的 resolver owner 在 `gateway.resolve_api_key_tenant()` 内读取 `gateway.api_keys` 被策略拦截，导致 `/v1/models` 返回 `401`。新增 [20261216_gateway_api_key_resolver_rls.py](file:///D:/Projects/Synapse/apps/api/app/modules/gateway/migrations/versions/20261216_gateway_api_key_resolver_rls.py)（revision `gateway_api_key_resolver_rls`，`down_revision=20261206_gateway_baseline_rls`），仅对 resolver owner 增加 `gateway.api_keys FOR SELECT USING (true)` 策略；已在实库执行迁移并复测 `/v1/models` 恢复正常。

### 5.3 AgentScope 2.0.12 真实容器与契约

- 完成 2.0.12 适配修复：`MiddlewareBase` 从 `agentscope.middleware` 导入；`on_check_permission(agent, input_kwargs, next_handler)` 返回 `PermissionDecision`；`extra_agent_tools` / `extra_agent_middlewares` 使用异步工厂 `(user_id, agent_id, session_id)`；知识检索工具基于真实 `FunctionTool` / `ToolBase`；`ResourcePermission.WRITE` 改为 `EDIT`。
- 修复 [Dockerfile](file:///D:/Projects/Synapse/apps/agent-service/Dockerfile) 权限：`/srv` 内代码原为 `640 root:root`，UID 10001 运行 `migrate.py` 时读取失败；增加 `RUN chmod -R a+rX /srv` 后重建 `synapse-agent-service-m25:verify`。
- 真实容器内契约测试：`20 passed in 4.00s`，确认 `AGENTSCOPE_VERSION=2.0.12`，`test_create_app_contract.py` 不再因缺少 `agentscope` 包跳过。
- 真实迁移脚本在隔离 PostgreSQL 17 容器中成功创建 15 张 native AgentScope `public` 表。
- Uvicorn 启动 smoke：`/livez` → `200 {"status":"ok"}`；无签名 `/openapi.json` → `401`；合法签名 `/openapi.json` → `200` 且暴露 91 条路由；篡改签名 → `401`；缺少身份上下文 → `403`；过期签名 → `401`。
- 局限：该 smoke 虽配置 `AGENTSCOPE_WORKSPACE_BACKEND=k8s`，但环境没有 K8s 权限，未实际创建或访问沙箱 Pod；真实 K8s 沙箱仍见第 6 节。

### 5.4 Redis 8.12.2 缓存验证与修复

- 在真实 Redis 8.12.2 上验证 `RedisCache` 的 `health_status`、`set/get`、TTL、`incr`、`set_json/get_json`、`compare_and_set_json`、`consume_json_if`、`delete`、命名空间版本与 `bump_namespace`。
- **发现并修复真实缺陷**：`bump_namespace()` 原先对尚不存在的命名空间键执行 `INCR`，首次得到 `1`，与 `get_namespace_version()` 的默认值 `1` 相同，导致首次缓存失效不生效。现改为 [cache.py](file:///D:/Projects/Synapse/apps/api/app/core/cache.py) 中的 Lua 原子脚本：缺失时按 `1` 计算并直接写入 `current + 1`；实测命名空间版本 `1 -> 2 -> 3`，全部 `RedisCache` 检查通过（`REDIS_CACHE_ALL_OK`）。

### 5.5 后台 Worker、并发租约与 Outbox 级联

- 隔离库 `synapse_worker_verify` 完成完整迁移（90 张表）；`python -m app.modules.schedule_worker --once` 与 `python -m app.modules.outbox_worker --once` 退出码均为 `0`。
- 并发租约实测：Worker A 持行锁阻塞时，Worker B 返回空且上游调用 `0`；Worker A 已提交 lease 并阻塞在外部执行时，Worker B 同样返回空；首任务完成后仅有一个运行/成功结果，lease 被清理。
- **锁语义说明**：调度租约与 outbox 原子性依赖主库 PostgreSQL 行锁 / `FOR UPDATE SKIP LOCKED`，不是 Redis 分布式锁；Redis 用于缓存与消息总线。
- Outbox 撤权/归档级联（真实 PostgreSQL + Redis）：
  - `platform.workspace_member.revoked`：事件 `complete`、delivery `delivered`、inbox receipt `1`；对应成员 schedule 变为 `paused_revoked`、`enabled=false`、dispatch `0`；其他 schedule 未受影响。
  - `platform.workspace.archived`：事件 `complete`、delivery `delivered`、inbox receipt `1`；该工作空间全部 schedule 变为 `paused_revoked`、lease 清空；已执行任务的 2 条 `succeeded` dispatch 保留。
- 局限：并发执行验证中的 runtime / gateway 使用显式 `Fake` 替身，不代表真实模型调用；outbox 验证时测试库没有 active session，因此未触发对在途 runtime session 的真实中断，AgentScope HTTP 请求数前后均为 6。真实模型驱动的调度执行与中断链路仍待验收。

### 5.6 上游供应商与缺失工具链的只读证据

- 对线上 `synapse-api-1` 的只读检查结果为 `providers=0`、`route_groups=0`、`api_keys=0`、`gateway_requests=0`，未发现可用的真实模型供应商配置或凭据；因此 `litellm.aembedding` 与 `/v1/chat/completions` 的真实上游联调在本环境无法执行。
- `langfuse-2` 未安装 `kubectl`、`helm` 与 Chromium/Chrome，因此无法在本环境执行真实 K8s 沙箱或浏览器 E2E 验收。

### 5.7 本轮真实验证关联修复文件

- [apps/api/app/core/cache.py](file:///D:/Projects/Synapse/apps/api/app/core/cache.py)：修复命名空间首次失效不生效。
- [apps/api/app/modules/gateway/migrations/versions/20261216_gateway_api_key_resolver_rls.py](file:///D:/Projects/Synapse/apps/api/app/modules/gateway/migrations/versions/20261216_gateway_api_key_resolver_rls.py)：补充 Gateway API key resolver 的受限 RLS 策略。
- [apps/agent-service/Dockerfile](file:///D:/Projects/Synapse/apps/agent-service/Dockerfile)：修复非 root 运行用户读取 `/srv` 代码的权限。
- [apps/agent-service/main.py](file:///D:/Projects/Synapse/apps/agent-service/main.py)、[config.py](file:///D:/Projects/Synapse/apps/agent-service/config.py)、[extensions/](file:///D:/Projects/Synapse/apps/agent-service/extensions/)、[security/](file:///D:/Projects/Synapse/apps/agent-service/security/)、[tests/contracts/](file:///D:/Projects/Synapse/apps/agent-service/tests/contracts/)：AgentScope 2.0.12 兼容与真实契约回归。
- [apps/web/src/modules/build-manifest.ts](file:///D:/Projects/Synapse/apps/web/src/modules/build-manifest.ts) 与 [artifacts/items/build-manifest.json](file:///D:/Projects/Synapse/artifacts/items/build-manifest.json)：重新生成并同步 Gateway 迁移 head。

### 5.8 当前分支 `03361af` 在 `langfuse-2` 的替换部署

- 内网 Gitea 的 `feat/fast-vben-on-synapse-ui` 已推送至 `03361af477715d278cd47f554b916dfcd555502f`，并以同一提交构建部署 `synapse/api:03361af`、`synapse/web:03361af`、`synapse/agent-service:03361af`。
- 目标主机原 Compose `synapse-*` 服务已替换；原配置备份位于 `/data/app/lgdg/synapse-release/backup-03361af-20261216-104011/`，保留原外部数据库、数据卷与同机独立 `supervision-business-supervision-business-1` 容器，未执行删除数据卷操作。
- 当前栈 API、Web、Gateway、AgentScope、PostgreSQL、Redis 及 Worker 健康；四个 Alembic head 为 `f0d7c2b9e4a6`、`items_add_workspace_scope`、`gateway_api_key_resolver_rls`、`agentscope_m2_5_knowledge`；知识库表 `ENABLE + FORCE ROW LEVEL SECURITY` 与 `synapse_runtime` 非超级用户/非 `BYPASSRLS` 已在实库核对。
- 真实 API 冒烟通过验证码校验、管理员登录、工作空间读取、知识库列表/创建/删除，并清理验证数据后输出 `API_E2E_SMOKE_OK`；AgentScope 2.0.12 `create_app` 契约 smoke 通过。
- 单机部署使用 `AGENTSCOPE_TRUSTED_LOCAL=true` 与 `AGENTSCOPE_WORKSPACE_BACKEND=local`，同时保持 `AGENTSCOPE_DISABLE_LOCAL_DANGEROUS_TOOLS=true`、`AGENTSCOPE_ALLOWED_STDIO_COMMANDS=""`；local workspace 不作为租户隔离边界。完整细节与剩余 Pending 见 [部署记录](deployment-2026-12-16-03361af.md)。

---

## 6. 当前仍待真实环境验收的 Pending 项（2026-12-16）

1. **真实 Model Gateway 上游与模型驱动全链路**：需要在配置真实供应商凭据的环境中实测 `/v1/embeddings` 的 `litellm.aembedding`、`/v1/chat/completions` 的真实流式对话、工具调用、HITL 审批恢复及短期执行令牌跨容器交互；当前线上检查无可用供应商配置。
2. **真实 Kubernetes 集群沙箱**：需要在有 K8s 权限与工具链的环境中部署 [kubernetes.yaml](file:///D:/Projects/Synapse/deploy/agentscope/kubernetes.yaml)，实测 `agentscope-workspaces` 每会话 Pod 隔离、`NetworkPolicy`、只读根文件系统、存储卷与双副本会话锁；当前环境无 `kubectl` / `helm`。
3. **真实浏览器多角色与可访问性 E2E**：需要实测 Member / Viewer / Archived 多角色流程、`390px` 移动端布局、键盘导航、焦点顺序与 a11y；部署主机无 Chromium/Chrome，尚未在 `http://172.16.28.5:5173` 执行浏览器级验收。
4. **存在在途会话时的撤权/归档中断**：当前真实 PostgreSQL Outbox 验证覆盖了 schedule 暂停、lease 清理与 dispatch 保留，但测试库无 active session，未触发对在途 runtime session 的真实上游中断；需在真实模型调用进行中复验。
5. **线上双实例 Worker 与真实模型调用链**：当前 `langfuse-2` 部署为单实例 `schedule-worker` / `outbox-worker`；隔离 PostgreSQL 已验证并发租约与 Outbox 级联，但上线环境仍需在真实模型调用和多副本条件下复验。

以上结果由主线程直接补测与记录，按用户要求未启动独立子智能体验收，不将本地或替身验证表述为独立复验。
