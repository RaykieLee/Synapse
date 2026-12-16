# M2 阶段独立验收报告：AgentScope 治理、凭据隔离与租户联动

- **验收日期**：2026-12-15
- **工作分支**：`feat/fast-vben-on-synapse-ui`
- **工作区路径**：`D:\Projects\Synapse`
- **验收角色**：Independent M2 Verifier（对产品代码、测试代码、配置与迁移文件严格只读）
- **验收结论**：**FAIL**

---

## 1. 验收结论与总体评估

本次独立核查依据以下基线文档对 AgentScope M2 治理实现进行逐项审计与命令复核：
- `docs/ux/agentscope-m2-governance.md`
- `docs/tenancy-contract.md`
- `docs/tenant-optimization-principles-and-gap-review.md`（§2、§3、§7）
- `docs/architecture/agentscope-platform-integration-design.md`
- `docs/adr/0004-independent-data-plane-services.md`

**判定为 FAIL 的直接原因**：发现 **3 项阻塞级实现缺陷** 与 **1 项审计期间工作区被 M2.5 并发改动污染的基线问题**，同时存在若干非阻塞但偏离 UX/设计基线的差异项。具体见第 3 节与第 4 节。

> **模拟 / 离线替身与环境边界声明（重要）**
> 以下自动化命令与单元测试均在**离线/模拟替身环境**下完成，不能替代真实集成验收：
> - **数据库替身**：测试使用内存 SQLite（通过 `schema_translate_map` 映射多 schema），**未连接真实 PostgreSQL 17**，未真实执行 `agentscope_m2_governance` 的 `upgrade`/`downgrade` DDL 与 `app_runtime` 双重 `ENABLE` + `FORCE ROW LEVEL SECURITY` 行级策略拦截；5 项强依赖真实 PostgreSQL 的测试在命令中被 `-k` 显式排除。
> - **模型网关替身**：后端测试使用 `_FakeGateway` 替身，**未连接真实 Model Gateway HTTP 服务**；`/v1/models` 与 `/v1/chat/completions` 接收 `syn_exec_v1.` 的完整 HTTP 请求链路仅通过静态代码审计确认，单元测试仅覆盖 `_resolve_*` 辅助函数与 `internal_issue_execution_token`。
> - **AgentScope 数据面替身**：`agentscope==2.0.12` 未安装于当前 Python 环境（`test_create_app_contract.py` 因而 skipped），后端测试使用 `_FakeRuntime` 替身，**未启动真实 `apps/agent-service` 进程**；`SYNAPSE_CONTEXT` 上下文在 `on_check_permission` 中的运行时传播及原生 `POST /sessions/{id}/approvals/{id}` SSE 全生命周期未在真实数据面实测。
> - **后台 Worker 与 Redis**：**未运行真实 Redis、独立 `outbox-worker` 与双实例 `schedule-worker`**。
> - **前端浏览器测试**：Vitest 通过 mock `fetch` 与 reducer 单元测试覆盖逻辑，**未执行真实浏览器 E2E、390px 移动端视口实测与屏幕阅读器/键盘可达性实测**。

---

## 2. 命令与静态边界核查结果（21:12:40–21:15:30 执行）

> **时间窗说明**：下列全部检查命令执行于本地时间 **2026-12-15 21:12:40–21:15:30**（即并发 M2.5 改动于 `21:17:01` 开始写入共享工作区**之前**）。在并发 M2.5 文件落盘之后，本目录不再处于纯 M2 基线状态。

