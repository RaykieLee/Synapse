# 网关 Provider Key 级请求头与余额查询配置验证报告

- **日期**：2026-12-16
- **分支**：`feat/fast-vben-on-synapse-ui`
- **功能提交**：`43bedfe658b916dac3409b09681691b5619a8188`（Key 级配置）
- **清单同步提交**：`efbd9fc`（OpenAPI 类型与 edition manifest）
- **执行方式**：主线程直接实施与验证，未启用 UX / 开发 / 验收子智能体
- **关联文档**：[开发与独立验收台账](../development-status.md)、[部署记录](deployment-2026-12-16-43bedfe.md)

---

## 1. 需求与范围

- 将网关的请求头、余额查询地址、JSON Path、余额查询 HTTP 方法、余额查询 Token 与低余额预警阈值从 Provider 下沉到 ProviderKey。
- 同一 Provider 下的每个 Key 独立保存、独立更新、独立生效，互不覆盖；余额查询与低余额预警按所选 Key 自己的配置执行。
- Provider 顶层不再暴露或写入上述配置字段；已有 Provider 级配置在迁移时回填给其下每个 Key，保持现有配置可用。

---

## 2. 改动清单

| 范围 | 文件 | 说明 |
| --- | --- | --- |
| 后端模型与迁移 | `apps/api/app/modules/gateway/infrastructure/models.py`、`apps/api/app/modules/gateway/migrations/versions/20261216_gateway_provider_key_config.py` | `Provider` 移除 7 个配置字段；`ProviderKey` 新增 `request_headers_encrypted`、`balance_url`、`balance_path`、`balance_method`、`balance_token_encrypted`、`balance_token_masked`、`low_balance_threshold`。新迁移 revision `gateway_provider_key_config`，`down_revision = "gateway_headers_balance_method"`。 |
| 后端契约与输出 | `apps/api/app/modules/gateway/application/schemas.py` | `ProviderCreate` / `ProviderUpdate` / `ProviderOut` 移除 Provider 级配置；`ProviderKeyIn` / `ProviderKeyCreate` / `ProviderKeyUpdate` / `ProviderKeyOut` 增加 Key 级配置。 |
| 后端服务 | `apps/api/app/modules/gateway/application/admin_service.py` | 创建 Provider、添加 Key、更新 Key 按 Key 保存配置；请求头与余额 Token 敏感值继续加密存储并仅回显掩码；余额查询与低余额预警读取目标 Key 自己的配置。 |
| 路由与 Seed | `apps/api/app/modules/gateway/application/routing_service.py`、`apps/api/app/modules/gateway/infrastructure/seed.py` | 路由候选 Key 使用各自加密请求头；本地 mock 的低余额阈值迁移到 mock Key。 |
| 前端契约 | `apps/web/src/modules/gateway/api/gateway.ts`、`apps/web/src/modules/gateway/api/generated/openapi.ts` | Key 类型与新增 Key 请求支持 Key 级字段，Provider 类型移除旧字段；OpenAPI 生成类型同步。 |
| 前端页面 | `apps/web/src/modules/gateway/pages/ProvidersPage.tsx` | 新增 `KeyConfigEditors`，每个 Key 独立折叠维护请求头、余额 URL、JSON Path、Token、`GET`/`POST` 与低余额阈值；新建 Provider 的每个草稿 Key 提交自己的配置；编辑时逐个更新发生变化的 Key； Provider 卡片按 Key 展示配置摘要。 |
| 测试 | `apps/api/tests/modules/test_gateway_request_headers.py`、`apps/web/src/modules/gateway/pages/ProvidersPage.test.tsx` | 覆盖 Key 级加密/掩码/更新隔离、余额查询方法与阈值隔离、同 Provider 双 Key 互不影响；更新旧 Provider 级断言。 |
| 版型清单 | `apps/web/src/modules/build-manifest.ts` | Gateway head 更新为 `gateway_provider_key_config`，`source_revision` 指向 `43bedfe`。 |

