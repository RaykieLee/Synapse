# AgentScope Bot 验收报告

## 1. 交付信息与范围

- 工作树：`C:\Users\PC\orca\workspaces\Synapse\agentscope-orca-bot`
- 分支：`Raykie/agentscope-orca-bot`
- 基线提交：`d0427ed94a4b29cbec593e3bae70f38ace1bd47a`
- 实现提交：`2b92aa80db4538547229e8b3c148f72f8a9b288d`
- Orca 只读研究源码：`C:/Users/PC/AppData/Local/Temp/orca-source-study-2e4eedfde517437b87ffb65d59a6b2e1`
- Orca 版本：`1.4.214`，提交 `82309c225bc7ca46782c3883c07abf3bc47562ba`
- 设计与源码对照：`docs/agentscope-orca-bot-design.md`

本次交付覆盖：

- Bot 创建、身份/简介、Agent/凭据/模型绑定与暂停/恢复。
- 唯一 Home、侧会话、消息历史与刷新回读。
- 跨会话私有记忆（同人共享、不跨人、不跨空间）。
- 六态 Item、来源链接、时间线、完成标准、评论、关闭与独立业务验收。
- 真实 AgentScope 后台执行、`AskUser` 等待人工、答复后外部结果回写并续跑。
- 执行记录、来源/触发器、失败重试、取消和迟到报告拒绝。
- 定时唤醒、到期租约、立即运行、来源回传和并发防重。
- 渠道绑定、所有者校验、消息幂等和 Bot 渠道来源。
- 单一 Bot 页签式 UI（无第二套主导航）和移动端可用的基础布局。

未做：推送、部署、修改线上数据、读取或复制真实 `.env`/密钥、修改其它工作树。

## 2. 关键实现证据

### 2.1 数据、隔离与迁移

- `apps/api/app/modules/agentscope/infrastructure/persistence/bot_models.py:42-652`：11 张 Bot 相关表，含空间/所有者作用域、唯一 Home、run 幂等、问题与 run 一对一、计划租约和渠道绑定。
- `apps/api/app/modules/agentscope/migrations/versions/agentscope_bot_v1.py`：单头迁移 `agentscope_bot_v1`，父版本 `agentscope_cards_v1`；所有表启用 `ENABLE/FORCE ROW LEVEL SECURITY` 与 `workspace_isolation` 策略，并包含复合外键所需的 scope 唯一约束。
- 真实 PostgreSQL 迁移在 E2E 启动时执行成功：AgentScope、Gateway、Items、Agentscope 模块迁移全部完成，初始数据创建成功。
- 服务层所有 Bot 数据访问均带 `tenant_id/workspace_id/bot_id/owner_user_id`；不会用浏览器传入所有者。

### 2.2 后端 API 与服务

- 路由前綴 `/api/v1/ai/bots`，并统一要求 `agentscope` 模块访问；写操作额外做 `agent:execute` 权限检查：
  - 配置：`GET/POST /ai/bots`、`PATCH /ai/bots/{id}`。
  - 会话：`POST .../home`、`GET/POST .../conversations`、`GET/POST .../messages`。
  - 记忆：`GET/POST/DELETE .../memory`。
  - 任务：`GET/POST/PATCH .../items`、`POST .../comments|close|acceptance`。
  - 问答：`GET .../questions`、`POST .../questions/{id}/answer`。
  - 执行：`GET .../runs`、`POST .../runs/{id}/retry|cancel|report`。
  - 定时：`GET/POST/PATCH/DELETE .../schedules`、`POST .../schedules/{id}/run`。
  - 渠道：`GET/POST/DELETE .../channels`。
- `bot_service.py:531-683`：创建/更新 Bot 校验 Agent 绑定、凭据可见性与模型绑定，并拒绝同所有者同名 Bot。
- `bot_service.py:686-750`：唯一 Home 的并发安全创建与冲突回读。
- `bot_service.py:920-1146`：消息执行创建、活动 run 互斥、来源归一化和幂等键。
- `bot_service.py:1147-1240`：私有记忆 CRUD；`2942-2971` 把身份、来源化记忆和人工答复注入提示词，并声明记忆不是指令。
- `bot_service.py:1319-1677`：六态任务、事件时间线、关闭和独立验收。
- `bot_service.py:1817-2136`：重试、取消、租约校验与迟到/旧报告拒绝。
- `bot_service.py:2216-2465`：答复规范化、条件抢占、创建唯一 answer run 与父问题关联。
- `bot_service.py:2650-2757,4051-4237`：定时 run 幂等键、到期租约抢占、并发 worker 去重与来源字段。
- `bot_service.py:3102-3565`：复用既有 AgentScope `SessionService` / `ChatInteractionsService`；初始化会话绑定、发送提示、写回外部答复、接收 `AskUser` 并等待或完成。
- `channel_delivery.py:122-169,256-291,323-399`：Bot 渠道绑定作用域、凭据兑换前二次校验、消息幂等、Bot run 来源和等待人工提示。

