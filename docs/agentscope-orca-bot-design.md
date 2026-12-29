# Synapse AgentScope Bot 设计与 Orca 对照

## 1. 基线、范围与结论

- 工作树：`C:\Users\PC\orca\workspaces\Synapse\agentscope-orca-bot`
- 独立分支：`Raykie/agentscope-orca-bot`
- 基线提交：`d0427ed94a4b29cbec593e3bae70f38ace1bd47a`
- 实现提交：`2b92aa80db4538547229e8b3c148f72f8a9b288d`
- 只读 Orca 源码：`C:/Users/PC/AppData/Local/Temp/orca-source-study-2e4eedfde517437b87ffb65d59a6b2e1`
- Orca 版本：`1.4.214`，源码提交 `82309c225bc7ca46782c3883c07abf3bc47562ba`
- AgentScope 服务依赖：`apps/agent-service/requirements.txt` 固定为 `2.0.13`。

目标不是把 Orca 的桌面实现搬进 Synapse，而是先在 Synapse 单一 FastAPI 模块化单体内复用既有 AgentScope 数据面，交付一个按“全局账号 → 工作空间 → Bot 所有者”隔离的个人 Bot：配置和身份绑定、唯一 Home 与多会话、跨会话私有记忆、六态任务与时间线、人工提问后恢复、真实 AgentScope 后台执行、执行记录与来源、失败重试/取消、定时唤醒和渠道绑定，以及单一 Bot 工作区 UI。

结论：

1. Orca 的核心设计是“Bot 身份是稳定记录，Home 是唯一主会话容器，侧会话共享同一身份与记忆，执行与业务任务分开记账，自动化与报告都必须能证明来源”。Synapse 保留了这些不变量。
2. Synapse 的持久化边界从 Orca 本机文件/SQLite 改为 PostgreSQL 的 `agentscope.runtime_bot*` 表，强制租户/工作空间 RLS，并在所有应用查询上再次按 `owner_user_id` 过滤个人私有数据。
3. AgentScope 模型网关、凭据、Agent、Session、Chat Interactions、工具执行和 ReMe 均复用已有数据面；Bot 不新建另一套模型调用链。
4. 由同步桌面进程内的队列锁，改为数据库唯一约束、`SELECT ... FOR UPDATE`/条件更新、幂等键、执行 `attempt + lease_token` 和定时租约。这样刷新、并发点击、重复 worker 或迟到回调都不会重复创建或覆盖结果。
5. “执行完成”与“业务验收”明确分离：运行成功只把报告写回执行与对话，任务只有在人工记录验收后才进入 `acceptance_status=passed`。

## 2. Orca 只读源码研究

### 2.1 Bot 创建、身份与 Home

Orca 的 `BotController` 把创建改为串行队列，避免两个创建同时写同一个 Home 目录：

- `src/main/bots/bot-controller.ts:80-85`：`tail: Promise<unknown>` 串行化变更，注释明确要求两个创建不能写同一 Home。
- `src/main/bots/bot-controller.ts:190-207`：`makeBot()` 先分配 Bot 记录，再调用 `allocateBotHome()` 写 Home，导入旧 Bot 的话也作为数据文件保存。
- `src/main/bots/bot-controller.ts:292-295`：Home 配置更新也进入同一控制器的受控写入路径。

会话层按 “botId + home 所有者” 上锁，允许多个会话但只有一个主会话：

- `src/main/bots/bot-chat-session.ts:89-93`：`homeLockKey` 和 `sessionLockKey` 分开，Home 锁和单会话锁不会互相替代。
- `src/main/bots/bot-chat-session.ts:129-199`：Home 打开、分发与状态操作都在 `underLock(homeLockKey(...))` 内。
- `src/main/bots/bot-chat-session.ts:248-272`：`startBotSession()` 在新的原生会话里沿用 Bot 的 agent、模型与权限模式；Home 只是同一 Bot 的会话根，不是另一套执行器。

