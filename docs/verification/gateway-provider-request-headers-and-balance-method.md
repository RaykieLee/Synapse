# 网关 Provider 请求头与余额查询 HTTP 方法验证报告

- **日期**：2026-12-16
- **分支**：`feat/fast-vben-on-synapse-ui`
- **执行方式**：主线程直接实施与验证，未启用 UX / 开发 / 验收子智能体
- **关联文档**：[开发与独立验收台账](../development-status.md)

---

## 1. 需求与范围

- 网关 Provider 支持配置自定义请求头（键值对，如 `New-Api-User: 294`），并在模型调用、流式调用、Embeddings、模型发现、Provider 连通性测试与余额查询时一并发送。
- 余额查询支持选择 `GET` / `POST` 方法，默认保持 `GET`；`POST` 发送空 JSON 对象体。
- 本轮只实现用户明确要求的请求头与余额查询方法两项；截图中的额外请求体、透传响应头、透传请求头、代理配置不在本次范围内，未做改动。

---

## 2. 改动清单

| 范围 | 文件 | 说明 |
| --- | --- | --- |
| 后端领域层 | `apps/api/app/modules/gateway/domain/request_headers.py` | 请求头名称/值校验（拒绝重复、CR/LF/NUL 注入）、敏感头识别与掩码、Fernet 加密存储、更新时按掩码保留原值、大小写不敏感合并 |
| 后端持久化 | `apps/api/app/modules/gateway/infrastructure/models.py`、`apps/api/app/modules/gateway/migrations/versions/20261216_gateway_headers_balance_method.py` | `gateway.providers` 新增 `request_headers_encrypted`（默认 `""`）与 `balance_method`（默认 `"GET"`）；新 head `gateway_headers_balance_method`（≤32 字符，匹配 Alembic `version_num VARCHAR(32)`），`down_revision = "gateway_api_key_resolver_rls"` |
| 后端契约与服务 | `apps/api/app/modules/gateway/application/schemas.py`、`apps/api/app/modules/gateway/application/admin_service.py` | Provider 创建/更新/输出增加 `request_headers` 与 `balance_method`；输出中敏感头值仅返回掩码；模型发现草稿支持复用已保存 Provider 的加密请求头 |
| 后端运行时 | `apps/api/app/modules/gateway/application/routing_service.py`、`apps/api/app/modules/gateway/domain/balance.py`、`apps/api/app/modules/gateway/domain/model_catalog.py` | `/v1/chat/completions`、流式调用与 `/v1/embeddings` 通过 `extra_headers` 发送自定义请求头；余额查询按 `GET`/`POST` 发送；模型发现合并默认头与自定义头，自定义头优先，敏感值在错误文本中脱敏 |
| 前端 | `apps/web/src/modules/gateway/pages/ProvidersPage.tsx`、`apps/web/src/modules/gateway/api/gateway.ts`、`apps/web/src/modules/gateway/lib/request-headers.ts`、`apps/web/src/modules/gateway/api/generated/openapi.ts` | 供应商表单新增请求头键值编辑器（添加/删除、390px 响应式布局、可访问性标签）；余额查询地址前增加 `GET`/`POST` 分段选择；保存与模型发现请求携带对应字段 |
| 测试 | `apps/api/tests/modules/test_gateway_request_headers.py`、`apps/web/src/modules/gateway/pages/ProvidersPage.test.tsx` | 覆盖加密/掩码/保留/删除、校验与注入拒绝、余额 `GET`/`POST`、Chat/流式/Embeddings 请求头透传、模型发现请求头与错误脱敏、前端请求头规范化与保存交互 |
| 回归防护 | `apps/api/tests/modules/test_gateway_request_headers.py` | 增加 Gateway 迁移 revision 长度不超过 Alembic `version_num VARCHAR(32)` 的守卫测试（真实部署暴露问题） |

---

## 3. 接口与安全行为

- `POST /api/v1/gateway/providers` 与 `PATCH /api/v1/gateway/providers/{id}` 接受：
  - `request_headers: [{ "name": "...", "value": "..." }]`，最多 32 项；名称须为合法 HTTP token，值不得含 CR/LF/NUL；拒绝重复头名（大小写不敏感）。
  - `balance_method: "GET" | "POST"`，默认 `GET`。
- `GET /api/v1/gateway/providers` 返回 `request_headers`（敏感头如 `Authorization`、`Cookie`、含 `token`/`secret`/`api-key` 等名称的值仅返回掩码）与 `balance_method`。
- 更新时若提交敏感头的掩码值，后端自动还原为已保存明文；提交新值则覆盖；未提交某项即删除该项。
- 请求头整体 JSON 序列化后使用既有 Fernet 密钥加密存储，默认头（如 `Authorization`、`Accept`）可被用户自定义头按名称大小写不敏感覆盖。
- `POST /api/v1/gateway/providers/discover-models` 支持可选 `request_headers`；传入 `provider_id` 时可复用已保存的加密请求头。

---

## 4. 验证命令与实测结果

1. **后端 Ruff**（`apps/api`，目标作用域 `app/modules/gateway`、新增及模型发现测试）：
   - `All checks passed!`（退出码 `0`）
2. **后端定向 Pytest**（离线 SQLite + 模拟上游）：
   - `tests/modules/test_gateway_request_headers.py`、`tests/modules/test_gateway_model_discovery.py`、`tests/modules/test_module_boundaries.py`
   - 结果：**`44 passed, 4 warnings`**
3. **前端构建与测试**（`apps/web`）：
   - `pnpm run build`：`2607 modules transformed`，退出码 `0`
   - `pnpm run test`：**`26 passed (26)`、`133 passed | 6 skipped (139)`**
   - `pnpm run lint`：**`0 errors, 97 warnings`**（均为既有 Fast Refresh 警告）
4. **版型生成**：`node scripts/build-edition.mjs --edition items` 成功，`build-manifest.ts` 的 Gateway head 更新为 `gateway_headers_balance_method`。
5. **格式检查**：`git diff --check` 退出码 `0`。

---

## 5. 局限与后续

- 本轮前端交互验证以 Vitest / jsdom 与组件测试为主，部署后需在真实站点补做一次浏览器冒烟。
- 真实上游供应商（如带 `New-Api-User` 头的中转站）联调依赖线上已有 Provider 配置；部署后验证迁移落库与 `/health`、`/api/v1/utils/health-check`，真实上游请求如无可用凭据则仍保留为环境待测项。

## 6. 真实部署补充（2026-12-16 `langfuse-2`，`49814a4`）

- 首次部署发现 revision 名 39 字符超出 Gateway Alembic 版本表 `VARCHAR(32)`，导致 `prestart` 回滚；已缩短为 `gateway_headers_balance_method`（30 字符）并加入回归测试，重新构建部署后 `prestart` 退出码 `0`。
- 线上真实 API 冒烟覆盖登录、Provider 创建（请求头 + `POST` 余额）、掩码回显、更新（掩码保留 + 切回 `GET`）、列表与删除，输出 `GATEWAY_HEADER_BALANCE_SMOKE_OK`，验证数据已清理。详见 [部署记录](deployment-2026-12-16-49814a4.md)。

## 7. 后续变更（2026-12-16，`43bedfe`）

根据用户进一步要求，本报告中的请求头、余额查询地址/Path/方法/Token 与低余额阈值已全部从 Provider 级下沉到每个 ProviderKey，Provider 顶层不再保留这些字段。最新接口契约、迁移回填规则、双 Key 隔离测试与 `langfuse-2` 真实部署冒烟请以 [网关 Provider Key 级配置验证报告](gateway-provider-key-scoped-config.md) 为准。
