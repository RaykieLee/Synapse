# AgentScope 2.0.13 P0 验证报告

日期 2026-12-19。分支 `feat/fast-vben-on-synapse-ui`。本报告记录实施者本机复跑，独立 UX 和独立验收由协调端安排。

## 浏览器证据

最终录屏为 8,610,334 字节，SHA-256 为 `3605d84e9d146664d9ecd7441f51e9dcb8c9fa3551bb4e8cd6d1c7b2c12a780b`。

Playwright 1.59.1 使用本机 Microsoft Edge（Chromium），启用 `recordVideo`，桌面视口 1360 × 900。录屏在 `D:\Projects\Synapse\docs\verification\artifacts\p0\p0-agentscope-browser.webm`。录制目录按仓库现有规则忽略，证据保留在本机。

| 场景 | 验证点 |
| --- | --- |
| 基础对话 | 从聊天 UI 发送消息，收到 AgentScope 文本增量与完整回复。 |
| 工具审批 | 允许与拒绝各走一次。UI 请求保留原生 reply ID、工具名和输入。两种决策均产生对应续跑输出。选取原生建议规则后，同一私有会话再次调用无需重复确认。 |
| AskUser | 两道问题分别用单选和自由文本回答。断言 `POST /external-results` 及结构化结果，随后收到包含答案的续跑。 |
| 队列与引导 | 慢生成期间排入三条消息，编辑、重排、删除，再引导当前回复。验证引导内容被消费，并收到剩余队列消息的下一轮回复。 |
| 后台任务 | 在面板打开运行中条目。验证完成状态和输出、取消请求和最终取消状态、失败状态与错误摘要。 |

浏览器使用真实 Synapse 登录接口取得隔离本地账号会话，再写入浏览器存储，从聊天页面执行交互。运行链路是 Vite Web → Synapse FastAPI → HMAC 签名的 AgentScope 2.0.13 HTTP/SSE。真实 Model Gateway 请求确定性的本地 OpenAI-compatible 模拟上游。两个无外部副作用的测试工具由测试工厂通过 AgentScope 扩展点登记，生产工厂不会注册它们。原生会话、队列、任务卸载及状态均运行于真实 PostgreSQL 和 Redis。本次未使用真实外部模型账号、外部 MCP 或 Kubernetes。

## 接口与权限

- `POST /api/v1/ai/sessions/{id}/approvals/{approval_id}` 接受 `reply_id`、工具调用及批准决策，并经原生 `POST /chat/` 提交 `UserConfirmResultEvent`。续跑前仅采用已暂停调用的工具名称、输入与原生建议，允许规则写入该私有会话的原生权限上下文。工作空间级显式限制继续生效。HTTP 返回表示触发已提交，执行结果由 SSE 确认。
- `POST /api/v1/ai/sessions/{id}/external-results`（202）发送 `ExternalExecutionResultEvent`，带 `ToolResultBlock.metadata.answers`。普通消息及续跑都声明 `client_builtin_tools: ["AskUser"]`。
- 会话下 `GET /queue`、`PATCH /queue/order`、`PATCH /queue/{item_id}`、`DELETE /queue/{item_id}`、`POST /queue/{item_id}/steer` 使用私有会话绑定。UI 按运行 ID 引导，刷新服务器队列快照，并在发生冲突时保留可重试提示。
- `GET /api/v1/ai/background-tasks` 可按会话筛选。`GET /{task_id}` 和 `POST /{task_id}/cancel`（202）要求相同派生运行所有者，取消还要求 `agent:execute`。AgentScope 原生任务路由只读，详情中的输出来自该私有会话已保留的文本提示。取消通过原生任务取消总线异步执行。未保留、尚未写入或非文本输出在面板中可能不可用。
- AgentScope 通过 Redis 中按运行所有者与会话范围保存的已验证上下文，将租户、空间、操作者和工作空间工具策略传给异步执行。API 仍无 AgentScope Python 依赖，模型继续经 Gateway。未实施 SOP、Pipeline 或 RealtimeAgent。

## UX 取舍

审批和 AskUser 放在对应流末尾。审批可展开查看建议规则，按钮标明单次、拒绝与会话内始终允许。AskUser 使用原生单选、多选和自由文本控件，完整回答后提交。只读权限继续可见，写操作禁用。提交错误在原卡片内显示，输入保留。窄屏用换行按钮和可滚动的队列，后台任务使用可关闭的抽屉与命名区域。录屏覆盖桌面交互。窄屏和屏幕阅读器体验仍待独立验收。

