# AgentScope 会话流 `agent_id` 修复与 `langfuse-2` 部署验证（`98788a1`）

- **日期**：2026-12-16
- **分支与部署提交**：`feat/fast-vben-on-synapse-ui` / `98788a13d34777fb9f33659176d85b05f67125b9`
- **部署主机**：`aegixwork-langfuse-2`（`172.16.28.5`）
- **Web 地址**：`http://172.16.28.5:5173`
- **执行方式**：主线程直接实施、构建、部署与验证，未启用 UX / 开发 / 验收子智能体

---

## 1. 问题与根因

用户在智能体对话发送消息时看到 `Runtime rejected request` / `AgentScope stream rejected request`。

- AgentScope 2.0.12 的会话契约要求以下接口携带必填查询参数 `agent_id`：
  - `GET /sessions/{session_id}/status`
  - `GET /sessions/{session_id}/messages`
  - `GET /sessions/{session_id}/stream`
  - `PATCH /sessions/{session_id}`
  - `DELETE /sessions/{session_id}`
  - `POST /sessions/{session_id}/interrupt`
- 流式续传参数为查询参数 `after`，不使用 `Last-Event-ID` 请求头。
- 修复前，`HttpAgentScopeRuntimeClient` 未在会话请求中传递 `agent_id`，且 `PATCH` 误把 `agent_id` 放入请求体；AgentScope 返回 `422`，Synapse API 将其包装为 `503` 并返回 `AgentScope stream rejected request`。
- AgentScope 2.0.12 的 SSE 帧以 `data: {json}\n\n` 输出，事件类型位于 JSON 的 `type` 字段；前端流解析器已兼容 `data.type`。流连接按设计保持打开并支持同一会话后续运行，不因单次 `REPLY_END` 关闭上游连接。

---

## 2. 修复内容

| 范围 | 文件 | 改动 |
| --- | --- | --- |
| 运行时 HTTP 客户端 | `apps/api/app/modules/agentscope/infrastructure/runtime/http_client.py` | 请求签名 canonical query 纳入查询参数；会话状态、消息、流、更新、删除与中断请求统一携带 `agent_id` 查询参数；流式续传改用 `after` 查询参数；`PATCH` 请求体移除 `agent_id` |
| 运行时端口与业务服务 | `apps/api/app/modules/agentscope/application/runtime_port.py`、`session_service.py`、`revocation_handler.py` | 解析并传递会话绑定的 `runtime_agent_id`；兼容历史会话记录；已有会话切换智能体返回 `422 SESSION_AGENT_IMMUTABLE`；撤权/归档中断会话时同步携带 `agent_id` |
| 前端对话页 | `apps/web/src/modules/agentscope/chat/chat-page.tsx` | 切换已有会话智能体时不再 `PATCH` 原会话，而是清理当前活动流并进入新会话草稿，保留原会话 |
| 回归测试 | `apps/api/tests/modules/test_agentscope_runtime_http.py`、`test_agentscope_m1.py`、`test_agentscope_m2.py`、`test_agentscope_m2_5.py` | 使用 `httpx.MockTransport` 验证所有会话请求携带 `agent_id` query、HMAC 覆盖 query、stream 携带 `after`、`PATCH` body 不含 `agent_id`，并更新相关 Fake Runtime 断言 |

---

## 3. 本地自动化验证

- 定向 Pytest（4 个相关套件）：`16 passed`
- Ruff（`apps/api` 与 `apps/agent-service` 目标作用域）：`All checks passed!`
- `apps/web` `pnpm.cmd run build`：成功，`2607 modules transformed`
- `apps/web` `pnpm.cmd run lint`：`0 errors, 97 warnings`
- `apps/web` `pnpm.cmd run test`：`Test Files 26 passed (26)`，`Tests 133 passed | 6 skipped (139)`
- `git diff --check`：通过

---

## 4. `langfuse-2` 替换部署

### 4.1 镜像与备份

- 构建并启用以下镜像，三个镜像的 `org.opencontainers.image.revision` 均为 `98788a13d34777fb9f33659176d85b05f67125b9`：
  - `synapse/api:98788a1`（`sha256:941101be37768d836a69202fa6680f83f61e9eec343a3236d552e6967fdc644e`）
  - `synapse/web:98788a1`（`sha256:3efb45c7d0445aa04d4f70c45b40ab0da6d7ddad5063ac0a9f591cf39b6b7aec`）
  - `synapse/agent-service:98788a1`（`sha256:a65ee94f3dbf9d6b95c11d14868f60888fef2ae5f569160d8098c9cc3b9f1816`）