| 检查项 | 执行范围 / 命令 | 实际输出与状态 | 备注 / 局限 |
| --- | --- | --- | --- |
| Ruff (`apps/api`) | `app/platform app/modules/agentscope app/modules/gateway tests/modules/test_agentscope_m1.py tests/modules/test_agentscope_m2.py tests/modules/test_manifest.py` | 退出码 `0`：`All checks passed!` | 21:17 前基线 |
| Ruff (`apps/agent-service`) | `config.py main.py security extensions/__init__.py extensions/tool_guard.py tests/contracts`（及 `.`） | 退出码 `0`：`All checks passed!` | 21:17 前基线 |
| Pytest（离线/模拟） | `tests/modules/test_agentscope_m1.py tests/modules/test_agentscope_m2.py tests/modules/test_module_boundaries.py tests/modules/test_agentscope_native_proxy.py tests/modules/test_manifest.py tests/platform/test_bootstrap.py tests/modules/test_alert_dispatcher.py tests/modules/test_gateway.py tests/platform/test_sensitive_values.py ..\agent-service\tests\contracts`（含 `-k "not (...)" -r s`） | 退出码 `0`：**65 passed, 1 skipped, 5 deselected, 41 warnings in 28.13s** | 1 项跳过：`..\agent-service\tests\contracts\test_create_app_contract.py:11`（`could not import 'agentscope': No module named 'agentscope'`）；5 项因无真实 PG17 被 `-k` 排除 |
| Edition 构建 | `node scripts/build-edition.mjs --edition items` | 退出码 `0`：生成 `artifacts/items/build-manifest.json`，`Generated OpenAPI types and manifest for edition "items" (modules: platform, items, gateway, agentscope)` + `tsc -b && vite build`（`2604 modules transformed`, `built in 963ms`） | 离线生成与前端构建 |
| 前端 Build (`apps/web`) | `pnpm.cmd run build` | 退出码 `0`：`✓ 2604 modules transformed.`, `✓ built in 945ms` | 21:17 前基线 |
| 前端 Lint (`apps/web`) | `pnpm.cmd run lint` | 退出码 `0`：`97 problems (0 errors, 97 warnings)` | 存在 97 条既有 warning |
| 前端 Unit Test (`apps/web`) | `pnpm.cmd run test` | 退出码 `0`：**Test Files 25 passed (25), Tests 126 passed (126) in 2.02s** | 含 `stream.test.ts`（10）、`m2-governance.test.ts`（2）、`permissions.test.ts`（3），均为 mock `fetch`/单测 |
| Diff 空白检查 | `git diff --check` | 退出码 `0`（无输出） | 21:17 前基线 |
| 硬边界 AST 扫描 | 扫描 `apps/api/app/**/*.py` | `agentscope imports in apps/api/app: []`；`platform_events imports in modules/agentscope: []` | 满足隔离边界 |
| 未触碰资产核对 | 根目录密钥与 `_legacy/` | `.gitea_id_ed25519`（419 B, `2026/12/12 16:54`）与 `.gitea_id_ed25519.pub`（111 B, `2026/12/12 16:54`）未跟踪且未改；`apps/web/src/modules/agentscope/_legacy/` 完整保留 25 个文件（`2026/12/15 14:53:25`） | — |

---

## 3. 阻塞级缺陷（FAIL Blocker）与源码证据

### Blocker 1：`ChatPage` 审批接口返回 `409 Conflict` 后卡片仍停留在可点击 `pending` 状态，无法收敛为已结束态
- **违反契约**：`docs/ux/agentscope-m2-governance.md` §2.4（L117）要求审批接口返回 `409`（例如状态已被其他管理员/标签页处理或工作空间/成员状态变更）时，不得让卡片长期卡在可点击状态，应刷新/收敛至最新状态且按钮不可再重复操作。
- **源码证据**：
  1. `apps/web/src/modules/agentscope/chat/chat-page.tsx`（L602–606、L995–998、L1040–1067）：
     - `renderedMessages` 在 `hasLiveOverlay === true`（进入/加载会话后即通过 `LOAD_HISTORY` + `setLiveOwnerKey(activeId)` 设为 `true`）时**只读取 `streamState.messages`**，完全忽略后续 `messagesQuery.data.items` 的刷新结果：
       ```tsx
       602:   const hasLiveOverlay = Boolean(liveOwnerKey && liveOwnerKey === (sessionId ?? null))
       603:   const historyMessages: ChatTimelineMessage[] = sessionId && messagesQuery.data?.items
       604:     ? historyToTimeline(messagesQuery.data.items)
       605:     : []
       606:   const renderedMessages = hasLiveOverlay ? streamState.messages : historyMessages
       ```
       ```tsx
       995:     if (!hasLiveOverlay && messagesQuery.data?.items) {
       996:       dispatch({ type: 'LOAD_HISTORY', messages: messagesQuery.data.items })
       997:       setLiveOwnerKey(activeId)
       998:     }
       ```
     - 当 `/{session_id}/approvals/{approval_id}` 返回 `409` 时，`catch` 分支仅派发 `APPROVAL_SUBMIT_ERROR` 并调用 `queryClient.invalidateQueries` 刷新 `session-messages` 与 `workspace-detail`（L1040–1067），但没有任何逻辑把刷新后的 `messagesQuery.data.items` 回填到 `streamState` 或重置 `liveOwnerKey`。
  2. `apps/web/src/modules/agentscope/chat/stream-reducer.ts`（L576–588）：
     - `APPROVAL_SUBMIT_ERROR` 仅将 `submittingDecision` 置为 `null` 并写入 `errorMessage` / `errorRequestId`，**保留原 `block.status`（仍为 `'pending'`）**：
       ```ts
       576:     case 'APPROVAL_SUBMIT_ERROR': {
       577:       const { messages } = updateApprovalAcrossMessages(
       578:         state.messages,
       579:         action.approvalId,
       580:         (block) => ({
       581:           ...block,
       582:           submittingDecision: null,
       583:           errorMessage: action.message,
       584:           errorRequestId: action.requestId ?? null,
       585:         }),
       586:       )
       587:       return { ...state, messages }
       588:     }
       ```