### 2.3 前端

- `apps/web/src/routes/_authenticated/w/$workspaceId/bot.tsx` 与 `routeTree.gen.ts`：新增单一 Bot 工作空间路由；主菜单只增加一个入口，不复制侧导航。
- `apps/web/src/modules/agentscope/bot-page.tsx:81-385`：Home、任务、执行记录、记忆、定时唤醒、渠道、配置七个页签和全局运行/暂停状态。
- `apps/web/src/modules/agentscope/bot/bot-home-panel.tsx:431-604`：唯一 Home、侧会话列表、等待人工区、消息区和关联任务选择。
- `apps/web/src/modules/agentscope/bot/bot-tasks-panel.tsx`：状态筛选、任务详情、`done_means`、时间线和验收操作。
- `apps/web/src/modules/agentscope/bot/bot-runs-panel.tsx`：来源/触发器、报告、失败重试和取消。
- `apps/web/src/modules/agentscope/bot/bot-schedules-panel.tsx`：计划创建/编辑、立即运行与来源执行历史。
- `apps/web/src/modules/agentscope/bot/question-answer-card.tsx:73-212`：单选/多选/其他答案提交、错误和 pending 状态。
- 暂停相关文案明确说明：暂停拒绝新 Home 消息、答复续跑、失败重试、定时唤醒和渠道执行；已排队不启动，恢复后继续。

## 3. 自动化测试结果

### 3.1 后端单元与竞争条件测试

命令（使用临时 `synapse-bot-e2e` PostgreSQL 端口 15470 与随机凭据）：

```powershell
node apps/web/tests/verification/bot-local-service.mjs api-test
```

结果：

```text
..........                                                               [100%]
10 passed, 4 warnings in 5.37s
```

覆盖项与对应证据：

| 验收点 | 测试 | 关键断言 |
| --- | --- | --- |
| 迁移单头、模型、RLS、复合 scope 约束 | `test_bot_migration_single_head_models_and_rls_scope` (`test_agentscope_bot.py:517`) | 单 head，11 表、RLS、Home/幂等/scope 唯一约束存在 |
| 同人并发打开只建一个 Home | `test_concurrent_home_ensure_creates_exactly_one_home` (`:576`) | 4 线程 barrier 并发，返回同一 Home ID 且数据库只有 1 行 |
| 私有记忆跨会话可用但不跨人/空间 | `test_private_memory_cross_conversation_not_cross_owner_or_workspace` (`:604`) | Home 与侧会话 prompt 都含事实；他人/其它空间不含且不可读 Bot |
| 刷新后重复答复只续跑一次 | `test_duplicate_answer_after_refresh_resumes_once_and_recovers` (`:706`) | 2 线程只 1 个 `dispatched=true`，同一 `resume_run_id`，仅 1 个 answer run；实际续跑 1 次外部结果 |
| 重试旧报告、取消后迟到报告不覆盖 | `test_retry_rejects_old_reports_and_cancel_rejects_late_reports` (`:838`) | 旧 attempt/旧 lease 报告拒绝；canceled 后迟到报告拒绝 |
| 定时 due、来源和重复派发 | `test_schedule_due_execution_source_and_no_duplicate_dispatch` (`:982`) | 只 1 个 run；`trigger_kind/source_kind='schedule'`、来源 plan id、幂等键；再次 tick 空 |
| 暂停拒绝新工作，恢复后继续 | `test_paused_bot_rejects_new_work_and_workers_skip_until_resumed` (`:1056`) | 暂停时消息/答复/重试等拒绝，恢复后可执行 |
| 跨工作空间、跨所有者问答拒绝 | `test_cross_workspace_and_cross_owner_question_access_rejected` (`:1332`) | 他人和跨空间读取/答复均不可见/拒绝 |
| 并发定时 worker 只派发一次 | `test_concurrent_due_schedule_workers_dispatch_once` (`:1487`) | 2 线程 barrier 只合并出 1 个 schedule run |
| 渠道 Binding/claim/来源 | `test_channel_binding_claim_and_source_association` (`:1547`) | 他人不能绑定；重复消息幂等；来源和 session 关联 |

