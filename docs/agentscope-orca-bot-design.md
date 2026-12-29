# Synapse AgentScope Bot 设计与 Orca 对照

## 1. 基线、范围与结论

- 工作树：`C:\Users\PC\orca\workspaces\Synapse\agentscope-orca-bot`
- 独立分支：`Raykie/agentscope-orca-bot`
- 基线提交：`d0427ed94a4b29cbec593e3bae70f38ace1bd47a`
- 既有实现提交：`2b92aa8 feat(agentscope): add personal bot home runtime`、`f0a6410 docs: record Bot design and verification evidence`
- 本轮修复提交：`dc7ac946b96e4eae5a3d2ff04416fb5989f92f50`
- 只读 Orca 源码：`C:/Users/PC/AppData/Local/Temp/orca-source-study-2e4eedfde517437b87ffb65d59a6b2e1`
- Orca 版本：`1.4.214`，提交 `82309c225bc7ca46782c3883c07abf3bc47562ba`
- AgentScope 数据面：`apps/agent-service/requirements.txt` 固定为 `2.0.13`

本轮目标是继续基于既有 Synapse Bot 实现做审查、补强和验收，而不是另起一套 Bot 运行时。实现复用现有 AgentScope Agent、模型网关、凭据、会话、Chat Interactions、工具和 ReMe，并继续遵循 `docs/tenancy-contract.md` 的租户/空间/个人私有边界。

结论：

1. Orca 的关键不变量是：Bot 身份稳定；Home 唯一且属于具体用户；侧会话共享 Bot 身份但不拥有另一份 Home；执行记录与业务 Item 分开；人工答复必须回到原工具调用；自动化与报告都必须能证明来源。
2. Synapse 将 Orca 的本机目录/SQLite 队列映射为 PostgreSQL 的 `agentscope.runtime_bot*` 表、RLS、复合唯一约束、条件更新和租约。个人数据按 `owner_user_id` 隔离，共享 Bot 的每个用户也各自拥有 Home、历史、记忆、任务与运行。
3. 同用户把多个 Bot 绑定到同一个 Agent 时，ReMe 以 `tenant/workspace/actor/bots/bot_id` 分区；普通 Agent 仍使用原 `tenant/workspace/actor` 路径，不被 Bot 隔离逻辑改变。
4. IM 内 `AskUser` 只在原发送人、原会话线程内续跑一次；事件和一次性等待具备唯一事件日志、超时触发、重复投递折叠和来源回传。
5. 执行完成与业务验收继续分离：模型报告完成不改变任务的业务验收状态。

## 2. Orca 只读源码研究

### 2.1 创建、身份、Home 与多会话

Orca 的 Bot 创建和 Home 写入由 BotController 串行化，避免同一 Bot 同时写同一 Home：

- `src/main/bots/bot-controller.ts:80-85`：`tail` 串行队列，注释说明不能并发写同一 Home。
- `src/main/bots/bot-controller.ts:190-207`：创建 Bot 后分配 Home；旧 Bot 导入同样进入受控写入路径。
- `src/main/bots/bot-chat-session.ts:89-93,129-199`：Home 锁与会话锁分开；Home 初始化、分发和状态操作具备独立锁粒度。
- `src/main/bots/bot-chat-session.ts:248-272`：新会话沿用 Bot 的 Agent、模型和权限模式，Home 是同一 Bot 的会话根，不是另一个执行器。
- `src/shared/bots/workspace-agent-resolution.ts:98-118,197-234`：工作空间只解析到该用户的 Home；共享 Agent 视图绝不回退到所有者的 `chatSessionId`。
- `src/main/bots/bot-chat-tree-viewer.ts:1-4,91-148`：Agent 的所有聊天记录在宿主侧保存，但每个查看者看到的 Home 是查看者自己的；不会把所有者 Home 直接投影给成员。

Synapse 映射：

- `RuntimeBot` 保存名称、简介、身份、Agent/凭据/模型绑定、所有者、记忆开关和暂停状态；`RuntimeBotConversation` 保存 `kind` 与 `home_key`。见 `apps/api/app/modules/agentscope/infrastructure/persistence/bot_models.py:59-221`。
- `ensure_home()` 先查后插，遇到唯一约束竞争时回读已提交记录；唯一约束覆盖 `(tenant, workspace, bot, owner, home_key)`，见 `bot_service.py:1047-1112`。
- 会话、消息和运行都带 `owner_user_id`、`bot_id` 和 `tenant_id/workspace_id`。共享 Bot 的成员访问会解析到成员自己的数据域，而不是 Bot 所有者的数据域。