## 执行记录

| 工作目录 | 命令 | 结果 |
| --- | --- | --- |
| `apps/agent-service` | `.venv/Scripts/python.exe migrate.py` | PostgreSQL 17.9 隔离原生数据库迁移成功。 |
| `apps/agent-service` | `.venv/Scripts/python.exe -m pytest tests -q` | 29 通过，包含实际安装的 2.0.13 契约。 |
| `apps/api` | `.venv/Scripts/python.exe -m app.platform.provision_db_roles`、`.venv/Scripts/python.exe -m app.modules.migrate --edition items`、再次 provision 后用运行角色执行 `.venv/Scripts/python.exe -m app.initial_data` | 完成 PostgreSQL 17.9 初始化。当前分支平台表在 `public`，34 张 RLS 表均为 FORCE。主库 `agentscope` schema 15 张 RLS 表均为 FORCE。API 运行角色为非超级用户且无 BYPASSRLS。 |
| `apps/api` | PowerShell `$files = Get-ChildItem tests/modules/test_agentscope_*.py \| ForEach-Object { $_.FullName }`，随后 `.venv/Scripts/python.exe -m pytest -q $files` | 36 通过，包括签名请求体、三种审批、AskUser、队列、后台任务，以及 API 的个人会话隔离与写权限测试。 |
| 仓库根目录 | `node scripts/generate-openapi.mjs --edition items` | OpenAPI 类型与 `build-manifest.ts` 已生成。 |
| `apps/web` | `npm.cmd exec --yes --package=pnpm@10.32.1 -- pnpm exec tsc -b` | TypeScript 类型检查通过。 |
| `apps/web` | `npm.cmd exec --yes --package=pnpm@10.32.1 -- pnpm test` | 28 个测试文件，138 通过，7 跳过。 |
| `apps/web` | `npm.cmd exec --yes --package=pnpm@10.32.1 -- pnpm build` | 生产构建通过。Vite 报告应用包高于 1 MB 的既有体积阈值。 |
| `apps/web` | `$env:P0_BROWSER_CHANNEL='msedge'`，随后 `node tests/verification/p0-agentscope-e2e.mjs` | 退出码 0，实际浏览器用例全部通过。 |

签名边界冒烟从本机未签名调用 AgentScope `GET /background-tasks` 返回 401。主库与原生 AgentScope 数据库独立，后者继续采用 ADR 0004 的应用层隔离。

## 本地复跑入口与范围

使用与生产分开的数据库、Redis 及临时凭据。数据库 `synapse_p0`、`agent_p0` 使用 PostgreSQL 端口 15449。Redis 端口 16479，API 使用 DB 0，原生运行服务使用 DB 2。`P0_FIXTURE_DIR` 默认是系统临时目录下的 `synapse-p0-e2e`，需有本地账号 `p0@example.com` 对应的 `login-password` 文件。启动 API 与 Gateway 要使用相同的本地密钥和数据库运行角色，API 与 AgentScope 要共享本地内网签名凭据。浏览器录像需安装 Playwright 对应的 FFmpeg。

| 服务 | 工作目录及启动命令 |
| --- | --- |
| Synapse API | `apps/api` 中执行 `.venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 18010`。 |
| Model Gateway | `apps/api` 中执行 `.venv/Scripts/python.exe -m uvicorn app.modules.gateway.standalone_app:app --host 127.0.0.1 --port 18011`。 |
| AgentScope | `apps/agent-service` 中将 `PYTHONPATH` 设为当前目录，再执行 `.venv/Scripts/python.exe -m uvicorn p0_e2e_runtime:create_runtime --app-dir tests/fixtures --factory --host 127.0.0.1 --port 18012`。可信本地 workspace 保持禁止危险工具。 |
| 模拟上游 | 同一 AgentScope 目录和 `PYTHONPATH` 下执行 `.venv/Scripts/python.exe -m uvicorn p0_e2e_runtime:upstream --app-dir tests/fixtures --host 127.0.0.1 --port 18013`。 |
| Web | `apps/web` 中将 `VITE_API_PROXY_TARGET` 设为 `http://127.0.0.1:18010`，再执行 `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 15173 --strictPort`。 |

P1 前仍需独立复验生产沙箱、真实模型、长队列凭据续期、浏览器刷新后的会话恢复、移动端及多 worker 故障恢复。短期执行令牌继续沿用现有 TTL。测试覆盖了普通运行和同页恢复，未把长时间等待后的后台自动唤起标为已验收。没有向远端推送，也没有提交 Git。
