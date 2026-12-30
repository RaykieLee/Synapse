# AgentScope Bot 验收报告

## 1. 交付信息与范围

- 工作树：`C:\Users\PC\orca\workspaces\Synapse\agentscope-orca-bot`
- 独立分支：`Raykie/agentscope-orca-bot`
- 基线提交：`d0427ed94a4b29cbec593e3bae70f38ace1bd47a`
- 既有实现提交：`2b92aa8 feat(agentscope): add personal bot home runtime`、`f0a6410 docs: record Bot design and verification evidence`
- 本轮修复提交：`dc7ac946b96e4eae5a3d2ff04416fb5989f92f50`
- Orca 只读研究源码：`C:/Users/PC/AppData/Local/Temp/orca-source-study-2e4eedfde517437b87ffb65d59a6b2e1`
- Orca 版本：`1.4.214`，提交 `82309c225bc7ca46782c3883c07abf3bc47562ba`
- 设计与源码对照：`docs/agentscope-orca-bot-design.md`
- AgentScope 数据面版本：`2.0.13`

本轮覆盖：

- 同用户多个 Bot 绑定同一 Agent 时的 ReMe 隔离、写入/召回/删除/禁用一致性，以及普通 Agent 不受影响；
- 共享 Bot 每人独立 Home、记忆、任务和运行，成员撤销后停止派发，owner-only 配置与凭据不向成员透出；
- 同空间跨 Bot 任务交接、幂等、源/目标链接，以及交接到共享 Bot 时不落入 Bot 所有者域；
- IM 内 `AskUser` 原发送人、原线程、原会话续跑与重复投递去重；
- 事件触发、一次性等待、超时到期、重复事件折叠和来源回传；
- 失败重试、取消竞态、过期租约恢复、旧报告/迟到报告拒绝；
- 执行完成与业务验收分离；
- Home 首屏压缩、待我处理计数与入口、聊天直接交办任务、自然中文录屏和窄屏可操作性。

本轮未推送、未部署、未修改线上数据、未读取真实线上凭据，也未触碰原工作树。

## 2. 关键实现与审计证据

### 2.1 数据、迁移与隔离

- `apps/api/app/modules/agentscope/infrastructure/persistence/bot_models.py`：Bot、会话、消息、记忆、Item、事件、链接、run、question、schedule、channel、share、handoff、schedule event 模型；所有表均带租户/空间/所有者/Bot 作用域和对应复合唯一约束。
- `apps/api/app/modules/agentscope/migrations/versions/agentscope_bot_v1.py:7-8`：`agentscope_bot_v1`，父版本 `agentscope_cards_v1`，创建基础 11 张表、RLS 与复合外键。
- `apps/api/app/modules/agentscope/migrations/versions/agentscope_bot_v2.py:7-8,57-253`：`agentscope_bot_v2`，父版本 `agentscope_bot_v1`，新增 `runtime_bot_share`、`runtime_bot_handoff`、`runtime_bot_schedule_event`，对三表继续开启并强制 RLS 与 workspace isolation 策略。
- `apps/api/app/modules/agentscope/application/bot_service.py:1047-1112`：唯一 Home 的先查后插与唯一约束竞争回读。
- `apps/api/app/modules/agentscope/application/bot_service.py:5778-5927`：queued run 派发前重新校验 Bot、共享成员和空间成员状态，并恢复过期租约；撤销成员不会再被派发。

### 2.2 ReMe 与普通 Agent

