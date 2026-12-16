# 2026-12-16 `langfuse-2` 网关 `/v1` 入口与调试台登出修复部署（`7e2bff9`）

- **日期**：2026-12-16
- **分支与代码提交**：`feat/fast-vben-on-synapse-ui` / `7e2bff9ffabc602bdfccc675bb7fe757b635db1c`
- **清单同步提交**：`4d6e142c28d197a1586fa56f6e0bd9607d9ade67`
- **部署主机**：`aegixwork-langfuse-2`（`172.16.28.5`）
- **Web 地址**：`http://172.16.28.5:5173`
- **执行方式**：主线程直接排查、修复、验证与部署，未启用 UX / 开发 / 验收子智能体
- **关联问题**：前端展示模型接入地址 `http://172.16.28.5:5173/v1` 不可用；在线调试台发送请求后直接退出登录；刷新后版本提示残留。

---

## 1. 根因

1. **展示地址无法访问**：API 返回的 `gateway_data_plane_url` 来自 `GATEWAY_PUBLIC_URL + "/v1"`，线上为 `http://172.16.28.5:5173/v1`；但 `apps/web/nginx.conf` 只有 `/api/` 反向代理，没有 `/v1/`，导致 `/v1/models` 落入 SPA 的 `try_files` 并返回 `index.html`。模型网关本身仅绑定 `127.0.0.1:8011`，不应直接对外暴露。
2. **在线调试台点击发送后退出登录**：调试台经 `/api/v1/gateway/playground/chat` 调用网关；上游供应商认证失败时，`execute_non_stream_chat` 抛出 `401 AuthenticationError`，`playground_chat` 原样透传为控制面 `401`。前端 `api-client` 将所有 `401` 判定为 Synapse 会话过期并清空登录态，因此表现为直接退出登录。
3. **线上模型仍不可用的第二层原因**：现有 `longshu` Provider 保存的上游 API Key 被上游判定无效；此外当前路由组别名是 `deepseek-v4-1-flash-1214`（直连形式 `longshu/deepseek-v4.1-flash-1214`），不是 `deepseek-v4.1-flash`。

## 2. 修复内容

- `apps/web/nginx.conf`
  - 新增 `location /v1/`，将 `/v1/*` 反向代理到 `http://model-gateway:8000`，保留原路径与查询串；
  - 配置 HTTP/1.1、`Host` / `X-Real-IP` / `X-Forwarded-For` / `X-Forwarded-Proto`、`Upgrade` / `Connection`、`proxy_buffering off` 与 `proxy_read_timeout 3600s`，覆盖普通请求与 SSE 流。
- `apps/api/app/modules/gateway/application/admin_service.py`
  - 在 `playground_chat` 捕获来自上游的 `401` 以及非本地权限拒绝的 `403`，转换为 `502 upstream_auth_failed`，不再把上游供应商认证失败误传为 Synapse 控制面 `401`；
  - 保留本地 `403 permission_denied` 与 `404 model_not_found` 等业务错误语义。
- 回归测试
  - `apps/api/tests/modules/test_gateway_request_headers.py`：覆盖上游 `401` 映射为 `502 upstream_auth_failed`，并验证本地 `403 permission_denied` / `404 model_not_found` 不被误改。
  - `apps/web/src/modules/platform/__tests__/core-isolation.test.ts`：确认 `502 UPSTREAM_AUTH_FAILED` 不触发登录过期处理。

接口行为变化：

- `GET/POST http://172.16.28.5:5173/v1/*` 现在由 Web Nginx 代理至 `model-gateway`；无 Authorization 的 `/v1/models` 返回网关 JSON `401`，携带有效网关 Key 返回模型列表 JSON `200`。
- `POST /api/v1/gateway/playground/chat` 在上游认证/权限拒绝时返回 HTTP `502`，错误码 `UPSTREAM_AUTH_FAILED`，不再返回会导致前端清会话的 `401`。