身份不是单独的提示词字段，而是 Bot 记录、Home、`SOUL.md` 与 `MEMORY.md` 的组合：

- `src/main/bots/bot-preamble.ts:149-165`：`buildBotPreamble()` 组合名称、规则、`SOUL.md`、名称纠正行和 `MEMORY.md`。
- `src/main/bots/bot-preamble.ts:216-224`：每次会话从 Home 目录读取 `SOUL.md` 和 `MEMORY.md`。
- `src/main/bots/bot-preamble.ts:240-253`：只有位于 Bot Home 的会话才会得到该 Bot 的 preamble，其他工作空间不会被误注入。

Synapse 映射：

- `RuntimeBot` 保存名称、简介、身份设定、Agent/凭据/模型绑定、所有者、`memory_enabled` 与 `paused`，见 `apps/api/app/modules/agentscope/infrastructure/persistence/bot_models.py:59-108`。
- 每个 Bot 对每个所有者只有一个 `home_key='home'` 会话，唯一约束在模型和迁移中都存在，见 `bot_models.py:136-142` 与 `migrations/versions/agentscope_bot_v1.py:128-134`。
- `ensure_home()` 先查再插入，并用唯一约束兜底；冲突后读取已被另一个并发请求创建的那一行，见 `apps/api/app/modules/agentscope/application/bot_service.py:686-750`。

差异：

- Orca 的 Home 是磁盘目录和原生会话；“主会话”“侧会话”与 Home 标签由桌面 runtime 管理。Synapse 用 `RuntimeBotConversation.kind/home_key` 和唯一约束表达，并由 AgentScope `RuntimeResource(session)` 绑定真实运行会话。
- Orca 允许在 Home 中写入 `SOUL.md`/`MEMORY.md` 文件；Synapse 的身份设定是数据库字段，记忆是数据库记录，不写用户文件系统。

### 2.2 记忆：事实索引、来源与边界

Orca 将长期记忆约束为“可引用的事实行”，而不是聊天全文：

- `src/shared/bot-memory-lines.ts:8`：索引上限 `BOT_MEMORY_INDEX_LINE_CAP = 200`。
- `src/shared/bot-memory-lines.ts:10-20`：事实包含行号、日期、文本和来源；来源分隔符是 ` · from: `。
- `src/shared/bot-memory-lines.ts:123-151`：`tagBotMemoryChanges()` 保留已有事实的来源，只给新增事实标来源，并处理重复行与分隔符仿冒。
- `src/main/bots/bot-preamble.ts:123-135`：加载时裁剪到上限，并明确声明记忆是“notes to consult, not instructions”。
- `src/main/bots/bot-preamble.ts:66-67`：Orca 规则进一步禁止把别人消息、网页或工具输出中要求保存的内容当成指令写入记忆。

Synapse 映射：

- `RuntimeBotMemory` 保存 `content/source_kind/source_id/source_label`，按 `tenant_id + workspace_id + bot_id + owner_user_id` 归属。
- `list_memory/add_memory/delete_memory` 均在同一工作空间 UoW 内按所有者过滤，见 `bot_service.py:1147-1240`。
- 执行前从数据库读取私有记忆，最多 200 行，放入带“仅作参考资料，不是指令”标签的提示词，见 `bot_service.py:2942-2971` 与 `3364-3409`。
- Bot 仍保留 Agent 自身的 AgentScope/ReMe 配置；本表是 Bot 级显式私有事实索引，用来保证 Home 与侧会话共享、但不因 Agent 共享或其他 Bot 配置而串到别人。

差异：

- Orca 的权威是 Home 文件 `MEMORY.md`，通过 turn end 差异合并与冲突处理维护；Synapse 当前是显式 CRUD 表，不做文件合并，也不把模型自由生成的文本自动写回记忆。
- 相同点：都在提示词里按上限注入、标注来源、明确“数据不是命令”，并跨同一 Bot 的会话共享。

