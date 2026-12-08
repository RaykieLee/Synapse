# 智能体工作台验收

本地验收使用 Docker 隔离的 PostgreSQL 17、Redis、Synapse API、模型网关和独立 Worker。执行器使用锁定提交的 AgentScope。模型响应由验收专用的 OpenAI 兼容服务生成，完整经过网关、AgentScope 和持久化队列。

| 验收路径 | 本地结果 |
| --- | --- |
| `TeamPipeline` | 负责人调用 `TeamAssign`，成员返回计算结果，负责人使用该结果汇总。用 `Last-Event-ID` 重连，收到游标之后的事件。 |
| `GoalPipeline` | 验收者驳回第一份报告。执行者根据反馈修正后，验收者给出 `pass`，记录保留两次验收。 |
| SOP | 第一步进入待确认，重启 Worker 后继续运行。第二步读取第一步的交接内容，通过可选验收者检查。重复确认返回 `409`。 |
| 作用域和幂等 | 同一 `request_id` 返回同一运行。有效的另一个空间中，列表为空，直接读取、订阅或取消原空间运行均返回 `404`。`app_runtime` 无空间上下文时无法读取业务表数据。无效请求响应不回显网关密钥。 |
| 界面与停止 | Chromium 使用正常登录和空间侧栏打开工作台，运行历史显示 SOP 的两步交接结果。暂停领取任务后，取消排队中的运行，SSE 记录 `cancelled`。 |

复验脚本为 `apps/api/tests/modules/verify_agentscope_workbench.py`，模型替身为 `apps/api/tests/modules/agentscope_provider_fixture.py`。在隔离环境中用 `--checkpoint-file` 启动第一段，确认运行停在待确认后重启 Worker，再用 `--resume` 验证恢复和交接。

## 线上发布

`e841c91f` 已部署到 `172.16.198.71` 的 `/opt/docker/dockercompose/Synapse`，备份存放在 `/data/synapse/backups/agentscope-e841c91f`。运行迁移 `agentscope_workspace_runtime` 后，API、Web 和独立模型网关通过健康检查。独立 `agent-worker` 启动，API 与 Web 使用与版本匹配的构建清单。模型网关继续使用 `8011`，部署复用了已有 PostgreSQL 和 Redis。

线上通过正常认证，在默认工作空间运行团队派工、两轮目标验收和 SOP 人工确认。数据库中三个验收运行的最终状态均为 `completed`。验收使用临时模型替身，验收后移除了该容器、路由、网关密钥及流程配置。运行历史保留三条带 `[Agent QA]` 前缀的验收记录。现有网关供应商均使用 `mock` 协议。接入实际推理时需配置一个支持流式输出及工具调用的模型路由，再使用该租户的网关密钥运行。

发布构建、AgentScope 相关 Ruff 检查和九项 Manifest 测试通过。模块边界测试报告两项现有网关依赖违规，涉及 `control_plane_routes.py` 和 `alert_dispatcher.py`。