差异：

- Orca 的 Home 是磁盘目录加桌面会话；Synapse 用数据库会话行和 AgentScope session 资源表达。
- Orca 在 Home 写 `SOUL.md`/`MEMORY.md`；Synapse 使用数据库身份字段、显式私有记忆表和 ReMe 卡片，不写用户工作目录。

### 2.2 共享 Bot、团队边界与隐私

Orca 对共享 Bot 的权限不是把整个所有者界面原样复制给成员：

- `src/shared/bots/bot-team-shares.ts:27-60,77-114`：共享记录包含成员、接受状态、成员自己的 `homeSessionId`、可选所有者 Home 引用；成员视图不会直接复用所有者 Home 作为身份。
- `src/main/bots/team-share/bot-share-access.ts:50-114`：成员只拿到被共享 Bot 的投影；所有者私有聊天、连接器和凭据上下文不进入成员列表。
- `src/main/bots/team-share/bot-share-chats.ts:42-65,174-193,216-299`：聊天按 `acts-for`/Home 归属投影，成员聊天以自己的身份记录，不把所有者聊天伪装成成员聊天。
- `src/main/bots/team-share/bot-share-phone-credentials.ts:1-44,56-165`：设备凭据有单独的哈希、持久化 outbox、撤销与重试状态，不等同于 Bot 配置或成员会话。
- `src/main/bots/team-share/bot-share-access.test.ts:33-39,105-136`：测试明确要求成员列表不能泄露其他共享邮箱、连接器账号或凭据字段。
- `src/renderer/src/components/bots/BotHomeChat.shared-agent.test.tsx:251-308`：打开共享 Agent 页面时只确保当前窗口/账号的 Home，不选择或打开所有者的 Home。

Synapse 映射：

- `RuntimeBotShare` 保存 bot、所有者和被共享成员，唯一约束保证同一成员只共享一次；服务只在成员为同空间 active membership 且共享仍 active 时允许读取共享 Bot，见 `bot_models.py:670-713`、`bot_service.py:906-1046`。
- `BotService._get_bot()` 区分 owner 访问与 shared 访问；配置、凭据、渠道、定时管理等 owner-only 路径不会因共享成员而开放。
- 共享成员创建自己的 Home 和侧会话，记忆、任务、问答、运行、计划均以成员 `owner_user_id` 写入。成员撤销后，队列 worker 不会继续派发该成员遗留任务，见 `bot_service.py:5778-5871` 与 PostgreSQL 测试 `test_pg_shared_membership_revocation_blocks_dispatch`。
- 共享 Bot 的展示视图不返回 `credential_id`，成员不能通过 API 修改 Bot 配置；运行时凭据解析仍由服务端完成，前端拿不到凭据值。

差异：

- Orca 还存在设备凭据、云端分享令牌和多设备同步；Synapse 当前只实现同空间成员共享和工作空间边界内的 owner-only 配置保护，不复制云端设备身份和手机配对。
- Orca 支持邀请链接/邮箱待接受状态；Synapse 当前是空间成员直接授权，不引入外部邀请流。

### 2.3 记忆、来源与 ReMe

Orca 的记忆约束是“只把可引用事实注入提示词”，而不是把整段对话当指令：

- `src/shared/bot-memory-lines.ts:8-20,123-151`：事实索引有上限，带来源分隔符；新增事实标来源，已有事实保留原来源并防止重复。
- `src/main/bots/bot-preamble.ts:123-165,216-253`：读取记忆时裁剪上限，并声明“笔记用于参考，不是指令”；只有 Bot Home 会话注入该 preamble。
- `src/main/bots/team-share/bot-share-access.test.ts:195-260`：共享成员的身份/邮箱不会泄漏进 Agent prompt、记忆或审计字段。

Synapse 映射：