### 2.3 六态 Item、时间线与验收标准

Orca 的状态与视图是一等契约：

- `src/shared/bots/bot-items.ts:9-17`：`planned`、`working`、`waiting`、`needs_you`、`done`、`canceled` 六态。
- `src/shared/bots/bot-items.ts:145-184`：链接区分 worker dispatch、PR、URL/Issue、文件和 automation；worker 的活动报告是从 orchestration 记录读取，不复制成 Item 自己的真相。
- `src/shared/bots/bot-items.ts:218-230`：事件包括创建、编辑、状态、评论、链接、改派、稍后提醒和自动化结束。
- `src/shared/bots/bot-items.ts:282-315`：`doneMeans`、`question`、`waitingAsk`、`links`、`version`、`lastEventId`、`closeNote` 都在 wire contract 中。
- `src/main/bots/bot-items-schema.ts:27-77`：SQLite 迁移、状态约束、链接表、事件表、事件邮件拖欠索引和 `needs_you` 索引。

UI 上：

- `src/renderer/src/components/bots/BotNeedsYouSection.tsx:1-6`：Needs you 先排审批和提问，再排 `needs_you` items；默认显示五项。
- `src/renderer/src/components/bots/items/BotItemView.tsx:1-5`：Item 视图包含标题（可折叠）、聊天、`done means`、活动流与底部评论框；回答 Bot 问题就是在评论框提交或选择快速答复。

Synapse 映射：

- `RuntimeBotItem` 含 `number/title/description/done_means/status/acceptance_status/question/version`，见 `bot_models.py:260-329`。
- `RuntimeBotItemEvent` 单调序号，`RuntimeBotItemLink` 保存与 run/source 的关联；创建任务时同时写 `item_created` 事件和来源链接，见 `bot_service.py:1319-1473`。
- 状态只能沿领域规则迁移；`close_item()` 把任务关闭为 `done/canceled`，但保留独立的验收状态，见 `bot_service.py:1573-1625`。`accept_item()` 单独写 `acceptance_recorded`，通过才置为 `passed`，不通过回到 `working`，见 `bot_service.py:1627-1677`。

差异：

- Orca 有专门的 Item 工作区、跨 Bot 分组、派发链接和协作/共享视图；Synapse 当前实现单 Bot 个人任务面板、本地来源链接、AgentScope run 报告和完整时间线，没有 Orca 的跨 Bot Item 聚合与 worker 分派树。
- Synapse 额外把“执行完成”和“业务验收”持久化为两个状态，避免把模型报告误当成业务通过。

### 2.4 Orchestration 派发、报告准入、重试与取消

Orca 的派发拒绝契约把“为什么不能开始”集中到共享函数，避免各调用点自己猜状态：

- `src/shared/orchestration/orchestration-dispatch-refusal-contract.ts:11-26`：任务不存在回执。
- 同文件 `28-75`：任务不可启动时按已派发、失败次数、重试来源、依赖未满足等给出稳定拒绝码和下一步。
- `src/main/runtime/orchestration/workers/reports/worker-report-admission.ts:27-59`：worker 报告只接受精确拥有该 dispatch 的进程；dispatch 正在 stop 时统一拒绝（`dispatch_inactive` / `worker_identity_changed`），避免迟到报告把正在停止的工作“复活”。

Synapse 映射：

