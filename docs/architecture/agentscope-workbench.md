# Synapse 智能体集成与部署

## 集成方式

| 方式 | 优势 | 代价 |
| --- | --- | --- |
| 独立 AgentScope 服务，通过 HTTP 或 A2A 集成 | 上游应用和 Synapse 可独立升级、扩容和回滚 | 需要维护跨服务身份、资源归属、流式事件和审计。工作空间页面要对接两个服务的接口。 |
| 在 Synapse FastAPI 中挂载 AgentScope ASGI 应用 | 复用上游现成的 API 与管理功能，可使用同一入口 | 上游的运行生命周期、存储和路由与 Synapse 紧密耦合。需要逐个补齐 session、team、SOP 和后台任务的空间权限。 |
| Synapse DDD 模块与独立 Worker，使用固定版本的 AgentScope 库 | 复用原生 `TeamPipeline`、`GoalPipeline` 和 `SOPEngine`。Synapse 管理权限、任务、工作台和历史。Worker 可独立扩容。 | Synapse 负责队列、检查点与恢复适配，升级库时需复验三条链路。当前交付采用此方式。 |
| 将 fork 源码直接纳入 Synapse 仓库 | 可以直接改执行器、模型、工具和持久化实现 | 每次上游更新都要处理源码合并、依赖漂移和两个项目的版本维护。 |

调度和执行可以用 PyPI 包拆分。Synapse API 负责排队，Worker 通过库的 pipeline 接口处理任务。包的选择取决于发布版本是否包含所需接口。本版锁定私有 fork 的 Git 提交，构建时由已获授权的 checkout 生成 wheel。升级时更新提交和依赖锁，再复验检查点与三个原生流程。

## 工作台与数据归属

- 入口为工作空间侧栏的「智能体工作台」，路由为 `/w/:workspaceId/agents`。前端有独立模块，随 Synapse Web 发布，使用既有空间守卫。
- 流程配置在同一空间共享。配置权限为 `agent:configure`，流程作者或空间管理员可编辑、删除。租户角色需要 `agent:read` 才能访问工作台，需要 `agent:execute` 才能发起和管理自己的运行。
- 运行输入、结果、人工确认及进度仅向发起人开放。业务表通过 PostgreSQL 强制行级策略限制租户和空间。Worker 队列表只保存运行、租户、空间 ID 与租约，便于领取后进入对应的空间事务。
- 启动记录保留流程快照。多次提交同一请求 ID 归到同一运行。Worker 使用数据库租约限制同一运行只被一个执行实例领取，并定期重查空间权限。执行中断后，租约到期会把该运行标为失败，用户可发起新运行。
- 人工确认保存各参与者的状态、流程快照及管线进度。确认后恢复原 `reply_id`；等待期间可重启 Worker。执行者可看到历史进度并停止自己的运行。
- 工作台填写该租户的模型网关密钥及路由标识。绑定空间的密钥仅可用于对应空间。密钥加密后暂存在排队和运行记录中，运行结束或暂停即清除；恢复时再次提交。真实供应商应支持工具调用和流式 Chat Completions。

## AgentScope 页面

| 工作空间路由 | 功能与数据归属 |
| --- | --- |
| `agents`、`agent-library`、`sop` | 流程工作台、智能体定义、独立 SOP 配置与运行。定义在工作空间共享，运行记录归发起人。 |
| `chat`、`sessions`、`credential` | 多轮会话、历史、会话管理和网关凭据。按租户、空间、本人隔离，浏览器只读取凭据名称。 |
| `knowledge` | 工作空间知识库、UTF-8 TXT 和 Markdown 导入、预览、关键词检索。在对话中选取知识库，由 PostgreSQL 检索并提交有界摘录。 |
| `skills`、`mcp` | 个人文本技能和授权 MCP 服务挂载。对话中显式选择资源，技能作为提示词，MCP 通过 AgentScope 的 HTTP 适配器加载。 |
| `schedule` | 个人单次或周期任务和立即运行。现有 `schedule-worker` 负责入队，每次重验所有者权限，独立 Agent Worker 负责运行。 |
| `channel`、`voice-profile` | 个人渠道配置支持加密存储飞书、钉钉和 Discord 机器人 Webhook，用户确认后发出消息。语音配置使用浏览器音色和语速，可试听和朗读回复。 |

MCP 服务由运营人员在 API、`agent-worker` 的 `AGENTSCOPE_MCP_CATALOG` 配置中按租户和空间授权。目录条目包含 `id`、`title`、`tenant_id`、`workspace_id`、`url`、`tools` 和可选 `bearer_token`。界面只展示服务名称和授权工具。知识库和技能不需要新建中间件。旧应用的会话和资源数据迁移、向量索引、外部技能市场、双向渠道和实时语音属于后续接入范围。

## 构建与上线

在 Synapse 根目录准备运行时和生成构建产物。`<fork-checkout>` 指向已获取锁定提交的 AgentScope checkout。使用 Linux/amd64、Python 3.14 镜像。

```powershell
node scripts/prepare-agentscope-runtime.mjs <fork-checkout>
node scripts/build-edition.mjs --edition items
docker compose --profile agentscope up -d --build
```

远端发布可设置 `AGENTSCOPE_RUNTIME=1` 并执行 `node scripts/build-edition.mjs --edition items --images`。API、独立 `agent-worker` 和模型网关可共用同一镜像标签，通过不同启动命令部署。Worker 命令为 `python -m app.modules.agentscope.worker`，连接现有 PostgreSQL，并通过 `GATEWAY_BASE_URL` 调用现有网关。发布前运行 `prestart` 执行模块迁移、授权及菜单初始化。上线后在租户配置授权范围，并通过工作台验证带工具调用的路由。

控制面接口位于 `/api/v1/ai`，包括 `workflows`、`runs`、`sessions`、`credentials`、`resources` 与 `schedules`。事件流支持 `Last-Event-ID`，确认与停止分别为 `/runs/{id}/confirm` 和 `/runs/{id}/cancel`。资源正文、模型凭据、渠道凭据和运行结果按各自的数据归属授权。
