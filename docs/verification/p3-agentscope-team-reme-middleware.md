# AgentScope P3 团队、长期记忆和回复中间件验收

## 环境与范围

在本机 Windows 运行独立的 Synapse API、Model Gateway、AgentScope 2.0.13 和 Vite。隔离 PostgreSQL 17.9 使用 `agent_p3` 与 `synapse_p3`，Redis 8.0.2 位于同一隔离环境。使用 Playwright 1.59.1 驱动 Microsoft Edge，以 1360 × 900 视口录制。模型响应来自本机确定性 OpenAI 兼容测试桩，使用合成凭据。测试桩也提供嵌入端点，本次 ReMe 使用关键词召回。团队工具、子会话、ReMe 文件写回与召回、追踪和预算中间件均经过实际应用链路。

## 测试命令

| 目录 | 命令 | 结果 |
| --- | --- | --- |
| `apps/agent-service` | `.venv/Scripts/python.exe -m pytest tests -q` | 54 项通过，含 4 项 P3 契约 |
| 仓库根目录 | `node apps/web/tests/verification/p3-local-service.mjs api-test` | 全部 9 个 `test_agentscope_*.py` 文件共 49 项通过，14 条弃用警告 |
| `apps/web` | `pnpm exec tsc -b` | 通过 |
| `apps/web` | `pnpm test` | 28 个文件通过，140 项通过，7 项跳过 |
| `apps/web` | `pnpm build` | 通过，Vite 提示有压缩后超过 1,000 kB 的分块 |
| 仓库根目录 | `node apps/web/tests/verification/p3-agentscope-e2e.mjs` | 四个浏览器场景通过，无页面脚本异常，录制回放到结束 |

复验使用本机 npm 缓存中的 `pnpm.cmd` 执行前端命令。

## 逐项证据

| 场景 | 证据与结果 |
| --- | --- |
| AgentData v2 | Edge 新建、编辑并重载智能体配置，确认 `chat_config`、权限模式、团队、ReMe、追踪及预算持久化。API 测试覆盖五种权限模式与无效输入。独立服务契约验证 SDK 嵌套配置和旧字段兼容性。 |
| 团队与子会话 | Leader 通过 `TeamCreate`、`AgentCreate` 与 `TeamSay` 委派工作。成员 `spectrograph` 通过 `TeamSay` 回复，面板显示成员、回复与子会话文本。跨工作区读取和未知成员均返回 404。契约覆盖成员上限及禁用工具。 |
| ReMe | 会话 A 发送仅本轮生成的合成事实，真实 ReMe 写入 Markdown 卡片并发布保存事件。会话 B 未接收该事实，调用 `memory_search` 后在回复和长期记忆面板看到它。同账号在独立工作区执行相同检索得到空结果，API 覆盖租户、工作区和账号维度的独立作用域。 |
| 回复追踪 | 打开追踪面板核对真实 32 位十六进制 trace ID `3ce099c3220eaa0f015895131f974a6a`，4 个 span 涵盖 `invoke_agent`、`chat`、`execute_tool`。 |
| 回复预算 | 测试桩上报 720 token，跨过 500 加权 token 阈值。下一次模型调用收到禁止继续调用工具的约束及收尾提示，页面同时保留总结和预算提示。阈值到达后允许一次收尾回复，最终计数可高于阈值。 |

API 读取契约为 `GET /api/v1/ai/sessions/{id}/team`、`GET /api/v1/ai/sessions/{id}/team/{member_id}/messages`、`GET /api/v1/ai/sessions/{id}/observations` 和 `GET /api/v1/ai/memory?q=...`。测试覆盖 `Cache-Control: no-store`、读取权限、子会话归属、文本输出和私有记忆作用域。

## 缺陷、录制与复验

- 修复 `routes/agents.py` 将内部 `behavior` 字段带入公开响应的问题。修复前 API 回归有 5 项失败，修复后 49 项通过。公开响应保留展平后的行为字段。
- Windows 默认临时目录过长时，ReMe 的会话归档临时文件写入会告警。启动脚本支持 `P3_REME_ROOT`，复验设置为 `D:/synapse-p3-fixture-reme`。保留 Windows 长路径作为部署注意事项。
- 录制路径为 `docs/verification/artifacts/p3/p3-agentscope-team-reme.webm`，大小 3,841,224 字节，SHA-256 为 `41ecb5a614a68831b6b96ef7a129c063e0aaf86804d4f72dc571e8f8c8baf4d5`。Edge 播放触发 `ended`，时长 38.08 秒，1360 × 900，952 帧，掉帧 0。产物按仓库现有规则由 Git 忽略。
- 复验用 `node apps/web/tests/verification/p3-local-service.mjs` 分别启动 `api`、`gateway`、`agent`、`upstream` 和 `web`，沿用已迁移的 `%TEMP%\synapse-p3-e2e` PostgreSQL 数据目录。结束后向五个隔离应用控制台发送 Ctrl+Break，通过 `pg_ctl stop -m fast` 和 `redis-cli -p 16491 shutdown nosave` 正常关闭数据库和缓存。复查确认七个端口 `15461`、`16491`、`18220`、`18221`、`18222`、`18223`、`15284` 均无监听，未发现残留的 P3 进程。

真实模型供应商、向量召回及 K8s 沙箱仍待专项验收。本次模型阶段使用模拟响应，未评估召回质量、多用户并发和生产追踪导出。未执行 Git 提交或推送。