- **实际后果**：`409` 之后界面仍渲染旧的 `streamState.messages`，审批卡片继续处于 `pending` 状态，"允许本次执行"/"拒绝执行"按钮仍然可点击；Query 失效重拉不会更新对话时间线中的审批卡片状态。

### Blocker 2：`ToolPolicyService.submit_approval` 在恢复 HITL 执行前未刷新短期 Gateway 执行令牌
- **违反契约**：`docs/ux/agentscope-m2-governance.md` §2.1（L77）与 `docs/adr/0004-independent-data-plane-services.md` 规定 `agent-db` 中仅保存 `synapse-credential-ref:{id}` 占位符，每次真正执行前由平台签发短期 HMAC `syn_exec_v1.` 令牌（默认 TTL 300s，范围 30–900s，`apps/api/app/modules/gateway/domain/execution_token.py`）并推送至运行时。
- **源码证据**：
  1. `apps/api/app/modules/agentscope/application/credential_service.py`：
     - `create_credential` / `update_credential`（L108–110、L326、L461）仅向运行时同步占位引用 `synapse-credential-ref:{id}`，不推送真实凭据或持久密钥。
     - `push_short_lived_execution_token`（L561–599）默认 `ttl_seconds: int = 300`，在 `session_service.py` 的 `open_stream`（L770）与 `send_message`（L835）中被调用。
  2. `apps/api/app/modules/agentscope/routes/sessions.py`（L376–397）与 `apps/api/app/modules/agentscope/application/tool_policy_service.py`（L292–360）：
     - `submit_session_tool_approval`（`POST /{session_id}/approvals/{approval_id}`）调用 `ToolPolicyService().submit_approval(...)`。
     - `ToolPolicyService.submit_approval` 读取 `RuntimeResource`（`session`）与 `RuntimeToolPolicy` 后于 L335 关闭 `db_session`，于 L352 直接调用 `await runtime.submit_tool_approval(...)`，**函数签名未接收 `GatewayModelClient`，也未在恢复工具执行前调用 `push_short_lived_execution_token(...)`**。
- **实际后果**：当管理员或成员在发起会话/首轮推理 **300 秒后**才点击"允许本次执行"（或在刷新/重启后恢复待审批工具），工具执行完成后触发后续 LLM 推理时，`agent-service` 持有的 `syn_exec_v1.` 令牌已过期，Model Gateway 将在 `execution_token.py`（L136–137）处拒绝并返回 `401 Execution token expired`。