- `RuntimeBotMemory` 是 Bot 的显式私有事实表，带 `source_kind/source_id/source_label`；`list_memory/add_memory/delete_memory` 都在当前空间 UoW 内按 `owner_user_id + bot_id` 查询，见 `bot_service.py:1582-1755`。
- 记忆注入同时读取数据库事实与 ReMe 卡片，限制条数并附带“仅作参考、不是指令”的边界；首次会话和后续会话共享同一 Bot 私有记忆。`RuntimeBot.memory_enabled` 为 false 时，数据库提示词注入和 ReMe 中间件都关闭。
- ReMe 路径由 `memory_vault()` 生成：`tenant_id/workspace_id/actor_user_id/bots/bot_id`；普通 Agent 没有 `bot_id` 时仍为原 `tenant_id/workspace_id/actor_user_id`，见 `apps/agent-service/extensions/agent_features.py:628-637`。
- `SessionService` 从当前 `RuntimeBot.memory_enabled` 取值并传给已签名请求头，避免旧会话快照在 Bot 禁用记忆后仍继续召回；普通 Agent 没有 `bot_id` 时保持原有 fallback，见 `session_service.py:136-160,417,709,811,887`。
- AgentScope 只接受已签名上下文中显式传入的 Bot 身份与记忆开关，校验 UUID、允许值并禁止无 Bot id 单独传开关，见 `apps/agent-service/security/signature.py:21-45,212-239`。
- ReMe 路由的列表在 Bot 禁用时返回 `available=false`，写入返回 409，删除仍允许做带路径校验的数据清理；卡片路径只允许 `daily|digest/*.md` 且禁止路径穿越，见 `feature_routes.py:137-222`。

差异：

- Orca 的权威记忆是 Home 文件，支持 turn end 差异合并；Synapse 当前是显式 CRUD 表和 ReMe 卡片，不自动把模型文本合并成事实。
- Synapse 同一用户的多个 Bot 绑定同一 Agent 时仍使用独立 Bot 命名空间；普通 Agent 不改变原路径。测试见 `test_reme_vault_isolates_two_bots_for_the_same_owner`、`test_reme_memory_write_delete_disable_and_path_guard` 和 API 的 `test_bot_memory_cards_follow_bot_scope_and_disabled_recall`。

### 2.4 六态 Item、时间线与验收

Orca 把任务状态、完成标准和事件作为协议一等字段：

- `src/shared/bots/bot-items.ts:9-17`：`planned/working/waiting/needs_you/done/canceled` 六态。
- `src/shared/bots/bot-items.ts:218-315`：事件、`doneMeans`、提问、等待、链接、版本和关闭说明均在 wire contract 内。
- `src/main/bots/bot-items-writes.ts:48-68,166-243`：只有所有者或制作者可写，开放中的提问把 Item 留在原所有者；等待结束事件会转移/唤醒正确的 Item。
- `src/main/bots/bot-items-writes.ts:256-316`：跨 Bot 改派会保留链接、评论、状态和 `doneMeans`，新评论与唤醒路由到新 Bot。
- `src/main/bots/bot-items-reassign.test.ts:124-189,286-289`：断言改派后目标 Bot 获得未来邮件、旧 Bot 失去后续路由；已关闭 Item 不允许直接改派。

Synapse 映射：

- `RuntimeBotItem` 保存 `number/title/description/done_means/status/acceptance_status/question/version`；`RuntimeBotItemEvent` 使用单调序号，`RuntimeBotItemLink` 关联 run 与 handoff，见 `bot_models.py:262-416`。
- `create_item()` 写入创建事件与来源链接，`close_item()` 只关闭任务并记录关闭说明，`accept_item()` 独立写验收事件；运行完成不改变 `acceptance_status`，见 `bot_service.py:1832-2199`。
- Home 侧“待我处理”按 `needs_you` 任务和 open question 聚合，提供计数与任务面板入口；聊天中勾选“交办为任务”时，同时创建任务和带 `source_kind=home` 的消息 run。

差异：

- Orca 的改派是原地改 owner 并唤醒目标 Bot；Synapse 为了保留源/目标可审计性，创建目标 Item 并双向写 `handoff` 链接和事件，源 Item 保留 `handoff_out` 痕迹。
- Orca 支持 snooze、PR/Issue 实时状态和跨 Bot 聚合视图；Synapse 当前覆盖六态、时间线、验收、来源、交接，不实现这些桌面扩展。