- `apps/agent-service/extensions/agent_features.py:628-637`：Bot 的 ReMe vault 为 `tenant/workspace/actor/bots/bot_id`；普通 Agent 无 `bot_id` 时仍为 `tenant/workspace/actor`。
- `apps/agent-service/extensions/feature_routes.py:137-222`：列表/写入检查当前 Bot 记忆开关；禁用时列表返回 `available=false`，写入返回 409；删除仍允许做数据清理并执行路径校验；仅允许 `daily|digest/*.md`，拒绝穿越、绝对路径和嵌套目录。
- `apps/agent-service/security/signature.py:21-45,212-239`：签名上下文接受并绑定 `x-synapse-bot-id`、`x-synapse-bot-memory`，拒绝非法 UUID、非法开关值和无 Bot id 单独传开关。
- `apps/api/app/modules/agentscope/application/session_service.py:136-160,417,709,811,887`：会话调用每次读取当前 `RuntimeBot.memory_enabled`，覆盖旧配置快照；普通 Agent 没有 `bot_id` 时保持原 fallback。
- `apps/agent-service/main.py:259-267`：Bot 记忆禁用时移除 ReMe middleware，避免旧会话继续召回。

### 2.3 共享 Bot、交接与权限

- `bot_service.py:592-652,660-879`：列表和读取区分 owner/shared；成员必须有 active membership + active share；owner-only 更新、分享管理和渠道管理不被开放；共享视图的 `credential_id` 为 `null`。
- `apps/api/tests/modules/test_agentscope_bot.py:1761-1830` 验证 owner 与成员各有不同 Home、各自记忆和任务互不可见；成员撤销后读取为空。
- `bot_service.py:2208-2364`：`handoff_item()` 校验目标 Bot 为当前用户可访问且不是同 Bot，使用唯一幂等键，写源/目标事件与链接；共享目标仍写当前成员 `owner_user_id`。
- `apps/web/src/modules/agentscope/bot-page.tsx:75-151`：共享成员隐藏 `channels/settings` owner-only 页签，并用 `effectiveTab` 防止历史状态落入未授权 Tab。

### 2.4 人工答复、IM 线程与重复投递

- `bot_service.py:3104-3296`：`answer_question()` 条件抢占 open question，重复提交返回同一 `resume_run_id` 且不重复创建 answer run。
- `channel_delivery.py:326-389`：`_bot_reply()` 先按 message id 查已答复问题，再按当前 `chat_key + sender_id + thread_id` 查找开放问题；origins 不匹配返回已处理，不续跑。
- `channel_delivery.py:380-388`：开放问题检查只约束当前 `conversation_key`；同渠道不同线程/聊天可独立继续，不会因另一个线程的 AskUser 全局阻塞。
- `bot_service.py:3372-3447`：answered question 保存并匹配 `external.chat_key/sender_id/thread_id`，用于刷新、重复投递和错误 origin 判别。

### 2.5 执行、取消、租约与验收

- `bot_service.py:2596-3103`：retry 创建 attempt+1 和 `retry:<run_id>` 幂等键；cancel 原子置终态并关闭开放问题；report 校验 attempt、lease、终态和身份。
- `bot_service.py:4386-4505`：`_claim_run()` 使用条件更新写租约；只有当前租约持有者可报告。
- `bot_service.py:5874-5927`：`recover_expired_bot_runs()` 只将过期 running 恢复为 queued、清 lease、保留 attempt；旧 lease 报告随后被拒绝。
- `bot_service.py:2086-2199`：关闭和业务验收分开写入；run completed 不会改变 `acceptance_status`。

### 2.6 事件、一次性等待与来源

- `bot_service.py:3925-4170`：事件按 `source:type:key` 规范化，写 `RuntimeBotScheduleEvent` 唯一日志，创建 `event:<schedule_id>:<key>` 幂等 run，重复投递返回原 run id 且 `dispatched=0`。
- `bot_service.py:3475-3924`：创建/更新 `schedule/event/wait_once`，保存事件来源、类型、subject、deadline 和来源字段。
- `bot_service.py:5538-5660`：到期 worker 领取 `schedule` 的 `next_run_at` 和 `wait_once` 的 `deadline_at`；通过租约条件更新防并发重复。
- `bot_service.py:5778-5871`：后台 queued run 兜底派发，恢复漏启动 run 并再次校验用户、Bot 和共享权限。

### 2.7 前端首屏与自然中文