### Blocker 3：生产 `schedule-worker` 入口关闭了 `close_session_between_calls`，导致外部 HTTP 执行期间仍持有打开的 DB 事务
- **违反契约**：`docs/adr/0004-independent-data-plane-services.md` §3 与 `docs/architecture/agentscope-platform-integration-design.md` §3.3 要求"释放主库 DB 会话后再发外部 HTTP 调用（`db_session.close()` before upstream calls）"，避免因 `issue_execution_token`、创建运行时会话及最长 60s 的模型/调度推理阻塞数据库连接池或持有长事务。
- **源码证据**：
  1. `apps/api/app/modules/agentscope/application/schedule_service.py`（L955–986）：
     ```python
     955:         if prepared is not None:
     956:             if close_session_between_calls:
     957:                 db_session.close()
     958:             results.append(
     959:                 await _execute_prepared_schedule(
     960:                     db_session=db_session,
     961:                     prepared=prepared,
     962:                     runtime=runtime,
     963:                     gateway=gateway,
     964:                 )
     965:             )
     ...
     970: def run_due_schedule_handler(session: Any, tenant_id: Any) -> None:
     ...
     977:     asyncio.run(
     978:         claim_and_run_due_schedules(
     979:             session,
     980:             resolved_tenant,
     981:             runtime=HttpAgentScopeRuntimeClient(),
     982:             gateway=HttpGatewayModelClient(),
     983:             worker_id=f"synapse-worker:{os.getpid()}",
     984:             close_session_between_calls=False,
     985:         )
     986:     )
     ```
  2. `apps/api/app/platform/workspace_uow.py`（L95、L105）：
     - `claim_and_run_due_schedules` 在 `WorkspaceUnitOfWork` 中于 L934 `db_session.commit()` 后退出 `with` 块时，`WorkspaceUnitOfWork.__exit__` 会再次执行 `set_config` 复位会话变量，从而**重新开启一个新的 DB 事务**。
     - 生产调度入口 `run_due_schedule_handler` 显式传入 `close_session_between_calls=False`，导致上述事务在随后 `_execute_prepared_schedule` 调用 `issue_execution_token`、`runtime.create_session` 及 60s `runtime.send_message` 期间持续挂起。
- **测试盲区**：`apps/api/tests/modules/test_agentscope_m2.py`（L946–964）仅直接调用 `claim_and_run_due_schedules`（使用默认的 `close_session_between_calls=True`），未通过 `run_due_schedule_handler` 覆盖生产参数，导致该缺陷未被单测捕获。

### Blocker 4（基线完整性）：独立审计进行期间工作区被并发 M2.5（Knowledge）改动污染
- **观察事实**：在本独立验收于 `21:12:21` 启动、并在 `21:15:30` 完成 M2 基线命令核查后，并发开发任务于 **2026-12-15 21:17:01–21:18:20** 向同一工作区写入了 M2.5（知识库 `knowledge`）代码并修改了 M2 关键基线文件：
  1. `apps/api/app/platform/bootstrap_navigation.py`：审计开始时 L639 为 `("知识库", "knowledge", "WorkspaceAgentKnowledge", "book-open", 16, False)`（满足 M2 仅 8 个可见导航菜单）；于 `21:17:02` 被改为 `("知识库", "knowledge", "WorkspaceAgentKnowledge", "book-open", 16, True)`（变为 9 个可见菜单，破坏 `docs/ux/agentscope-m2-governance.md` §1.2/§1.3 的 M2 导航可见性契约）。
  2. `apps/api/tests/platform/test_bootstrap.py`：于 `21:17:03` 在 L59 增加 `"/w/:workspaceId/knowledge"` 至 `expected_visible_paths`。
  3. 同一时间窗新增或修改的其他 M2.5 相关文件还包括：`agentscope_m2_5_knowledge.py`、`apps/api/app/modules/agentscope/module.py`（`21:18:20`）、`knowledge_service.py`、`routes/knowledge.py`、`extensions/knowledge_tool.py`、`tests/contracts/test_knowledge_tool_contract.py`、`deploy/agentscope/kubernetes.yaml`、`docker-compose.yml`。
  4. 此外，在本独立报告落盘前，工作区已有另一份写于 `21:15:18` 的 `docs/verification/m2-agentscope-governance.md` 草稿给出了 PASS 结论，但遗漏了上述 3 项实际缺陷与本次并发修改问题。
- **验收要求**：M2 修复后须在与 M2.5 解耦或明确界定提交基线的干净工作区中重跑全量 M2 检查后复验。

---

## 4. 非阻塞 UX / 设计基线差异与次要隐患