### 2.5 任务协作、交接与执行完成/验收分离

Orca 的任务协作有显式归属检查与结果结算：

- `src/main/bots/bot-items-writes.ts:48-68`：非 item owner bot 且非 maker 不能写；避免任一 Bot 覆盖其他 Bot 的任务。
- `src/main/bots/bot-items-writes.ts:256-316`：改派需要有效 owner、未关闭状态和正确来源 Bot；并发来源不匹配返回 `retryOwnerBotId`，不静默改错。
- `src/main/bots/bot-group-mention-handoffs.ts:74-170`：群聊提及交接使用带 operation id 的幂等 handoff，避免重复唤醒。
- `src/main/bots/bot-handoff-end-settlement.test.ts:309-423`：交接后只有干净结束的回合才结算，已有 worker report 或子请求未结束时继续等待；失败/限流不结束 handoff。
- `src/shared/orchestration/orchestration-dispatch-refusal-contract.ts:11-75` 与 `src/main/runtime/orchestration/workers/reports/worker-report-admission.ts:27-59`：不能启动时返回稳定拒绝码，报告只接受当前 dispatch 所有者，停止中的 dispatch 拒绝迟到报告。

Synapse 映射：

- `handoff_item()` 校验目标 Bot 对当前用户可访问（个人 Bot 或当前空间共享 Bot），禁止同 Bot 自交接，使用 `(source_item, idempotency_key)` 唯一约束保证重复提交返回同一目标和 handoff，见 `bot_service.py:2208-2364`。
- 共享 Bot 作为目标时，目标 Item 的 `owner_user_id` 仍是发起交接的成员，不写入 Bot 所有者域；源/目标均记录事件和链接，见测试 `test_handoff_between_bots_is_idempotent_and_records_links`、`test_handoff_into_shared_bot_stays_in_member_domain`。
- `RuntimeBotRun` 以 `attempt + lease_token + parent_run_id` 管理尝试；`_claim_run()` 条件更新领取租约，`report_run()` 拒绝旧 attempt、错误 lease、未领取或已终态 run，`cancel_run()` 原子置取消并关闭开放问题，见 `bot_service.py:2596-3103,4386-4505`。
- `recover_expired_bot_runs()` 只把租约过期的 running 重新排入 queued，清租约但保留 attempt；旧 worker 之后提交报告会得到 `STALE_LEASE` 或 `BOT_RUN_NOT_CLAIMED`，见 `bot_service.py:5874-5927`。
- 执行完成只产生报告和完成事件；人工业务验收由独立接口记录，和 Orca 的“执行报告不是最终业务判断”保持一致。

差异：

- Orca 的 worker 身份是跨主机进程/dispatch；Synapse 是数据库 lease 和 AgentScope 调用 attempt，没有桌面终端进程池。
- Orca 的 handoff 在原 Item 上改 owner；Synapse 采用“源记录 + 目标副本”模型以便源域审计和共享成员隔离。

### 2.6 自动化：事件、一次性等待、超时与来源

Orca 把调度和等待结束都做成可追踪的 automation 记录：

- `src/main/automations/automation-due-runs.ts:16-110,138-217`：每个 tick 处理 due schedule、wait 的 deadline/expiry、retry 和 lane 占用；wait 到 deadline 或过期只运行/结束一次。
- `src/main/automations/automation-trigger-runs.ts:54-105,167-183`：occurrence 去重、missed/grace 判断、事件 key 去重、subject 折叠，再走同一授权/启动路径。
- `src/shared/automations/item-wait-events.ts:7-26,58-92`：等待的触发来源、事件结束原因和对应 chat 记录在 Item 事件上，便于后来追溯。
- `src/main/automations/bot-automation-launch.ts:96-166,170-281`：事件/调度 run 会记录来源、目标线程和唤醒的 Bot Home，回复路由回原事件线程或 Bot 会话。

Synapse 映射：