- `apps/web/src/modules/agentscope/bot/bot-home-panel.tsx:554-636`：首屏保留“当前会话”、待我处理计数、任务面板入口和简短动作区；待我处理 Badge 带 `aria-label="待我处理 N 项"`。
- `bot-home-panel.tsx:792-850`：发送区含自然中文输入、发送按钮和“交办为任务”复选框；用户输入不要求 `BOT_ASK` 等关键字。
- `bot-home-panel.tsx:280-375`：聊天勾选交办时并行创建任务与消息 run，任务标题/完成标准作为可选输入，不再显示内部字段名。
- `bot-page.tsx:197-273`：页面头部和选择器保持单导航结构；E2E 断言 1360×900 首屏 composer、发送按钮、任务面板入口可见且无工程说明。
- `bot-tasks-panel.tsx:1049-1120`：跨 Bot 交接 UI 保留目标、备注和幂等提交。
- `bot-schedules-panel.tsx`：支持周期、事件、一次性等待（含超时）及来源选择，文案使用用户语言。

## 3. 自动化测试结果

### 3.1 API 回归

命令：

```powershell
node apps/web/tests/verification/bot-local-service.mjs api-test
```

结果：

```text
.................                                                        [100%]
17 passed, 4 warnings in 12.33s
```

逐项证据：

| 验收点 | 测试 | 关键断言 |
| --- | --- | --- |
| 迁移单头、模型、RLS、约束 | `test_bot_migration_single_head_models_and_rls_scope` | `agentscope_bot_v2` 单 head；基础与新增表、RLS、Home/幂等/handoff/share/event 唯一约束存在 |
| 同人并发只建一个 Home | `test_concurrent_home_ensure_creates_exactly_one_home` | 多线程 barrier 并发，全部返回同一 Home id，数据库仅 1 行 |
| 私有记忆跨会话且不跨人/空间 | `test_private_memory_cross_conversation_not_cross_owner_or_workspace` | Home/侧会话 prompt 都含事实；他人和其他空间不可读且 prompt 不含 |
| 刷新后重复答复只续跑一次 | `test_duplicate_answer_after_refresh_resumes_once_and_recovers` | 并发答复只有 1 个 `dispatched=true`，同一 `resume_run_id`，仅 1 个 answer run |
| 重试旧报告、取消后迟到报告不覆盖 | `test_retry_rejects_old_reports_and_cancel_rejects_late_reports` | 旧 attempt/lease 被拒；取消后迟到报告被拒，终态不被改写 |
| 定时 due、来源和重复派发 | `test_schedule_due_execution_source_and_no_duplicate_dispatch` | 仅 1 个 run；`trigger_kind/source_kind=schedule`、`source_id`、幂等键；再次 tick 无新 run |
| 暂停拒绝新工作，恢复后继续 | `test_paused_bot_rejects_new_work_and_workers_skip_until_resumed` | 暂停时消息/答复/重试/定时拒绝，worker 跳过；恢复后成功 |
| 跨空间、跨所有者问答拒绝 | `test_cross_workspace_and_cross_owner_question_access_rejected` | 他人及跨空间读取/答复均不可见或拒绝 |
| 并发定时 worker 只派发一次 | `test_concurrent_due_schedule_workers_dispatch_once` | 双线程 barrier 仅合并出 1 个 schedule run |
| 渠道绑定、claim、来源 | `test_channel_binding_claim_and_source_association` | 他人不能绑定；重复消息幂等；source/channel/session 关联正确 |
| 共享 Bot 每用户独立 Home/记忆/历史，撤销后不可用 | `test_shared_bot_isolated_home_memory_and_revoked_membership` | owner/member Home id 不同；记忆/任务互不可见；成员读取无 owner 历史；撤销后访问失败 |
| 同用户多 Bot 绑定同 Agent 的 ReMe 隔离、禁用/删除/补偿 | `test_bot_memory_cards_follow_bot_scope_and_disabled_recall` | 两 Bot 写入不同 `bot_id`/card id；各 prompt 只含自己的事实；禁用后不召回；删除后 ReMe 卡片被清理 |
| IM AskUser 原发送人/原线程续跑与去重 | `test_channel_ask_user_only_resumes_original_sender_thread_once` | 其他发送人同线程被拒；同发送人其他线程/其他聊天正常继续；原线程答复只创建 1 个 resume run；重复和错误 origin 不新增 run |
| 事件、wait-once、超时和重复投递 | `test_schedule_event_wait_once_timeout_source_and_duplicate_delivery` | 事件 key 只触发一次；重复事件 `dispatched=0`；subject 不匹配不触发；wait-once 首个事件消费；超时计划产生超时 run；来源字段完整 |
| 并发事件投递只派发一次 | `test_concurrent_schedule_event_delivery_dispatches_once` | 双线程 barrier 仅 1 个事件 run |
| 同空间跨 Bot 交接幂等和链接 | `test_handoff_between_bots_is_idempotent_and_records_links` | 重复 key 返回同一 handoff/目标 item；同 Bot 拒绝；源/目标事件与链接齐全；目标保持 `planned/pending` |
| 交接到共享 Bot 留在成员域 | `test_handoff_into_shared_bot_stays_in_member_domain` | 目标 Item `owner_user_id=member`；Bot owner 列表为空；源 Bot 不能被 owner 读取；验收仍 pending |

