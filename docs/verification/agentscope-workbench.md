# 智能体工作台验收

本地验收使用 Docker 隔离的 PostgreSQL 17、Redis、Synapse API、模型网关和独立 Worker。执行器使用锁定提交的 AgentScope。模型响应由验收专用的 OpenAI 兼容服务生成，完整经过网关、AgentScope 和持久化队列。

| 验收路径 | 本地结果 |
| --- | --- |
| `TeamPipeline` | 负责人调用 `TeamAssign`，成员返回计算结果，负责人使用该结果汇总。用 `Last-Event-ID` 重连，收到游标之后的事件。 |
| `GoalPipeline` | 验收者驳回第一份报告。执行者根据反馈修正后，验收者给出 `pass`，记录保留两次验收。 |
| SOP | 第一步进入待确认，重启 Worker 后继续运行。第二步读取第一步的交接内容，通过可选验收者检查。重复确认返回 `409`。 |
| 作用域和幂等 | 同一 `request_id` 返回同一运行。有效的另一个空间中，列表为空，直接读取、订阅或取消原空间运行均返回 `404`。`app_runtime` 无空间上下文时无法读取业务表数据。无效请求响应不回显网关密钥。 |

复验脚本为 `apps/api/tests/modules/verify_agentscope_workbench.py`，模型替身为 `apps/api/tests/modules/agentscope_provider_fixture.py`。在隔离环境中用 `--checkpoint-file` 启动第一段，确认运行停在待确认后重启 Worker，再用 `--resume` 验证恢复和交接。