除上述阻塞项外，审计还记录到以下与 `docs/ux/agentscope-m2-governance.md` 或工程稳健性存在差异的点（建议一并修复或由产品书面确认变更）：

1. **Schedule 调度表达式与执行结果可追踪性偏离 UX 规范**：
   - `apps/web/src/modules/agentscope/schedules-page.tsx` 与 `schedule_service.py` 采用的是 `interval_minutes`（`1..43200`）间隔字段，而非 `docs/ux/agentscope-m2-governance.md` §4.2 定义的 `cron_expr` + `timezone`。
   - `_execute_prepared_schedule` 仅在 `agent-service` 创建原生会话（记录 `runtime_session_id`），**未在主库创建对应的 `RuntimeResource(resource_type="session")` 记录**；前端 `schedules-page.tsx` 对成功调度跳转至 `/w/$workspaceId/sessions` 而非 `/chat?sessionId=...`，导致用户无法从 `/sessions` 列表或直链打开自动调度生成的对话记录。
2. **工具策略与审计细节缺陷**：
   - `apps/api/app/modules/agentscope/application/tool_policy_service.py`（L350、L361–392）：当 `runtime.submit_tool_approval` 抛出 `409`、`410` 或异常时，写入 `RuntimeToolAudit` 的 `tool_name` 硬编码回退为 `"unknown_tool"`，不利于审计追溯。
   - `apps/web/src/modules/agentscope/mcp-page.tsx`（L1079–1086）：工具审计筛选器的决策 `<select>` 缺少 `error` 选项（而后端审计模型支持 `decision="error"`）；同时响应体 `ToolAuditPublic` 未返回 `actor_display_name`。
   - `apps/api/app/modules/agentscope/application/tool_policy_service.py`（L221）：筛选时间范围比较 `from_dt > to_dt` 前未校验 naive/aware datetime 一致性。
3. **Gateway OpenAI 路由运行时未端到端执行**：
   - `apps/api/app/modules/gateway/interfaces/openai_routes.py` 的 `/v1/models` 与 `/v1/chat/completions`（含 `syn_exec_v1.` 校验、workspace 声明 403 拦截、tenant 声明 401 拦截及 live `ApiKey.enabled` 检查）仅通过代码审计与针对 `_resolve_*` / `internal_issue_execution_token` 的单元测试覆盖，未在测试中走完整 FastAPI HTTP `/v1/chat/completions` 路由。
4. **弹窗按钮移动端触摸目标尺寸不一致**：
   - `mcp-page.tsx`（L1653、L1656、L1839、L1842）、`skills-page.tsx`（L747、L750）、`schedules-page.tsx`（L1201、L1204）中的 `AlertDialog` 操作按钮遗漏 `min-h-11` 类名。

---

## 5. 逐项核查明细（Items 1–6）

### 5.1 短期 Gateway 执行令牌与 `agent-db` 零长期密钥
- **已验证符合（离线/审计）**：
  - `apps/api/app/modules/gateway/domain/execution_token.py`（L1–151）：实现 HMAC 签名的 `syn_exec_v1.` 令牌签发与验证，TTL 约束为 `30..900` 秒（默认 300s），校验过期时间（401）与签名防篡改。
  - `apps/api/app/modules/gateway/interfaces/internal_admin_routes.py`（L503–552）：`POST /internal/admin/execution-tokens` 校验内部请求头、实时 `ApiKey.enabled` 与 workspace 归属后签发 `syn_exec_v1.`。
  - `apps/api/app/modules/gateway/interfaces/openai_routes.py`（L56–125、L165–183、L246–263）：校验 `syn_exec_v1.`、workspace 声明不匹配返回 403、tenant 声明不匹配返回 401，并实时校验 `ApiKey.enabled` 与 `ApiKey.workspace_id`。
  - `apps/api/app/modules/agentscope/application/credential_service.py`：CRUD 同步仅向运行时写入 `synapse-credential-ref:{id}`（L108–110、L326、L461）；`push_short_lived_execution_token`（L561–599）在 `session_service.py`（`send_message` L835、`open_stream` 含 `content` 时 L770）及 `schedule_service.py`（手动 `run_now` 路径）于关闭 `db_session` 后签发并推送短期令牌。