### 3.2 真实 PostgreSQL 竞争测试

命令（使用隔离临时 PostgreSQL，端口 `15470`）：

```powershell
$env:SYNAPSE_TEST_POSTGRES_URL='postgresql+psycopg://postgres@127.0.0.1:15470/postgres'
node apps/web/tests/verification/bot-local-service.mjs api-test tests/modules/test_agentscope_bot_pg.py
```

结果：

```text
....                                                                     [100%]
4 passed, 4 warnings in 2.72s
```

断言摘要：

- `test_pg_concurrent_home_and_answer_resume_once`（`apps/api/tests/modules/test_agentscope_bot_pg.py:298`）：4 线程 barrier 并发 Home 只留 1 行且 id 相同；2 线程并发答复结果严格为 `[False, True]`、同一 `resume_run_id`、仅 1 个 answer run。
- `test_pg_schedule_event_timeout_and_due_worker_races`（`:393`）：2 线程投递同事件只产生 1 个事件 run；重复投递不再 dispatch；wait-once 的 deadline 到期只触发 1 次；与到期 worker 竞态不会重复。
- `test_pg_lease_recovery_stale_reports_and_cancel_race`（`:592`）：过期 lease 被恢复为 queued；旧 lease 报告得到 `BOT_RUN_NOT_CLAIMED`/`STALE_LEASE`；新 lease 报告成功；取消与迟到报告竞态不会覆盖 canceled。
- `test_pg_shared_membership_revocation_blocks_dispatch`（`:883`）：成员被移除后列表为空，queued 共享 run 保持 queued，worker 不派发。

### 3.3 AgentScope / ReMe 契约测试

命令（AgentScope 2.0.13 数据面环境；使用 agent-service 的 Python 与 API pytest 运行器）：

```powershell
$agent='C:\Users\PC\orca\workspaces\Synapse\agentscope-orca-bot\apps\agent-service'
$apiSite='C:\Users\PC\orca\workspaces\Synapse\agentscope-orca-bot\apps\api\.venv\Lib\site-packages'
$env:PYTHONPATH="$agent;$apiSite"
& "$agent\.venv\Scripts\python.exe" -m pytest -q -p no:cacheprovider -c NUL `
  tests/contracts/test_agent_features_p3_contract.py `
  tests/contracts/test_signature_contract.py
```

结果：

```text
.................                                                        [100%]
17 passed in 2.71s
```

关键断言：

- `test_reme_vault_isolates_two_bots_for_the_same_owner`（`:172`）：同 tenant/workspace/actor 下两个 Bot 的 vault 与 `scope_key` 不同；彼此写入不可见；删除 A 不影响 B；普通 Agent vault 为空；`../` 删除被拒绝。
- `test_reme_memory_write_delete_disable_and_path_guard`（`:213`）：Bot B 禁用它自己的列表返回 `available=false/disabled`；写入返回 409；删除仍可清理且不影响 A；`../`、绝对路径、嵌套路径、非 `daily|digest` 路径和 `.txt` 被拒。
- `test_signature_binds_bot_memory_scope`（`test_signature_contract.py:109`）：Bot id/开关参与签名校验，缺失或篡改拒绝；无 Bot id 传开关被拒。