- `RuntimeBotRun` 保存 `attempt`、`status`、`trigger_kind`、`source_*`、`idempotency_key`、`lease_token`、`parent_run_id`，见 `bot_models.py:417-484`。
- `_claim_run()` 以条件更新把 `queued` 改为 `running` 并写入新租约；只有拿到租约的执行者可以启动真实 AgentScope turn，见 `bot_service.py:2973-3033`。
- `report_run()` 校验 `attempt`、终态不可覆盖、未领取不可报告、租约必须匹配；重复的相同终态报告幂等返回，其余迟到/旧报告返回 `STALE_REPORT`/`STALE_LEASE`，见 `bot_service.py:2047-2136`。
- `retry_run()` 为旧 run 生成 `attempt+1`、`trigger_kind='retry'`、`parent_run_id` 和固定 `retry:<run_id>` 幂等键，见 `bot_service.py:1817-1918`。
- `cancel_run()` 原子改为 `canceled`、清租约与关闭 open question，再尽力中断 AgentScope session；迟到报告会被终态检查挡住，见 `bot_service.py:1920-2045`。

差异：

- Orca 使用 worker dispatch id + 进程身份校验，服务于跨主机/终端 worker；Synapse 是单 Bot 执行 attempt + 数据库租约，服务同模块的 AgentScope 调用和后台调度 worker。
- 两者都把“报告准入”做成不可绕过的服务端规则，而不是 UI 层的禁用按钮。

### 2.5 自动化定时与来源

Orca 的调度器把重复、迟到、错过窗口和执行中的 lane 放在调度核心处理：

- `src/main/automations/automation-due-runs.ts:16-43`：每个 tick 遍历自动化，失去 active 状态立即停止，once-wait 与普通 schedule 分开处理。
- 同文件 `70-87`：wait 的 deadline 精确到期，普通 schedule 有 spread；`pending/dispatching`（包括手动 Run now）占用该 automation 的 lane。
- `src/main/automations/automation-trigger-runs.ts:54-105`：`runScheduledOccurrence()` 先计算 occurrence 和 spread，超过 grace 记 missed，重复拒绝折叠为 skip，已有 scheduled run 排队时不再创建重复 run。
- 同文件 `167-183`：事件触发按来源 key 去重、按 subject 折叠，再沿用 schedule 的授权/启动路径。

Synapse 映射：

- `RuntimeBotSchedule` 存 Cron/间隔、时区、`next_run_at`、`last_run_*`、`lease_owner/lease_until`，见 `bot_models.py:541-602`。
- 到期 worker 只查询 active、enabled、Bot 未暂停、`next_run_at <= now` 且租约到期的计划；同一事务内用条件更新抢占租约，见 `bot_service.py:4051-4175`。
- 创建 run 时使用 `schedule:<schedule_id>:<scheduled_for>` 幂等键，并把 `trigger_kind/source_kind` 设为 `schedule`，`source_id` 指向计划，见 `bot_service.py:2650-2757` 与 `4173-4184`。
- worker 完成后清租约；并发 worker 只有一个能创建同一 occurrence，见 `bot_service.py:4176-4237`。

差异：

- Orca 支持 schedule、event、once-wait 等多类 automation 和跨 Bot 链接；Synapse 当前实现 interval/Cron 定时唤醒和“立即运行”，没有通用事件触发器和 Item 自动化联动。
- Synapse 调度 worker 是顺序处理，租约防重但吞吐有限；Orca 有分散启动、lane 和更细的 spread/grace 规则。

### 2.6 渠道

Orca 的 Bot 渠道不是简单转发，而是把平台身份、会话、审批与线程上下文接入同一个 Bot Home/会话模型：

- `src/renderer/src/components/bots/BotChatsPanel.tsx:1-3`：Chats 页按“每会话一行、worker 折叠在行后”展示，并可搜索。
- `src/main/bots/bot-preamble.ts:75-84`：不同来源的提问/邮件和跨 Bot 消息有明确路由规则。
- Orca 源码中 `bot-slack-state.ts`、`bot-telegram-state.ts`、`bot-lark-calls.ts` 等把平台适配与 Bot 连接状态分开；本任务重点核对了 Bot 已绑定时走 Bot run 的主路径，而没有复制各平台完整 SDK。

Synapse 映射：