### 3.2 菜单引导

```powershell
node apps/web/tests/verification/bot-local-service.mjs api-test tests/platform/test_bootstrap.py -k seed_menus
```

结果：

```text
1 passed, 2 deselected, 4 warnings in 0.23s
```

### 3.3 后端静态检查

```powershell
apps/api/.venv/Scripts/python.exe -m ruff check `
  apps/api/app/modules/agentscope/application/bot_service.py `
  apps/api/app/modules/agentscope/infrastructure/persistence/bot_models.py `
  apps/api/app/modules/agentscope/migrations/versions/agentscope_bot_v1.py `
  apps/api/tests/modules/test_agentscope_bot.py
```

结果：`All checks passed!`

### 3.4 前端类型、Lint 与构建

```powershell
cd apps/web
pnpm.cmd exec tsc -b
pnpm.cmd exec eslint src/modules/agentscope/bot src/modules/agentscope/bot-page.tsx src/modules/agentscope/api/bots.ts src/routes/_authenticated/w/$workspaceId/bot.tsx
pnpm.cmd run build
```

结果：

- `tsc -b`：通过，无输出。
- ESLint：0 error；仅路由文件 `react-refresh/only-export-components` 1 个 warning（该文件同时导出路由配置与组件，与仓库既有路由生成形态一致）。
- `pnpm run build`：通过；2991 modules transformed，生成 `dist/`。
- 未声称全仓库 lint 全绿；本报告只对本任务改动范围负责。

## 4. 隔离浏览器 E2E 与录屏

### 4.1 环境与命令

入口：`apps/web/tests/verification/bot-e2e-run.mjs`

```powershell
node apps/web/tests/verification/bot-e2e-run.mjs
```

隔离环境：

- PostgreSQL：`127.0.0.1:15470`，数据在 `C:\Users\PC\AppData\Local\Temp\synapse-bot-e2e\pg-data`
- Redis：`127.0.0.1:16497`
- API：`127.0.0.1:19240`
- Gateway：`127.0.0.1:19241`
- AgentScope：`127.0.0.1:19242`
- fake OpenAI-compatible upstream：`127.0.0.1:19243`
- Web：`127.0.0.1:15296`

脚本每次在临时目录生成随机数据库口令、登录口令、Gateway secret、Agent token；不读取真实 `.env`。E2E 结束会停止子进程、PostgreSQL 与 Redis。

### 4.2 主流程断言

Playwright 实跑日志逐项通过：

```text
PASS opened isolated Bot Home route
PASS created bot with identity, agent binding and a single Home
PASS created six-state item with done_means and timeline sheet
PASS real AgentScope AskUser parked run and surfaced question
PASS answered question and resumed real AgentScope run
PASS reload restored state and duplicate answer resumed only once
PASS kept execution completion separate from business acceptance
PASS runs timeline exposes trigger, source and report
PASS paused bot rejects Home message with visible error
PASS resumed bot executes new Home message again
PASS scheduled wake-up returned source association
PASS no browser page errors
```

流程说明：

1. 浏览器打开 Bot 页，经 UI 创建 Bot，选择工作空间内 Agent；并发 Home 初始化只出现一张 Home 卡。
2. 创建带 `done_means` 的任务，打开时间线 sheet。
3. Home 发送 `BOT_ASK` 并关联任务；真实 AgentScope 调 fake 模型的 `AskUser` 工具，run 进入 `waiting`、任务进入 `needs_you`、Home 出现等待卡片。
4. 选择 staging 并提交；后端写回 tool result，run 继续并完成，页面显示 `Bot resumed after answer: staging`。
5. 刷新页面状态恢复；通过接口再次提交相同答复，只返回原 run 且不产生第二次续跑。
6. 任务标记完成时 `acceptance_status` 仍为 `pending`；再单独执行业务验收后显示通过，时间线含 `acceptance_recorded`。
7. 执行记录显示“答复续跑”、来源“主会话”、来源标签和报告。
8. 配置中暂停 Bot 后，Home 发消息得到 409 并显示暂停原因；恢复后可再次执行。
9. 创建定时唤醒并立即运行，计划历史、run 详情和执行记录均显示 `schedule` 来源。
10. fake 上游 `/evidence` 同时含 `ask` 与 `resume`；浏览器 `pageerror` 为空。

### 4.3 录屏与可播放校验