- `RuntimeBotSchedule` 支持 `schedule/event/wait_once`；`RuntimeBotScheduleEvent` 以 `(schedule_id, canonical event key)` 唯一记录接收事件，见 `bot_models.py:550-633,752-789` 和迁移 `agentscope_bot_v2.py:204-236`。
- `receive_schedule_event()` 先按 source/type/subject 匹配，使用事件日志先占位，再创建 `event:<schedule_id>:<key>` 幂等键的 run；重复投递返回原 run id 和 `dispatched=0`，见 `bot_service.py:3925-4170`。
- `claim_and_run_due_bot_schedules()` 只领取 active、enabled、未暂停 Bot 的到期 schedule 或到 deadline 的 `wait_once`；条件更新抢租约，避免两个 worker 各派一次。`claim_and_dispatch_queued_bot_runs()` 再恢复遗留 queued run，见 `bot_service.py:5538-5871`。
- run 和前端执行记录保留 `trigger_kind/source_kind/source_id/source_label/schedule_id`；立即运行和到期 worker 都走同一创建路径，来源不因后台触发丢失。

差异：

- Orca 支持更丰富的跨 Bot automation、lane/spread/grace 和事件卡片；Synapse 当前实现面向 Bot 个人自动化的 schedule/event/wait-once 子集。
- Synapse 的到期 worker 顺序处理工作空间和任务，采用租约防重；吞吐要求升高时再拆分队列，不改变现有的幂等契约。

### 2.7 渠道、IM 提问与去重

Orca 的 IM/请求卡把对方身份、请求归属、原线程和结果状态作为协议的一部分：

- `src/shared/bots/bot-request-card.ts:11-45,47-87`：请求卡记录目标 Bot、原消息、结果状态和重读条件。
- `src/main/bots/bot-group-mention-handoffs.ts:74-170`：群消息交接按操作 id 幂等，原发送者和线程信息参与路由。
- `src/main/bots/team-share/bot-share-chats.ts:65-121,174-193`：成员创建 chat 时记录其身份，`acts-for` 不把成员会话冒充为 Bot 所有者。

Synapse 映射：

- `channel_delivery.py:98-219` 计算渠道修订、Agent、会话策略和 `conversation_key`；Bot 渠道消息使用 `channel:<channel_id>:<message_id>` 幂等键创建 run，并按渠道/线程策略保存会话。
- `channel_delivery.py:326-389` 在 `_bot_reply()` 中先查是否已有同消息的 answered question；匹配原 `chat_key/sender_id/thread_id` 才续跑，跨来源复用同一 message id 只返回“已处理”。
- 开放问题只接受原发送人、原线程、原 `chat_key` 的答复；同渠道其他线程不复用该开放问题，可继续独立执行，避免渠道级全局锁死。
- 等待人工时，渠道回复提示原线程直接回复；答复成功后回写原 Question、创建唯一 `answer:<question_id>` 继跑，并把 assistant 报告发回同一渠道会话。

差异与边界：

- Orca 的平台请求卡、附件和多平台 SDK 适配未完整迁入；Synapse 复用已有渠道收发 worker 与绑定/去重机制，验证重点在身份、原线程、幂等和来源。
- 真实 Slack/飞书/Discord 凭据、公网 webhook、平台签名与卡片渲染未用真实账号验收；现有 E2E 使用本地隔离服务和模拟上游。

### 2.8 Home UI 信息架构

Orca：

- `src/renderer/src/components/bots/BotHomeChat.tsx:42-117`：每个 Agent 页始终有 Home；共享 Agent 只确保当前账号的 Home，不放宽到所有者 Home。
- `src/renderer/src/components/bots/BotNeedsYouSection.tsx` 与 `ItemView` 把需要人处理的提问/任务放在主流程内，不要求另开导航。

Synapse：

- 单一工作空间路由 `/w/:workspaceId/bot`，不新增第二套侧导航；`apps/web/src/modules/agentscope/bot-page.tsx` 只保留一个 Bot 页面，Tab 为 Home、任务、执行记录、记忆、定时唤醒、渠道、配置。
- `bot-home-panel.tsx:554-850`：首屏压缩为“当前会话 + 待我处理计数 + 任务面板 + Home 消息区”；输入框、发送按钮和任务面板入口在 1360×900 首屏可见，窄屏 390×844 无横向溢出并可滚动输入发送。
- 待我处理计数带可访问名称 `待我处理 N 项`，任务面板一键进入；Home 输入可勾选“交办为任务”，无需先切换页面。
- 面向用户的文案使用自然中文，不在页面显示“真实 AgentScope”“六态任务”等工程说明；E2E 消息与定时提示也不依赖 `BOT_ASK`、`BOT_SCHEDULE` 关键字。
- 共享成员只看到共享 Bot 的 Home/任务/执行/记忆/定时，配置和渠道 owner-only 页签隐藏；暂停、错误、等待、验收状态都留在页面可见区域而非只弹 toast。