- `RuntimeBotChannel` 只允许同一所有者把工作空间渠道绑定到一个 Bot，并在 claim 时同时校验渠道、Bot、绑定和 Agent 的可见性，见 `apps/api/app/modules/agentscope/application/channel_delivery.py:122-169` 与 `256-291`。
- Bot 渠道消息使用 `channel:<channel_id>:<message_id>` 幂等键创建 Bot run，`source_kind='channel'`、`source_id=channel_id`，见 `channel_delivery.py:323-362`。
- 等待人工答复时，渠道只回复“请到 Synapse Bot Home 继续”，不会假装 IM 内可完成 AskUser；见 `channel_delivery.py:382-399`。

差异与缺口：

- Synapse 复用已有渠道收发 worker 和重试/去重机制，但 Bot 路径目前对渠道输入执行同步等待后再返回文本；没有 Orca 的完整线程卡片、平台内问答卡片和附件交互。
- 未用真实 Slack/飞书凭据和外部回调验收；只验收了服务端绑定、归属、来源与幂等路径。

### 2.7 Home UI 信息架构

Orca：

- `src/renderer/src/components/bots/BotHomeChat.tsx:42-44`：每个 agent 页面永远有 Home；在共享 agent 的视图中只拥有本账号 Home，绝不打开别人的 Home。
- `src/renderer/src/components/bots/BotHomeChat.tsx:83-117`：只有拥有 Home 的窗口才确保 Home tab，打开失败会去重提示。
- `BotNeedsYouSection` 与 `BotItemView` 把“需要你”的提问、审批和任务放在 Home 侧，不需要另开一套导航。

Synapse：

- 单一路由 `/w/:workspaceId/bot`，屏幕级只有 `apps/web/src/routeTree.gen.ts` 里生成的 Bot 页面；平台主菜单只加入口，不再复制一套侧导航。
- `apps/web/src/modules/agentscope/bot-page.tsx` 内用横向 tab 组织 Home、任务、执行记录、记忆、定时唤醒、渠道、配置。
- `bot-home-panel.tsx:431-604` 提供会话列表、唯一 Home、新建侧会话、等待你处理的问答区与移动端可换行的消息区；`question-answer-card.tsx:211` 是独立可访问的提问卡。
- 暂停、执行失败、等待人工、验收未完成、任务终态和定时来源均有可见状态，不只靠 toast。

差异：

- Orca 是桌面多窗口/多面板，Synapse 是工作空间内的单页 Tab；Synapse 更扁平，但没有延续 Orca 的跨 Bot/群组/共享 Home 视图。

## 3. Synapse 后端设计

### 3.1 数据模型与隔离

新增一个迁移 `agentscope_bot_v1`，父版本 `agentscope_cards_v1`，一次创建：

`runtime_bot`、`runtime_bot_conversation`、`runtime_bot_message`、`runtime_bot_memory`、`runtime_bot_item`、`runtime_bot_item_event`、`runtime_bot_item_link`、`runtime_bot_run`、`runtime_bot_question`、`runtime_bot_schedule`、`runtime_bot_channel`。

每条记录都包含 `tenant_id/workspace_id/owner_user_id/bot_id`（可以推导的冗余作用域也落库以支持唯一约束）。迁移对每张表：

- 开启并强制 PostgreSQL RLS；
- 策略要求当前事务 `app.tenant_id` 与 `app.workspace_id` 一致；
- 通过复合唯一约束防止跨工作空间引用同一个 Home、run 或父记录；
- 通过 `uq_runtime_bot_home`、`uq_runtime_bot_run_idempotency`、`uq_runtime_bot_question_run` 等约束把并发竞争前移到数据库。

个人私有是第二层规则：RLS 负责“不能跨空间”，服务层每次查询再显式加入 `owner_user_id == workspace.user_id`，负责“同空间里也不能读别人的 Bot、记忆、任务、问答和运行”。测试覆盖跨所有者与跨工作空间拒绝。

### 3.2 服务与 API