## 3. 本地验证

- 后端 Ruff（改动文件）：`All checks passed!`
- 网关定向 Pytest（`test_gateway.py`、`test_gateway_request_headers.py`、`test_gateway_model_discovery.py`，排除 2 项依赖实时 PostgreSQL 的用例）：**`49 passed, 2 deselected`**。
- 前端：`pnpm.cmd run test` **`26 passed (26)`、`133 passed | 7 skipped (140)`**；`pnpm.cmd run build` **2607 modules transformed**；`pnpm.cmd run lint` **`0 errors, 97 warnings`**。
- `git diff --check` 通过；代码提交 `7e2bff9` 与清单提交 `4d6e142` 已推送 GitHub `origin` 与内网 Gitea。

## 4. `langfuse-2` 部署与线上验证

- 构建并替换镜像：
  - `synapse/api:7e2bff9`（`sha256:9ca98983d4fa6de94cff7c8ef8074bb73ad8760ab2cddf1e42925e91aa835cd9`）
  - `synapse/web:7e2bff9`（`sha256:bdab73a5d535cec64eace29195070d6b8794b687f02327cb503472eea97ac6f3`）
  - `synapse/agent-service:7e2bff9`（`sha256:ac86c035122e9edf1fd927cb79ddfb1e8034af2568716743ee47722effb71579`）
- 升级前备份：`/data/app/lgdg/synapse-release/backup-7e2bff9-20261216-165411/`；未执行 `down -v`，数据卷与同机 `supervision-business` 保持不变。
- `prestart` / `agent-migrate` 退出码均为 `0`；Compose 全部核心服务为 running/healthy（API、Web、model-gateway、agent-service、PostgreSQL、Redis、三个 Worker）。
- 图像内 `nginx -t` 通过（`configuration file /etc/nginx/nginx.conf test is successful`）。
- 线上冒烟结果：
  - `GET http://127.0.0.1:8000/api/v1/utils/health-check` → `200 true`；
  - `GET http://127.0.0.1:8011/health` → `{"status":"ok","service":"synapse-model-gateway"}`；
  - `GET http://172.16.28.5:5173/` → `200`；
  - `GET http://172.16.28.5:5173/v1/models`（无鉴权）→ `401 application/json`，响应为网关 JSON 而非 SPA HTML；
  - 使用用户提供的现有网关 Key 请求 `GET http://172.16.28.5:5173/v1/models` → `200 application/json`，模型列表包含 `deepseek-v4-1-flash-1214` 与 `longshu/deepseek-v4.1-flash-1214`；
  - API runtime manifest：`source_revision=7e2bff9ffabc602bdfccc675bb7fe757b635db1c`、`manifest_digest=sha256:9aad970646ecabdf639f9dfa69ee2898413bb9e4f0ee7d364b2e0a2e7290c016`；线上 Web bundle `app-CQGUIOQJ.js` 同时包含同一 revision 与 digest，消除了刷新后的版本漂移提示；
  - 对真实租户调用 `POST /internal/admin/playground/chat`（模型 `deepseek-v4-1-flash-1214`）→ HTTP `502`，错误码 `UPSTREAM_AUTH_FAILED`（不再返回 `401`）。

## 5. 待完成项与说明

- 调试台和外部 `/v1` 入口已恢复为正确路由与错误语义，但真实模型回复仍需在「网关 → 供应商 → `longshu` → 对应 Key」中更新为**有效的上游 API Key**；当前 502 正是上游拒绝现有 Key 的预期结果。
- 调用模型时请使用当前配置的路由组名 `deepseek-v4-1-flash-1214`（或直连 `longshu/deepseek-v4.1-flash-1214`）；`deepseek-v4.1-flash` 未注册，会返回 `404 model_not_found`。
- 本轮未新增数据库迁移；未运行真实浏览器多角色 E2E（已由线上接口冒烟、构建产物 revision/digest 核验和前端单测覆盖本次回归面）。