---

## 3. 接口、迁移与安全行为

- `POST /api/v1/gateway/providers` 的 `keys[]` 与 `POST /api/v1/gateway/providers/{id}/keys` 支持每个 Key 独立提交：
  - `request_headers: [{ "name": "...", "value": "..." }]`
  - `balance_url`、`balance_path`、`balance_method: "GET" | "POST"`
  - `balance_token`、`low_balance_threshold`
- `PUT /api/v1/gateway/providers/{id}/keys/{key_id}` 只更新目标 Key；未提交的字段保持不变，`low_balance_threshold: null` 可清空阈值。
- `GET /api/v1/gateway/providers` 的 Provider 顶层不再返回请求头与余额配置；每个 `keys[]` 条目返回自己的 `request_headers`、`balance_url`、`balance_path`、`balance_method`、`balance_token_masked`、`has_balance_token` 与 `low_balance_threshold`。
- `Authorization`、含 `token` / `secret` / `api-key` 等敏感头以及 `balance_token` 仍只回显掩码；更新敏感头时提交原掩码保留原值，提交新值覆盖。
- `POST /api/v1/gateway/providers/{provider_id}/keys/{key_id}/balance` 使用该 Key 自己的 URL、JSON Path、方法、Token、请求头与低余额阈值；低余额预警按 Key 自己的阈值触发。
- **升级回填**：`upgrade()` 先给 `gateway.provider_keys` 增加 7 个字段，再把原 `gateway.providers` 的对应值复制给该 Provider 下所有 Key，最后删除 Provider 级字段。
- **降级回填**：`downgrade()` 重新创建 Provider 级字段，按每个 Provider 的 `(position, id)` 取第一个 Key 的值回填 Provider，然后删除 Key 级字段。

---

## 4. 本地验证结果

验证使用合成离线 PostgreSQL / Redis 环境变量，不连接真实数据库：

1. **后端 Ruff**（`apps/api` 目标作用域 `app/modules/gateway` 与网关测试）：
   - `All checks passed!`（退出码 `0`）。
2. **后端定向 Pytest**：
   - `tests/modules/test_gateway_request_headers.py`、`tests/modules/test_gateway_model_discovery.py`、`tests/modules/test_gateway.py`（排除 2 项实时 PG 用例）：**`47 passed, 2 deselected`**。
   - `tests/modules/test_module_boundaries.py`、`tests/architecture/test_import_boundaries.py`：**`25 passed`**。
   - `tests/modules/test_manifest.py -k "edition_schemas"`：**`3 passed`**。
   - `tests/platform/test_bootstrap.py -k "not test_init_db_invalidates_access_caches"`：**`2 passed`**。
   - `tests/modules/test_manifest.py -k "not test_runtime_validation_rejects_enabled_module_absent_from_manifest"`：**`12 passed, 1 deselected`**。
3. **前端构建、测试与 Lint**（`apps/web`）：
   - `pnpm run build`：`2607 modules transformed`，退出码 `0`。
   - `pnpm run test`：**`26 passed (26)`，`133 passed | 7 skipped (140)`**。
   - `pnpm run lint`：**`0 errors, 97 warnings`**（均为既有 Fast Refresh 提示）。
4. **版型生成**：`node scripts/build-edition.mjs --edition items` 通过，生成 OpenAPI 类型与 `build-manifest.ts`。
5. **格式检查**：`git diff --check` 退出码 `0`。

---

## 5. 线上部署后真实冒烟（`langfuse-2`，`43bedfe`）

### 5.1 部署与迁移确认