- **失败点**：见 **Blocker 2**（HITL `submit_approval` 未刷新令牌）与 **Blocker 3**（定时调度生产入口 `run_due_schedule_handler` 未在外部调用前关闭事务）。

### 5.2 平台 Outbox 吊销事件、菜单可见性与 M2 双重 RLS 迁移
- **已验证符合（离线/审计，21:17 并发改动前）**：
  - `apps/api/app/modules/platform_events.py`（L47–57）定义 `WorkspaceArchivedV1` 与 `WorkspaceMemberRevokedV1`；`platform.py`（L77–78）与 `apps/api/app/api/routes/workspaces.py`（L454–466、L802–815、L883–896）完成归档与成员吊销事件发件箱投递。
  - `apps/api/app/modules/agentscope/infrastructure/persistence/runtime_models.py`（L1–368）新增 `RuntimeSchedule`、`RuntimeScheduleDispatch`、`RuntimeToolPolicy`、`RuntimeToolAudit` 并注册至 `WorkspaceUnitOfWork`。
  - `apps/api/app/modules/agentscope/migrations/versions/agentscope_m2_governance.py` 对 4 张表配置 `ENABLE` + `FORCE ROW LEVEL SECURITY` 及指向 `public.workspace` 的复合外键。
- **失败点**：见 **Blocker 4**（21:17:02 `bootstrap_navigation.py` L639 将 `knowledge` 菜单由 `False` 改为 `True`，破坏 M2 仅 8 个激活路由的菜单契约）。

### 5.3 SSRF / stdio 守卫、工具策略、HITL 审批与 `agent-service` ToolGuard
- **已验证符合（离线/审计）**：
  - `apps/api/app/modules/agentscope/domain/ssrf_guard.py` 拦截私网、回环、链路本地、CGNAT 及非 HTTP(S) 协议，DNS 解析失败按 fail-closed 抛出 422；默认 stdio 命令白名单为空。
  - `apps/api/app/modules/agentscope/application/resource_service.py` 实现域内加密写只写/脱敏返回 `auth_header`，以及 MCP / Skill CRUD。
  - 8 个签名头在 `apps/api/app/modules/agentscope/infrastructure/runtime/signature.py` 与 `apps/agent-service/security/signature.py` 之间保持一致（含 `x-synapse-tool-policy`）。
  - `apps/agent-service/{config.py,main.py,extensions/tool_guard.py}` 实现 fail-closed 的 `on_check_permission`、内置高危工具默认 `ask`、空默认 `allowed_stdio_commands`，且未对 `AsyncSQLAlchemyStorage` 进行子类化。
- **失败点 / 差异**：见 **Blocker 1**（前端 `409` 不收敛）、**Blocker 2**（HITL 审批后未刷新执行令牌），以及第 4 节第 2 条（`unknown_tool` 审计回退、`error` 过滤项缺失等）。

### 5.4 租约调度与吊销级联
- **已验证符合（离线/审计）**：
  - `apps/api/app/platform/{public_api/workspaces.py,workspace_directory.py,web_api.py}` 提供 `list_active_workspace_ids`。
  - `claim_and_run_due_schedules` 在 `WorkspaceUnitOfWork` 中基于租约原子抢占待执行任务，执行前实时校验 `agent:execute` 权限，失权时转入 `paused_revoked` 且不自动复活；手动 `run_now` 不破坏周期调度计算的 `next_run_at`。
  - `revocation_handler.py` 与 `module.py` 订阅 `platform.workspace.archived` 与 `platform.workspace_member.revoked` 并执行调度暂停与会话失效级联。
- **失败点 / 差异**：见 **Blocker 3**（`run_due_schedule_handler` 传入 `close_session_between_calls=False`）及第 4 节第 1 条（`interval_minutes` 与未落主库会话记录）。