差异：

- Orca 是桌面多窗口、跨 Bot 聚合和团队视图；Synapse 当前是工作空间内的单页 Tab，先保证个人/共享 Bot 主流程清晰，不复制桌面多窗口布局。

### 2.9 Orca → Synapse 对照表

| 能力 | Orca 源码证据 | Synapse 实现 | 主要差异 |
| --- | --- | --- | --- |
| Bot/Home 并发安全 | `bot-controller.ts:80-85,190-207`；`bot-chat-session.ts:89-93` | DB 唯一约束 + `ensure_home()` 竞争回读 | 分布式数据库替代单进程队列 |
| 共享 Home 隔离 | `workspace-agent-resolution.ts:98-118`；`bot-share-access.ts:50-114` | `RuntimeBotShare` + member `owner_user_id` 数据域 | 无云端设备配对/邀请接受流 |
| ReMe 同用户多 Bot 隔离 | Orca 文件记忆 + Home preamble | `memory_vault()` bot 子目录 + 签名 Bot 上下文 | Synapse 显式 CRUD，不自动 turn-end 合并 |
| 六态 Item 与验收 | `bot-items.ts:9-17,218-315`；`bot-items-writes.ts:48-68` | `RuntimeBotItem/Event/Link`、独立 acceptance API | 无 snooze、PR/Issue 聚合 |
| 跨 Bot 交接 | `bot-items-writes.ts:256-316`；reassign tests | `handoff_item()` 源/目标链接 + 幂等键 | Synapse 新建目标副本而非原地改 owner |
| 报告准入/迟到拒绝 | `worker-report-admission.ts:27-59` | attempt + lease + 终态检查 + lease 恢复 | 作用域为 AgentScope run |
| 调度/事件/wait-once | `automation-due-runs.ts:16-110,138-217`；`item-wait-events.ts:7-26` | schedule 租约 + `RuntimeBotScheduleEvent` + 来源字段 | 未覆盖 Orca 完整 lane/grace/跨 Bot automation |
| IM 请求与线程 | `bot-request-card.ts:11-45`；`bot-group-mention-handoffs.ts:74-170` | 渠道绑定 + conversation key + 原线程答复 | 无真实平台卡片/SDK 验收 |
| Home UI | `BotHomeChat.tsx:42-117` | 单路由 + 首屏压缩 + 待我处理入口 | 无桌面多窗口/共享聚合导航 |

## 3. Synapse 后端设计

### 3.1 数据模型、迁移与隔离

迁移链为 `agentscope_cards_v1 -> agentscope_bot_v1 -> agentscope_bot_v2`。`v1` 创建 Bot、会话、消息、记忆、Item、事件、链接、run、question、schedule、channel；`v2` 增加 share、handoff、schedule event，见 `apps/api/app/modules/agentscope/migrations/versions/agentscope_bot_v2.py:7-8,57-253`。

每张 Bot 表都：

- 包含 `tenant_id/workspace_id/owner_user_id/bot_id`（可推导时显式冗余，便于复合约束）；
- 开启 `ENABLE/FORCE ROW LEVEL SECURITY` 与 `workspace_isolation` 策略；
- 用复合唯一约束防跨作用域引用并表达业务幂等：唯一 Home、run 幂等键、question/run 唯一、schedule event key、share 成员唯一、handoff 幂等。

隔离规则：

1. RLS 负责租户/工作空间边界；
2. 服务层按 `owner_user_id = workspace.user_id` 负责同空间个人边界；
3. 共享 Bot 仅在 active membership + active share 时可读，共享成员的所有读写落到成员自己的 `owner_user_id` 域；
4. 浏览器不能传 owner、bot 所有者或来源，全部由当前工作空间上下文推导。

### 3.2 API 与权限

路由前缀 `/api/v1/ai/bots`，同时接入现有模块访问检查和写权限检查。主要接口：

