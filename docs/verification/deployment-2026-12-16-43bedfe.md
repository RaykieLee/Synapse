# 2026-12-16 `langfuse-2` 网关 Key 级配置替换部署（`43bedfe`）

- **日期**：2026-12-16
- **分支与部署提交**：`feat/fast-vben-on-synapse-ui` / `43bedfe658b916dac3409b09681691b5619a8188`
- **清单同步提交**：`efbd9fc`（OpenAPI 类型与 edition manifest）
- **部署主机**：`aegixwork-langfuse-2`（`172.16.28.5`）
- **Web 地址**：`http://172.16.28.5:5173`
- **执行方式**：主线程直接实施、提交、构建与验证，未启用 UX / 开发 / 验收子智能体
- **关联报告**：[网关 Provider Key 级配置验证报告](gateway-provider-key-scoped-config.md)

---

## 1. 部署范围与保护边界

- 全新构建并替换以下镜像（`org.opencontainers.image.revision` 均为 `43bedfe658b916dac3409b09681691b5619a8188`）：
  - `synapse/api:43bedfe`（`sha256:697173f41e348ab215b3c615c0b1125065e869ae4e1ec45b861eccf9b05753f9`）
  - `synapse/web:43bedfe`（`sha256:12716dff57916e21e1baa5caf8f721e1f15a8d7984c5c4cf3e143f9c82c307f2`）
  - `synapse/agent-service:43bedfe`（`sha256:e84e60705ecf575e115047df86d34ec0157e20f89c6b7b7cc6b1f977e43203d2`）
- API 与 Web 镜像标签 `io.synapse.manifest-digest` 为 `sha256:ee611a814f5be7daddd6bf3e50814350cd26164f57af264c8f27805ae42f1939`，与线上 runtime manifest 一致。
- 升级前 Compose 与 `.env` 备份到 `/data/app/lgdg/synapse-release/backup-43bedfe-20261216-161140/`。
- 未执行 `docker compose down -v`，保留 PostgreSQL、Redis 数据卷与 `.env` 既有密钥；同机独立 `supervision-business-supervision-business-1` 保持 `Up 44 hours (healthy)`，未修改。
- 代码已推送 GitHub `origin` 与内网 Gitea 的 `feat/fast-vben-on-synapse-ui` 分支（功能与清单提交范围 `72c3424..efbd9fc`）。

---

## 2. 真实迁移与数据回填

- `prestart` 退出码 `0`，日志确认 `Running upgrade gateway_headers_balance_method -> gateway_provider_key_config`；`agent-migrate` 退出码 `0`。
- 查询 `public.alembic_version_gateway` 结果为 `gateway_provider_key_config`。
- `gateway.providers` 已移除 7 个旧配置列：`request_headers_encrypted`、`balance_url`、`balance_path`、`balance_method`、`balance_token_encrypted`、`balance_token_masked`、`low_balance_threshold`。
- `gateway.provider_keys` 已包含上述 7 个 Key 级列，且线上现有 `longshu` Provider 的 1 个 Key 已通过迁移回填请求头、余额地址与余额 Token（检查仅输出存在性，未输出真实值）。

---

## 3. 线上服务与健康检查

`docker ps` 结果：

| 服务 | 镜像 | 状态 |
| --- | --- | --- |
| `synapse-api-1` | `synapse/api:43bedfe` | Up / healthy |
| `synapse-web-1` | `synapse/web:43bedfe` | Up / healthy |
| `synapse-model-gateway-1` | `synapse/api:43bedfe` | Up / healthy |
| `synapse-agent-service-1` | `synapse/agent-service:43bedfe` | Up / healthy |
| `synapse-db-1` / `synapse-agent-db-1` | `postgres:17-alpine` | Up / healthy |
| `synapse-redis-1` / `synapse-agent-redis-1` | `redis:8-alpine` | Up / healthy |
| `synapse-outbox-worker-1` / `synapse-schedule-worker-1` / `synapse-directory-worker-1` | `synapse/api:43bedfe` | Up |

接口与版本检查：

- `GET http://127.0.0.1:8000/api/v1/utils/health-check` → `200 true`；
- `GET http://127.0.0.1:8011/health` → `{"status":"ok","service":"synapse-model-gateway"}`；
- `GET http://172.16.28.5:5173/` → `200`，Web 容器 health=`healthy`；
- `GET http://127.0.0.1:8000/api/v1/platform/modules/manifest`：`source_revision=43bedfe658b916dac3409b09681691b5619a8188`，`manifest_digest=sha256:ee611a814f5be7daddd6bf3e50814350cd26164f57af264c8f27805ae42f1939`，Gateway head=`gateway_provider_key_config`；
- 线上 4 个入口 JS 资源均核验包含 `New key settings`、`gateway_provider_key_config`、`43bedfe` 与 manifest digest，确认新前端已生效。

---

## 4. 真实 API 冒烟

在 `synapse-api-1` 容器内对 `http://127.0.0.1:8000` 执行真实 HTTP 冒烟（通过真实滑块验证码 + 管理员登录，未打印任何凭据）：

1. `GET /api/v1/gateway/providers`：Provider 顶层 7 个旧配置字段均不存在，现有 `longshu` Key 的 Key 级字段存在。
2. 创建临时 Provider（同一 Provider 下两个 Key，分别配置不同请求头、余额 URL/Path、`GET`/`POST`、Token 与阈值）：`201`；两个 Key 配置独立、敏感值仅返回掩码、Provider 顶层无旧字段。
3. 仅更新 Key A：`200`；Key A 的余额 URL/Path、方法、请求头与阈值更新生效，Key B 的全部配置与掩码保持不变。
4. `DELETE /api/v1/gateway/providers/{id}`：`200`；随后 GET 确认临时 Provider 已清理。
5. 对线上已有 `longshu` Key 执行 `POST /api/v1/gateway/providers/{id}/keys/{key_id}/balance`：HTTP `200`，`ok=true`，返回余额文本与数值且无错误字段。

输出摘要：`creation_isolated=true`、`update_isolated=true`、`sensitive_values_masked=true`、`cleanup_deleted=true`、`temp_provider_absent_after_delete=true`、`existing_key_balance_probe.ok=true`。

---

## 5. 局限

- 未在生产库执行 `gateway_provider_key_config` downgrade/upgrade 往返；仅验证了真实升级与回填。
- 未执行部署站点真实浏览器 E2E；已通过本地构建、Vitest、线上 bundle 内容核验与真实 API 冒烟。
- 现有真实余额查询已验证成功；Key 级请求头对真实上游模型调用/Embeddings 的影响仍依赖上游可用凭据，单元测试已覆盖请求头透传。