- 文件：`docs/verification/artifacts/bot/bot-agentscope-workflow.webm`
- 大小：`5,015,363` bytes
- SHA-256：`d9279a3886083cffe8fffdddc3735b6f57d7cee6cb3970e41ade34b56031ca2e`
- Chromium 回放校验：`ended=true`、`duration=50.28s`、`1360x900`、`frames=1257`、`droppedFrames=18`
- 录屏被仓库既有 `.gitignore:42` 的 `artifacts/` 规则忽略，因此不进入 Git；本报告记录可复现路径、大小和哈希。

说明：Playwright 录屏由 1360×900 viewport 产生；回放使用本机 Edge/Chromium 的 `<video>` 实际解码到 ended，不是只检查文件存在。

## 5. 验收用例与证据对应

| 用户验收要求 | 浏览器/后端证据 | 结果 |
| --- | --- | --- |
| 创建到执行 | E2E Bot 创建、任务创建、Home 发 `BOT_ASK`、真实 AgentScope run completed | 通过 |
| 等待决策 | E2E 等待卡片、run `waiting`、Item `needs_you`、open question | 通过 |
| 答复续跑 | E2E 选择 staging 后显示续跑报告；fake 上游证据含 `resume` | 通过 |
| 刷新回读 | E2E reload 后 Home/任务/执行记录恢复；再次答复不重复续跑 | 通过 |
| 异常路径 | 暂停后 409 可见错误；恢复成功；后端覆盖重试/取消/迟到报告/跨空间越权 | 通过 |
| 同人并发只建一个 Home | `test_concurrent_home_ensure_creates_exactly_one_home` | 通过 |
| 私有记忆跨会话可用不跨人 | `test_private_memory_cross_conversation_not_cross_owner_or_workspace` | 通过 |
| 刷新后重复答复只续跑一次 | 后端并发测试 + E2E 对相同 question 再次 POST | 通过 |
| 重试旧报告不覆盖 | `test_retry_rejects_old_reports_and_cancel_rejects_late_reports` | 通过 |
| 取消后迟到报告不覆盖 | 同上 | 通过 |
| 定时触发与来源回传 | 后端 due/并发测试 + E2E 立即运行与来源显示 | 通过 |
| 浏览器主流程录屏 | `bot-agentscope-workflow.webm` 与回放指标 | 通过 |

## 6. 真实与模拟边界

真实：

- PostgreSQL、Redis、FastAPI、Gateway、AgentScope 2.0.13 数据面与 SDK。
- 前端页面、浏览器操作、HTTP API、数据库事务、RLS/约束和 AgentScope session/tool 交互。
- 迁移在真实 PostgreSQL 上执行，不使用 SQLite 代替迁移验证。

模拟：

- 模型上游由 `apps/agent-service/tests/fixtures/bot_upstream.py` 提供，返回固定的 `AskUser` 和续跑文本。它验证的是 AgentScope 控制流、工具调用、外部结果提交、会话恢复、持久化和 UI，不代表真实模型质量或真实工具副作用。
- 未用真实模型供应商 key 验证 token 计费/限流；未用真实 Slack/飞书/Discord 账号验证 webhook、签名、卡片和重试。

## 7. 缺口与待验收项

1. 真实外部渠道（至少一个 IM 平台）尚未验收；当前只有绑定、claim、幂等、Bot run 来源和等待人工提示的服务端测试。
2. Bot 渠道里的 `AskUser` 只在平台回复“前往 Bot Home 继续”，IM 内问答卡片与答复续跑未实现。
3. Bot 记忆是 Synapse 私有事实表 + AgentScope 既有 ReMe 配置；没有自动从对话写回记忆，也没有把 ReMe 长期记忆按 Bot/Owner 单独分 namespace。
4. 定时 worker 是顺序处理；调度规格为 interval/Cron，未覆盖 Orca 的事件触发、once-wait、spread/grace 全语义。
5. Item 支持单 Bot 六态、来源链接、时间线和验收；未实现 Orca 的跨 Bot Item 聚合、共享 Home、worker dispatch 树、GitHub PR/Issue 实时状态和 snooze。
6. 未新增独立 UX 子智能体或独立验收子智能体（任务明确要求由当前 worker 独立完成）；因此独立 UX 走查与真实渠道验收应作为后续独立任务。
7. 未运行全仓库全部测试、部署或线上验证；只运行了与本任务相关的后端测试、类型检查、目标文件 lint/build 和隔离浏览器 E2E。