- 升级前已备份 `compose.yml`、`compose.override.yml`、`.env` 及升级前容器状态到：
  `/data/app/lgdg/synapse-release/backup-98788a1-20261216-141949/`
- 原地执行 `docker compose -f compose.yml -f compose.override.yml --profile agentscope up -d`；未执行 `docker compose down -v`，未删除数据库卷、Redis 卷或原有密钥；同机 `supervision-business-supervision-business-1` 保持运行且健康。

### 4.2 服务与健康检查

| 服务 | 镜像 | 状态 |
| --- | --- | --- |
| `api` | `synapse/api:98788a1` | Up / healthy |
| `web` | `synapse/web:98788a1` | Up / healthy |
| `model-gateway` | `synapse/api:98788a1` | Up / healthy |
| `agent-service` | `synapse/agent-service:98788a1` | Up / healthy |
| `db` / `agent-db` | `postgres:17-alpine` | Up / healthy |
| `redis` / `agent-redis` | `redis:8-alpine` | Up / healthy |
| `outbox-worker` / `schedule-worker` / `directory-worker` | `synapse/api:98788a1` | Up |

- `prestart` 与 `agent-migrate` 退出码均为 `0`。
- `GET http://127.0.0.1:8000/api/v1/utils/health-check` → `200`
- `GET http://172.16.28.5:5173/` → `200`
- `GET http://127.0.0.1:8011/health` → `200`
- AgentScope 容器内 `GET http://127.0.0.1:8080/livez` → `200`

---

## 5. 部署后真实 SSE 冒烟

在 `synapse-api-1` 容器内通过真实 HTTP 流程验证（未输出账号、密码或令牌）：

1. 获取滑块验证码并完成校验：`200`，`repCode=0000`；
2. 管理员登录：`200`；
3. 创建临时个人会话：`201`；
4. 调用 `POST /api/v1/ai/sessions/{session_id}/stream`：`200`，`content-type: text/event-stream; charset=utf-8`；
5. 实际收到事件序列：
   `CUSTOM → REPLY_START → HINT_BLOCK → MODEL_CALL_START → THINKING_BLOCK_START → THINKING_BLOCK_DELTA × 3 → THINKING_BLOCK_END → TEXT_BLOCK_START → TEXT_BLOCK_DELTA → TEXT_BLOCK_END → MODEL_CALL_END → REPLY_END`；
6. 聚合回复文本为 `OK`（长度 2），无 `ERROR` 事件；
7. 删除临时会话：`204`，删除后主库与 AgentScope native 库均无临时会话残留；
8. 冒烟触发的新网关请求 `status=succeeded`、`http_status=200`（`latency_ms=2359`）；更早一条真实会话流请求同样 `succeeded/200`（`latency_ms=1901`）；
9. `synapse-agent-service-1` 请求日志确认流与删除均携带 `agent_id=69fa1b99ef974ecab9f64339b352801b`；
10. 部署后 `synapse-api-1` 日志中 `AgentScope stream rejected request` 计数为 `0`。

输出：`STREAM_SMOKE_OK`。

---

## 6. 局限与说明

- 本轮验证覆盖真实滑块登录、会话创建、真实模型 SSE 回复与临时会话清理；未覆盖真实浏览器多角色、`390px`、a11y、工具调用/HITL 恢复与 K8s 沙箱验收。
- AgentScope 流连接会保持打开并继续推送同一会话的后续运行事件，这是上游设计行为；前端在收到 `REPLY_END` 后关闭本次连接，重连时按 `after` 查询参数续传。
- 部署前已打开的浏览器页面建议刷新一次，以载入最新前端构建及“切换智能体进入新会话草稿”的交互修复。

---

## 7. 结论

`Runtime rejected request` / `AgentScope stream rejected request` 已定位并修复，提交 `98788a13d34777fb9f33659176d85b05f67125b9` 已部署到 `langfuse-2`，真实模型 SSE 流与回复事件验证通过。
