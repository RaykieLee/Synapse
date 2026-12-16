# 网关 Key 模型请求头与余额请求头分离验证报告

- **日期**：2026-12-16
- **分支**：`feat/fast-vben-on-synapse-ui`
- **代码提交**：`61d00c8d864332ab87b870d96592447591aa8aa2`
- **清单同步提交**：`fc110a0`
- **部署主机**：`aegixwork-langfuse-2`（`172.16.28.5`）
- **Web 地址**：`http://172.16.28.5:5173`
- **执行方式**：主线程直接实施、验证与部署，未启用 UX / 开发 / 验收子智能体

---

## 1. 需求与根因

- 用户要求 Key 级自定义请求头拆分为两套：Key 下的模型请求头与余额查询下的余额请求头，分别保存、分别生效，互不影响。
- 此前每个 Key 只有一个 `request_headers`，模型调用与余额查询共用。该配置曾让余额查询所需的原始 `Authorization` 覆盖模型调用自动生成的 `Bearer <API Key>`，导致上游模型请求 `401`；反过来，模型侧请求头也不应影响余额接口认证。
- 本轮保持既有余额查询地址、JSON Path、`GET`/`POST`、独立 Token 与低余额阈值仍按 Key 隔离，仅将自定义请求头拆分为：
  - `request_headers`：仅用于模型调用、流式调用、Embeddings、模型发现与连通性测试；
  - `balance_request_headers`：仅用于余额查询，可单独设置原始 `Authorization`（不带 `Bearer` 前缀）等余额接口请求头。

---

## 2. 改动清单

| 范围 | 文件 | 改动说明 |
| --- | --- | --- |
| 后端模型与迁移 | `apps/api/app/modules/gateway/infrastructure/models.py`、`apps/api/app/modules/gateway/migrations/versions/20261216_gateway_balance_request_headers.py` | `gateway.provider_keys` 新增 `balance_request_headers_encrypted`；新迁移 revision `gateway_balance_request_headers`（`down_revision = "gateway_provider_key_config"`），升级时从旧 `request_headers_encrypted` 回填余额请求头以保持现有配置可用，降级删除该列。 |
| 后端契约与服务 | `apps/api/app/modules/gateway/application/schemas.py`、`apps/api/app/modules/gateway/application/admin_service.py` | `ProviderKeyIn` / `ProviderKeyCreate` / `ProviderKeyUpdate` / `ProviderKeyOut` 新增 `balance_request_headers`；创建、添加 Key、更新 Key 与输出均独立处理两套请求头，敏感值继续「加密存储 + 掩码回显 + 保留掩码原值」。 |
| 余额探测 | `apps/api/app/modules/gateway/domain/balance.py` | `probe_provider_key_balance` 仅接收并合并 `balance_request_headers`，覆盖默认 `Authorization`；模型调用路径仍只读取 `request_headers`。 |
| 前端契约与页面 | `apps/web/src/modules/gateway/api/gateway.ts`、`apps/web/src/modules/gateway/pages/ProvidersPage.tsx` | Key 类型与新增 Key 请求支持 `balance_request_headers`；Key 配置表单拆为「模型请求头」与余额区内的「余额查询请求头」两个独立编辑器，并可单独添加/删除、提交、脏检查与摘要展示。 |
| 测试 | `apps/api/tests/modules/test_gateway_request_headers.py`、`apps/web/src/modules/gateway/pages/ProvidersPage.test.tsx` | 覆盖两套请求头独立加密/掩码/更新、余额探测仅使用余额请求头、路由候选仅使用模型请求头、双 Key 独立配置，以及前端分别提交两套请求头。 |
| 版型清单 | `apps/web/src/modules/gateway/api/generated/openapi.ts`、`apps/web/src/modules/build-manifest.ts` | OpenAPI 类型新增 `balance_request_headers`；清单 source revision 指向 `61d00c8`，Gateway head 为 `gateway_balance_request_headers`。 |

---

## 3. 接口与安全行为

- `POST /api/v1/gateway/providers` 的 `keys[]`、`POST /api/v1/gateway/providers/{id}/keys` 与 `PUT /api/v1/gateway/providers/{id}/keys/{key_id}` 支持独立的 `request_headers` 与 `balance_request_headers`。
- `GET /api/v1/gateway/providers` 的每个 Key 同时返回 `request_headers` 与 `balance_request_headers`，敏感头（如 `Authorization`）只返回掩码；提交掩码保留已存原值，提交新值覆盖。
- 模型调用、流式调用、`POST /v1/embeddings`、模型发现与连通性测试只使用 `request_headers`；余额查询只使用 `balance_request_headers`，余额自定义头可按名称覆盖默认 `Authorization`。
- 余额查询仍可通过独立 `balance_token` 配置；需要原始 Token 的余额接口可在 `balance_request_headers` 中显式设置 `Authorization` 为原始值，不受模型侧请求头影响。

---

## 4. 本地验证

使用合成离线 PostgreSQL / Redis 环境变量，不连接真实数据库：