- 部署主机：`aegixwork-langfuse-2`（`172.16.28.5`）；Web：`http://172.16.28.5:5173`。
- 备份目录：`/data/app/lgdg/synapse-release/backup-43bedfe-20261216-161140/`（含 `compose.yml`、`compose.override.yml`、`.env`）。
- 线上迁移 `prestart` 退出码 `0`，实际执行 `gateway_headers_balance_method -> gateway_provider_key_config`；`public.alembic_version_gateway` 为 `gateway_provider_key_config`。
- 实库核对：`gateway.providers` 已无 7 个旧配置列；`gateway.provider_keys` 已包含 7 个配置列。
- 已有 Provider `longshu` 的 1 个 Key 已从 Provider 级字段回填：`request_headers`、`balance_url`、`balance_token` 均存在（未输出任何真实密钥或 Token）。

### 5.2 服务健康与资源版本

- `GET http://127.0.0.1:8000/api/v1/utils/health-check`：`200 true`。
- `GET http://127.0.0.1:8011/health`：`{"status":"ok","service":"synapse-model-gateway"}`。
- `GET http://172.16.28.5:5173/`：`200`；API、Web、Gateway、AgentService、PostgreSQL、Redis 与三个 Worker 均为运行或健康状态。
- API runtime manifest：`source_revision=43bedfe658b916dac3409b09681691b5619a8188`，`manifest_digest=sha256:ee611a814f5be7daddd6bf3e50814350cd26164f57af264c8f27805ae42f1939`，Gateway head=`gateway_provider_key_config`。
- 线上 Web JS 资源检查（4 个入口脚本）：包含 `New key settings` 界面文案、`gateway_provider_key_config`、`43bedfe658b916dac3409b09681691b5619a8188` 与 manifest digest。

### 5.3 真实 API 冒烟结果

在 `synapse-api-1` 容器内通过真实滑块验证码与管理员登录后，对线上 `http://127.0.0.1:8000` 执行：

- `GET /api/v1/gateway/providers`：Provider 顶层旧配置字段均不存在，已有 `longshu` Key 的 7 个 Key 级字段存在。
- 创建临时 Provider（2 个 Key，A 为 `GET` + `/a` + 阈值 `12.5`，B 为 `POST` + `/b` + 阈值 `34.5`，请求头与 Token 各自独立）：`201`。
  - 两 Key 的请求头、余额 URL、Path、方法、阈值、Token 各自正确；
  - 敏感请求头与余额 Token 仅返回掩码，且 A/B 掩码不同；
  - Provider 顶层未出现旧字段。
- 只更新 Key A 的请求头、余额 URL/Path、方法和阈值：`200`。
  - Key A 变为 `POST`、`/a-v2`、阈值 `15.5`，请求头更新且敏感值仍掩码；
  - Key B 仍保持 `/b`、`data.balance_b`、`POST`、阈值 `34.5`，原请求头掩码与余额 Token 掩码不变；
  - 验证了同一 Provider 下 Key 配置完全隔离。
- `DELETE /api/v1/gateway/providers/{id}`：`200`，随后列表确认临时 Provider 已消失。
- **真实余额查询**：对线上已有 `longshu` Key 调用 `POST /api/v1/gateway/providers/{id}/keys/{key_id}/balance`，返回 HTTP `200`，`ok=true`，返回余额文本与数值且无错误字段；未输出凭据。

---

## 6. 局限与待补测

- 本次在真实 PostgreSQL 17 上验证了 `gateway_provider_key_config` 升级与数据回填，但未在生产库执行 downgrade/upgrade 往返演练；降级逻辑有迁移代码与本地检查覆盖，建议下次维护窗口在隔离库验证。
- 未执行真实浏览器交互 E2E；前端页面已通过组件/单元测试、生产构建与线上静态资源内容检查，后端行为已通过线上真实 API 冒烟。
- 现有真实余额查询已实测成功；真实上游模型对话/Embeddings 携带 Key 级请求头仍依赖上游可用凭据，本次未额外发起模型调用。
- 本轮未启用独立子智能体，以上结果均为主线程直接实施与验证。