### 5.5 M2 前端与 UX 契约（`apps/web`）
- **已验证符合（单测/代码审计）**：
  - `agent-pages-nav.tsx` 展示 8 个 M2 页面（含 `min-h-11`、`flex-wrap`、`aria-current="page"`）；`unsupported-notice.tsx` 覆盖 4 个延后至 M2.5 的特性说明（后端 `bootstrap_navigation.py` 已在 21:17 被并发改动为开启 `knowledge` 菜单）。
  - `credentials-page.tsx` 包含 §6.2 凭据安全提示；`workbench-hub-page.tsx` 渲染 6 张工作台卡片与 `paused_revoked` 横幅。
  - `mcp-page.tsx`（`422` 保留全部表单输入、写只写脱敏 `auth_header` 与清空复选框、策略/审计标签页）、`skills-page.tsx`、`schedules-page.tsx`（`paused_revoked` 提示与恢复动作、`409 PREVIOUS_RUN_ACTIVE` 处理）及对应路由均已就位，查询键遵循 `synapseQueryKey`。
- **失败点 / 差异**：见 **Blocker 1**（`ChatPage` HITL `409` 不收敛）与第 4 节第 1、2、4 条。

### 5.6 硬边界与未触碰资产
- `apps/api/app/` 中 `agentscope` 导入数为 `0`；`apps/api/app/modules/agentscope/` 中 `app.modules.platform_events` 导入数为 `0`。
- `.gitea_id_ed25519`、`.gitea_id_ed25519.pub` 与 `apps/web/src/modules/agentscope/_legacy/`（25 个文件）均完整未改。

---

## 6. 待完成清单（修复后复验 + 真实环境待验收项）

### A. 需由开发者修复后触发独立复验的阻塞项
1. 修复 `ChatPage`（`chat-page.tsx` / `stream-reducer.ts`）：当 `/{session_id}/approvals/{approval_id}` 返回 `409`（或 `session-messages` 刷新后），同步更新或回退至服务器权威消息状态，使审批卡片脱离可点击的 `pending` 态。
2. 修复 `ToolPolicyService.submit_approval`（及 `routes/sessions.py`）：在释放 `db_session` 后、调用 `runtime.submit_tool_approval` 前，为关联凭据签发并推送新的短期 Gateway `syn_exec_v1.` 执行令牌，覆盖超 300s 审批及断点恢复场景。
3. 修复 `run_due_schedule_handler`（`schedule_service.py`）：移除 `close_session_between_calls=False`（或确保在退出 `WorkspaceUnitOfWork` 后显式关闭/释放连接再执行任何 HTTP 调用），并补充直接调用 `run_due_schedule_handler` 校验事务释放的自动化测试。
4. 清理或隔离 21:17 混入的 M2.5（`knowledge`）工作区改动，恢复 `bootstrap_navigation.py` L639 为 `False`（或与 M2 基线分离后再做干净复验）。

### B. 真实环境待验收项（当前环境缺失，必须保留 Pending 状态）
1. **PostgreSQL 17 实库集成**：执行 `agentscope_m2_governance` `upgrade`/`downgrade`、验证 `app_runtime` 角色下的 `ENABLE` + `FORCE ROW LEVEL SECURITY` 跨租户/跨工作空间隔离，并运行本次被 `-k` 排除的 5 项 PG 测试。
2. **真实 `agentscope==2.0.12` 数据面 (`apps/agent-service`)**：解除 `test_create_app_contract.py` 跳过状态，实测 `SYNAPSE_CONTEXT` 注入、`extensions/tool_guard.py` 中的 `on_check_permission` 与原生 HITL `POST /sessions/{id}/approvals/{id}` SSE 恢复全流程。
3. **真实 Model Gateway HTTP 端到端**：实测 `POST /internal/admin/execution-tokens` 与 `/v1/models`、`/v1/chat/completions` 在有效/过期/篡改/跨区 `syn_exec_v1.` 令牌及禁用 `ApiKey` 下的真实响应。
4. **Redis + 双实例 Worker**：实测多节点 `schedule-worker` 租约并发互斥、`outbox-worker` 成员/工作空间吊销级联与 `paused_revoked` 行为。
5. **真实浏览器 E2E 与移动端/可访问性验收**：覆盖桌面与 `390px` 移动端视口、聚焦管理、键盘操作及错误态交互闭环。

---

## 7. 主线程阻塞缺陷修复与复验附注（2026-12-15 补验）

> **流程声明**：按用户最新指令（“后续所有任务不需要去走 UX-开发-验收子智能体这个流程了”），本节由**主线程直接完成修复与全量离线回归**，完整保留第 1–6 节独立子智能体原始审计记录；本附注不冒充独立子智能体复验。