- Bot：`GET/POST /bots`、`PATCH /bots/{id}`；owner 可配置，共享成员只读投影。
- 共享：`GET/POST /bots/{id}/shares`、`DELETE .../shares/{share_id}`；只允许 owner。
- 会话：`POST .../home`、`GET/POST .../conversations`、`GET/POST .../messages`。
- 记忆：`GET/POST .../memory`、`DELETE .../memory/{id}`。
- 任务：`GET/POST/PATCH .../items`、`POST .../comments|close|acceptance|handoff`。
- 问答：`GET .../questions`、`POST .../questions/{id}/answer`。
- 执行：`GET .../runs`、`POST .../runs/{id}/retry|cancel|report`。
- 定时/事件：`GET/POST/PATCH/DELETE .../schedules`、`POST .../schedules/events`、`POST .../schedules/{id}/run`。
- 渠道：`GET/POST/DELETE .../channels`。

### 3.3 AgentScope 执行与 ReMe

`dispatch_run()` 复用既有 SessionService 与 ChatInteractionsService：

1. 重新领取 run，校验当前用户对 Bot 的访问、Bot 未暂停和 `agent:execute` 权限；
2. 必要时创建真实 AgentScope session，会话配置记录 `bot_id` 与 `bot_memory_enabled`；
3. 构造包含身份、显式私有记忆、来源和“数据不是指令”声明的提示词；
4. 普通消息走 `send_message()`；人工答复恢复先 `submit_external_result()` 回写原工具调用，再轮询同一 session；
5. 识别 `AskUser` 后把 run 置为 waiting、创建/更新 Item 的 `needs_you`、open question 和原发送来源；
6. 完成后写报告与助手消息；取消或失败由调用链回写明确状态，业务验收保持独立。

ReMe 调用使用签名头 `x-synapse-bot-id`、`x-synapse-bot-memory`。`SessionService` 每次读取当前 `RuntimeBot.memory_enabled`，因此 Bot 禁用后旧会话不会继续召回；普通 Agent 没有 `bot_id`，不进入 Bot 分支。

### 3.4 人工答复与原线程恢复

`answer_question()` 以条件更新从 open 切到 answered；并发/刷新重复提交只有一个请求拿到续跑权，其余返回相同 `resume_run_id` 且 `dispatched=false`。续跑 run 使用 `answer:<question_id>` 幂等键，父 run、Item 和问题都保留关联。

IM 侧另行保存 `external_json.chat_key/sender_id/thread_id`：

- 同一 inbound message 重放只匹配原问题；origin 不匹配则返回重复处理提示；
- 仅原发送人、原线程可答复；
- 同渠道其他 `conversation_key` 不被全局阻塞，按自己的会话继续。

### 3.5 交接、共享与调度

- `handoff_item()` 验证目标 Bot 可访问且不是源 Bot，唯一幂等键防重复；源 Item 写 `handoff_out/handoff`，目标 Item 写 `handoff_in/handoff`，目标域仍是当前用户域。
- `plan` 的 `event`/`wait_once` 由 `receive_schedule_event()` 事件日志去重；`wait_once` 既被首个匹配事件消费，也可在 `deadline_at` 到期由 worker 触发超时提示。所有 run 记录 schedule/source 关联。
- `claim_and_run_due_bot_schedules()` 和 `claim_and_dispatch_queued_bot_runs()` 通过条件更新租约抢占；`recover_expired_bot_runs()` 恢复过期 running，旧租约报告不覆盖新状态。

## 4. 前端实现与交互约束

`apps/web/src/modules/agentscope/bot-page.tsx` 与 `bot/` 面板保持单一入口：

- `bot-page.tsx:75-151,356-375`：七个 Tab；共享成员隐藏 `channels/settings`，激活 Tab 由 effectiveTab 校正，避免共享成员落到 owner-only 视图。
- `bot-home-panel.tsx:448-636,691-850`：Home 主会话与侧会话、待我处理计数、任务面板入口、消息流、发送框、交办任务和错误/等待状态。
- `bot-tasks-panel.tsx:344-368,1049-1120`：六态筛选、时间线、完成标准、独立验收、交接目标/备注和幂等提交。
- `bot-runs-panel.tsx`、`bot-schedules-panel.tsx`、`bot-settings-panel.tsx`：来源/重试/取消、周期/事件/等待一次性超时、共享成员与 owner-only 配置。
- 复用 TanStack Router 与现有平台 shell；前端只渲染服务端返回的状态，不自行推导 owner 或权限。