1. **后端 Ruff**（`apps/api` 目标作用域 `app/modules/gateway` 与网关测试）：`All checks passed!`（退出码 `0`）。
2. **后端定向 Pytest**（`test_gateway_request_headers.py`、`test_gateway_model_discovery.py`、`test_gateway.py`，排除 2 项实时 PG 用例）：**`49 passed, 2 deselected`**。
3. **迁移 head 检查**：`ScriptDirectory.get_heads()` 返回 `['gateway_balance_request_headers']`，唯一 head 且 revision 长度符合 Alembic `VARCHAR(32)`。
4. **前端验证**（`apps/web`）：
   - `pnpm.cmd run build`：`2607 modules transformed`，退出码 `0`；
   - `pnpm.cmd run test`：**`26 passed (26)`，`133 passed | 7 skipped (140)`**；
   - `pnpm.cmd run lint`：**`0 errors, 97 warnings`**（既有 Fast Refresh 提示）。
5. **格式检查**：`git diff --check` 通过。
6. **提交与远端**：代码提交 `61d00c8`、清单提交 `fc110a0` 已推送 GitHub `origin` 与内网 Gitea `feat/fast-vben-on-synapse-ui`。

---

## 5. `langfuse-2` 部署与线上验证

### 5.1 镜像与备份

- 新镜像：
  - `synapse/api:61d00c8`（`sha256:18be85b2847b120dbf385cb9d7245c2158aeacd55fb584297691568375602f6d`）
  - `synapse/web:61d00c8`（`sha256:a0372fc5ec06c100ed80a26043d02a3df01e4016523ff2330e032c36687af234`）
  - `synapse/agent-service:61d00c8`（`sha256:c3eb9898c6510449aa589803451f82963dd6023568e8309cea2487655527cbe6`）
- 镜像标签 `org.opencontainers.image.revision` 均为 `61d00c8d864332ab87b870d96592447591aa8aa2`，`io.synapse.manifest-digest` 均为 `sha256:7a472fcb2b75c2768209a3fe2d8cd7982dcde798ab50ce0ee406e2f161bbb23a`。
- 升级前配置备份：`/data/app/lgdg/synapse-release/backup-61d00c8-20261216-172923/`（`compose.yml`、`compose.override.yml`、`.env`）。
- 未执行 `docker compose down -v`，PostgreSQL、Redis 数据卷保留；同机 `supervision-business-supervision-business-1` 保持 `Up / healthy`。

### 5.2 迁移与服务状态

- `prestart` 退出码 `0`，日志确认 `Running upgrade gateway_provider_key_config -> gateway_balance_request_headers`；`public.alembic_version_gateway` 为 `gateway_balance_request_headers`。
- `agent-migrate` 退出码 `0`。
- API、Web、model-gateway、agent-service、主/Agent PostgreSQL、主/Agent Redis 与三个 Worker 均为运行或 healthy。
- 运行时 manifest：`source_revision=61d00c8d864332ab87b870d96592447591aa8aa2`，`manifest_digest=sha256:7a472fcb2b75c2768209a3fe2d8cd7982dcde798ab50ce0ee406e2f161bbb23a`，Gateway head=`gateway_balance_request_headers`。
- 线上 Web bundle `app-BwLbvEQc.js` 包含 `Model Request Headers`、`Balance Request Headers`、提交 revision，与 API runtime manifest 一致。

### 5.3 线上配置与真实调用验证

- 健康检查：
  - `GET http://127.0.0.1:8000/api/v1/utils/health-check` → `200`；
  - `GET http://127.0.0.1:8011/health` → `200`；
  - `GET http://172.16.28.5:5173/` → `200`；
  - `GET http://172.16.28.5:5173/v1/models`（无鉴权）→ `401 application/json`。
- `longshu` Key 配置核对（只输出字段名与布尔结果，未输出任何密钥）：
  - 模型 `request_headers` 头名仅 `['New-Api-User']`，无 `Authorization`；
  - 余额 `balance_request_headers` 头名为 `['New-Api-User', 'Authorization']`；
  - 余额 `Authorization` 已保存为加密的原始 Token 形式（与已存 `balance_token` 解密值一致），回显为掩码；
  - 模型调用与余额查询各自只读取对应请求头。
- **真实余额查询**：通过部署后的余额查询代码路径调用 `tokens.store`，返回 `ok=true`、`balance='394.23'`、`error=None`（余额数值为调用时快照）。
- **真实模型调用**：通过部署后的 `playground_chat` 调用 `deepseek-v4-1-flash-1214`，请求成功，`gateway.gateway_requests` 最新记录为 `status=succeeded`、`final_provider_slug=longshu`、`final_model=deepseek-v4.1-flash-1214`、`http_status=200`。

---

## 6. 局限与待补测

- 未在生产库执行 `gateway_balance_request_headers` downgrade/upgrade 往返演练；升级路径与本仓离线迁移 head 检查已通过。
- 未执行真实浏览器 E2E；前端通过组件/单元测试、生产构建、线上 bundle 内容核对与后端真实 API/服务路径冒烟覆盖。
- 真实余额查询结果随时间变化，`394.23` 仅为本次部署验证时快照。