1. **Blocker 1 已修复（`ChatPage` HITL `409 Conflict` 卡片状态收敛）**：
   - `apps/web/src/modules/agentscope/chat/stream-reducer.ts`：新增终态 `'conflict'`（加入 `TERMINAL_APPROVAL_STATUSES`）与动作 `APPROVAL_SUBMIT_CONFLICT`，清空 `submittingDecision` 并固定错误/请求 ID 提示。
   - `apps/web/src/modules/agentscope/chat/chat-page.tsx`：在 `ToolApprovalCard` 展示 `状态已变更` 非待审态（移除允许/拒绝可点击按钮），并在 `handleSubmitApproval` 的 `409` 分支先派发 `APPROVAL_SUBMIT_CONFLICT`、再按需拉取权威会话消息同步至 `LOAD_HISTORY`。
   - `apps/web/src/modules/agentscope/__tests__/stream.test.ts`：新增 `APPROVAL_SUBMIT_CONFLICT` 单测断言，已随 `vitest`（`25 files / 127 tests`）通过。
2. **Blocker 2 已修复（HITL `submit_approval` 恢复执行前刷新短期 Gateway 令牌）**：
   - `apps/api/app/modules/agentscope/application/tool_policy_service.py` 与 `routes/sessions.py`：注入 `GatewayModelClientDep`，在首个 `WorkspaceUnitOfWork` 内读取会话绑定的 `credential_id`（`approved=True` 严格校验、`approved=False` 容错），调用 `db_session.close()` 释放数据库连接后、再调用 `push_short_lived_execution_token(...)` 向运行时刷新短期 `syn_exec_v1.` 令牌后才调用 `runtime.submit_tool_approval(...)`。
   - `apps/api/tests/modules/test_agentscope_m2.py`：补充验证 `POST /api/v1/ai/sessions/{session_id}/approvals/apr-100` 提交前推送了新 `syn_exec_v1.` 令牌且 `db_closed_on_upstream["submit_tool_approval"] is True`。
3. **Blocker 3 已修复（生产调度入口 `run_due_schedule_handler` 外部 HTTP 前关闭 DB 事务）**：
   - `apps/api/app/modules/agentscope/application/schedule_service.py`：将 `run_due_schedule_handler` 改为 `close_session_between_calls=True`，并在 `_execute_prepared_schedule` 写回完成后再次关闭会话，防止 `WorkspaceUnitOfWork.__exit__` 复位 `set_config` 开启的事务跨越外部 Gateway/AgentScope HTTP 请求挂起。
   - `apps/api/tests/modules/test_agentscope_m2_5.py`（`test_deployment_manifests_and_schedule_handler_session_release`）：通过真实调用 `run_due_schedule_handler` 验证上游 `send_message` 期间与调用结束后 `worker_session.in_transaction() is False`。
4. **Blocker 4 说明（工作区合并进 M2.5 基线）**：
   - 当前工作区已顺延合并 M2.5 权限知识库与部署加固交付（含开启第 9 个菜单 `knowledge` 及 `test_bootstrap.py` 对应断言更新），并同步更新 `test_agentscope_m2.py` Alembic 单 head 断言（校验唯一 head 且 `agentscope_m2_governance` 位于主链之上）。
5. **修复后全量离线复验结果（与 M2.5 一并执行，模拟/离线环境）**：
   - `apps/api` 与 `apps/agent-service` Ruff：`All checks passed!`（退出码 `0`）
   - 11 组离线 Pytest：`74 passed, 1 skipped, 5 deselected, 54 warnings in 33.85s`（`test_create_app_contract.py` 因离线环境未安装 `agentscope` 跳过；5 项实时 PG 测试经 `-k` 排除）
   - `node scripts/build-edition.mjs --edition items`：退出码 `0`
   - `apps/web` `build`（`2606 modules`）/ `lint`（`0 errors, 97 warnings`）/ `test`（`25 files, 127 tests`）：全部退出码 `0`；真实 PostgreSQL/Redis/Gateway/AgentScope/浏览器联调仍保留 Pending 状态（见第 6 节 B 与 [M2.5 验证报告](m2-5-knowledge-and-deployment.md)）。