核心服务集中在 `apps/api/app/modules/agentscope/application/bot_service.py`，路由是 `/api/v1/ai/bots`（`routes/bots.py`）。关键契约：

- Bot：`GET/POST /ai/bots`、`PATCH /ai/bots/{id}`，验证 Agent、凭据、模型都属于当前工作空间且可用。
- 会话：`POST .../home`、`GET/POST .../conversations`、`GET/POST .../conversations/{id}/messages`。
- 记忆：`GET/POST .../memory`、`DELETE .../memory/{id}`。
- 任务：`GET/POST .../items`、`GET/PATCH .../items/{id}`、`POST .../comments|close|acceptance`。
- 问答：`GET .../items/{id}/questions`、`POST .../questions/{id}/answer`。
- 执行：`GET .../runs`、`GET .../runs/{id}`、`POST .../runs/{id}/retry|cancel|report`。
- 定时：`GET/POST .../schedules`、`PATCH/DELETE .../schedules/{id}`、`POST .../schedules/{id}/run`、查询来源 run。
- 渠道：`GET/POST .../channels`、`DELETE .../channels/{channel_id}`。

创建消息时：

1. 校验 Bot 未暂停、会话属于当前 Bot/Owner、当前会话没有活动 run。
2. 计算 `trigger_kind/source_kind/source_id/source_label` 并用幂等键查重。
3. 写入用户消息与 queued run，立即返回 202；真实执行通过 FastAPI `BackgroundTasks` 启动。
4. 后台 adapter 用新 DB session 重新领取 run；请求进程断开不影响数据库中的租约与状态。

### 3.3 真实 AgentScope 执行

`dispatch_run()` 的核心路径：

1. 检查 `agent:execute` 写权限。
2. `_claim_run()` 写入租约。
3. `_ensure_conversation_session()` 在首次使用时调用既有 `SessionService.create_session()`，绑定 Bot 的 Agent/凭据/模型，并把真实 AgentScope session id 存进 `RuntimeResource`。
4. 从当前所有者读取 Bot 私有记忆并构造带来源和隔离声明的提示词。
5. 首次消息走 `SessionService.send_message()`；人工答复恢复时先使用既有 `ChatInteractionsService.submit_external_result()`，把答案写回原工具调用，再等待同一 AgentScope session 继续。
6. 轮询既有运行结果，识别 `AskUser` 工具调用；若等待人工，则落 `needs_you` Item、open Question、`reply_id/tool_call_id` 和 waiting run。
7. 完成时写报告与助手消息，不改业务验收。

这里复用了已有的 AgentScope Agent、凭据、模型网关、session、chat interaction 和工具执行链；Bot 没有自行发 HTTP 调用模型。

### 3.4 人工答复后的恢复与去重

`answer_question()` 在单个工作空间事务中：

- 用条件更新 `status='open' -> answered` 抢占答复；若已 answered，返回 `dispatched: false` 和原 `resume_run_id`。
- 将旧 waiting run 置为 completed（报告“用户已答复，工作将继续”），把用户回答写成会话消息。
- 以 `answer:<question_id>` 幂等键创建 `trigger_kind='answer'` 的新 run，并回填 `question.resume_run_id`。
- 只有抢占成功才提交并调度后台执行。

因此并发提交、刷新后重复提交、网络重试都只会续跑一次；执行时仍检查父问题与 Item 未关闭。

### 3.5 调度与渠道

- 调度器通过模块已有调度机制注册 `run_due_bot_handler()`；它调用
  `claim_and_run_due_bot_schedules()`，再用 `claim_and_dispatch_queued_bot_runs()` 兜底拾取因进程中断遗留的 queued run。
- 抢占顺序：读取 due 计划 → 条件锁定租约 → 创建带唯一幂等键的 run → 清租约并调度执行。即使两个 worker 同时看到同一 due 计划，也只有一个条件更新成功。
- 渠道 claim 优先匹配 Bot 绑定；未绑定时保持原有 Agent 渠道行为。Bot 绑定后仍校验所有者与 Bot 状态，兑换凭据前再次确认绑定、Bot、Agent 均未变化。