### 3.4 静态检查与前端构建

结果：

- API 与 AgentScope 相关 Python 文件 `ruff check`：`All checks passed!`
- 前端定向 ESLint：`bot-page.tsx`、`bot/` 面板、`api/bots.ts` 无输出（通过）。
- `pnpm.cmd --dir apps/web build`：`tsc -b && vite build` 通过；`2991 modules transformed`；仅有仓库既有的大 chunk 提示，无构建错误。
- `git diff --check`：无空白错误（Windows CRLF 转换提示不影响内容）。
- 未声称全仓库 lint 全绿；验证范围是本任务改动文件和页面。

## 4. 隔离浏览器 E2E 与录屏

### 4.1 环境

入口：

```powershell
node apps/web/tests/verification/bot-e2e-run.mjs
```

隔离服务：

- PostgreSQL：`127.0.0.1:15470`
- Redis：`127.0.0.1:16497`
- API：`127.0.0.1:19240`
- Gateway：`127.0.0.1:19241`
- AgentScope：`127.0.0.1:19242`
- 假 OpenAI-compatible 上游：`127.0.0.1:19243`
- Vite/Web：`127.0.0.1:15296`

脚本每次在临时目录生成随机数据库口令、登录口令、Gateway secret 和 Agent token；不读取真实 `.env`。结束时关闭子进程、临时 PostgreSQL 与 Redis。

### 4.2 实跑断言

最终 E2E 输出：

```text
PASS opened isolated Bot Home route
PASS first screen keeps composer, send, needs-you count and task entry visible without engineering copy
PASS created six-state item with done_means and timeline sheet
PASS assigned a task directly from Home chat
PASS real AgentScope AskUser parked run and surfaced question
PASS answered question and resumed real AgentScope run
PASS reload restored state and duplicate answer resumed only once
PASS kept execution completion separate from business acceptance
PASS runs timeline exposes trigger, source and report
PASS paused bot rejects Home message with visible error
PASS resumed bot executes new Home message again
PASS scheduled wake-up returned source association
PASS narrow viewport keeps composer, send and task entry operable
PASS no browser page errors
```

与用户验收点的对应：

- **创建到执行**：经 UI 创建 Bot、唯一 Home、任务和聊天消息；真实 AgentScope 服务经假模型完成两次执行，执行记录含来源与报告。
- **等待决策**：自然语言“请帮我确认一下这次使用哪个部署环境”触发 `AskUser`；run 进入 waiting，Item 进入 `needs_you`，Home 出现等待卡。
- **答复续跑**：在页面选择 staging 提交后，外部结果回写原工具调用并继续执行；E2E 断言 `Bot resumed after answer: staging`。
- **刷新回读**：刷新后 Home/任务/运行恢复；再次提交同一答复只返回原 run，不产生第二个续跑；fake 上游 `/evidence` 同时含 `ask` 与 `resume`。
- **聊天直接交办**：聊天勾选“交办为任务”并行创建 Item 与消息 run，断言 `assignedRun.item_id === assignedItem.id`、`source_kind=home`、`source_id=home.id`。
- **首屏与自然中文**：1360×900 首屏断言 composer、发送按钮、任务面板入口在视口内，`待我处理 0 项` 可访问，页面不含“真实 AgentScope”“六态任务”；E2E 用户消息与定时提示不含 `BOT_ASK`/`BOT_SCHEDULE`。
- **业务验收分离**：关闭任务后 `acceptance_status` 仍为 pending；单独扫描验收 API 后才通过，详情显示“请根据完成标准确认业务结果。”
- **异常路径**：暂停 Bot 后 Home 发送返回 409 并显示可见错误；恢复后可发送；E2E 过程中页面 `pageerror=[]`。
- **窄屏**：第二个 390×844 context 验证无横向溢出、composer/发送/任务面板可滚动到达并能实际填入发送；`11-narrow-home.png` 保存诊断截图。
- **事件/定时**：UI 创建计划并断言触发方式（周期/事件/一次性等待和超时）；立即运行与后台来源回传；后端另以专用测试覆盖 event/wait-once 超时与并发去重。

