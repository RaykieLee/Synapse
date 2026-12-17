# 网关测试邮件 SMTP 主机配置修复与部署验证

- **日期**：2026-12-17
- **分支**：`feat/fast-vben-on-synapse-ui`
- **代码提交**：`9a4ad25a1c5b672514de525c07d57ed3d62fc3f8`（`fix(platform): reject invalid SMTP hosts and surface delivery errors`）
- **清单提交**：`10cfae378fbce69e06b08275995bc5eb753ae944`（`chore: sync edition manifest for 9a4ad25`）
- **Manifest digest**：`sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`
- **部署主机**：`aegixwork-langfuse-2`（`172.16.28.5`）
- **Web 地址**：`http://172.16.28.5:5173`
- **执行方式**：主线程直接排查、修复、部署与验证，未启用子智能体

---

## 1. 现象与根因

用户点击网关告警页“发送测试邮件”后仍失败，错误为：

```text
收件人: wuhang@turbo.lgdg.cc
wuhang@turbo.lgdg.cc: SMTP server did not accept the message.
```

排查确认：

1. 线上 Platform 邮件账户 `mailaccount`（`name=lizixi`、`email=lizixi@turbo.lgdg.cc`）的 `host` 被保存为 `https://172.16.198.129`，带上了 `https://` 协议前缀，而不是 SMTP 主机名/IP；端口 `465`、`ssl_enable=true`、`starttls_enable=false` 配置本身正确。
2. `apps/api/app/platform/infra/mail.py` 的 `send_mail()` 在 `emails` 返回 `response.success == False` 时只抛出统一的 `SMTP server did not accept the message.`，丢失了底层异常信息，导致页面无法判断具体原因。
3. 平台邮件账户创建/更新接口和前端表单此前未校验 `host` 是否包含 URL 协议或路径。

---

## 2. 线上配置修复与真实发信验证

- 已将线上 `mailaccount.host` 从 `https://172.16.198.129` 修正为 `172.16.198.129`，其余字段保持不变；未输出或修改密码。
- 主机侧 `172.16.198.129:465` TCP 可达，TLS 证书由 TurboEx Root CA 签发。
- 在 API 容器内以真实邮件账户凭据验证 SMTP_SSL 连接和认证，输出 `CONNECT_OK`、`LOGIN_OK`。
- 通过线上 `GatewayAlertService.send_test_email()` 执行一次真实测试发送，返回：

```text
RESULT {'ok': True, 'status': 'sent', 'error': None}
```

- 发送后查询数据库：
  - `maillog` 最新记录 `send_status=success`、`send_message` 为空；
  - `gateway.alert_logs` 最新记录 `status=sent`、`error_message` 为空；
  - 收件人为 `wuhang@turbo.lgdg.cc`。

---

## 3. 代码加固

| 范围 | 文件 | 改动 |
| --- | --- | --- |
| 后端模型校验 | `apps/api/app/platform/infra/mail_models.py` | `MailAccountCreate` 与 `MailAccountUpdate` 对 `host` 执行去空白和格式校验，拒绝包含 `http(s)://`、空白、`/?#` 的主机；允许 IPv6 冒号，不破坏合法主机/IP |
| 后端错误透出 | `apps/api/app/platform/infra/mail.py` | 当 `emails` 返回失败时，将 `response.error` 详情拼接到错误消息中（最多 300 字符） |
| 前端表单校验 | `apps/web/src/modules/platform/mail/mail-helpers.ts` | `validateMailAccountDraft()` 增加 `HOST_INVALID`，拒绝带 `://`、空格、`/?#` 的 SMTP 主机 |
| 前端文案 | `apps/web/src/lib/i18n-mail.ts` | 增加 `mail.error.hostInvalid` 中英文提示，并更新 SMTP 主机输入框占位说明 |
| 后端测试 | `apps/api/tests/platform/test_mail_delivery.py`、`apps/api/tests/api/routes/test_mail.py` | 覆盖带 `https://` 主机被拒绝、host 去空白、SMTP 失败附带底层错误详情、API 创建账户返回 `422` |
| 前端测试 | `apps/web/src/modules/platform/__tests__/mail.test.ts` | 覆盖 `https://` 与带路径 host 返回 `HOST_INVALID` |

---

## 4. 本地验证

| 检查项 | 命令/范围 | 结果 |
| --- | --- | --- |
| 后端 Ruff | `app/platform/infra/mail.py`、`mail_models.py` 及两个相关测试文件 | `All checks passed!` |
| 后端单元测试 | `apps/api`：`pytest tests/platform/test_mail_delivery.py -q` | `3 passed` |
| 前端测试 | `apps/web`：`pnpm.cmd run test` | `29 passed (29)`；`142 passed, 7 skipped (149)` |
| 前端构建 | `apps/web`：`pnpm.cmd run build` | 退出码 `0`，`2606 modules transformed` |
| 前端 Lint | `apps/web`：`pnpm.cmd run lint` | `0 errors, 97 warnings` |

说明：`tests/api/routes/test_mail.py` 中新增的 `test_create_mail_account_rejects_url_host` 已提交；本地离线环境没有可用 PostgreSQL，TestClient 的数据库 fixture 无法在本地完成执行，因此未将其计入本地通过项。

---