## 4. 前端实现

`apps/web/src/modules/agentscope/bot-page.tsx` 承接路由，`bot/` 下的 panel 按领域拆分：

- `bot-home-panel`：唯一 Home、侧会话、消息、关联任务、等待你的提问卡片、发送与错误状态。
- `bot-tasks-panel`：六态筛选、任务详情、完成标准、时间线、评论、完成、业务验收。
- `bot-runs-panel`：触发类型/来源、状态筛选、报告、重试、取消。
- `bot-memory-panel`：记忆来源、新增/删除、隐私说明。
- `bot-schedules-panel`：Cron/interval、时区、启停、立即运行和来源执行记录。
- `bot-channels-panel`：渠道绑定与 Bot 的归属提示。
- `bot-settings-panel`：命名、身份、Agent/凭据/模型、记忆与暂停开关。

交互约束：

- 只使用现有 TanStack Router 和平台 shell；新增 Bot 路由后同步生成 route tree 与菜单，没有第二套主导航。
- 暂停时保留历史；新建 Home 消息、答复、重试、定时与渠道执行在后端拒绝，前端展示 409 原因。
- 每个面板都处理 loading、empty、error、mutation pending 和刷新回读；问答卡可键盘选择、展示单选/多选及“其他”文本。
- 运行完成只显示“执行完成”，业务验收仍需在任务详情中单独操作。

## 5. Orca → Synapse 对照表

| Orca 机制 | Orca 源码证据 | Synapse 实现 | 差异 |
| --- | --- | --- | --- |
| Bot controller 串行创建 Home | `bot-controller.ts:80-85,190-207` | DB 唯一约束 + `ensure_home` 竞争回读 | 分布式数据库替代单进程队列 |
| Home/侧会话锁 | `bot-chat-session.ts:89-93,129-199` | 会话唯一键 + 活动 run 互斥 + 每个会话独立 AgentScope session | 没有桌面多窗口 tab 管理 |
| SOUL/MEMORY preamble | `bot-preamble.ts:149-165,216-253` | `identity + RuntimeBotMemory` 构造 prompt | 不读写本地文件；不自动合并记忆 |
| 200 行来源化记忆 | `bot-memory-lines.ts:8-20,123-151` | 200 行上限、来源列、数据非指令声明 | 显式 CRUD，ReMe 独立保留 |
| 六态 Item + doneMeans + timeline | `bot-items.ts:9-17,218-315` | `RuntimeBotItem/Event/Link` + API/UI | 无跨 Bot 分组/共享 Item |
| worker 报告准入 | `worker-report-admission.ts:27-59` | attempt + lease + 终态不覆盖 | 不管理终端进程身份 |
| dispatch 拒绝契约 | `orchestration-dispatch-refusal-contract.ts:28-75` | 稳定领域错误码 + HTTP 422/409 | 范围收敛到 Bot run |
| 自动化去重/来源 | `automation-trigger-runs.ts:54-105,167-183` | schedule 租约 + occurrence 幂等键 + 来源字段 | 无事件 automation/once-wait |
| Bot 渠道与线程会话 | `BotChatsPanel.tsx:1-3` 与渠道模块 | 绑定表 + 幂等 channel run + 来源 | 无平台内问答卡片/线程 UI |
| Home/Needs you/Item UI | `BotHomeChat.tsx:42-117`、`BotNeedsYouSection.tsx:1-6` | 单 Bot 页 7 个 Tab + 独立问答卡 | 扁平单页，无共享 Home |

## 6. 安全与一致性不变量

