# 网关 Agent 评估与路由组直连验证报告

- **日期**：2026-12-17
- **分支**：`feat/fast-vben-on-synapse-ui`
- **来源 bundle**：`synapse-gateway-agent-eval-and-route-linkage.bundle.zip`
- **Cherry-pick 后代码提交**：`5e8f88c`（原 `b256a40`）、`be37ff4`（原 `538b66c`）、`f62826e`（验证修复）
- **代码提交**：`f62826ebdccfa94066605c1a7f4c7f7e8154e9e5`
- **清单提交**：`4da7e75`
- **Manifest digest**：`sha256:e17781c149007a8440a238f21177d141707cc8bce769bcae84803d83d7dfd565`
- **部署主机**：`aegixwork-langfuse-2`（`172.16.28.5`）
- **Web 地址**：`http://172.16.28.5:5173`

---

## 1. 合并内容

### 1.1 Agent 评估评分与用量页卡片

- 新增 `apps/api/app/modules/gateway/domain/agent_evaluator.py`，按 Magpie 口径计算 100 分能力分（缓存 35、起步 25、增速 20、可靠性 20）、4 个评分维度和诊断标签。
- 扩展 `context_analyzer.py` 与 `admin_service.get_usage_context`，在 `GET /internal/admin/usage/context` 返回 `agents` 和会话 `compacts`。
- 前端新增 `AgentEvaluationCard`，并在 `UsagePage` 展示 Agent 评估卡片、维度条、诊断标签、提示词构成与最新请求入口。

### 1.2 网关路由组直连 Agent（免 API Key）

- Agent 的 `default_credential_id` 支持为空；`GET /api/v1/ai/models` 在无凭据时直接返回已启用的 Gateway 路由组，标记为 `source=route_group`。
- 会话、Agent 创建/更新和定时任务支持无凭据的路由组绑定；执行前通过 Workspace Route 托管 Key 签发短期执行令牌，不保存用户长期 API Key。
- `POST /internal/admin/execution-tokens` 新增 `use_workspace_route=true` 路径；Gateway `/v1/models`、`/v1/chat/completions` 和 `/v1/embeddings` 支持执行令牌解析与 workspace 绑定校验。
- 前端模型选择器新增“网关路由组（免密钥）/自定义凭据密钥”切换，并将路由组作为可选项展示。

### 1.3 部署前验证修复

- 修复 `agent_evaluator.py` Ruff 告警（`Sequence` 导入与闭包循环变量问题）。
- 修复 `session_service.py` 未使用导入。
- 修正新增路由组联动测试的 `WorkspaceContext` 夹具字段。
- 修复前端 `i18n` 服务端快照未读取当前 locale 导致英文组件测试失败的问题。
- 修复 `model-selector.tsx` 在 effect 中同步 `setState` 的 ESLint 错误，改为派生有效绑定模式。

---

## 2. 本地验证

| 检查项 | 命令/范围 | 结果 |
| --- | --- | --- |
| 后端 Ruff | `apps/api` 的 `app/modules/gateway`、`app/modules/agentscope` 及两个新增测试文件 | `All checks passed!` |
| 后端 Pytest | Gateway 与 AgentScope 10 个测试套件，排除 2 个需要实时 PostgreSQL 的用例 | `90 passed, 2 deselected` |
| 前端测试 | `apps/web`：`pnpm.cmd run test` | `28 passed (28)`；`140 passed, 7 skipped (147)` |
| 前端构建 | `apps/web`：`pnpm.cmd run build` | 退出码 `0`，`2605 modules transformed` |
| 前端 Lint | `apps/web`：`pnpm.cmd run lint` | `0 errors, 97 warnings` |
| 差异检查 | `git diff --check` | 退出码 `0` |

清单与 OpenAPI 已基于代码提交 `f62826e` 重新生成；`gateway` OpenAPI 类型新增 Agent 评估相关类型与会话 `compacts` 字段。

---

## 3. `langfuse-2` 部署

### 3.1 镜像与标签

三个镜像均为 `f62826e` 版本，统一带版本标签：

- `synapse/api:f62826e`
- `synapse/web:f62826e`
- `synapse/agent-service:f62826e`

镜像标签 `org.opencontainers.image.revision` 为 `f62826ebdccfa94066605c1a7f4c7f7e8154e9e5`，`io.synapse.manifest-digest` 为上述 manifest digest，`io.synapse.edition` 为 `items`。

升级前配置备份：`/data/app/lgdg/synapse-release/backup-f62826e-20261217-111451/`（`compose.yml`、`compose.override.yml`、`.env`）。部署未执行 `docker compose down -v`，PostgreSQL 与 Redis 数据卷保持保留。

### 3.2 升级过程

`prestart` 与 `agent-migrate` 均退出码 `0`；Alembic heads 保持一致：

- platform：`f0d7c2b9e4a6`
- gateway：`gateway_balance_request_headers`
- agentscope：`agentscope_m2_5_knowledge`
- items：`items_add_workspace_scope`

---

## 4. 线上验证

### 4.1 服务健康与入口

- 核心容器均为 `Up`：API、Web、Model Gateway、Agent Service、PostgreSQL、Redis、三个 Worker 及 Agent 独立数据库/Redis 正常；同机 `supervision-business-supervision-business-1` 保持 healthy。
- `GET http://127.0.0.1:8000/api/v1/utils/health-check` → `200 application/json`
- `GET http://127.0.0.1:8011/health` → `200 application/json`
- `GET http://172.16.28.5:5173/` → `200 text/html`
- `GET http://172.16.28.5:5173/v1/models`（无鉴权）→ `401 application/json`
- API 容器 `/app/build/build-manifest.json`、线上 `/api/v1/platform/modules/manifest` 与 Web bundle 中的 `source_revision`、`manifest_digest` 完全一致。

### 4.2 Agent 评估真实数据

通过线上 Model Gateway 的 `/internal/admin/usage/context?period=all`（携带内部签名头及真实租户）查询现有请求数据：

- HTTP `200`，返回 `agents=3`、`sessions=7`
- Top Agent：`requests=25`、`score=57`、`grade=fair`，包含 `4` 个评分维度与 `5` 个诊断标签

该结果验证了新评估逻辑已加载并能在真实 PostgreSQL 请求记录上产出完整评分结构。

### 4.3 路由组直连链路

使用线上 Model Gateway 的 `/internal/admin/execution-tokens` 以 `use_workspace_route=true` 签发短期执行令牌，并调用 `/v1/models`：

- 执行令牌签发成功，TTL 为 `60s`
- `/v1/models` 返回 `object=list`
- 返回 7 个模型，包含路由组 `deepseek-v4-1-flash-1214` 及该路由组对应的上游模型
- 按设计懒创建 1 个系统托管 `Workspace Route` Key，未触碰现有用户 Key

---

## 5. 局限与后续

- 本轮线上验证覆盖 HTTP 服务、真实数据库评估输出和路由组执行令牌链路；未进行真实浏览器点击/移动端截图级验收，也未发起新的真实上游 LLM 对话。
- 本次两个新提交未新增数据库迁移，升级后沿用既有迁移 head。
- 前端组件与选择器逻辑已有单元/构建验证，真实多角色浏览器交互仍可在后续发布验收中补测。
