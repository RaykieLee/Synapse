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

## AgentScope 页面补齐

| 验收项目 | 结果 |
| --- | --- |
| 导航与界面 | Chromium 经正常登录打开工作空间内 12 个入口，验证创建知识库、添加文档、按正文检索和删除知识库。 |
| 多轮对话与凭据 | 模拟模型读取前一轮内容，另一会话保持隔离。通过重命名、级联删除、保存凭据运行和无效凭据拒绝检查。列表和响应未回显密钥。 |
| 知识、技能和 MCP | 查询命中文档正文。模拟模型收到有界摘录与所选技能指令。本地 MCP 模拟服务只返回运营配置中授权的工具。 |
| 定时任务 | 模拟模型完成手工和自动触发的任务。重复请求返回同一运行，单次计划入队后结束。 |
| 渠道和语音 | 渠道 Webhook 加密保存，拒绝非对应平台地址，接口无 URL 回显。通过浏览器语音配置的保存和读取检查。真实平台收发及实时语音留作后续验收。 |
| 作用域 | 跨空间查看、删除个人技能返回 `404`。个人资源按用户 ID 过滤，`app_runtime` 缺少合法租户与空间上下文时无法读取资源、凭据、会话和任务。 |

`verify_agentscope_workbench.py --pages` 复验流程、多轮对话和资源配置。前端生产构建、相关 ESLint 错误检查和后端 Ruff 检查通过。Manifest 与模块边界套件报告 13 项通过、2 项既有网关边界检查失败、1 项数据库专用用例本次未运行。

### 线上复验

2026-12-08 将 `a40fbd6f` 部署到 `172.16.198.71`，备份为 `/data/synapse/backups/agentscope-a40fbd6f`。升级至 `agentscope_schedule_runtime`，复用现有 PostgreSQL、Redis、独立模型网关、调度进程和 Agent Worker。发布包的镜像 ID 与七个运行服务逐一匹配，API、Web、网关均健康。发布镜像缺少 OCI revision 标签，实际版本通过镜像 ID 与构建清单核对。

正常登录后的 `/menus/me` 返回全部 12 个工作空间入口，Web 地址可加载。使用临时模拟模型通过团队、目标、SOP、多轮对话、知识与技能、个人凭据、渠道配置及单次定时任务的 API 验收。验收后移除临时模型容器及配置。真实推理服务、外部 MCP 和渠道账号仍需各自联调。