## 5. 提交、推送与部署

### 5.1 Git

- 代码提交 `9a4ad25` 与清单提交 `10cfae3` 已推送至 `origin`（GitHub）与 `gitea`（内网 Gitea）。
- 仅暂存本次相关文件；工作区中用户原有未提交改动未被带入。

### 5.2 镜像与清单

- 新 API 镜像：`synapse/api:9a4ad25`（构建输出镜像 ID `sha256:95f59fb48b6b1b8ecba344ed5dedef3109b68dbbed91531af451a65cd9c28565`）
- 新 Web 镜像：`synapse/web:9a4ad25`（构建输出镜像 ID `sha256:27b30635254ea464fad15df48ca3b2d5dab5598f828f57b90ec1282434582214`）
- `synapse-agent-service` 保持 `synapse/agent-service:f62826e`（本次未修改 Agent Service）
- API 镜像内 `/app/build/build-manifest.json` 与 `apps/web/src/modules/build-manifest.ts` 均为：
  - `source_revision=9a4ad25a1c5b672514de525c07d57ed3d62fc3f8`
  - `manifest_digest=sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`
- 镜像标签 `org.opencontainers.image.revision`、`io.synapse.edition=items`、`io.synapse.manifest-digest` 已核对一致。
- 部署前配置备份：`/data/app/lgdg/synapse-release/backup-9a4ad25-20261217-133318/`（`compose.yml`、`compose.override.yml`、`.env`）。
- `.env` 更新 `SYNAPSE_API_IMAGE=synapse/api:9a4ad25`、`SYNAPSE_WEB_IMAGE=synapse/web:9a4ad25`、`SOURCE_REVISION=9a4ad25a1c5b672514de525c07d57ed3d62fc3f8`；`SYNAPSE_AGENT_IMAGE` 保持 `f62826e`。

### 5.3 升级过程

1. 停止 `outbox-worker`、`schedule-worker`、`directory-worker`；
2. 运行 `prestart`，退出码 `0`，四个模块 Alembic 迁移到既有 head，并完成初始数据初始化；
3. 运行 `agent-migrate`，退出码 `0`；
4. 执行 `docker compose -f compose.yml -f compose.override.yml --profile agentscope up -d --remove-orphans`。

期间 Compose 重新创建了 `synapse-db-1` 容器（保留 PostgreSQL 数据卷，未执行 `docker compose down -v`）；重建后数据完整，`mailaccount`、`maillog`、`gateway.alert_logs` 记录均可查询。同机 `supervision-business-supervision-business-1` 容器未受影响。

---

## 6. 线上验证

1. **容器状态**：
   - `synapse-api-1`、`synapse-model-gateway-1`、`synapse-web-1`：`synapse/...:9a4ad25`，`healthy`；
   - `synapse-outbox-worker-1`、`synapse-schedule-worker-1`、`synapse-directory-worker-1`：`synapse/api:9a4ad25`，运行中；
   - `synapse-agent-service-1`：`f62826e`，`healthy`；
   - `synapse-db-1`、`synapse-redis-1`、`synapse-agent-db-1`、`synapse-agent-redis-1` 与 `supervision-business-supervision-business-1` 均 `healthy`。
2. **HTTP 健康检查**：
   - `GET http://172.16.28.5:5173/` → `200`
   - `GET http://127.0.0.1:8000/api/v1/utils/health-check` → `200`
   - `GET http://127.0.0.1:8011/health` → `200`
3. **版本一致性**：
   - API `/api/v1/platform/modules/manifest` 返回 `source_revision=9a4ad25...`、`manifest_digest=sha256:b92667...`；
   - 线上 Web 资源 `/assets/app-BUSchu8C.js` 同时包含同一 revision/digest；
   - 线上 bundle 包含新增校验提示 `without http(s)://` 与上轮告警测试邮件修复文案 `Please enter at least one recipient email address first`。
4. **数据与发送记录**：
   - `mailaccount.host=172.16.198.129`、`port=465`、`ssl_enable=true`、`starttls_enable=false`；
   - `maillog` 最新记录 `send_status=success`；
   - `gateway.alert_logs` 最新记录 `status=sent`。

---

## 7. 局限

- 本轮未在真实浏览器中重复点击“发送测试邮件”；实际服务端发信已通过 `GatewayAlertService.send_test_email()` 完整链路执行并返回成功，同时数据库 `maillog` 与 `gateway.alert_logs` 均记录成功。
- SMTP 服务器已接受邮件并返回成功；收件人最终是否进入收件箱取决于对方邮件系统投递、垃圾邮件过滤等外部因素。
- API 路由级 `TestClient` 新增用例在当前离线本地环境未完成执行；模型校验、SMTP 失败错误透出已由单元测试覆盖，API 镜像构建与线上接口健康已验证。

---

## 8. 结论

线上测试邮件失败的直接原因（SMTP 主机误填为 `https://172.16.198.129`）已修复并通过真实 SMTP 登录与发信验证；代码层面已阻止此类无效主机再次保存，并在 SMTP 失败时透出具体原因。修复已提交并推送至 GitHub 与内网 Gitea，`langfuse-2` 的 API/Model Gateway/Web/Worker 已替换为 `9a4ad25` 并完成健康与清单一致性验证。