### 4.3 录屏与回放指标

- 文件：`docs/verification/artifacts/bot/bot-agentscope-workflow.webm`（`docs/verification/artifacts/` 被仓库 `.gitignore:42` 忽略）
- 字节数：`4,881,433`
- SHA-256：`645de6c4b83f3319ad0824d321d8a5aa5658bbfb66502c6bb597226851037c69`
- 回放：`ended=true`，`duration=53.6s`，`1360x900`，`frames=1340`，`droppedFrames=20`
- 回放校验使用真实 Chromium/Edge `<video>` 解码到 ended，不是只检查文件存在。

### 4.4 主流程截图与脱敏日志

截图（同时保存在以下两个目录）：

- `C:\Users\PC\AppData\Local\Temp\bot131-reviewb\screenshots\`
- `docs\verification\artifacts\bot\screenshots\`

文件：

1. `01-home-first-screen.png`
2. `02-task-created.png`
3. `03-chat-assigned-task.png`
4. `04-waiting-decision.png`
5. `05-resumed-home.png`
6. `06-reload-home.png`
7. `07-business-acceptance.png`
8. `08-runs-source.png`
9. `09-paused-error.png`
10. `10-schedule-source.png`
11. `11-narrow-home.png`

脱敏测试日志：

- `C:\Users\PC\AppData\Local\Temp\bot131-reviewb\e2e-test-log.txt`
- 内容为 Playwright 的 PASS 行与录屏指标；脚本对临时凭据、Bearer token、`access_token`、`api_key`、`raw_key`、`password`、`secret` 做脱敏。
- 本次复核：将日志与临时目录生成的 5 个 fixture secret 文件逐项比对，未发现明文泄漏；日志中 `BOT_ASK|BOT_SCHEDULE` 关键字出现次数为 0。

## 5. 验收用例与证据对应

| 用户要求 | 实现/测试证据 | 结果 |
| --- | --- | --- |
| 同人并发打开只建一个 Home | API `test_concurrent_home_ensure_creates_exactly_one_home`；PG `test_pg_concurrent_home_and_answer_resume_once` | 通过 |
| 同用户不同 Bot 绑定同 Agent ReMe 隔离 | API `test_bot_memory_cards_follow_bot_scope_and_disabled_recall`；contract `test_reme_vault_isolates_two_bots_for_the_same_owner`、`test_reme_memory_write_delete_disable_and_path_guard` | 通过 |
| 写入、召回、删除、禁用一致且不影响普通 Agent | 同上；`memory_vault()` 无 bot 分支、`_current_bot_memory_enabled()`、`main.py` 禁用分支 | 通过 |
| 私有记忆跨会话可用但不跨人 | `test_private_memory_cross_conversation_not_cross_owner_or_workspace`；共享 Bot `test_shared_bot_isolated_home_memory_and_revoked_membership` | 通过 |
| 共享 Bot 每用户独立 Home、记忆、历史 | `test_shared_bot_isolated_home_memory_and_revoked_membership`；PG 成员撤销测试 | 通过 |
| 同空间跨 Bot 交接 | `test_handoff_between_bots_is_idempotent_and_records_links`；`test_handoff_into_shared_bot_stays_in_member_domain` | 通过 |
| IM AskUser 原发送人原线程续跑 | `test_channel_ask_user_only_resumes_original_sender_thread_once`；渠道 `_bot_reply()` 与 `has_open_channel_question(chat_key=...)` | 通过 |
| 刷新后重复答复只续跑一次 | API 并发/幂等答复测试 + PG 竞争测试 + E2E 重复 POST | 通过 |
| 事件触发、wait-once、超时与重复投递 | `test_schedule_event_wait_once_timeout_source_and_duplicate_delivery`；`test_concurrent_schedule_event_delivery_dispatches_once`；PG schedule 竞态测试 | 通过 |
| 定时触发与来源回传 | `test_schedule_due_execution_source_and_no_duplicate_dispatch`；E2E 立即运行、计划历史与来源显示 | 通过 |
| 失败重试、取消竞态、过期租约和迟到报告 | `test_retry_rejects_old_reports_and_cancel_rejects_late_reports`；PG `test_pg_lease_recovery_stale_reports_and_cancel_race` | 通过 |
| 执行完成与业务验收分开 | `test_duplicate_answer_after_refresh_resumes_once_and_recovers` 的 close/acceptance 断言 + E2E 业务验收页 | 通过 |
| 防越权跨空间访问 | `test_cross_workspace_and_cross_owner_question_access_rejected`；RLS/服务层 owner 过滤 | 通过 |
| 浏览器主流程录屏、首屏、窄屏 | E2E 14 项 PASS、WebM 回放指标、11 张截图 | 通过 |

## 6. 真实与模拟边界

真实：

- PostgreSQL 17.5、Redis、FastAPI、独立 Gateway、AgentScope 2.0.13 服务与 SDK。
- SQL 迁移在真实 PostgreSQL 上执行；API/PG 测试使用真实事务、锁竞争、条件更新和约束。
- Vite + Playwright/Chromium 对真实前端、真实 HTTP API、真实 AgentScope session 与工具交互进行操作；录屏经浏览器解码校验。

模拟：

- `apps/agent-service/tests/fixtures/bot_upstream.py` 是本地 OpenAI-compatible 假模型，按自然语言触发 `AskUser` 并返回固定续跑文本。它验证控制流、会话恢复、工具结果回传和持久化，不代表真实模型质量、成本、限流或真实副作用。
- 外部 IM 平台与真实 webhook 未使用真实账号或线上凭据；渠道验收属于本地服务/契约与模拟消息级验证。

## 7. 缺口与尚未验收项

1. 真实 Slack/飞书/Discord 账号、签名、事件回调、平台卡片渲染和网络重试尚未验收；当前覆盖的是绑定、原发送人/原线程、幂等和来源逻辑。
2. 真实模型供应商（真实 token/计费/限流/长上下文）尚未验收；模型输出只验证协议与后台执行控制流。
3. 未实现 Orca 的邮箱邀请/待接受共享、云端设备配对、手机推送、多设备同步和云端分享凭据。
4. 未实现 Orca 的桌面多窗口、snooze、GitHub PR/Issue 实时状态、完整 worker dispatch 树和跨 Bot 聚合视图。
5. Synapse 当前不会自动将模型对话总结回写到事实记忆表或 ReMe；避免不可审计或提示注入式写入。
6. 调度 worker 为顺序扫描与租约抢占，未做分片并发；高吞吐场景需后续扩展，但不改变幂等和来源契约。
7. 本轮按单 worker 任务约束，未启动独立 UX/验收子智能体；因此记录的是代码审查、定向 lint/build、后端竞争测试和隔离 E2E 证据，不宣称完成了独立 UX 评审或全仓库全量测试。

## 独立复验（2026-12-30）

本次用 Node 22.23.3 和空白隔离数据库重跑。创建提示移至顶部，窄屏选择器独占操作行中的剩余宽度，七个标签分两行。旧检查在滚动后只校验发送按钮横向范围，漏掉了首屏遮挡。新检查在桌面和窄屏输入内容后、显式滚动前，用 elementFromPoint 校验按钮中心可命中，同时校验上下边界。空输入下按钮禁用，初版检测误报，已修正测试前置条件。

API 17 项、PostgreSQL 竞争 4 项、浏览器 14 个检查点通过。TypeScript 构建检查通过。上文录屏数据与截图目录已更新为本轮结果。模型上游为本机模拟服务，外部 IM 未接入。全系统验收仍暂停。