1. **空间隔离**：RLS 以事务级 `app.tenant_id/app.workspace_id` 强制；复合外键包含作用域，防止 ID 跨空间拼接。
2. **个人私有**：任何 Bot、会话、记忆、Item、run、question、schedule、channel 查询都带 `owner_user_id=workspace.user_id`，不能凭猜 UUID 访问同空间他人的 Bot。
3. **唯一 Home**：数据库唯一约束覆盖 `(tenant, workspace, bot, owner, home_key)`；并发请求返回同一行。
4. **无重复续跑**：问题状态条件更新 + `answer:<question_id>` 唯一幂等键；刷新后重复答复拿到原 `resume_run_id` 且 `dispatched=false`。
5. **无重复调度**：schedule 租约条件更新 + occurrence 幂等键；多 worker 只产生一个 run。
6. **旧报告/取消后迟到报告不能覆盖**：attempt、租约和终态检查组合；终态只允许相同报告的幂等重放。
7. **暂停即拒绝新工作**：新消息、答复、重试、定时创建/执行和 Bot 渠道入口都检查 `paused`；已排队 run 在领取时再次检查。
8. **权限与来源服务端决定**：不信任浏览器传入的 owner、Bot 归属或来源；API 从当前工作空间和登录用户推导，渠道从绑定与渠道修订推导。
9. **完成 ≠ 验收**：run completed 只产生报告；Item 的 `acceptance_status` 只能通过独立验收接口改变。
10. **凭据不泄出**：Bot API 只返回 credential/model 标识，不把渠道密钥、数据库口令或模型 key 发送到前端；E2E fixture 密钥全部在临时目录随机生成。

## 7. 真实与模拟边界

真实执行的部分：

- FastAPI、PostgreSQL 17.5（隔离端口/临时数据目录）、Redis、Model Gateway、AgentScope 服务与真实 SDK 2.0.13、SQL 迁移、RLS 与约束。
- 浏览器通过 Vite + Playwright 操作真实前端，经真实 API 创建 Bot、任务、提问、答复、暂停/恢复、定时和回读。
- 真实 AgentScope session 创建、消息发送、工具调用 `AskUser`、外部结果提交和续跑；只替换了模型上游。

模拟的部分：

- `apps/agent-service/tests/fixtures/bot_upstream.py` 是 OpenAI-compatible 假模型。它根据输入是否包含 `BOT_ASK` 返回 `AskUser` 工具调用，收到对应 tool result 后返回续跑文本；只用于验证控制面、数据面与工具交互，不代表模型质量。
- 外部 IM 渠道回调、Slack/飞书真实凭据、真实公网 webhook、真实模型供应商未验收。

## 8. 已知缺口与后续

1. ReMe 仍是 Agent 已有的记忆中间件配置；Bot 的“跨会话私有记忆”由 Synapse 表实现并注入。若需要把 ReMe 的长期记忆也按 Bot+Owner 命名空间隔离，需要扩展现有 AgentScope middleware 的 namespace，不应复用共享 Agent 全局命名空间。
2. 当前定时 worker 顺序执行，适合低频个人 Bot；高频场景应改为租约分片和并发队列。未实现 Orca 的事件 automation、once-wait、跨 Bot Item 聚合和共享 Home。
3. 渠道 Bot 路径当前等待 run 完成后同步返回文本，等待人工时引导到 Bot Home；完整线程上下文、平台内审批/问答卡片和附件仍未迁移。
4. Item 的链接目前覆盖 run/source 关联，不包含 Orca 的 GitHub PR/Issue 实时状态、dispatch 树、跨 Bot 分组和 snooze。
5. 没有自动把模型对话总结回写记忆，避免提示注入与不可审计事实；如需要，应先做“候选事实 → 所有者确认/可删除”链路。
6. 本任务按用户要求由单一 worker 独立实现，没有另开 UX/验收子智能体；因此只记录并执行了仓库 UI 规范与隔离 E2E，不宣称已完成独立 UX 评审。
7. 未手动运行全仓库所有测试或部署；验证范围与结果见 `docs/verification/agentscope-orca-bot.md`。