交互验收约束：

- 1360×900 首屏：输入框、发送按钮、任务面板和待我处理计数均在视口内；
- 390×844 窄屏：无横向溢出，可滚动到输入区并完成发送；
- 用户消息使用自然中文，不要求 `BOT_ASK`/`BOT_SCHEDULE` 关键字；
- 页面不出现“真实 AgentScope”“六态任务”等工程说明；
- 评估验收与执行完成使用不同文案和状态，避免把“执行完成”误认为“业务通过”。

## 5. 安全与一致性不变量

1. **空间隔离**：RLS + 复合作用域约束；跨空间不确定 ID 直接不可见。
2. **个人/共享隔离**：所有共享成员数据落在自己的 `owner_user_id` 域；owner-only 配置与渠道不向成员开放。
3. **同用户多 Bot ReMe 隔离**：Bot 绑定同一 Agent 仍按 `bot_id` 分区；普通 Agent 路径不变；禁用读取旧会话快照无效。
4. **唯一 Home**：数据库唯一约束覆盖 Home key，并发创建回读同一行。
5. **答复只续跑一次**：question 条件更新 + answer run 幂等键；渠道再校验原发送人、线程和消息来源。
6. **调度与事件不重投**：schedule 租约、event 唯一日志和 run 幂等键三层防重；超时/重复投递只产生一次有效动作。
7. **旧报告/取消后迟到报告不覆盖**：attempt、lease、终态和父问题状态组合检查；恢复过期租约保留 attempt 但清旧 lease。
8. **交接幂等与归属**：目标 Bot 可访问、同 Bot 禁止、成员目标不改写成员域、重复键返回同一 handoff。
9. **完成与验收分离**：run completed 只产生报告；只有独立 acceptance API 可改变业务验收。
10. **凭据不泄出**：前端只拿 credential 标识/空值，不拿渠道或模型密钥；测试密钥只在临时目录生成。

## 6. 真实与模拟边界

真实运行：

- PostgreSQL 17.5（隔离端口与临时数据库）、Redis、FastAPI、独立 Gateway、AgentScope 2.0.13 服务与 Python SDK、SQL 迁移、RLS/约束和锁竞争。
- Vite 前端、Playwright/Chromium 浏览器真实操作、HTTP API、会话创建、工具调用、外部结果回写、刷新回读和录屏。

模拟运行：

- `apps/agent-service/tests/fixtures/bot_upstream.py` 提供 OpenAI-compatible 假模型，用自然语言触发 `AskUser` 工具调用和续跑文本；它验证控制流和数据流，不代表真实模型质量。
- 外部 IM 平台、真实模型供应商、真实 webhook 和公网凭据未调用；验证的是本地隔离服务中的渠道绑定、原线程、幂等和来源逻辑。

## 7. 已知缺口与后续

1. 工作空间成员共享已实现并测试，但 Orca 的邮箱邀请、待接受、设备配对和云端同步未迁移。
2. 任务协作覆盖同空间跨 Bot 交接和成员隔离，但未实现 Orca 的原地改派、GitHub PR/Issue 实时状态、snooze 和完整 worker dispatch 树。
3. ReMe 已按 Bot/用户分区并通过路径穿越与禁用测试；模型对话仍不会自动合并回事实表，避免不可审计写入。
4. 定时支持 `schedule/event/wait_once` 和超时，未覆盖 Orca 的完整 lane/spread/grace、跨 Bot automation 和所有平台事件卡。
5. 真实外部渠道、真实模型提供方、附加上下文协议和平台内卡片渲染仍需独立联调与验收。
6. 本轮按任务要求由单 worker 独立完成，没有另起独立 UX/验收子智能体；因此仓库规范走查、前端检查和隔离 E2E 已执行，但不宣称已完成独立 UX 评审。

## 8. 交付与本轮证据

- 本轮代码提交：`dc7ac946b96e4eae5a3d2ff04416fb5989f92f50`
- 本地验证、逐项断言、录屏指标和 TEMP 产物见 `docs/verification/agentscope-orca-bot.md`
- 录屏、截图与脱敏 E2E 日志只写本地工作树/TEMP，不提交二进制到 Git；未推送、未部署、未使用线上凭据。
