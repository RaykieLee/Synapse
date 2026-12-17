# Synapse 开发与独立验收台账

## 2026-12-17 Web 顶栏精简与外观布局设置迁移回退部署（`6cd4d03`，主线程）

用户不接受 `7c9751e` 的 UI 调整，要求回退该提交的 8 个 UI 文件并恢复线上调整前效果。

- **回退**：`git revert --no-edit 7c9751e` 生成提交 `6cd4d03`（`Revert "feat(web): move theme and layout settings into profile appearance"`），仅涉及该提交的 8 个文件，内容与 `7c9751e^` 逐字节一致：恢复 `config-drawer.tsx`、移除 `preference-cookie.ts` 及测试、复原 `appearance-tab.tsx`/`app-shell.tsx`/`direction-provider.tsx`/`layout-provider.tsx`/`i18n-original-ui.ts`；未修改 `build-manifest.ts`，未运行 `build-edition.mjs`。回退提交已推送 `origin` 与内网 Gitea（`b86cc6d..6cd4d03`）。
- **本地验证**：`git show --check 6cd4d03` 与 `git diff --check 7c9751e^ HEAD` 通过；`apps/web` 的 `pnpm run test` **28 files / 137 passed, 7 skipped**；`pnpm run build` 退出码 `0`（`2609 modules`，生成 `dist/assets/app-BUSchu8C.js`，2,553,513 字节，SHA-256 `7a4fa0b282d034e9874e63b3543dc1a26b62532100f784916696cdde7204ee8d`，与调整前 `synapse/web:9a4ad25` 内 bundle 一致）。
- **镜像与部署**：基于 `6cd4d03` 干净源码构建 `synapse/web:6cd4d03`（镜像 ID `sha256:7d10cf9b559a400e7dd1f4a0ef3eddbe15981fa9d907a8865d19ce280f1271a5`，标签 `org.opencontainers.image.revision=6cd4d034fc9bba7aa39149b3aae8520657dbf09a`、`io.synapse.edition=items`、`io.synapse.manifest-digest=sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`）；配置备份至 `/data/app/lgdg/synapse-release/backup-6cd4d03-20261217-145050/`，仅将 `/data/app/lgdg/dockercompose/synapse/.env` 的 `SYNAPSE_WEB_IMAGE` 由 `synapse/web:7c9751e` 改为 `synapse/web:6cd4d03`，执行 `docker compose -f compose.yml -f compose.override.yml up -d --no-deps web`。API/Agent 镜像、数据库、Redis、Worker 与同机 supervision 未重启或修改。
- **线上验证**：`synapse-web-1` 为 `synapse/web:6cd4d03` 且 `healthy`；API/Model Gateway/Workers 保持 `synapse/api:9a4ad25`，`synapse-agent-service-1` 保持 `f62826e`，核心容器均健康；`GET /`、API health、Gateway health 均返回 `200`；首页引用 `/assets/app-BUSchu8C.js`（HTTP `200`，SHA-256 `7a4fa0b2…`，与旧镜像 `synapse/web:9a4ad25` 一致），旧标记 `config.openSettings`、`config.themeResetAria`、`config.layoutResetAria`、`config.resetAllAria`、`common.switchLanguage`、`common.toggleTheme` 均重新出现，`profile.appearance.*` 回滚/恢复键全部为 0；内嵌 revision/digest 仍为 `9a4ad25a1c5b672514de525c07d57ed3d62fc3f8` / `sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`，与 API manifest 一致。未做真实浏览器交互验收。详见 [验证报告](verification/web-appearance-layout-revert.md)。

## 2026-12-17 Web 顶栏精简与外观布局设置迁移部署（`7c9751e`，主线程）

将明暗主题/语言切换按钮与旧 `ConfigDrawer` 从顶栏移除，并把界面字体、界面主题、侧边栏样式、布局模式、文字方向与恢复默认整合到「个人账户与安全 → 外观与显示」；偏好经 Cookie 暂存并读回确认后应用，失败时保留草稿并报告回滚结果。

- **改动**：删除 `apps/web/src/components/config-drawer.tsx`，更新 `direction-provider.tsx`、`layout-provider.tsx`、`i18n-original-ui.ts`、`appearance-tab.tsx`、`app-shell.tsx`，新增 `preference-cookie.ts` 及测试；顶栏仅保留快速导航搜索，保留 i18n 与 `LanguageSwitch` 组件；未修改 `build-manifest.ts`，本次未运行 `build-edition.mjs`。
- **本地验证**：`git diff --check` 通过；`apps/web` 的 `pnpm run test` **29 files / 142 passed, 7 skipped**；`pnpm run build` 退出码 `0`（`2606 modules`，生成 `app-BJDgsgIn.js`）。
- **提交、镜像与部署**：代码提交 `7c9751e` 已推送 GitHub `origin` 与内网 Gitea。基于该提交干净源码构建 `synapse/web:7c9751e`（镜像 ID `sha256:209b09dd207e231d6b9943816dec2d36144352a897d78fa48c9220970a1ba6e1`），标签为 `org.opencontainers.image.revision=7c9751eb6b3b5a5f11b5cd2b68b185dbc4ab54ad`、`io.synapse.edition=items`、`io.synapse.manifest-digest=sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`；配置备份到 `/data/app/lgdg/synapse-release/backup-7c9751e-20261217-141015/`，仅更新实际部署目录 `/data/app/lgdg/dockercompose/synapse/.env` 的 `SYNAPSE_WEB_IMAGE=synapse/web:7c9751e`，并执行 `docker compose -f compose.yml -f compose.override.yml up -d --no-deps web`。API/Agent 镜像、数据库、Redis、Worker 与同机 supervision 未重启或修改。
- **线上验证**：`synapse-web-1` 为 `synapse/web:7c9751e` 且 `healthy`；API/Model Gateway/Workers 保持 `9a4ad25`，`synapse-agent-service-1` 保持 `f62826e`，核心容器均健康。`GET /`、API health、Gateway health 均返回 `200`；线上首页引用 `/assets/app-BJDgsgIn.js`（HTTP `200`，SHA-256 `cdf34b733d32c401925955d8159fcf73a88cb3f4e3f71850032d7e76709513ea`），包含新增外观/布局 key 并移除 `config.openSettings`，内嵌 revision/digest 仍为 `9a4ad25a1c5b672514de525c07d57ed3d62fc3f8` / `sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`，与 API manifest 一致。未做真实浏览器交互验收。详见 [验证报告](verification/web-appearance-layout-migration.md)。

## 2026-12-17 网关测试邮件 SMTP 主机配置修复与校验加固（`9a4ad25`/`10cfae3`，主线程）

修复线上“发送测试邮件”报错 `SMTP server did not accept the message.`：

- **根因**：线上邮件账户 `lizixi` 的 `mailaccount.host` 被保存为带协议前缀的 `https://172.16.198.129`，SMTP 客户端无法按该主机建立连接；同时 `send_mail` 仅返回泛化错误，未透出底层 SMTP 失败原因。
- **线上数据修复与发信验证**：将 host 修正为 `172.16.198.129`（保留端口 `465`、SSL 开启、STARTTLS 关闭与既有凭据），配置备份于 `/data/app/lgdg/synapse-release/backup-9a4ad25-20261217-133318/`。SMTP_SSL 连接及账号登录成功（`LOGIN_OK`），通过线上 `GatewayAlertService.send_test_email` 实际发送测试邮件成功：`{'ok': True, 'status': 'sent', 'error': None}`；`maillog` 与 `gateway.alert_logs` 最新记录均为成功/已发送。
- **代码加固**：`mail_models.py` 对创建/更新邮件账户的 host 去除首尾空白，并拒绝带 `http(s)://`、空格、`/?#` 的主机；`mail.py` 在 SMTP 失败时附带底层 `response.error` 详情（最多 300 字符）；前端 `mail-helpers.ts` 增加 `HOST_INVALID` 校验，`i18n-mail.ts` 增加中英文提示与占位说明；补充后端与前端测试。
- **本地验证**：后端 Ruff 通过；新增 `tests/platform/test_mail_delivery.py` **`3 passed`**；前端 Vitest **`29 passed (29)` / `142 passed, 7 skipped`**；`pnpm build` 退出码 `0`（`2606 modules`）；`pnpm lint` **`0 errors / 97 warnings`**。API 路由新增 `test_create_mail_account_rejects_url_host`；本地离线环境无可用 PostgreSQL，TestClient 路由用例未在本地完成执行。
- **提交与部署**：代码 `9a4ad25`、清单 `10cfae3` 已推送 GitHub 与内网 Gitea。构建并部署 `synapse/api:9a4ad25`、`synapse/web:9a4ad25`，`synapse/agent-service` 保持 `f62826e`；API 与 Web manifest 统一为 `9a4ad25a1c5b672514de525c07d57ed3d62fc3f8` / `sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`。`prestart`、`agent-migrate` 退出码 `0`；API、Model Gateway、Web、Worker、DB、Redis 与同机 supervision 均健康；未执行 `docker compose down -v`。详见 [验证报告](verification/gateway-smtp-mail-account-fix.md)。

## 2026-12-17 网关告警测试邮件自动保存收件人修复与部署（`dc6424c`，主线程）

修复线上“发送测试邮件”报错 `Please save at least one recipient email address first.`：

- **根因**：`AlertsPage` 的“发送测试邮件”按钮直接调用 `POST /api/v1/gateway/alerts/test`，没有先保存表单中当前填写的收件人；后端 `AlertConfig.to_emails` 为空时返回该英文错误。线上租户当前告警配置确认为 `to_emails=0`、`enabled=false`。
- **修复**：新增 `apps/web/src/modules/gateway/lib/alert-config.ts` 统一解析逗号/分号/换行分隔的收件人与构建保存 payload；`AlertsPage` 保存与测试复用同一 payload，测试前若当前表单无收件人则直接给出中英文明确提示，否则先 `PUT /api/v1/gateway/alerts/config` 保存当前表单，再调用 `POST /api/v1/gateway/alerts/test` 并刷新配置。新增 `alert-config.test.ts` 覆盖解析与保存 payload。
- **本地验证**：前端 Vitest **`29 passed (29)` / `142 passed, 7 skipped`**；`pnpm build` 退出码 `0`（`2606 modules`）；`pnpm lint` **`0 errors / 97 warnings`**。本次未改后端，未重跑后端测试。
- **提交与部署**：代码提交 `dc6424c` 已推送 GitHub 与内网 Gitea。仅重建并替换 Web 镜像 `synapse/web:dc6424c`，API/Agent 保持 `f62826e`，Web/API runtime manifest 均保持 `f62826e` / `sha256:e17781c149007a8440a238f21177d141707cc8bce769bcae84803d83d7dfd565`，避免版本漂移提示；配置备份在 `/data/app/lgdg/synapse-release/backup-dc6424c-20261217-115955/`，未执行 `down -v`，未重启数据库、Redis、Worker 与同机 supervision。
- **线上验证**：Web、API、Model Gateway 与同机 supervision 均健康；`WEB_HTTP=200`、`API_HEALTH=200`、`GW_HEALTH=200`；线上 `/assets/app-BJn_-oUh.js` 包含新提示文案及一致的 manifest revision/digest。详见 [验证报告](verification/gateway-alert-test-email-fix.md)。

## 2026-12-17 网关 Agent 评估与路由组直连部署（`f62826e`/`4da7e75`，主线程）

将用户提供的 `synapse-gateway-agent-eval-and-route-linkage.bundle.zip` 两个提交 cherry-pick 到当前分支，并完成验证修复、清单同步与 `langfuse-2` 部署：

- **Agent 评估**：新增 Magpie 口径 100 分评分领域模型与 `AgentEvaluationCard`，在用量页展示缓存/起步/增速/可靠性四维评分、诊断标签、提示词构成和最新请求入口；`/internal/admin/usage/context` 返回 `agents` 与 `compacts`。
- **路由组直连**：Agent 默认凭据可为空，`/api/v1/ai/models` 无凭据时返回 Gateway 路由组；会话、定时任务和 Agent 支持直接绑定路由组，执行前签发短期执行令牌，不保存用户长期 Key；模型选择器支持“网关路由组（免密钥）/自定义凭据密钥”切换。
- **修复**：清理新增代码 Ruff 问题，校准 `WorkspaceContext` 测试夹具；修复前端 i18n 服务端 locale 快照与 `model-selector.tsx` effect 内同步 `setState` 的 ESLint 问题。
- **本地验证**：Ruff 通过；Gateway/AgentScope 定向 Pytest **`90 passed, 2 deselected`**；前端 Vitest **`28 passed / 140 passed, 7 skipped`**；`pnpm build` **`2605 modules`**；`pnpm lint` **`0 errors / 97 warnings`**；`git diff --check` 通过。
- **部署**：`f62826e` 镜像（api/web/agent-service）已部署到 `langfuse-2`，`prestart`/`agent-migrate` 退出码 `0`，配置备份在 `/data/app/lgdg/synapse-release/backup-f62826e-20261217-111451/`，核心容器与同机 supervision 均健康。
- **线上验证**：runtime manifest 与 Web bundle 的 revision/digest 一致；真实用量数据返回 3 个 Agent、7 个会话及完整四维评分/标签；Workspace Route 短期执行令牌签发成功，`/v1/models` 返回路由组及 7 个模型。详见 [验证报告](verification/gateway-agent-eval-and-route-linkage.md)。
- **局限**：未做真实浏览器点击验收与新的上游 LLM 对话；本次无新增数据库迁移。

## 2026-12-16 网关 Key 模型请求头与余额请求头分离（`61d00c8`/`fc110a0`，主线程）

按用户要求将 Key 级自定义请求头拆成两套独立配置：模型请求头与余额查询请求头，互不影响：

- **后端**：`gateway.provider_keys` 新增 `balance_request_headers_encrypted`，迁移 `gateway_balance_request_headers` 接在 `gateway_provider_key_config` 之后并回填旧请求头；ProviderKey 创建/更新/输出新增 `balance_request_headers`，敏感值继续加密与掩码；模型调用路径只读取 `request_headers`，余额查询只读取 `balance_request_headers`。
- **前端**：供应商页的 Key 配置拆为「模型请求头」与余额区内的「余额查询请求头」两个独立编辑器，支持分别新增/删除/保存与摘要展示；OpenAPI 类型与 edition manifest 已同步。
- **本地验证**：Ruff 通过；网关定向 Pytest **`49 passed, 2 deselected`**；`apps/web` build（2607 模块）、Vitest（26 文件 / 133 passed / 7 skipped）、lint（0 errors / 97 warnings）与 `git diff --check` 均通过。
- **提交与部署**：代码提交 `61d00c8`、清单提交 `fc110a0` 已推送 GitHub 与内网 Gitea；`langfuse-2` 已备份配置至 `/data/app/lgdg/synapse-release/backup-61d00c8-20261216-172923/`，替换为 `synapse/api|web|agent-service:61d00c8`，`prestart`/`agent-migrate` 退出码 `0`，迁移 head 为 `gateway_balance_request_headers`，核心服务全部健康。
- **线上验证**：`longshu` 模型请求头仅保留 `New-Api-User`、余额请求头为 `New-Api-User + Authorization`（原始 Token 形式，加密且掩码回显）；真实余额查询返回 `ok=true`（快照 `394.23`）；真实模型调用 `deepseek-v4-1-flash-1214` 经 `longshu` 返回 `200 succeeded`。详见 [验证报告](verification/gateway-balance-request-headers.md)。

## 2026-12-16 网关 `/v1` Web 入口与调试台误登出修复（`7e2bff9`/`4d6e142`，主线程）

解决线上前端展示模型地址 `http://172.16.28.5:5173/v1` 不可用、在线调试台发送请求后直接退出登录的问题：

- **根因**：Web Nginx 只有 `/api/` 代理、没有 `/v1/` 代理，导致 `/v1/models` 落入 SPA；调试台将上游供应商认证失败 `401` 原样透传为控制面 `401`，触发前端清会话跳转登录。
- **修复**：`apps/web/nginx.conf` 新增 `/v1/` 反向代理到 `model-gateway:8000`（支持 SSE 与长连接超时）；`admin_service.playground_chat` 将上游 `401`/非本地 `403` 转换为 `502 upstream_auth_failed`，保留本地 `403 permission_denied` 与 `404 model_not_found`；补充前后端回归测试。
- **验证**：后端 Ruff 通过，网关定向 Pytest **`49 passed, 2 deselected`**；前端 build（2607 模块）、lint（0 errors / 97 warnings）、Vitest（26 文件 / 133 passed / 7 skipped）通过。线上 `/v1/models` 无鉴权返回网关 JSON `401`、携带现有网关 Key 返回 `200` 与模型列表；runtime manifest 与 Web bundle revision/digest 完全一致；真实调试台上游错误返回 `502 UPSTREAM_AUTH_FAILED` 而非 `401`。
- **提交与部署**：代码提交 `7e2bff9`、清单提交 `4d6e142` 已推送 GitHub 与内网 Gitea；`langfuse-2` 已备份配置至 `/data/app/lgdg/synapse-release/backup-7e2bff9-20261216-165411/`，替换为 `synapse/api|web|agent-service:7e2bff9`，`prestart`/`agent-migrate` 退出码 `0`，全部核心服务健康。详见 [部署与验证记录](verification/deployment-2026-12-16-7e2bff9.md)。
- **仍需处理**：现有 `longshu` Provider 的上游 Key 被上游拒绝，需更换有效 Key 后模型才有真实回复；当前正确路由组别名为 `deepseek-v4-1-flash-1214`（直连 `longshu/deepseek-v4.1-flash-1214`），不是 `deepseek-v4.1-flash`。

## 2026-12-16 网关请求头与余额查询配置下沉到 Provider Key（`43bedfe`/`efbd9fc`，主线程）

按用户要求将网关请求头、余额查询地址、JSON Path、余额查询 HTTP 方法、余额 Token 与低余额预警阈值从 Provider 下沉到每个 ProviderKey，按 Key 独立配置、独立更新、独立生效：

- **后端**：`gateway.providers` 移除旧配置字段，`gateway.provider_keys` 新增 7 个字段；新迁移 `gateway_provider_key_config` 从 `gateway_headers_balance_method` 升级，先将原 Provider 配置回填给其下所有 Key，再删除 Provider 级列；Admin Service、路由候选 Key、余额查询与低余额预警全部改为读取目标 Key 自己的配置；输出继续对敏感请求头与余额 Token 掩码。
- **前端**：供应商页新增按 Key 折叠的配置编辑器（请求头、余额 URL、JSON Path、`GET`/`POST`、Token、低余额阈值），新建 Provider 的每个草稿 Key 独立提交，编辑时逐个更新变更 Key，卡片展示每个 Key 的摘要；更新 OpenAPI 类型与 edition manifest（Gateway head=`gateway_provider_key_config`）。
- **本地验证**：Ruff 通过；网关定向 Pytest **`47 passed, 2 deselected`**，模块边界 **`25 passed`**，manifest/bootstrap 定向用例全部通过；`apps/web` build（2607 模块）、lint（0 errors / 97 warnings）、Vitest（26 文件 / 133 passed / 7 skipped）与 `git diff --check` 均通过。
- **提交与部署**：代码提交 `43bedfe`、清单提交 `efbd9fc` 已推送 GitHub `origin` 与内网 Gitea；`langfuse-2` 已备份配置至 `/data/app/lgdg/synapse-release/backup-43bedfe-20261216-161140/` 并替换为 `synapse/api|web|agent-service:43bedfe`；`prestart`/`agent-migrate` 退出码 `0`，真实迁移 head 为 `gateway_provider_key_config`，现有 `longshu` Key 已完成回填，全部核心服务健康。
- **真实 API 冒烟**：通过滑块验证码登录后，验证 Provider 顶层旧字段不存在、同 Provider 双 Key 配置隔离、Key A 单独更新不影响 Key B、敏感值掩码、临时 Provider 清理，并对现有 Key 的真实余额查询接口调用成功（HTTP `200`、`ok=true`）；详见 [Key 级配置验证报告](verification/gateway-provider-key-scoped-config.md) 与 [部署记录](verification/deployment-2026-12-16-43bedfe.md)。

## 2026-12-16 刷新后版本提示残留修复与 Web 重部署（`2b46b26`，主线程）

修复刷新页面后仍显示“发现新版本部署”横幅（Client `rev=0eec325f`、Server `rev=98788a13`）：

- **根因**：`apps/web/src/modules/build-manifest.ts` 仍为旧提交 `0eec325f` 生成的清单，Web 镜像打包时直接使用了这份旧 `source_revision`/`manifest_digest`，而 API runtime manifest 为 `98788a13`，每次刷新都会判定版本漂移；不是浏览器或 Nginx 缓存导致。
- **修复**：以 `SOURCE_REVISION=98788a13...` 重新执行 `node scripts/build-edition.mjs --edition items`，更新 `build-manifest.ts`（`manifest_digest=sha256:85173b5f...` 与 API 完全一致），前端构建 `2607 modules`、定向 Vitest 3 项通过；清单同步提交 `2b46b26` 已推送 GitHub 与内网 Gitea。
- **部署与验证**：重建 Web 镜像 `synapse/web:98788a1-r2`（`sha256:339fb203...`），备份配置到 `/data/app/lgdg/synapse-release/backup-manifest-r2-20261216-144707/`，更新 `.env` 的 `SYNAPSE_WEB_IMAGE` 与 `SOURCE_REVISION` 并执行 Compose 原地更新；`prestart`/`agent-migrate` 退出码 `0`，API/Web/Gateway 均 `200`。线上 `/assets/app-g_jDepzM.js` 包含 `98788a13` 与 `85173b5f` 且无 `0eec325f`，输出 `MANIFEST_PARITY_OK`。详见 [修复与验证报告](verification/web-manifest-revision-parity-fix.md)。

## 2026-12-16 智能体会话流 `Runtime rejected request` 修复与 `langfuse-2` 部署（`98788a1`，主线程）

修复智能体对话报 `Runtime rejected request` / `AgentScope stream rejected request`：

- **根因**：AgentScope 2.0.12 会话状态、消息、流、更新、删除与中断接口要求查询参数 `agent_id`，流续传参数为 `after`；修复前 `HttpAgentScopeRuntimeClient` 未携带 `agent_id`，导致上游 `422` 被 API 包装为 `503`。
- **修复**：`http_client.py` 将查询参数纳入 HMAC canonical query，并为所有会话请求补齐 `agent_id`、将续传映射到 `after`；`runtime_port.py`、`session_service.py`、`revocation_handler.py` 传递会话绑定的 `runtime_agent_id`，已有会话切换智能体返回 `422 SESSION_AGENT_IMMUTABLE`；前端 `chat-page.tsx` 切换已有会话智能体时改为进入新会话草稿并保留原会话；新增 `test_agentscope_runtime_http.py` 并更新 M1/M2/M2.5 回归测试。
- **本地验证**：定向 Pytest 4 套件 `16 passed`；Ruff 通过；`apps/web` build（2607 模块）、lint（0 errors / 97 warnings）、Vitest（26 文件 / 133 passed / 6 skipped）与 `git diff --check` 通过。
- **提交与部署**：代码提交 `98788a1` 已推送 GitHub 与内网 Gitea；`langfuse-2` 已备份配置至 `/data/app/lgdg/synapse-release/backup-98788a1-20261216-141949/` 并原地替换为 `synapse/api|web|agent-service:98788a1`，`prestart` 与 `agent-migrate` 退出码 `0`，全部核心服务健康，未删除数据库/Redis 卷且同机 `supervision` 容器未受影响。
- **真实冒烟**：滑块校验登录、创建临时会话、`POST /api/v1/ai/sessions/{id}/stream`（`200 text/event-stream`）成功收到 `REPLY_START → TEXT_BLOCK_DELTA → REPLY_END`，回复 `OK`、零 `ERROR` 事件、临时会话删除 `204`；网关请求 `succeeded/200`，部署后 API 日志中 `AgentScope stream rejected request` 计数为 `0`，输出 `STREAM_SMOKE_OK`。详见 [修复与部署报告](verification/agentscope-session-agent-id-stream-fix.md)。

## 2026-12-16 网关 Provider 请求头与余额查询 GET/POST（主线程）

按用户要求完成网关 Provider 自定义请求头与余额查询 HTTP 方法配置：

- **后端**：新增 `gateway.providers.request_headers_encrypted`（Fernet 加密、敏感值掩码回显、更新时按掩码保留原值）与 `balance_method`（`GET`/`POST`，默认 `GET`），迁移 `gateway_headers_balance_method` 接在 `gateway_api_key_resolver_rls` 之后；`/v1/chat/completions`、流式调用、`/v1/embeddings`、模型发现、Provider 测试与余额查询均携带自定义请求头，余额查询 `POST` 发送空 JSON 体。
- **前端**：供应商表单增加请求头键值编辑器与余额查询 `GET`/`POST` 分段选择，保存与模型发现同步携带新字段；OpenAPI 生成类型与版型清单同步更新。
- **验证**：Ruff 通过；定向 Pytest **`44 passed`**（请求头、模型发现、模块边界）；`build-edition.mjs --edition items` 通过；`apps/web` build（2607 模块）、lint（0 errors / 97 warnings）、Vitest（26 文件 / 133 passed / 6 skipped）与 `git diff --check` 均通过。详见 [验证报告](verification/gateway-provider-request-headers-and-balance-method.md)。
- **提交与部署**：代码提交 `a428916`、迁移修正 `0eec325`、清单同步 `49814a4`，已推送 GitHub 与内网 Gitea；`langfuse-2` 已替换为 `synapse/api|web|agent-service:49814a4`，`prestart`/`agent-migrate` 退出码 `0`，真实迁移 head 为 `gateway_headers_balance_method`，API/Web/Gateway/AgentService 健康，真实登录后的 Provider 创建/更新/删除冒烟输出 `GATEWAY_HEADER_BALANCE_SMOKE_OK`。首次部署发现 39 字符 revision 超出 Alembic `VARCHAR(32)`，缩短为 30 字符并补充回归测试后重新部署通过。详见 [部署记录](verification/deployment-2026-12-16-49814a4.md)。

## 2026-12-16 M2.5 真实环境补测与 `langfuse-2` 替换部署（`03361af`，主线程）

按用户要求先将当前分支推送到内网 Gitea（`refs/heads/feat/fast-vben-on-synapse-ui`），再以提交 `03361af` 构建 `synapse/api`、`synapse/web`、`synapse/agent-service` 镜像并部署到 `aegixwork-langfuse-2`（`http://172.16.28.5:5173`），替换原 Compose `synapse-*` 服务。原配置备份到 `/data/app/lgdg/synapse-release/backup-03361af-20261216-104011/`，保留原外部数据库、数据卷和同机独立 `supervision` 容器；未执行 `docker compose down -v` 或删除旧库/卷。详见 [部署记录](verification/deployment-2026-12-16-03361af.md) 与 [M2.5 验证报告](verification/m2-5-knowledge-and-deployment.md) 第 5.8、6 节。

- **真实 PostgreSQL 17.12 / FORCE RLS**：隔离补测中 5 项实时 PG 测试 `5 passed`；部署后的主库四个 head 为 `f0d7c2b9e4a6`、`items_add_workspace_scope`、`gateway_api_key_resolver_rls`、`agentscope_m2_5_knowledge`。知识库表 `ENABLE + FORCE ROW LEVEL SECURITY`、`synapse_runtime` 非超级用户/非 `BYPASSRLS` 已核对；受限角色跨空间写入触发 `42501`，测试事务已回滚。实测发现 Gateway resolver 被 FORCE RLS 拦截导致 `/v1/models` `401`，新增 `gateway_api_key_resolver_rls` 并复测修复；AgentScope native 库已创建 14 张业务表和 `alembic_version`。
- **AgentScope 2.0.12 / Redis 8.12.2 / Worker**：完成真实容器契约与 Dockerfile 非 root 权限修复，隔离镜像 20 项契约通过，部署容器 `create_app_contract_smoke=OK`；`/livez` `200`、未签名 `/openapi.json` `401`。隔离库 90 表迁移及 `schedule-worker --once` / `outbox-worker --once` 退出码 `0`；修复 Redis `bump_namespace()` 首次不生效（Lua 原子脚本，复测 `1 -> 2 -> 3`），并发租约与 Outbox 撤权/归档级联通过。
- **部署健康与 API 冒烟**：API、Web、Gateway、AgentService、主/Agent PostgreSQL、主/Agent Redis 及三个 Worker 运行或健康；通过真实滑块验证码、管理员登录、工作空间读取及知识库列表/创建/删除冒烟，验证数据已清理并输出 `API_E2E_SMOKE_OK`。单机使用 `AGENTSCOPE_TRUSTED_LOCAL=true` / `local` workspace，同时禁用高危本地工具与 `stdio` 命令；local workspace 不作为租户隔离边界。
- **本地最终回归**：Ruff 通过；11 套件 Pytest **`76 passed, 1 skipped, 5 deselected`**；`build-edition.mjs --edition items`、`apps/web` build（2606 模块）、lint（0 errors / 97 warnings）、Vitest（25 文件 / 127 用例）与 `git diff --check` 均通过。
- **仍待真实验收**：真实模型供应商 `/v1/embeddings` 与 `/v1/chat/completions`（含工具调用/HITL 恢复）无可用凭据；K8s 沙箱（无 `kubectl`/`helm`）、部署站点真实浏览器多角色/`390px`/a11y（未执行浏览器 E2E），以及线上双实例 Worker 和存在 active session 时的在途 runtime 中断链路仍待实测。本轮为主线程直接验证，未安排独立子智能体。

## 2026-12-15 M2.5 权限知识库、网关 Embeddings、双模部署加固、`_legacy/` 清理与 M2 修复（主线程自验）

依据用户“后续任务不需要走 UX-开发-验收子智能体流程”的指示，完成 M2.5 全部开发、M2 独立审计暴露的 3 项阻塞缺陷修复及主线程全量离线自验（详见 [M2.5 验证报告](verification/m2-5-knowledge-and-deployment.md) 与 [M2 验证报告附注](verification/m2-agentscope-governance.md#7-主线程阻塞缺陷修复与复验附注2026-12-15-补验)）：

- **Platform 签名文件下载与 Gateway Embeddings**：`SqlFileAssetDirectory` 扩展 `list_accessible_files` / `issue_signed_download`，`GET /api/v1/files/{file_id}/download` 支持租户+文件+TTL 绑定 HMAC 签名校验；`model-gateway` 落地 `POST /v1/embeddings`（兼容 `mock` 与 `litellm.aembedding`，支持短期 `syn_exec_v1.` 执行令牌）。
- **权限知识库后端、菜单点亮与 AgentScope 检索工具**：新增 `RuntimeKnowledgeBase` / `RuntimeKnowledgeDocument` 与 Alembic 唯一 head 迁移 `agentscope_m2_5_knowledge`（双层 `FORCE ROW LEVEL SECURITY`）；落地 `KnowledgeService` 与 `/api/v1/ai/knowledge/*` 全套接口（强制空间 KB 仅绑空间凭据、作用域不可变、行+工作空间过滤搜索），启用 `knowledge` 菜单（共 9 个活跃菜单），并在 `apps/agent-service/extensions/knowledge_tool.py` 落地 `SynapseKnowledgeSearchTool`。
- **双模部署加固与 M2 阻塞缺陷修复**：收紧非 `k8s` 环境无沙箱高危工具拦截，完善 `deploy/agentscope/kubernetes.yaml` 与 `docker-compose.yml`；同步修复 M2 审计暴露的 3 项阻塞问题——`ChatPage` HITL `409` 收敛为终态 `'conflict'` 并同步服务端历史消息、`ToolPolicyService.submit_approval` 释放 DB 后刷新短期 `syn_exec_v1.` 令牌、`run_due_schedule_handler` 改为 `close_session_between_calls=True`（外部 HTTP 期间零开放 DB 事务）。
- **前端清理与全量离线自验**：删除未引用的 `apps/web/src/modules/agentscope/_legacy/`（保留 `.gitea_id_ed25519*`），上线 [knowledge-page.tsx](file:///D:/Projects/Synapse/apps/web/src/modules/agentscope/knowledge-page.tsx) 与工作台摘要卡片；最新离线自验：`ruff`（`apps/api` + `apps/agent-service`）`All checks passed!`、11 组 `pytest` **`74 passed, 1 skipped, 5 deselected`**（`test_create_app_contract.py` 因离线缺 `agentscope` 跳过）、`build-edition.mjs --edition items` 通过、`apps/web` `build`（2606 模块）/ `lint`（0 errors）/ `vitest`（25 文件 / 127 用例）全通过、`git diff --check` 通过、AST 边界扫描 0 违规。真实 PG17 / Redis / K8s / `agentscope==2.0.12` / 上游供应商与浏览器 E2E 列为待实测。

## 2026-12-15 M2 AgentScope 治理、短期网关令牌、HITL 风控与租约调度交付（主线程核验）

依据 [M2 UX 规范](ux/agentscope-m2-governance.md)、[tenancy-contract.md](tenancy-contract.md)、[ADR 0004](adr/0004-independent-data-plane-services.md) 与用户“后续任务不需要走 UX-开发-验收子智能体流程”的指示，完成 M2 全部开发与主线程全量离线自验（详见 [M2 验证报告](verification/m2-agentscope-governance.md)）：

- **网关短期执行 Token 闭环**：在 `model-gateway` 落地 `syn_exec_v1.` 短期作用域执行令牌签发（`POST /internal/admin/execution-tokens`）与校验；`CredentialService` 仅同步 `synapse-credential-ref:` 占位符，对话与定时任务在 `db_session.close()` 后按需换取 300s 短期令牌。
- **SSRF / stdio 防护、工具策略与 HITL 审批**：新增 `ssrf_guard.py`、`tool_policy.py`、`ResourceService`（MCP/Skills）、`ToolPolicyService`、M2 双层 RLS 迁移 `agentscope_m2_governance`（4 张治理表）、签名头 `X-Synapse-Tool-Policy` 8 头对齐、`apps/agent-service/extensions/tool_guard.py`（`SynapseToolGuardMiddleware`）与 `POST /ai/sessions/{session_id}/approvals/{approval_id}`。
- **主库租约定时任务与 Outbox 撤权联动**：`platform` 暴露 `list_active_workspace_ids` 与 `platform.workspace.archived` / `platform.workspace_member.revoked` Outbox 事件；`ScheduleService` 在 `WorkspaceUnitOfWork` 内抢占分布式租约并实时复检 `agent:execute`，撤权/归档自动转 `paused_revoked`（不自动复活）并中断在途会话。
- **前端与 OpenAPI**：点亮 `/mcp`（双标签页含策略/审计）、`/skills`、`/schedule` 菜单，`/chat` 新增原生 HITL 审批卡片、防重锁及 `409`/`410` 收敛；`ruff` 通过、离线 `pytest` **65 passed, 1 skipped, 5 deselected**、`node scripts/build-edition.mjs --edition items` 通过、`apps/web` `build`（2604 模块）/ `lint`（0 errors）/ `vitest`（25 文件 / 126 用例）全通过。真实 PostgreSQL/Gateway/AgentScope/浏览器联调列为待实测。

## 2026-12-15 M1 AgentScope Shared Chat、模型凭据与独立数据面交付

依据 [M1 UX 与前后端契约规范](ux/agentscope-m1-shared-chat.md)、[ADR 0004](adr/0004-independent-data-plane-services.md) 与 [tenancy-contract.md](tenancy-contract.md)，完成 M1 开发与独立复验（离线静态检查 + 合成/模拟运行环境 `PASS`；真实中间件与浏览器联调列为待实测）：

- **主库双层 RLS 与控制面 DDD**：新增 `RuntimeResource` 与 `RuntimeCredential` 双模型及 Alembic 唯一 head 迁移 `agentscope_runtime_core`（复合外键 + `ENABLE/FORCE ROW LEVEL SECURITY`）；落地 `apps/api/app/modules/agentscope/{public_api,domain,application,infrastructure/runtime,routes}`，实现 Fernet 作用域绑定加密、`model-gateway` `GET /v1/models` 入库校验、`AgentRuntimePort` / `HttpAgentScopeRuntimeClient`、HMAC-SHA256 签名请求头，以及长连接 SSE/HTTP 前强制 `db_session.close()`，同时保持 `apps/api/` 零 `agentscope` 包导入。
- **独立 AgentScope 数据面扩展**：在 `apps/agent-service/` 落地 `config.py`（`enable_scheduler=False`）、`security/signature.py`（±60s 防重放与双端签名一致性）与极薄只读 `SynapseWorkspaceReadOnlyPolicy(ResourceAccessPolicyBase)`（零 `AsyncSQLAlchemyStorage` 子类化），并更新 `main.py`、`Dockerfile` 与 `tests/contracts/*`。
- **前后端 OpenAPI 同步与 M1 前端**：完成 `/api/v1/ai/{agents,credentials,models,sessions}` OpenAPI 生成（`items` 含 `/api/v1/ai/*`、`base` 不含），上线 5 个活跃路由（`agents` / `agent-library` / `chat` / `sessions` / `credential`）与 7 个延后能力诚实 `UnsupportedFeatureNotice`，下线 `native-page.tsx`，保留 `_legacy/` 供 M2 复用，落地原生 SSE 消费（`Last-Event-ID`、`AbortController` 清理、`401/403/404` 零重试）、五态 Gateway 模型下拉与移动/a11y 规范。
- **独立复验结果**（详见 [M1 独立验证报告](verification/m1-agentscope-shared-chat.md)；第 1 轮发现 4 项前端缺陷，修复后第 2 轮复验全部通过）：
  - 后端 Ruff `All checks passed!`，离线 `pytest`（`-k` 排除 5 项既有实时 PG 测试）**51 passed, 1 skipped, 5 deselected**（`test_create_app_contract.py` 因离线未装 `agentscope` 包跳过）；
  - `node scripts/build-edition.mjs --edition items` 通过；前端 `build` 通过、`eslint` **0 errors / 93 warnings**、`vitest` **24 files / 122 passed**；`git diff --check` 通过。
- **待真实环境补测项**：PostgreSQL 17 `agentscope_runtime_core` 实库迁移与 `app_runtime` 双层 RLS 实测（含 5 项 PG 集成测试）、`agentscope==2.0.12` 容器运行及 `test_create_app_contract.py`、真实 `model-gateway` + LLM SSE/工具调用/`Last-Event-ID` 断线重连，以及真实浏览器多角色/390px/a11y 验收。

## 2026-12-15 M0 平台底座收口与 AgentScope 集成定稿

完成 [ADR 0004](adr/0004-independent-data-plane-services.md) 与 [平台底座收口与 AgentScope 集成实施设计](architecture/agentscope-platform-integration-design.md) 落盘，并执行完成 M0 底座收口（主线程实施与验证，待独立子智能体与真实 PG/Redis 环境复验）：

- 修复 `gateway` 6 处 DDD 跨边界导入与 `mail_router.py` 反向耦合，补齐 Platform `public_api`（`MailAccountSummary` / `TenantMailService` / `WorkspaceDirectory`）与 `web_api.py` 注入；
- 修复 `bootstrap_navigation.py` 中 `ensure_menu` 查重覆盖 Bug 并回填 `permission_code`，为 11 个 `agent_pages` 补齐 `agent:read`，将 M2/M2.5 待开放 7 个菜单设为 `is_visible=False`；
- 在 `openai_routes.py` 补齐 `X-Request-ID` 校验透传、响应头回传与日志关联；
- 隔离未引用的 AgentScope v1 归档前端文件至 `apps/web/src/modules/agentscope/_legacy/`，同步 `build-manifest.ts`，并修复 `native-page.tsx` 既有 5 处 ESLint 错误与 `test_manifest.py` 过期断言。

验证结果：后端 Ruff 通过、`pytest` 离线套件 **56 passed / 5 deselected**（实时 PG 测试待补跑）；`node scripts/build-edition.mjs --edition items` 通过；前端 `build` 通过、`eslint` **0 errors / 92 warnings**、`vitest` **22 files / 111 passed**。详见 [M0 验证报告](verification/m0-platform-boundary-hardening.md)。

## 2026-12-14 模型网关厂商目录统一与上游模型动态拉取（`feat/fast-vben-on-synapse-ui`）

解决模型网关各厂商预设模型列表陈旧且依赖前端硬编码的问题：经独立 UX 子智能体审定交互与契约后，分别由后端与前端开发子智能体落地：
- **后端**：新增统一厂商目录 `GET /api/v1/gateway/vendor-catalog`（29 家厂商 2026 主力预设 + `litellm 1.112.2` `model_cost` 元数据增强）、上游动态模型发现 `POST /api/v1/gateway/providers/discover-models`（草稿/改端点探测，不回显临时密钥）与 `POST /api/v1/gateway/providers/{provider_id}/models/discover`（复用已保存加密密钥池），双模式（`embedded` / `proxy`）对齐 `/internal/admin/*`；支持 OpenAI 兼容、Anthropic、Gemini（`x-goog-api-key` 请求头）、Ollama `/api/tags` 及 Mock 协议，带 SSRF/元数据地址拦截、禁止重定向、2 MiB 响应上限、密钥脱敏与优雅回退（`catalog_fallback`）；`context_analyzer.lookup_context_window` 优先读取 LiteLLM 窗口数据并保留静态回退。
- **前端**：供应商页通过租户作用域 TanStack Query 拉取后端目录（失败平滑回退至同步更新后的本地 `VENDOR_CATALOG`），模型配置升级为多行输入 + 内联模型拉取面板（搜索过滤、勾选合并保留手填模型 / 替换提示移除数、陈旧端点提示、只读权限收口、390px 窄屏与 `aria-live` 可访问性适配）。
- **独立验收与复验**：首轮独立验证发现 2 项中危缺陷（**DEF-01** `_raise_http` 丢失错误码、`BAD_REQUEST` 未透传 `INVALID_UPSTREAM_URL`/`UPSTREAM_URL_BLOCKED`；**DEF-02** Chromium 中搜索框 `Escape` 关闭 Radix Dialog），退回开发修复后独立复验通过：后端 `ruff` 通过、`test_gateway_model_discovery.py` **33/33**、既有非 PG 单元测试 **2/2**；前端 `tsc -b` 与定向 `eslint` **0 errors**、Node `pnpm test` **23/23（116 passed）**、真实无头 Chromium 浏览器套件 `ProvidersPage.test.tsx` **10/10**（含 390px 移动端与 `Escape` 行为）。真实外部厂商凭据联调与真实 PostgreSQL RLS / 独立网关实机代理联调显式保留为**待实机验收**。详见 [验证报告](verification/gateway-vendor-catalog-model-discovery-2026-12-14.md)。

## 2026-12-12 Synapse 品牌统一（fast-vben UI 分支）

在 `feat/fast-vben-on-synapse-ui` 的 `6f1d9a6` 基线上适配 Synapse 品牌整理：统一 API/邮件默认名称、MFA issuer、Redis 默认前缀、内置系统名称、HTTP 主指标、网关新 Key/脱敏 token、浏览器偏好命名及贡献模板。保留旧指标别名、旧 Key 哈希鉴权、新旧脱敏 token 还原和旧浏览器偏好读取；新增迁移只更新旧内置系统名称，保留租户自定义名称。

按用户本轮已确认的要求，由主线程实施与验证。后端定向测试 **27/27**、前端定向测试 **30/30**、TypeScript 与 Ruff 通过，定向 ESLint 为 **0 errors / 4 条既有警告**。Alembic 已核对新增唯一 head。AgentScope 原生服务、认证代理、前端与部署文件保持原分支实现；本分支没有龙小督督办模块。本轮未运行真实 PostgreSQL/RLS/Redis、浏览器或模型联调，未发布。改动文件、兼容契约、复现方式和待验收项见 [分支验证记录](verification/synapse-branding-fast-vben-ui-2026-12-12.md)。

## 2026-12-08 空间成员组织树批量添加

空间所有者和管理员可在「添加空间成员」中按组织、公司、部门及人员勾选并批量分配空间角色。已通过 653 人接口测试及 `app_runtime` 浏览器验收。`2e5b18d4` 已发布到 `172.16.198.71`，线上验证零候选时仍能展开组织树和切换单人搜索。[验收记录](verification/workspace-member-organization.md)

## 2026-12-08 AgentScope 页面集成

`a40fbd6f` 已部署到 `172.16.198.71`。工作空间包含流程工作台、智能体、对话、会话、SOP、模型与凭据、知识库、MCP、技能、定时任务、渠道和语音配置。浏览器页面和空间隔离已核验。线上通过模拟模型的流程、多轮对话和定时任务等验收。向量索引、外部技能市场、双向渠道、实时语音和旧 AgentScope 数据迁移列为后续项。[验收记录](verification/agentscope-workbench.md#agentscope-页面补齐)

## 2026-12-08 智能体工作台

`feat/fast-vben-on-synapse-ui` 的 `e841c91f` 已发布到 `172.16.198.71`。工作空间侧栏可配置并运行 `TeamPipeline`、`GoalPipeline` 和 SOP，由独立 `agent-worker` 调用模型网关。三条流程通过本地和线上模拟模型全链路验收。真实供应商联调需配置支持工具调用的模型路由。详见 [集成设计](architecture/agentscope-workbench.md) 和 [验收记录](verification/agentscope-workbench.md)。

## 2026-12-08 最新分支部署（主线程完成）

按用户要求将 `feat/fast-vben-on-synapse-ui` 最新提交 `f4c5fbc` 部署到既有环境 `172.16.198.71`，复用原 PostgreSQL、Redis 与运行账号，未新建中间件实例。发布标签 `latest-20261208-f4c5fbc`，六个服务镜像与 revision 一致且健康；manifest、Web 入口资源、管理员接口、OIDC 302 跳转、目录全量同步（977 applied / 0 failed）与独立网关冒烟均通过，新增审计日志两页在浏览器中实际渲染成功。详细证据见 `verification/deployment-2026-12-08-f4c5fbc.md`。

## 2026-12-07 前端 8 组功能实现（主线程自行完成）

用户要求不再委托子智能体，本批 8 组前端模块由主线程自行实现与回归。

| 组 | 功能点 | 开发实现 | 验证证据 |
| --- | --- | --- | --- |
| G1 | 菜单与按钮权限 `/system/menus` | 已完成 | 树表、类型驱动表单、环检测；`menus.test.ts` 6/6 |
| G2 | 数据字典 `/system/dictionaries` + 系统参数 `/infra/settings` | 已完成 | 左类型右字典项；系统参数仅编辑 + 系统锁 + 敏感值脱敏；`configuration.test.ts` 5/5 |
| G3 | 文件管理 `/infra/files/{channels,config,list}` | 已完成 | 存储渠道（密钥掩码 + 连通性测试）、上传配置、上传/下载/删除；`files.test.ts` 5/5 |
| G4 | 登录日志 `/logs/login` + 操作日志 `/logs/operation` | 已完成 | 关键字/状态/方法/日期过滤、详情弹窗、方法/状态码着色；`logs.test.ts` 4/4 |
| G5 | 通知公告/我的消息/站内信模板与记录 | 已完成 | 公告草稿/发布/撤回、站内信 `{{var}}` 变量提取与测试发送；`notices.test.ts` 4/4 |
| G6 | 邮件账户/模板/发送记录 | 已完成 | SMTP 密码掩码、模板变量、测试发送、失败重发、日志详情；`mail.test.ts` 4/4 |
| G7 | 短信渠道/模板/发送记录 | 已完成 | API Secret 掩码、模板变量、测试发送、发送/回执双状态；`sms.test.ts` 4/4 |
| G8 | OAuth2 客户端/令牌 + `items` 样板模块 CRUD | 已完成 | OAuth2 Secret 掩码、回调 URI 校验、令牌状态与吊销；`items` 新增新建/编辑/删除/CSV 导入导出/模板下载与归档空间只读；`oauth2.test.ts` 5/5、`items.test.ts` 2/2 |

全量验证（`apps/web`）：`prettier` 已格式化、`tsc -b --noEmit` 通过、`eslint` 92 个变更文件 **0 errors**（30 条 `react-refresh` 警告与仓库基线一致）、`vitest` **91/91**、`vite build` 通过并重新生成 `routeTree.gen.ts`。新增领域文件均 ≤ 450 行（`i18n.ts` 为既有合并入口文件）。

未覆盖项：外部 SMTP/SMS/S3/OIDC 仍依赖真实凭据做端到端联调；浏览器 UI 冒烟未在本轮执行。

## 2026-12-07 身份目录与部署增量

用户最新指令要求不再委托子智能体，本批实现、回归及部署由主线程自行完成，不标记为独立智能体验收。

| 阶段 | 当前状态 | 证据与剩余门槛 |
| --- | --- | --- |
| P1 模型契约 | 已实现、迁移验证通过 | 外部连接/身份/映射/多部门/任务/RLS；upgrade→downgrade→upgrade；alembic check 无漂移 |
| P2 OIDC/JIT | 已实现、受限角色模拟协议全链路通过 | Authlib、Cookie/state/ticket、共享建号、密码禁用、冲突绑定；真实 OA 人工登录待配合 |
| P3 全量同步 | 原环境两轮通过 | 565 名人员、242 部门、170 岗位、410 人岗、631 部门关系；0 重复、0 失败，88 无邮箱及 5 非 OA 跳过 |
| P4 页面 | 已实现并浏览器验证主要流程 | 三方客户端四标签、三方账号、目录来源和人员主/兼职/岗位；详情路由已修复 |
| P5 调度可靠性 | 已实现并开启 900 秒周期 | 双 Worker、租约恢复、幂等、部分成功、无误删、人工停用/解绑保护，runtime RLS 回归 |
| P6 部署 | 原环境最终补丁已部署与复核 | 复用 PG/Redis；独立 directory-worker、独立 model-gateway:8011；132 项回归通过、定时任务成功；真实 OA 人工登录待配合 |

详细证据见 `verification/oidc-directory-sync-2026-12-07.md`，操作见 `implementation/identity-deployment-runbook.md`。网关健康、管理代理和 Mock 数据面调用通过，不代表真实模型推理验收。

## `feat/fast-vben-platform` / `feat/fast-vben-on-synapse-ui` 分支迁移台账（2026-12-04 启动）

目标：在 `feat/fast-vben-platform` 分支整体迁入 `Fast-Vben-Admin`（MIT）后端模块化底座（`platform` + `items`，不含 `erp`），在 `platform.core` 保留并重构 `Workspace` 聚合根与双层 RLS（`Tenant + Workspace`），并将 Synapse React/TanStack Router 前端按 Fast-Vben-Admin 的 4 项模块化机制改造、全量打通后端接口并补齐界面。旧后端框架与 AgentScope 代码保留在 `main` 分支。

> `feat/fast-vben-on-synapse-ui` 分支补充进展（2026-12-06）：基于 `feat/fast-vben-platform` 恢复原版 Synapse 登录壳、布局外观、命令搜索与用户导航（`a3a472a`/`a4b2673`/`a463f92`），重构单框空间/租户切换器与三组侧边栏结构并将 `/workspaces` 入口收口至切换器菜单（`5800325`），并完成 W2.1 租户中心全量实施与实时冒烟验证（`aeca387`）。

状态口径：待开始 → UX 审查中 → 开发中 → 待独立验收 → 通过；验证失败转回修复；模拟外部服务/凭据不足项记为带局限通过或待实际验收。

| ID | 波次 / 功能点 | UX 审视 | 开发实现 | 独立验收 | 备注 / 产物 |
| --- | --- | --- | --- | --- | --- |
| W1.1 | 新分支 `feat/fast-vben-platform`、MIT 来源声明、租户/Workspace 双层契约与工程文档更新 | 不适用 | 已完成 | 通过 | `THIRD_PARTY_NOTICES.md`、`CONTEXT.md`、`docs/tenancy-contract.md`；已随 [W1 后端验收报告](verification/wave1-backend-workspace-rls-acceptance.md) 核验 |
| W1.UX | Wave 1 核心流程（认证/滑块与MFA/双切换器/动态菜单/个人中心/仪表盘）UX 与契约审视 | 已完成 | 不适用 | 不适用 | [Wave 1 UX 契约](ux/wave1-core-auth-shell-workspace.md)（识别 G1–G11 契约缺口） |
| W1.2 | 后端底座迁入 `apps/api`（Platform + `items`，去除 `erp` 与旧 AgentScope/SQLite）+ `editions/` + Compose | 不适用 | 已完成 | 通过 | 0 ERP/AgentScope/SQLite 残留；[W1 后端验收报告](verification/wave1-backend-workspace-rls-acceptance.md) |
| W1.3 | `Workspace` 聚合根、`WorkspaceMembership`、双层 RLS/UoW、`X-Workspace-ID`、`items` 空间级改造与 G1–G10 契约收口 | 已审（W1.UX） | 已完成 | 通过 | 独立冷启 PG 17 + Redis 8：`148 passed` + `10 passed`（`app_runtime` 双层 RLS）+ 5 项对抗探针；见 [W1 后端验收报告](verification/wave1-backend-workspace-rls-acceptance.md)（外部 SMTP/SMS/S3/OIDC 仍待真实凭据验收） |
| W1.4 | React 前端模块化底座（manifest/OpenAPI 分模块生成/去 AgentScope/动态菜单/双切换器）+ 登录/个人中心/仪表盘 | 已审（W1.UX） | 已完成（含 F1 修复） | 通过（F1 修复待复验） | 真实 PG 17 + Redis 8 + FastAPI + Vite + Chromium 8/8 E2E + 滑块弹窗渲染通过；见 [W1 前端验收报告](verification/wave1-frontend-e2e-acceptance.md)（人工滑块拖动、真实 SMTP/SMS/TOTP/OIDC/S3 及 F1 补丁待复验） |
| W2.1 | 租户管理全家桶（租户/生命周期/套餐/初始化模板/模块治理/用量） | 已完成 | 已完成（`aeca387`） | 待独立验收 | Wave 2；[W2.1 UX 契约](ux/w2-1-tenant-governance.md)；已落地 `/tenants/list`、`/tenants/plans`、`/tenants/templates`、`/tenants/modules` 与后端 G2/G3/G4/G6 及 OpenAPI，通过 `ruff` / `build` / `lint` / `vitest`（41/41）及实时 API 冒烟测试 |
| W2.2 | Workspace 管理与空间成员/所有权转移界面 | 已完成 | 已完成（含 `F-W22-1~6` 修复） | 复验修复待终验 | Wave 2；G1–G8 落地，`test_workspaces.py` 7/7 + `vitest` 31/31；`F-W22-6` 已于 `1abf761` 修复，侧边栏入口已于 `5800325` 收口至左上角切换器；见 [首验](verification/w2-2-workspace-management-acceptance.md)、[复验](verification/w2-2-workspace-management-reacceptance.md)、[二轮复验](verification/w2-2-workspace-management-final-reacceptance.md) |
| W2.3 | RBAC 与组织架构（用户/角色含菜单与数据权限/菜单/部门/岗位） | 已完成 | 已完成 | 待独立验收 | Wave 2；[W2.3 UX 契约](ux/w2-3-rbac-org.md)（G1–G8 契约与安全校验已补全，已落地 `/system/{users,roles,departments,posts,menus}`；`menus` 于 2026-12-07 由主线程补齐，`menus.test.ts` 6/6） |
| W3.1 | 系统基础配置（字典类型与字典项/系统参数/文件管理与存储渠道） | 已完成 | 已完成 | 待独立验收 | Wave 3；2026-12-07 落地 `/system/dictionaries`、`/infra/settings`、`/infra/files/{channels,config,list}`；系统参数按后端实际仅提供编辑（无创建/删除），系统内置项锁定类型/分组，敏感值脱敏 |
| W3.2 | 公告管理、站内信模板与个人消息中心、登录/操作审计日志 | 已完成 | 已完成 | 待独立验收 | Wave 3；2026-12-07 落地 `/system/message-center/{notices,messages,site-messages/*}` 与 `/logs/{login,operation}` |
| W3.3 | `items` 空间级样板模块前端页面（`/w/$workspaceId/items` CRUD + 导入导出） | 已完成 | 已完成 | 待独立验收 | Wave 3；2026-12-07 补齐新建/编辑/删除/CSV 导入/导出/模板下载；归档空间或缺少 `business:item:{create,update,delete}` 时禁用写操作 |
| W4.1 | 通信中心（邮箱账号/模板/日志 + 短信渠道/模板/日志） | 已完成 | 已完成 | 待独立验收 | Wave 4；2026-12-07 落地 `/system/message-center/{mail,sms}/{accounts|channels,templates,logs}`；SMTP 密码与 SMS API Secret 均掩码回显，支持测试发送与失败重发 |
| W4.2 | 开放平台与扩展认证（OAuth2 客户端与令牌/社交登录/企业 OIDC/二维码登录） | 已完成 | 部分完成（企业 OIDC + OAuth2 客户端/令牌已打通；社交登录/二维码登录待迁） | 企业 OIDC 已完成本地 Keycloak 端到端联调 | Wave 4；已在 `/auth/login` 与后端打通 Keycloak 26 真实 OIDC PKCE 握手与 `enterprise_ticket` 兑换；2026-12-07 落地 `/system/oauth2/{clients,tokens}` |
| W4.3 | 代码生成器前端界面打通 | 待开始 | 待开始 | 待开始 | Wave 4 |
| MG-1 | 模型网关 DDD 模块迁入（`RaykieLee/magpie-python-gateway`：独立部署 + 双模式代理 + PG 17 RLS + Redis 8 + 6 前端页） | 已达成一致（`/grill-me`） | 已完成 | 待独立验收 | 架构方案见 [gateway-migration-design.md](architecture/gateway-migration-design.md)；后端 `apps/api/app/modules/gateway/` 支持 `GATEWAY_MODE=proxy\|embedded` 与独立 `:8010` 启动，前端落地 `/gateway/{providers,groups,keys,usage,masking,alerts}` 并复用平台 `MailAccount` 告警，通过 `ruff` / `pytest` / `build` / `lint`（0 errors） / `vitest`（46/46）及 10 步实机联调 |

---

## 历史 `main` 分支记录（归档参考）

目标：完成 integration-plan.md 全部明确范围。租户与 Workspace 为所有业务迁移的前置条件。

用户要求：子智能体全部使用 gpt-6-luna / medium；每个任务只做一个功能或一个验证；每项验证由独立子智能体执行。主智能体负责协调、契约和进度记录。开发完成不等于验收通过。

状态：待开始 → 开发中 → 待独立验收 → 通过；验证失败转回修复。外部运行条件不足的功能记为待实际验收，不记为通过。

> 2026-10-12 当前 HEAD `bb4351b` 基线与 P0 复验：工作区干净；API 默认套件 `24 passed, 26 deselected, 38 warnings`、`compileall app`、`pnpm build` 均通过；ESLint `0 errors, 24 warnings`。使用现有 Docker Redis `127.0.0.1:16381` 由主线程重跑 F24b 真实 FastAPI/AgentScope/Vite/Chromium 流程，输出 `F24b chat messages frontend verification passed`，退出码 `0`。验证后只清理本轮生成的 1 个 F24b Redis event key，DB4/DB5 恢复为 `6/0`；真实模型推理、工具确认/调用、外部任务和 SSE 重连仍未验证，详见 [F24b 聊天消息验收](verification/F24b-chat-messages-frontend.md) 与 [基线复验报告](verification/baseline-2026-10-12.md)。

> 2026-10-12 F25a SSE 文本增量完成当前工作树独立复验：使用现有 Docker Redis `127.0.0.1:16381`、临时 SQLite（Alembic `0016_tenant_validity`）、真实 FastAPI/AgentScope/Vite/Chromium，`pnpm build` 与完整 F25a runner 均通过，输出 `F25a SSE text frontend verification passed`，退出码 `0`。验收覆盖文本增量、断线 replay、去重、会话/Workspace 切换隔离、历史消息保留、临时 503 重试、删除会话后的 404 清理和撤权后的 403 清理。runner 已补充 Windows `pnpm`/子进程兼容及按名称精确清理 F25a Agent/Session/event fixture；结束后 Redis DB7/DB8 均为 `0` keys。真实模型提供商推理、工具调用和人工确认仍未验证，详见 [F25a SSE 文本验收](verification/F25a-sse-text-frontend.md)。

> 2026-10-13 F25b1/F25b2/F26a/F26b/F27a 完成本轮独立验收与修复后复验：F25b1 中断、F25b2 工具事件、F26a 工具权限确认、F26b 外部结果人工介入、F27a 团队任务只读面板的真实 FastAPI/AgentScope/临时 Redis/Vite/Chromium runner 均退出码 `0`。F26b 首次发现历史 external-result textarea 受控状态缺陷，F27a 首次发现团队任务事件刷新缺口，均已修复并重新通过。所有报告仍明确排除真实模型 provider、真实工具/外部执行器、真实子智能体编排 worker 的覆盖；F25b1 parked 状态为前端投影，F26a HITL resume 使用受控响应与真实 fixture。另发现 AgentScope `WakeupDispatcher` 的后台 resume 可能丢失 `WorkspaceContext`，F26b UI 通过不等于后台恢复通过，已拆为 F26b-backend 未实现任务；对应安全传播设计已完成。F27b UX/API 设计已完成，但实现仍未开始。详见各项 [F25b1](verification/f25b1-interrupt.md)、[F25b2](verification/f25b2-tool-events.md)、[F26a](verification/f26a-tool-permission.md)、[F26b](verification/F26b-external-result-frontend.md)、[F27a](verification/F27a-team-panel.md) 报告。

> 2026-10-13 F26b-backend、F27b-1、F32 第一阶段完成最新修复与独立复验：F26b WakeupDispatcher 增加 consuming lease 的 attempt-safe CAS 恢复、任意 spawn 失败回滚和有界 512 条启动恢复索引，聚焦测试 `12 passed`；F27b 控制面增加创建/更新授权、创建者保护、tenant/workspace 复合外键和数据库级单 active run 约束，聚焦测试 `6 passed`，全新 Alembic `0001 -> 0018` 升级通过；F32 endpoint DNS 解析失败改为 fail-closed，同时保留开发环境 localhost 放行，聚焦测试 `4 passed`。这些修复仍不等于 C 级真实 AgentScope model/tool 执行、真实团队 worker 或真实 provider connection；F27b 仍为 `durable_control_only`。当前 API 全量、compile/build/lint 结果仍以各复验报告为准，真实模型 provider、真实工具执行和登录后的双角色浏览器场景仍未宣称通过。详见 [F26b-backend 复验](verification/F26b-wakeup-workspace-context-reacceptance-20261013.md)、[F27b 复验](verification/F27b-team-orchestration-reacceptance-20261013.md)、[F32 复验](verification/F32-model-provider-custom-model-reacceptance-20261013.md)。

> 2026-10-13 设置域交互收口：个人资料、账号密码、外观、显示和通知页面改为“当前设置摘要 + 编辑弹窗”，保留原有设置路由和提交语义；移动端摘要按钮改为纵向布局，设置侧栏移动端选择器改为直接受路由控制。当前已通过设置域 ESLint、前端构建和既有 5 个前端测试文件（47 项）；Display/Notifications 仍是模板演示提交，未接入持久化 API，未宣称真实设置保存验收。

## 架构演进首批任务（2026-11-06）

方向：按战略 DDD 和模块化单体逐步演进；此批先记录决策、建立依赖规则、梳理授权上下文 UX，再实施纯解析 seam。实现与独立验收分别委派。

| ID | 任务 | 状态 | Orca dispatch / 后续门槛 |
| --- | --- | --- | --- |
| ARCH-ADR-001 | 记录战略 DDD、模块化单体、选择性战术 DDD、AgentScope ACL 决策及参考资料适配结论 | 已完成 | [ADR 0003](adr/0003-strategic-ddd-modular-monolith.md)；独立 worker `ctx_45c75fc3b068` 完成，协调者补充核对文章与四个模板的适配边界 |
| ARCH-GUARD-001 | 增加模块依赖方向的自动架构守护 | 实现及新独立复验完成 | 初验 `4 passed` 发现包内 `tests` 路径漏检，已修复并加回归断言；新独立任务 `task_0105325e3749` / `ctx_22d19a96d6ff` 运行 `5 passed` 并成功结算；旧 follow-up `ctx_b9d3a1fc4749` 仍因 worker identity mismatch 未结算，不作为本次通过的依据；详见 [验收记录](verification/architecture-guard-acceptance-2026-11-06.md) |
| ARCH-UX-001 | 评审授权上下文错误状态、切换、缓存、移动端与可访问性 | 已完成 | [UX 契约](ux/architecture-authorization-context.md)；独立 UX worker `ctx_3d8998734af0` 完成，供实现与后续独立验收使用 |
| TENANCY-SEAM-001 | 将 Tenant/Workspace 上下文解析拆为框架无关 resolver 和 FastAPI adapter，保持现有 wire contract | 后端定向独立验收通过；前端 UX 与 adapter 全矩阵验收未完成 | 独立 verifier `ctx_378d05d02e65`；resolver + F06 定向测试 `9 passed, 2 warnings`；`RESOURCE_NOT_FOUND` 的 404 仅审查映射、未端到端覆盖；详见 [验收报告](verification/architecture-tenancy-seam-acceptance-2026-11-06.md) |
| ARCH-VERIFY-001 | 独立验收授权上下文 seam 与依赖方向规则 | tenancy seam 定向验收通过；架构守护新独立复验通过 | tenancy 报告 `9 passed`；guard 新独立任务 `task_0105325e3749` 报告 `5 passed`；旧 follow-up `ctx_b9d3a1fc4749` 仍未结算；详见两份 `docs/verification/architecture-*-acceptance-2026-11-06.md` 报告 |
| UX-SETTINGS-REALISM-001 | 审查个人设置域真实可用性并输出实施契约 | UX 设计与两轮实现完成；复验失败待修复 | 独立 UX worker `ctx_0f304b985a56`；方案见 [个人设置域真实可用性 UX 契约](ux/settings-realism.md)。首轮修复 Cookie 异常与 Profile 401 草稿；复验发现外观仍先提交主题再写字体，且两个 provider 的 `Error(message, { cause })` 与 ES2020 目标冲突，见 [设置复验报告](verification/settings-realism-reacceptance.md) |
| UX-WORKSPACE-RECOVERY-001 | 审查不可访问 Workspace 的原地恢复体验并输出实施契约 | 前端模拟复验通过；真实/生产验收待补 | 独立 UX worker `ctx_d8ced0dbdedb`；方案见 [Workspace 不可访问恢复 UX 契约](ux/inaccessible-workspace-recovery.md)。首轮独立验收发现的 unresolved-descriptor 缓存清理缺口已修复；复验 `task_574db72d379f` 通过隔离回归 `1/1` 与聚焦套件 `32/32`，仅限 simulated frontend reacceptance，见 [恢复复验报告](verification/workspace-inaccessible-recovery-reacceptance.md) |
| UX-QUICK-NAVIGATION-001 | 审查快速导航搜索的作用域、状态与可访问性 | UX 设计和实现完成；首轮验收失败，修复后聚焦复验通过 | 独立 UX worker `ctx_46df3b4a1a5a`；方案见 [命令搜索与全局导航 UX 契约](ux/command-search-context.md)。Tenant 上下文未确认时错误显示 Global 的缺陷已修复；mock UI 独立复验 `33/33` 通过，真实 API 授权、读屏、触屏与生产验收仍未覆盖，见 [快速导航复验报告](verification/quick-navigation-reacceptance.md) |
| UX-GLOBAL-NAVIGATION-001 | 审查全局导航四层信息架构与实施分期 | UX 设计和实施完成；定向复验通过，整体验收仍待真实证据 | 独立 UX worker `ctx_8c773f85b462`；方案见 [全局导航信息架构 UX 契约](ux/global-navigation-information-architecture.md)。首轮验收发现移动端、菜单残留、面包屑/焦点缺口；后续定向复验通过，但真实 API 授权、应用壳 Drawer、真机移动端和读屏仍未验证，见 [全局导航最终复验报告](verification/global-navigation-final-reacceptance.md) |
| UX-F17C-DELETE-001 | 审查 F17c 附件删除部分失败与重试体验 | 实现前 UX/契约审查完成；commit 不确定状态与删除后 404 提示策略待决 | UX worker `ctx_ab75cba94b7c` / Task `task_b182a78de766`；方案及未决事项见 [附件删除一致性 UX 契约](ux/attachment-deletion-consistency.md)。本轮不增加 `delete_outcome`，也不改变隐私 404 语义 |
| UX-F43-ROUTE-CLEANUP-001 | 审查演示与模板路由的清理策略 | UX 设计与二次修复完成；聚焦复验通过 | 独立 UX worker `ctx_8df70ca301bc`；方案见 [F43 路由清理 UX 契约](ux/F43-route-cleanup.md)。二次修复删除确认无引用文案并同步 document lang；第三次复验 `task_bac6c4f97beb` 通过聚焦范围，报告记录生产深链、真实授权、完整读屏、route regeneration/build 与来源部署证据仍未覆盖 |
| UX-WORKSPACE-HOME-001 | 审查稳定工作台与 Workspace 概览 UX/API 契约 | UX 设计完成；第一阶段实现完成；自动化 UI 补测完成，真实验收待补 | 独立 UX worker `ctx_ee20f7f090c7`；方案见 [Workspace 工作台与空间概览 UX 契约](ux/workspace-home-overview.md)。核心决策为登录后 `/` 保持稳定工作台，不自动进入最近/首个/唯一 Workspace；概览聚合 API 与指标清单均未存在，实施不得使用模板值或前端拼凑指标 |
| IMPL-F43-ROUTE-CLEANUP-001 | 实施演示与模板路由清理 | 二次修复完成；第三次聚焦复验通过 | 实现 worker `ctx_5e1b8acea403` 完成路由清理；首轮修复 `task_a1f9fa471d9d` 增加 Clerk 父路由 404 与测试、移除 Clerk/Faker 依赖及 37 条死文案。二次修复 `task_4371bdcd75be` 仅删除确认无引用的 Apps/Chats/Connected/Connect/Coming Soon 词条，并同步存储 locale 与 `document.documentElement.lang`；Help Center 与 Tasks 因现存引用保留 |
| VERIFY-F43-ROUTE-CLEANUP-001 | 独立验收 F43 路由清理 | 通过（聚焦范围） | verifier `task_bac6c4f97beb` / `ctx_8bc2a3c82e20` 完成 [F43 复验报告](verification/F43-route-cleanup-second-reacceptance.md)：死键引用扫描、locale/lang、嵌套 Clerk 404、别名、已移除路径与 3 文件/18 测试通过。生产 HTTP/认证授权、完整读屏、route regeneration/build 与来源部署仍待验证 |
| IMPL-WORKSPACE-HOME-001 | 实施稳定根工作台第一阶段 | 部分目录修复完成；自动化 UI 补测通过，真实验收仍受限 | 独立实现 worker `ctx_579c7e7adf77`；首验 `ctx_e3820c17d8bc` 发现 Tenant 目录失败但 Workspace 目录成功时丢失成功 Workspace，修复 `ctx_5921a14e74de` 已完成。独立补测覆盖 Workspace-only 失败、archived-only、运行时英文、320/390px、Tab/Enter 并通过 `10/10`；真实 API/受保护路由、生产权限、读屏与人工移动验收仍未完成。详见 [首验](verification/F44-workspace-home-acceptance.md)、[复验](verification/F44-workspace-home-reacceptance.md) 和 [补充复验](verification/F44-workspace-home-reacceptance-supplement.md) |
| FIX-F44-PARTIAL-DIRECTORY-001 | 保留成功 Workspace 目录并呈现部分失败 | 修复完成；自动化 UI 回归通过，整体验收待真实证据 | 独立修复 worker `ctx_5921a14e74de` 报告定向测试 `6/6` 与 build 通过；独立复验 `task_d39d2ac30401` 的 mock UI 与临时数据库 API 部分通过；补充 verifier `task_c767e5244a3e` 新增的场景/UI 断言 `10/10` 通过。真实 API/认证进入、服务端权限、读屏和生产验收仍未覆盖；见 [F44 首验](verification/F44-workspace-home-acceptance.md)、[复验](verification/F44-workspace-home-reacceptance.md)、[补充复验](verification/F44-workspace-home-reacceptance-supplement.md) |
| REVERIFY-F44-WORKSPACE-HOME-001 | 复验 F44 部分目录失败修复与未完成场景 | 自动化补充验收完成；整体环境受限，未通过为整体验收 | 首轮复验 `task_d39d2ac30401` / verifier `ctx_0bf5d0f02ed5` 的聚焦 UI `6/6` 与两项临时数据库 API 各 `1 passed`；补测 `task_c767e5244a3e` / verifier `ctx_261caf2096e4` 新增 4 类状态、英文运行时、320/390px 及键盘 Tab/Enter 检查，Chromium headless `10/10`、Prettier 检查通过。报告 [F44 补充复验](verification/F44-workspace-home-reacceptance-supplement.md) 明确真实 API/认证路由、屏幕阅读器、人工移动及生产验收仍待完成 |
| IMPL-SETTINGS-REALISM-001 | 实施个人设置真实性第一阶段 | 第一阶段完成；独立验收发现两项缺口，修复中 | 实现 worker `ctx_ebf0f40f7fec` 已完成；聚焦测试 `9/9`。Profile 使用 `PATCH /account/profile`，Account 使用 `POST /account/password`；Display/Notifications 标注 API/投递尚不可用；Appearance 仅写当前浏览器 Cookie。独立验收发现 Appearance Cookie 异常状态和 Profile 401 草稿重置问题，见 [设置域验收](verification/settings-realism-acceptance.md)；修复另列。集成 build 在 sidebar/Workspace TypeScript 错误处失败，非设置文件范围 |
| VERIFY-SETTINGS-REALISM-001 | 独立验收个人设置真实性第一阶段 | 首轮部分通过；两项失败待修复复验 | Orca Task `task_627db1f691dd` / verifier `ctx_32345cfb9a6b` 已完成，仅写 [设置域独立验收](verification/settings-realism-acceptance.md)；确认只读 Display/Notifications 与 API 归属文案，发现 Cookie 异常和 401 草稿保留缺口，真实持久化、密码成功流与可访问性仍待验收 |
| FIX-SETTINGS-REALISM-001 | 修复外观 Cookie 失败与资料 401 草稿丢失 | 首轮修复完成；复验失败 | Orca Task `task_a902a36b113d` / worker `ctx_9f3bd51e4ccb` 完成。Cookie 拒绝/异常保留草稿、回滚已验证写入或披露未确认部分状态并抑制成功回调；401 后仅原账号内存保留草稿、无有效用户禁存、保存/放弃/换号清除、刷新不保留。聚焦浏览器套件 `15/15`，但复验发现提交非原子 |
| REVERIFY-SETTINGS-REALISM-001 | 独立复验设置失败恢复修复 | 复验失败；待二次修复 | Orca Task `task_269a51fbdcc1` / verifier `ctx_2f4a4d6377f4`，仅写 [设置复验报告](verification/settings-realism-reacceptance.md)。聚焦测试仍 `15/15`，但主题 provider 在第二枚 Cookie 确认前应用，`pnpm build` 失败于两个 provider 的 ES2020 TS2554；Profile 401 mock 行为通过 |
| FIX-SETTINGS-REALISM-002 | 修复外观原子提交与 provider TS | 修复完成；复验中 | Orca Task `task_4d00cf325b48` / worker `ctx_2f168ba015c7` 完成：两枚 Cookie 均读回确认后才同时应用 provider state，失败保留草稿并执行已验证回滚；provider 错误保留 cause 元数据且兼容 ES2020。聚焦 Chromium `16/16` 通过，`pnpm --dir apps/web build` 通过，`git diff --check` 通过 |
| REVERIFY-SETTINGS-REALISM-002 | 独立复验设置原子提交修复 | 部分通过；缺一项读回异常回归 | verifier `task_c44eedd879c9` / `ctx_697f34ec6784` 完成 [设置复验报告](verification/settings-realism-second-reacceptance.md)：Chromium `16/16`，provider TS2554 已消失；完整 build 被 `app-header.tsx` 两个并行导航 TS 错误阻断，且 paired-cookie-readback 最终异常没有独立测试。真实 API/401、Cookie 阻断、响应式/辅助技术验收仍待补 |
| FIX-SETTINGS-REALISM-003 | 补充最终 paired-cookie readback 异常回归 | 等待全局复验后启动 | Orca Task `task_81fe88eb84f5` 依赖 `task_b3579dc1f1ab` 以串行化浏览器测试；只允许修改 `settings-realism.test.tsx`，验证 draft 保留、partial/unconfirmed 提示、无成功回调与 `aria-busy=false` |
| REVERIFY-SETTINGS-REALISM-003 | 独立复验最终 readback 异常路径 | 等待测试补充 | Orca Task `task_f0fff4e05701` 依赖 `task_81fe88eb84f5`；只写 `docs/verification/settings-realism-final-reacceptance.md` 并独立运行设置聚焦套件 |
| IMPL-WORKSPACE-RECOVERY-001 | 实施 Workspace 不可访问原地恢复体验 | 首轮实现完成；验收失败待修复 | 独立实现 worker `ctx_06f40ce9b9e0` 完成。稳定 code 覆盖成员不可访问、一般拒绝、资源不可用、范围停用、上下文冲突；未知/网络/5xx 为通用恢复态；401 沿认证边界且 returnTo 安全。模拟响应聚焦测试 `31/31`、Vite build 与 `git diff --check` 通过；但验收发现 unresolved descriptor 分支跳过当前敏感缓存清理，需补充回归 |
| VERIFY-WORKSPACE-RECOVERY-001 | 独立验收 Workspace 不可访问恢复体验 | 首轮验收失败；待修复复验 | Orca Task `task_a534af748292` / verifier `ctx_411516466628`；仅新增 [恢复验收报告](verification/workspace-inaccessible-recovery-acceptance.md)。原路由、code 分类、显式恢复、401 与匹配最近项处理通过；缓存隔离缺口失败。真实后端撤权、移动端、键盘与读屏仍为环境限制 |
| FIX-WORKSPACE-RECOVERY-001 | 修复 Workspace 恢复缓存隔离缺口 | 修复完成；复验中 | Orca Task `task_5f5765c3a8c6` / worker `ctx_c6fc1219f9a5` 完成：新增 tenant-scoped fallback，仅在缓存 Workspace detail 无歧义匹配当前 actor 与 route ID 时补足清理目标；回归覆盖目录/最近项不可用及其他 actor/tenant/Workspace/recent 隔离，聚焦测试 `32/32`，修复前失败、修复后通过 |
| REVERIFY-WORKSPACE-RECOVERY-001 | 独立复验 Workspace 恢复修复 | 通过（仅限模拟前端证据） | Orca Task `task_574db72d379f` / verifier `ctx_14cd0cb1e4ca` 完成 [恢复复验报告](verification/workspace-inaccessible-recovery-reacceptance.md)：目标缓存清理、其他 actor/tenant/Workspace 隔离、不匹配最近项保留与原路由保持均通过；真实后端授权/撤权、移动端、键盘、读屏与生产验收仍待独立执行 |
| IMPL-GLOBAL-NAVIGATION-001 | 实施全局导航四层信息架构 | 首轮实现完成；验收失败待修复 | 独立实现 worker `ctx_1f7bffe87eda`；导出 `selectAuthorizedNavigationCandidates(response, scope)` 与强类型已验证作用域；模拟角色定向测试通过。验收确认作用域静态模型与普通/平台角色基本正确，但移动端切换、失败残留、面包屑、双语文案、焦点与真实权限证据未通过，待针对性修复 |
| VERIFY-GLOBAL-NAVIGATION-001 | 独立验收全局导航实现 | 首轮验收失败；待修复复验 | Orca Task `task_ad67822bb6f8` / verifier `ctx_4354e1a289ae`，`gpt-6-luna/high`，已新增 [全局导航验收报告](verification/global-navigation-acceptance.md)。聚焦模拟测试 6/6 通过；完整 build 被并行 `font-provider.tsx`/`theme-provider.tsx` TS2554 阻塞。验收结论失败，不能以静态 selector 或模拟测试替代真实权限证据 |
| FIX-GLOBAL-NAVIGATION-001 | 修复全局导航验收阻断项 | 功能和类型修复完成；定向复验通过，整体验收仍待补证 | 原修复 worker `ctx_6cd29da9d0c3` 完成移动端 Dialog、焦点交接、失败清理、面包屑及本地化；后续 Task `task_dde67eb660e8` / worker `ctx_60da1ad7b827` 修复 ES2020 与 Dialog 事件类型，定向测试 `11/11`、`tsc -b` 通过。无真实授权、应用壳 Drawer、真机或读屏验收 |
| REVERIFY-GLOBAL-NAVIGATION-001 | 独立复验全局导航修复 | 定向复验通过；整体验收未建立 | 新复验 Task `task_7c9daaaf7997` / verifier `ctx_301d0b459992`：3 个浏览器测试文件 `19/19`、`tsc -b` 无诊断；见 [最终复验报告](verification/global-navigation-final-reacceptance.md)。真实 API 授权、真实 Drawer 集成、真机移动端、读屏与生产打包未覆盖 |
| IMPL-QUICK-NAVIGATION-001 | 按当前 scope 提供已授权的快速导航 | 首轮实现完成；验收失败待修复 | Orca Task `task_3b521168352c` 完成。实现复用 `selectAuthorizedNavigationCandidates`，仅搜索已授权导航与当前 actor 服务端确认的 Workspace 目录，最近项先经目录校验再排序，切换走 `useWorkspaceSwitch(directory)`。独立验收确认核心 selector 与目录隔离通过，但 Tenant pending/error 被 fallback 成 Global |
| VERIFY-QUICK-NAVIGATION-001 | 独立验收已授权的快速导航 | 首轮验收失败；修复后聚焦复验通过（mock） | 首轮 verifier `ctx_af08a431dc18` 发现 Tenant pending 被标为 Global；修复后 Task `task_00fcf32105f4` / verifier `ctx_a2b3243718f9` 独立复验 `33/33` 通过，见 [快速导航复验报告](verification/quick-navigation-reacceptance.md)。真实 API 授权、读屏、触屏与生产验收未覆盖 |
| FIX-QUICK-NAVIGATION-001 | 修复快速导航 Tenant scope 标签 | 修复完成；聚焦 UI 回归通过 | Task `task_8e3347b8057d` / worker `ctx_8adeb8d50ba9`：Tenant pending/error 不再显示 Global 或旧上下文，修复测试 mock 并增加三类回归；独立复验 `33/33` 通过。真实授权仍由服务端保证且未在本次 mock 验证 |
| FIX-F17C-DELETE-CONSISTENCY-001 | 修复 alternate 存储失败时误删权威附件对象 | 修复完成；定向独立复验通过（模拟存储） | UX Task `task_b182a78de766` / worker `ctx_ab75cba94b7c` 先完成契约；实现 Task `task_6caddb96e006` / worker `ctx_b0f31e9e0f82` 调整 alternate-first 删除顺序并加模拟 S3 故障重试回归；独立复验 `7 passed, 5 warnings`，另本地 F17a 并发 API 测试连续 `3/3` 通过。真实 RustFS、HTTP 503 故障注入及 DB commit 故障未验证 |
| REVERIFY-F17C-DELETE-CONSISTENCY-001 | 独立复验 F17c 删除一致性修复 | 定向复验通过；生产/提交故障验收仍待完成 | Task `task_0677408e1cda` / verifier `ctx_5461c534b074`，报告见 [F17c 删除一致性复验](verification/F17c-attachment-delete-consistency-reacceptance.md)。内存 S3 模拟覆盖 alternate 故障保留权威对象、元数据和重试；真实 RustFS CRUD、生产数据、HTTP 503 wire 路径、真实 DB commit 失败、UI/读屏/窄屏未验证 |

### 最新复验补充（2026-11-18）

- 全局导航类型修复的独立定向复验通过：浏览器测试 `19/19`、`tsc -b` 无诊断，见 [最终复验报告](verification/global-navigation-final-reacceptance.md)。整体验收仍未建立；真实 API 权限、应用壳 Drawer、真机移动端和读屏待验。
- 快速导航 Tenant scope 修复的独立 mock UI 复验通过 `33/33`，见 [快速导航复验报告](verification/quick-navigation-reacceptance.md)。真实 API 授权、迟到响应、读屏、触屏/真机和生产验收仍未覆盖。
- F17c 删除一致性修复按 alternate-first 顺序清理并保留元数据重试；独立定向复验 `7 passed, 5 warnings`。实现首轮运行曾出现一次 F17a 并发删除 500，随后实现复跑、独立复验和本地三次重复均通过；这不证明 commit 阶段故障已覆盖。真实 RustFS/HTTP 503 故障路径、DB commit 不确定性、删除对话框 UX/辅助功能与生产迁移仍待验证，见 [UX 契约](ux/attachment-deletion-consistency.md) 和 [复验报告](verification/F17c-attachment-delete-consistency-reacceptance.md)。
- 设置原子提交二次复验为部分通过，缺 paired-cookie readback 最终异常的独立回归；补测任务 `task_81fe88eb84f5` 的全局导航依赖已完成，可继续执行，之后由 `task_f0fff4e05701` 独立复验。
- Workspace 恢复缓存隔离复验通过（模拟前端证据）；真实后端撤权、生产、移动端与读屏仍待验收。

### 架构演进下一步委派（2026-11-06）

先收口授权上下文的前端状态与后端错误矩阵，再根据只读代码盘点选择一个有证据的上下文作为渐进迁移试点；不预先重排全仓目录。UX 设计、实现与独立验收由不同任务承担，测试/验收任务不得修复产品实现。

| ID | 单一任务 | 状态 | Orca dispatch / 范围 |
| --- | --- | --- | --- |
| ARCH-MAP-001 | 盘点当前 API、服务、模型、schema、前端路由/feature 与候选上下文 | 完成：只读盘点 | `ctx_bd55c9baf7b8`；地图与风险证据见 [当前架构地图](architecture/current-architecture-map-2026-11-06.md)；上下文映射为待确认假设，须由产品负责人确认职责、数据归属与迁移试点 |
| ARCH-UX-001-FOLLOWUP | 对照当前实现复核授权上下文 UX 契约 | 修订已重派，待回执 | 首次 follow-up `ctx_6ed66ab347d9` 发现 malformed path Workspace ID 应归 `404 RESOURCE_NOT_FOUND` 而非 `400 CONTEXT_MISMATCH`；后续 `task_ff797bfa4476` / `ctx_322f4ecfa215` 只修订 `docs/ux/architecture-authorization-context.md` 的映射表，不改产品代码或验收 |
| ARCH-GUARD-001-REACCEPT | 对精确 `tests` 路径段回归断言及依赖守护作独立复验 | 完成：`5 passed` | `task_0105325e3749` / `ctx_22d19a96d6ff`；只读；旧 follow-up `ctx_b9d3a1fc4749` 仍未结算，但不影响本次新独立验收证据 |
| TENANCY-SEAM-001-MATRIX | 补足 adapter 状态码/错误码矩阵的独立验收证据 | 首次复验失败，无结论；待重派 | `ctx_21ea990e900f` 报告 focused pytest 120 秒无输出后中止，未改文件、未产生验收结果；后续仍需覆盖端到端 `RESOURCE_NOT_FOUND` 404，且不得改产品实现 |
| TENANCY-UX-IMPLEMENT-001 | 按已完成 UX 契约实现 Workspace 授权上下文前端状态与切换隔离 | 实现 worker 中断，无完成回执 | `ctx_f3cd826a904b` 因 Codex provider exited 中断；当前仅发现未接入的本地 WIP 文件，未作为完成实现提交；独立前端验收尚未派发 |

以下为历史派发记录：当时的新任务均请求 Orca 使用 `gpt-6-luna` / `high`；当前新任务遵循 `AGENTS.md` 的 `gpt-6-luna` / `medium` 要求。Codex transcript 曾报告该模型的本地 metadata 未找到并使用 fallback metadata；因此记录为“请求/Orca effective 配置为 Luna/high”，不把它夸大为可独立证明的实际推理后端身份。ARCH-MAP-001 已完成；首个 context-first 存量迁移任务仍待产品负责人确认上下文责任、数据归属与试点，再依次扩展边界测试、完成试点 UX/API 契约并单切片迁移，避免无依据地搬动目录或扩大范围。

## 功能任务

> 2026-10-12 F17 附件域已完成渐进式 service 化与前端 API 收口：新增 `AttachmentService`、附件 schema 和 `src/api/attachments.ts`，保持现有 wire contract、权限矩阵、个人附件 404 隐私语义和文件补偿行为；F17a 定向 API、默认 API、compileall、build、ESLint 及 F17b 真实 Redis/Vite/Chromium 均通过。验收中修复了中文 locale 反向翻译和 Windows Vite 子进程清理；证据见 [F17 附件 Service 化方案](verification/F17-attachment-service-refactor.md)、[F17a 附件验收](verification/F17a-attachments-api.md) 和 [F17b 附件前端验收](verification/F17b-attachments-frontend.md)。

> 2026-10-12 F24b 当前主干复验：在已推送 `bfb7bf9` 上使用现有 Docker Redis `127.0.0.1:16381` 重跑真实 FastAPI/Vite/Playwright，构建和脚本均通过；错配 `agent_id` 返回 `404` 且无消息正文泄露，撤权后返回 `403`。真实模型推理、工具确认/调用、外部任务和 SSE 重连仍未验证，详见 [F24b 聊天消息验收](verification/F24b-chat-messages-frontend.md)。

> 2026-10-12 基线修复：实际当前树 `896b66a` 首次默认 API 复跑暴露 F17a Windows 瞬态 unlink 竞态（`22 passed, 1 failed, 25 deselected`）。已在附件删除路径加入有限重试，并增加确定性 FastAPI 回归；F17a 定向、F16a→F17a 连续 8 轮、默认 API、compileall、build 和 ESLint 均通过。该修复的 Redis、浏览器、多副本共享存储仍待独立验收，证据见 [F17a 附件验收](verification/F17a-attachments-api.md) 和 [基线复验报告](verification/baseline-2026-10-12.md)。

> 2026-10-12 当前版本补充：租户列表筛选、owner 选择、表格交互、邀请过期事务结果与前端国际化已实现；本轮增量已完成独立真实 API/Chromium 验收。近期差距和优先级见 [租户优化原则与差距清单](tenant-optimization-principles-and-gap-review.md)。F05/F05a/F09 历史“通过”仅适用于原报告所验版本；本轮 F09 增量现为**独立验收通过**，加载态仍未做人为延迟下的独立时序断言。F24b 的 agent/session 绑定修复已完成本机真实 API/Playwright 复验，F24b 独立验收已在 `b069adf` 记录；F25a 当前工作树已完成完整构建与真实 API/Redis/Playwright 独立验收，真实模型推理仍待后续验证。

> 2026-10-12 租户优化独立验收：筛选/计数、UTC 边界、权限隔离、owner API 落库、邀请过期 `410` 与持久化 5 项真实 API 检查通过；独立 Chromium 复验确认中英文标题/说明/状态/角色/日期/分页、错误重试、超范围页码、筛选空态、成员空态、列显隐、可访问名称和 390px 窄屏均通过。平台管理员零租户空态仍为拦截模拟，加载态未做人为延迟下的独立时序断言；详见[租户优化验收记录](verification/tenant-optimization-acceptance-2026-10-12.md)。

> 2026-10-12 F09 租户列表修复后，主代理诊断与随后独立子智能体验收均使用隔离临时数据和真实 FastAPI/Vite/Chromium；独立验收结果已覆盖真实 API 和核心浏览器路径，平台管理员零租户空态仍明确标为模拟。Redis 标记套件最新复跑使用临时 Redis 7.4.11，结果 `8 passed, 5 failed`；失败测试存在迁移版本、当前 API 契约和本机 `.env` 隔离等差异，详见[Redis suite 复跑记录](verification/redis-suite-2026-10-12.md)。

> 2026-10-12 F12a 租户角色后端完成渐进式 service 化：新增角色 schema/service，router 只保留依赖、参数、响应模型和状态码；独立验收确认现有 wire contract、跨租户隔离、权限版本、搜索转义和请求级 rollback 均通过。F12c 成员角色分配功能回归通过，但其 router 仍保留旧的显式事务实现，后续单独迁移，不在本次提交内混改。

> 2026-10-12 F12c 租户成员自定义角色分配完成渐进式 service 化：新增 schema/service，保留原有赋权、替换、撤销、幂等、并发和 `membership_version` 行为；F12c 与 F12a 联合回归、compileall 及 router/service 边界扫描通过。前端 wire contract 未变，因此本项无新增 UX 范围；证据见 [F12c service 化验收](verification/F12c-tenant-member-role-service-refactor.md)。

> 2026-10-12 F13a 租户菜单管理与 F13d1 可见菜单树完成渐进式 service 化：新增菜单 schema/service，router 只保留 HTTP 关注点；F13a/F13d1 定向回归、默认 API 套件、compileall、build、ESLint 和 router/service 边界扫描通过。F13c 角色-菜单授权未混入本次改动；证据见 [F13a service 化验收](verification/F13a-tenant-menu-service-refactor.md)。

> 2026-10-12 F13c 租户角色-菜单授权完成渐进式 service 化：新增 schema/service，保留原有权限、租户隔离、历史失效关联读取、幂等版本递增、并发替换和复合外键行为；定向回归、默认 API 套件、compileall、build、ESLint 及 router/service 边界扫描通过。使用独立 Docker Redis `redis:7-alpine`（本机 `16381`）复跑 F24b 真实 API/Vite/Chromium 流程，结果通过；F13c 本身不依赖 Redis。证据见 [F13c service 化验收](verification/F13c-tenant-role-menu-service-refactor.md)。

> 2026-10-12 F14a 租户部门完成渐进式 service 化：新增部门 schema/service，保留原有租户隔离、部门树递归、祖先刷新、父节点状态、循环检测、重排和软删除行为；F14a 定向 API、F14b 真实 API/Vite/Chromium、默认 API 套件、compileall、build、ESLint 和 router/service 边界扫描通过。F14b Windows runner 的 pnpm/路径/子进程/SQLite 清理修复已单独提交 `21a38a1`；证据见 [F14a service 化验收](verification/F14a-tenant-department-service-refactor.md)。

> 2026-10-12 F15a 租户字典完成渐进式 service 化：新增字典 schema/service，保留原有类型/条目 CRUD、分页筛选、排序、唯一冲突、类型级联删除保护、复合外键、权限和跨租户隔离；F15a 定向 API、F15b 真实 API/Vite/Chromium、compileall、Redis 连通性和 router/service 边界扫描通过。F15b Windows runner 的 pnpm/子进程/日志句柄/SQLite engine 清理问题已一并修复；证据见 [F15a 字典 service 化验收](verification/F15a-tenant-dictionary-service-refactor.md)。

> 2026-10-12 F16a/F16b 租户参数配置完成渐进式 service 化与类型化前端 API 收口：新增参数配置 schema/service 和 `src/api/tenant-configs.ts`，router 不再承载业务规则、HTTP 异常或显式事务；原有租户隔离、owner/admin 权限、public 投影、敏感值脱敏、详情 no-store、同租户唯一键冲突和字符串 ID 契约保持不变。F16a 定向 API `1 passed`，默认 API 套件 `23 passed, 25 deselected`，compileall、build、ESLint 和边界扫描通过；使用当前 Docker Redis `127.0.0.1:16381` 的真实 FastAPI/Vite/Playwright F16b 通过。UX 审查指出的 URL 状态、错误重试、并发版本、dialog 焦点、窄屏操作和完整双语列为后续独立功能点；证据见 [F16a service 化方案](verification/F16a-tenant-config-service-refactor.md)。

> 2026-10-12 F19c 系统任务手工触发完成 service/API 与前端 API 收口，并通过独立验收：新增 `ManualScheduledTaskService`、运行记录 response schema 和 `src/api/scheduled-tasks.ts`；保持 `POST /tenants/{tenant_id}/scheduled-tasks/{task_id}/runs`、`201`、`TASK_UNAVAILABLE`、`TASK_ALREADY_RUNNING`、安全错误码及租户隔离契约。F19c API `1 passed`，默认 API 套件 `24 passed, 26 deselected`，真实 Vite/Playwright `1 passed`，build、compileall 和 ESLint 通过；浏览器覆盖双击单请求、响应丢失、权限、lease、失败脱敏、租户切换、撤权、窄屏键盘和中英文。证据见 [F19c service/API 收口方案](verification/F19c-manual-task-trigger-service-refactor.md)。相邻 F19a 迁移 fixture 已在独立提交 `7e9da42` 修正，当前 Docker Redis 定向测试 `1 passed`。

> 2026-10-12 新增 UX 门槛：每个后续功能点先由独立 UX 子智能体审查主流程、失败/权限/窄屏/可访问性，再由实现子智能体开发，最后另行独立验收。租户批量启停方案已记入上述差距清单并完成 F09b 独立验收；正式导航仍需后续范围清理。F19c2 方案见 [手工触发 UX 与契约检查](ux/F19c2-manual-task-trigger.md)，其代码已写且当前 TypeScript 编译通过，仍待独立验收；设计与编译结论不能替代功能验收。

> 2026-10-12 F11/F11a 增量复核：UX 与 API/服务子智能体审查完成，差距与待决策见 [全局用户管理复核](ux/F11a-global-users-review.md)。`%`/`_` 搜索匹配、用户页确认、结构化字段错误和双语反馈的代码已写，TypeScript 编译通过，待独立验收。软删身份复用、最后平台管理员保护和筛选范围仍待产品决定；历史验收不能覆盖本次增量。

> 2026-10-12 F12 增量复核：角色 UX 审查见 [租户角色与成员分配复核](ux/F12-tenant-roles-review.md)。列表 URL 状态、无匹配空态、停用/软删与历史菜单授权确认、内置成员保护原因、权限版本缓存键和搜索通配符修复已写，TypeScript/Python 静态检查通过；独立静态复核已完成，真实浏览器/API 验收仍待做，英文模式 API 错误与读屏行操作仍待核。历史 F12 验收不覆盖本次增量。

> 2026-10-12 基线验证（起点 `38bbf24`）：API 默认套件 `23 passed, 25 deselected, 37 warnings`、`compileall app`、前端 `pnpm build` 通过。首次全量 ESLint 发现 29 个 error；修复后 `pnpm exec eslint .` 退出码为 0（仍有 24 个 warning）。验证过程中发现并单独提交/推送 F17a Windows 并发 unlink 修复（`4d926bf`）；新竞态修复仍待独立复验。

> 2026-10-12 当前树基线复验（基于 `4d926bf`，包含当时工作树中未提交的前端 lint 整改）：API 默认套件 `23 passed, 25 deselected, 37 warnings`、`compileall app`、`pnpm build` 均通过；`pnpm exec eslint .` 退出码为 0，仍有 24 个 warning。详见[基线复验报告](verification/baseline-2026-10-12.md)。该记录不代表 P0 浏览器/API 独立验收已完成。

> 2026-10-12 当前 HEAD 基线复跑：`git fetch origin` 后本地 `main` 与 `origin/main` 均为 `7da1eca`，运行前工作区干净。API 默认套件 `23 passed, 25 deselected, 37 warnings`、`compileall app`、`pnpm build` 通过；`pnpm exec eslint .` 退出码为 0（0 errors、24 warnings）。本次验证没有进行浏览器或独立功能验收，P0 项仍待处理；详见[基线复验报告](verification/baseline-2026-10-12.md)。

> 2026-10-12 `b069adf` 文档更新后基线复跑：工作区干净；API 默认套件 `23 passed, 25 deselected, 37 warnings`、`compileall app`、`pnpm build` 均通过；`pnpm exec eslint .` 退出码为 0（0 errors、24 warnings）。F24b 已完成独立真实 API/Redis/Playwright 验收；近期租户优化仍待独立验收。

> 2026-10-12 当前工作树基线复跑：实际 `HEAD` 与 `origin/main` 为 `704a477`，不是接续提示所列的 `38bbf24`；工作区已有租户列表 UX/i18n 未提交改动，未清理。API 默认套件 `23 passed, 25 deselected, 37 warnings`、`compileall app`、`pnpm build` 通过；ESLint `0 errors, 24 warnings`。这是当前脏工作树的验证，不代表干净提交基线；详见[基线复验报告](verification/baseline-2026-10-12.md)。F24b 当前工作树复跑通过；F09 增量仍待独立验收。

| ID | 单一任务 | 状态 | 开发/设计智能体 | 独立验证与证据 |
| --- | --- | --- | --- | --- |
| F01 | shadcn-admin 前端基础与品牌 | 基础通过 | web_foundation | verification/F01-web-foundation.md：构建、品牌、桌面/移动浏览器渲染通过；仍含待替换模板业务 |
| F02 | FastAPI、配置和数据库基础 | 基础通过 | api_foundation | verification/F02-api-foundation.md；暂无业务migration，后续补入 |
| F03 | 租户与空间数据/API契约 | 通过 | tenancy_design | verification/F03-tenancy-contract.md；实现需落实事务与空间owner关联 |
| F04 | 全局账号与登录后端 | 通过 | auth_backend | verification/F04-auth-backend.md；认证与CLI/Alembic初始化独立复验通过 |
| F05 | 租户及租户成员后端 | 通过（邀请另列） | tenant_backend | verification/F05-tenant-backend.md；新增platform/tenants独立复验通过；邀请另列F05a |
| F05a | 租户邀请链接与接受流程后端 | 通过 | auth_backend；agent_embedding_design修复 | verification/F05a-tenant-invites.md：2 passed；一次性接受与归属独立复验通过 |
| F05c | 租户邀请链接前端与接受页 | 通过 | agent_embedding_design | verification/F05c-tenant-invite-frontend.md：build、真实API、Playwright邀请流程通过 |
| F05d | 受邀请新用户注册后端 | 通过 | agent_embedding_design | verification/F05d-tenant-invite-registration.md：1 passed；待前端接入另列F05e |
| F05e | 邀请注册前端接入 | 通过 | agent_embedding_design | verification/F05c-tenant-invite-frontend.md：新邮箱注册、加入租户、token清除与重放拒绝通过 |
| F05b | 普通租户列表跨页筛选 | 通过 | tenant_backend | verification/F09-tenant-frontend.md；跨页/状态/越权过滤与UI独立复验通过 |
| F06 | Workspace 及空间成员后端 | 通过 | workspace_backend | verification/F06-workspace-backend.md；临时库真实API的空间权限、切换上下文、成员和撤权独立验证通过 |
| F06b | 归档 Workspace 管理列表 | 通过 | tenant_backend | verification/F06b-archived-workspace.md；归档发现、范围、撤权与计数独立验证通过 |
| F07 | 作用域权限与资源隔离基础 | 通过 | verify_tenant_backend | verification/F07-resource-scopes.md：1 passed；多租户/空间/私有scope、撤权、归档及权限边界独立复验 |
| F08 | 真实登录与个人中心前端 | 通过 | web_auth | verification/F08-web-auth.md；默认代理连接真实API，构建和13项浏览器流程通过 |
| F09 | 租户管理前端 | 通过（本轮增量独立验收通过） | tenant_frontend | verification/F09-tenant-frontend.md 与 verification/tenant-optimization-acceptance-2026-10-12.md；真实 API/Chromium 覆盖筛选计数、UTC 边界、权限、owner、邀请 410、双语交互和窄屏 |
| F09b | 租户列表批量启用/停用 | 独立验收通过 | tenant_batch_ux；tenant_batch_impl | verification/F09b-tenant-batch-actions.md：真实 API/Chromium 验证权限、逐项 PATCH、确认、进度锁定、部分失败/重试、英文、390px 与跨页清空选择；部分失败 UI 使用明确标注的 403 拦截模拟，真实 404 已验证 |
| F10 | Workspace 管理与左上角切换 | 通过 | workspace_backend | verification/F10-workspace-frontend.md；构建及真实API浏览器流程通过，含跨租户回退与撤权后缓存清理 |
| F11 | 全局用户管理后端迁移 | 通过 | agent_embedding_design | verification/F11-user-management-api.md；1 passed，权限、CRUD、JWT撤销、bcrypt兼容与软删独立复验 |
| F11a | 全局用户管理前端迁移 | 通过 | workspace_backend | verification/F11a-user-management-frontend.md：build、真实API浏览器CRUD及权限通过；旧Clerk演示Faker清理另列F43 |
| F12a | 角色管理后端迁移 | 通过（service 化独立验收通过） | agent_embedding_design | verification/F12a-tenant-role-api.md 与 verification/F12a-tenant-role-service-refactor.md：真实 API、wire contract、跨租户隔离、搜索转义、请求级 rollback 和 router/service 边界通过 |
| F12b | 角色管理前端迁移 | 通过 | agent_embedding_design | verification/F12b-tenant-role-frontend.md：Outlet修复后build、真实API浏览器CRUD/权限/缓存复验通过 |
| F12c | 租户角色分配给成员后端 | 通过（service 化独立验收通过） | agent_embedding_design | verification/F12c-member-role-assignment.md 与 verification/F12c-tenant-member-role-service-refactor.md：功能 API、权限、版本、并发、跨租户复合FK及 router/service 事务边界通过 |
| F12d | 租户成员角色分配前端 | 通过 | agent_embedding_design | verification/F12d-member-role-frontend.md：build、真实API浏览器分配/撤销、租户缓存隔离通过 |
| F12e | 普通成员查看自身自定义角色 | 通过 | verify_tenant_backend | verification/F12e-self-role-view.md：build、API和浏览器自读/跨租户隔离/撤权复验通过 |
| F13a | 菜单管理后端迁移 | 通过（service 化独立验收通过） | agent_embedding_design | verification/F13a-tenant-menu-api.md 与 verification/F13a-tenant-menu-service-refactor.md：树 CRUD、排序、跨租户父级复合FK、权限、可见树和 router/service 边界通过 |
| F13b | 租户菜单管理前端 | 通过 | agent_embedding_design | verification/F13b-tenant-menu-frontend.md：build、真实API浏览器树CRUD/排序/权限/租户隔离通过 |
| F13c | 菜单与角色授权后端 | 通过（service 化独立验收通过） | agent_embedding_design | verification/F13c-role-menu-api.md 与 verification/F13c-tenant-role-menu-service-refactor.md：ID序列化、幂等版本、并发、复合FK及 router/service 事务边界通过 |
| F13e | 菜单与角色授权前端 | 通过 | agent_embedding_design | verification/F13e-role-menu-frontend.md：build、真实API浏览器授权保存/历史项/权限/租户缓存通过 |
| F13d1 | 当前成员可见菜单树后端 | 通过 | agent_embedding_design | verification/F13d1-visible-menu-tree.md：1 passed；角色授权、父级过滤、撤权和no-store通过 |
| F13d2 | 租户动态侧栏导航前端 | 通过 | agent_embedding_design | verification/F13d2-dynamic-sidebar.md：build、跨租户/空间/角色/撤权/晚到请求真实API浏览器验收通过 |
| F14a | 部门管理后端迁移 | 通过（service 化独立验收通过） | agent_embedding_design | verification/F14a-tenant-department-api.md 与 verification/F14a-tenant-department-service-refactor.md：树CRUD、隔离、祖先刷新、复合FK及 router/service 事务边界通过 |
| F14b | 部门管理前端迁移 | 通过（当前 service 化后复验通过） | agent_embedding_design | verification/F14b-tenant-department-frontend.md 与 verification/F14a-tenant-department-service-refactor.md：真实 API/Vite/Chromium 树CRUD/移动/排序/隔离通过 |
| F15a | 字典管理后端迁移 | 通过（service 化独立验收通过） | agent_embedding_design | verification/F15a-tenant-dictionary-api.md 与 verification/F15a-tenant-dictionary-service-refactor.md：定向 API、迁移、租户隔离、CRUD、权限、复合FK、compileall 和 router/service 边界通过 |
| F15b | 字典管理前端迁移 | 通过（service 化后复验通过） | verify_tenant_backend | verification/F15b-tenant-dictionary-frontend.md 与 verification/F15a-tenant-dictionary-service-refactor.md：真实 API/Vite/Chromium CRUD、筛选、排序、隔离和 Redis 环境复验通过 |
| F16a | 参数配置后端迁移 | 通过（service 化独立复验通过） | agent_embedding_design | verification/F16a-tenant-config-api.md 与 verification/F16a-tenant-config-service-refactor.md：1 passed；迁移、租户隔离、权限、敏感值边界、router/service 事务边界通过 |
| F16b | 参数配置前端迁移 | 通过（service 化后真实 Redis 复验通过） | agent_embedding_design | verification/F16b-tenant-config-frontend.md：build、真实 API/Vite/Chromium CRUD、敏感值延迟响应、租户切换隔离和当前 Redis `16381` 环境通过 |
| F17a | 附件管理本地存储后端 | 通过（service 化独立验收通过） | verify_tenant_backend | verification/F17-attachment-service-refactor.md 与 verification/F17a-attachments-api.md：AttachmentService、请求级事务补偿、文件校验、并发删除、权限隔离、定向 API、默认 API 和 compileall 通过 |
| F17b | 附件管理前端 | 通过（service 化后真实 Redis/Chromium 复验通过） | verify_tenant_backend | verification/F17b-attachments-frontend.md：类型化附件 API、URL scope/page、错误重试、AlertDialog、权限/撤权/租户切换、真实 Redis/Vite/Playwright 通过；ESLint 0 errors、24 warnings |
| F17c | S3-compatible 附件存储与本地迁移 | 删除顺序修复与模拟 S3 定向独立复验通过；真实 RustFS CRUD、Bucket/API 切换、生产迁移/回滚、commit 故障与 UI 辅助功能验收仍待完成 | verify_tenant_backend | 原报告记录 RustFS 健康/网络检查但未认证 CRUD；本次 [附件删除 UX 契约](ux/attachment-deletion-consistency.md) 与 [删除一致性复验](verification/F17c-attachment-delete-consistency-reacceptance.md) 覆盖 alternate 故障模拟，不代表生产存储验收 |
| F18a | 系统任务定义后端迁移 | 通过 | verify_tenant_backend | verification/F18a-scheduled-task-definition.md：修复后1 passed，计划校验422且无写入、隔离、目标allowlist与迁移通过 |
| F18b1 | 过期租户邀请任务目标 | 通过 | verify_tenant_backend | verification/F18b1-expire-invitations.md：1 passed，租户过滤、到期边界及重复/并发幂等通过 |
| F18b2a | 系统任务内部目标分发 | 通过 | verify_tenant_backend | verification/F18b2a-task-dispatcher.md：1 passed，三个真实目标与跨租户/参数拒绝通过 |
| F18b2b | 系统任务持久化到期claim | 通过 | verify_tenant_backend | verification/F18b2b-scheduler-claims.md：1 passed，双worker单槽claim、lease恢复与持久状态通过 |
| F18b2c | 系统任务时钟循环与触发 | 通过（跨进程待终验） | verify_tenant_backend | verification/F18b2c-scheduler-runtime.md：1 passed，双lifespan单槽执行/失败重试/租约恢复/停机通过；at-least-once边界已记 |
| F18b3 | 附件元数据核对任务目标 | 通过 | verify_tenant_backend | verification/F18b3-attachment-reconcile.md：1 passed；异常分类与租户只读隔离通过 |
| F18b4 | 租户资源摘要刷新任务目标 | 通过 | verify_tenant_backend | verification/F18b4-resource-summary.md：1 passed，双租户计数、并发UPSERT与变更覆盖通过 |
| F18c | 系统任务管理前端 | 通过 | verify_tenant_backend | verification/F18c-scheduled-task-frontend.md：build、真实API浏览器Cron/interval CRUD/权限/隔离通过 |
| F19a | 系统任务执行记录后端 | 通过 | verify_tenant_backend | verification/F19a-scheduled-task-runs.md：1 passed，0014→0015→0016迁移、租户API权限/脱敏与复合FK通过 |
| F19b | 系统任务执行记录前端 | 通过 | verify_tenant_backend | verification/F19b-task-runs-frontend.md：build、真实API浏览器分页筛选/脱敏/权限通过 |
| F19c1 | 系统任务手工触发API | 通过（service 化独立验收通过） | workspace_backend | verification/F19c-manual-task-trigger-service-refactor.md：owner/admin、member/跨租户、停用/lease、失败脱敏、run 持久化和事务边界通过 |
| F19c2 | 系统任务手工触发前端 | 通过（真实浏览器独立验收通过） | manual_task_ux；manual_task_impl | verification/F19c-manual-task-trigger-service-refactor.md：类型化 API 收口、双击、响应丢失、租户切换、撤权、窄屏键盘和中英文通过；同步无幂等接口的人工重试风险仍是契约限制 |
| F20b | AgentScope 应用内嵌与生命周期 | 通过 | agent_embedding_design | verification/F20b-agentscope-embed.md：真实依赖、Redis、同端口JWT与父子lifespan独立验收通过；F21隔离另列 |
| F20a | AgentScope 内嵌技术契约 | 静态核验完成 | agent_embedding_design | verification/F20a-embedding-contract.md；运行兼容与隔离仍待F20/F21 |
| F21a | AgentScope 租户/Workspace身份网关 | 通过 | agent_embedding_design | verification/F21a-agentscope-gateway.md：真实Redis/同进程下105入口鉴权、撤权/归档与SSE/WS短路通过 |
| F21b1 | AgentScope会话与消息存储隔离 | 通过 | agent_embedding_design | verification/F21b1-session-isolation.md：真实API/Redis双租户多Workspace/多actor会话消息隔离通过；模型推理待后续 |
| F21b2a | AgentScope工作目录与文件路径隔离 | 通过 | agent_embedding_design | verification/F21b2a-workdir-isolation.md：原工具测试+真实Redis/网关7 passed，跨scope/路径逃逸拒绝 |
| F21b2b1 | AgentScope智能体定义资源隔离 | 通过 | agent_embedding_design | verification/F21b2b1-agent-resource-isolation.md及F23a1-agent-detail.md：真实Redis网关CRUD/list/detail/session隔离通过 |
| F21b2b2 | AgentScope知识库与文档元数据隔离 | 元数据通过（路由/索引待F29） | agent_embedding_design | verification/F21b2b2-kb-metadata-isolation.md：Redis代理2 passed；KB路由无manager为503，索引未验 |
| F21b2b3 | AgentScope MCP配置资源隔离 | 元数据通过（外部连接待验） | agent_embedding_design | verification/F21b2b3-mcp-isolation.md：真实Redis/网关2 passed；外部MCP握手/工具调用及detail路由待补 |
| F21b2b4 | AgentScope Skills资源隔离 | 通过（Hub未验） | agent_embedding_design | verification/F21b2b4-skills-isolation.md：真实Redis/网关2 passed，安全安装/列表/跨actor隔离通过；Hub未配置 |
| F21b2b5 | AgentScope 模型凭据资源隔离 | 通过（旧数据迁移/真实模型待验） | agent_embedding_design | verification/F21b2b5-model-credential-isolation.md：1 passed，新记录加密、跨scope与日志脱敏通过；旧未作用域记录与provider调用待后续 |
| F22 | AI 存储、工作目录与记忆持久化 | 待开始 | — | — |
| F23a1 | 智能体详情读取API | 通过 | agent_embedding_design | verification/F23a1-agent-detail.md：1 passed，真实Redis网关详情与跨scope ID拒绝通过 |
| F23a2 | 智能体管理前端融合 | 通过（只读分支待验） | agent_embedding_design | verification/F23a2-agent-management-frontend.md：build/真实API浏览器CRUD及scope隔离通过；上游editable恒true，只读分支无数据路径 |
| F21c | AgentScope SSE流鉴权上下文 | 通过（模型推理待验） | agent_embedding_design | verification/F21c-sse-auth-context.md：真实Redis SSE事件、上下文、断连与越权拒绝1 passed；无provider推理 |
| F24a | 会话管理前端融合 | 通过 | agent_embedding_design | verification/F24a-session-management-frontend.md：build、真实API/Redis浏览器CRUD、跨空间和只读状态通过 |
| F24c | 会话状态agent_id一致性 | 通过 | verify_tenant_backend | verification/F24c-session-status-agent-binding.md：真实Redis网关错配/跨scope 404且不探测run-lock |
| F24b | 基础聊天消息前端融合 | 独立验收通过（真实模型推理除外） | agent_embedding_design | verification/F24b-chat-messages-frontend.md：独立真实 API/Redis/Playwright 验收确认错配 `agent_id` 返回 404 且无消息正文；消息分页、附件、失败保留草稿/重试、Workspace/会话切换与撤权流程通过；真实模型推理未配置凭据，工具/SSE 重连不属于本项 |
| F25a | SSE文本增量展示 | 独立验收通过（真实模型推理除外） | agent_embedding_design | verification/F25a-sse-text-frontend.md：真实 API/Redis/Vite/Chromium 覆盖增量、replay 去重、会话/Workspace 隔离、403/404 清理；`pnpm build` 通过，真实模型推理待验 |
| F25b1 | 聊天生成中断 | 独立验收通过（真实模型/worker停驻除外） | agent_embedding_design | verification/f25b1-interrupt.md：真实 API/Redis/Chromium 覆盖 202 中断、重复点击、状态收敛、错误 agent/session；parked 状态为前端投影 |
| F25b2 | 工具执行事件展示 | 独立验收通过（真实工具/模型执行除外） | agent_embedding_design | verification/f25b2-tool-events.md：真实 FastAPI/Redis SSE/Vite/Chromium 覆盖历史与实时工具时间线、增量、错误、脱敏、二进制降级 |
| F26a | 工具权限确认前端 | 独立验收通过（真实 worker/model resume 除外） | agent_embedding_design | verification/f26a-tool-permission.md：真实 fixture/SSE 覆盖 asking 展示、重复去重、允许/拒绝、409反馈、刷新恢复；真实 HITL resume 未覆盖 |
| F26b | 外部结果人工介入前端 | 独立验收通过（UI；后台 resume 待修复） | agent_embedding_design | verification/F26b-external-result-frontend.md：初次 textarea 状态缺陷已修复；复验覆盖首次输入、成功提交、409/503、取消、隔离和撤权；WakeupDispatcher scope context 后端风险另列 |
| F26b-backend | AgentScope WakeupDispatcher WorkspaceContext 安全传播与后台恢复 | 实现中（A/B 验收通过；C 级待实际验收） | — | [WakeupDispatcher WorkspaceContext 安全传播方案](architecture/agentscope-wakeup-workspace-context.md) 与 [F26b-backend 复验](verification/F26b-wakeup-workspace-context-reacceptance-20261013.md)：scoped trigger、消费前 DB 重验、ContextVar 生命周期、spawn 失败回滚、consuming lease CAS 恢复、bounded 512 条启动恢复索引和幂等/retry 已实现；聚焦测试 `12 passed`，A/B 级真实 Redis/SQLite/HTTP 边界通过，C 级真实 AgentScope model/tool 后台执行仍待验收 |
| F27a | 子智能体团队与任务只读面板 | 独立验收通过（真实模型/编排 worker 除外） | agent_team_frontend | verification/F27a-team-panel.md：初次事件刷新缺口已修复；复验覆盖 1/3→2/3 进度、团队/空态、跨 Workspace、第二 actor 和撤权 |
| F27b-design | 子智能体团队编排与执行控制 UX/API 设计 | 设计完成 | — | [F27b 子智能体团队编排与执行控制 UX/API 方案](ux/F27b-team-orchestration.md)：已明确首期范围、权限、API、状态机、SSE、错误恢复、可访问性和分期验收条件 |
| F27b | 子智能体团队编排与执行控制实现 | 控制面 Phase 1 复验通过；真实 worker/model 执行未接入 | — | [F27b 复验](verification/F27b-team-orchestration-reacceptance-20261013.md)：agent 归属校验、创建/更新授权、创建者保护、任务依赖闭包、幂等启动、`interrupt_requested` 非终态语义、tenant/workspace 复合外键和数据库级单 active run 约束通过；聚焦测试 `6 passed`，全新 Alembic `0001 -> 0018` 升级通过；当前边界为 `durable_control_only`，真实团队 worker、AgentScope session/model 执行仍待接入 |
| F28 | 知识库管理融合 | 待开始 | — | — |
| F29 | 知识库文档、索引与检索融合 | 待开始 | — | — |
| F30 | MCP 资源与工作空间配置融合 | 待开始 | — | — |
| F31 | Skills 资源与工作空间配置融合 | 待开始 | — | — |
| F32 | 模型与凭据管理融合 | Phase 1 控制面复验通过；runtime/provider 待接入 | model_provider_design | [F32 复验](verification/F32-model-provider-custom-model-reacceptance-20261013.md) 与 [模型提供商/自定义模型方案](architecture/f32-model-provider-custom-model-plan.md)：provider registry、凭据敏感字段拒绝、引用删除保护、membership-version 缓存隔离和 DNS 解析失败 fail-closed 通过；聚焦测试 `4 passed`，开发环境 localhost 仍允许；AgentScope runtime model binding 与真实 provider connection 仍待接入 |
| F33 | AI 定时任务融合 | 待开始 | — | — |
| F34 | 渠道配置和账号绑定融合 | 待开始 | — | — |
| F35 | 工作空间文件交互融合 | 待开始 | — | — |
| F36 | SOP 后端适配与鉴权 | 待开始 | — | — |
| F37 | 人脸库管理迁移 | 待开始 | — | — |
| F38 | 人脸人员与图片管理迁移 | 待开始 | — | — |
| F39 | 人脸识别引擎和检测/比对/搜索 | 待开始 | — | — |
| F40 | 人脸账号绑定与登录 | 待开始 | — | — |
| F41 | 本地启动与持久化部署配置 | 共享基础设施与 Wiki.js 生产部署完成；本地启动手册待补 | — | 腾讯云 2 已切换 PostgreSQL 18.6 + pgvector 0.8.7（新卷，PG16 旧卷保留）；Wiki.js 使用共享库 `wikijs`、专用最小权限角色与 `infra_wiki_db` 隔离网络，监听 `127.0.0.1:18080`；Glances 留在共享基础设施。迁移前/后备份、HTTP/健康与 Compose 证据见 [基础设施迁移验收](verification/infrastructure-migration-2026-11-09.md) |
| F42 | 初始化数据与旧数据迁移工具 | 待开始 | — | — |
| F43 | 范围清理与来源许可证记录 | 路由清理与第三次聚焦复验通过；生产与许可证来源审查仍待完成 | 实现 `ctx_5e1b8acea403` / 修复 `task_a1f9fa471d9d` / 复验 `task_5a2ef7921368` / 二次修复 `task_4371bdcd75be` / 第三次复验 `task_bac6c4f97beb` | 第三次聚焦复验确认死词条、locale/lang、Clerk 404、别名及已移除路径检查通过；生产深链/HTTP 状态、真实认证、完整读屏、route regeneration/build 与许可证来源边界仍未验证；详见 [第三次复验报告](verification/F43-route-cleanup-second-reacceptance.md) |
| F44 | 首页真实业务概览替换模板指标 | 第一阶段修复与自动化 UI 补测完成；整体 UX/真实后端验收仍待完成 | `ctx_579c7e7adf77` / 修复 `ctx_5921a14e74de` / 复验 `ctx_0bf5d0f02ed5` / 补测 `ctx_261caf2096e4` | 部分目录保留修复有定向测试和独立 UI/API 证据；补测中的 Workspace-only 失败、archived-only、运行时英文、320/390px 与键盘 10/10 通过。整体仍未通过：真实账号/服务端权限及受保护路由端到端、屏幕阅读器、人工移动/生产验收未覆盖；overview API 与真实指标不在第一阶段范围。详见 [F44 首验](verification/F44-workspace-home-acceptance.md)、[复验](verification/F44-workspace-home-reacceptance.md)、[补充复验](verification/F44-workspace-home-reacceptance-supplement.md) |

## 最终独立验收任务（每行独立委派）

- A01：前端构建、路由、导航及主要页面浏览器验收。
- A02：租户/空间/角色隔离，包含跨空间资源 ID、个人私有资源。
- A03：Workspace 切换、缓存与延迟响应、权限撤销行为。
- A04：系统管理功能逐项集成核对；发现缺口拆分为独立修复任务。
- A05：AI 聊天、流式中断和人工确认的端到端核对。
- A06：知识库、MCP、Skills、凭据与文件的集成核对。
- A07：系统任务及 AI 任务持久化和重复调度检查。
- A08：渠道绑定与运行；实际凭据不足必须记录未验证项。
- A09：人脸功能实际 SDK 环境验收。
- A10：重启恢复及启动文档可复现性。
- A11：排除模块、路由、依赖和初始化数据范围核对。
- A12：按 integration-plan.md 逐项审计，证据完整才可宣告全部完成。

运行凭据、模型 API、渠道账号和人脸 SDK 的缺失必须作为真实依赖记录，模拟接口通过不可替代实际验收。

## 登录页视觉更新（2026-10-06）

按用户截图实现双栏登录页、生成的人物插画、中文表单、响应式布局和减少动态效果支持。前端构建与登录相关 ESLint 通过；独立浏览器验收覆盖桌面/手机、标签关联、空提交、显隐、记住账号、错误/加载反馈及说明对话框。模拟登录验证请求字段、存储和导航，未重验真实后端登录。证据见 [登录页验收](verification/login-redesign.md)，素材来源与提示词见 [设计实现说明](login-design.md)。

同时修复聊天确认提交中 controller 未定义的构建阻断，当前 pnpm build 通过；聊天确认取消行为和 F24b 的消息接口参数边界仍需各自独立验收。F25a 已完成独立真实 API/Redis/Playwright 验收，但真实模型推理仍不在本次证据范围内。

## 2026-11-20 前端架构加固合并与复验

- 已将前端架构加固提交 `9699c2a5` 合并到本地 `main`，保留主线已有导航、附件和 Workspace UX 改动，并纳入合并后的修复；未推送远端。合并范围包括 OpenAPI 生成类型、权限 capability、Workspace/AgentScope QueryKeys、Workspace 路由去重、i18n 模块化、共享会话 reducer、Dashboard 清理和聚焦页面测试。
- 最终复验：`pnpm run openapi:verify` 通过（67 paths、126 component schemas、生成物无漂移，并完成 TypeScript project build）；15 个聚焦浏览器测试文件通过，`146/146` tests passed。详见[前端架构合并复验](verification/frontend-architecture-merge-acceptance.md)。本轮未运行全项目 build 或全量 lint。
- 本地预览 `http://127.0.0.1:5176/` 返回 HTTP 200，未登录时按预期显示本地登录页；受保护页面需用户自己的登录态。本地预览和 fixture 测试不构成生产验收。
- API wire contract 与服务端授权规则未改；OpenAPI 生成类型仅覆盖 users、tenants、workspaces 核心模型。真实 API 撤权、自然 stale 复验、成员名册/tenant admin 角色契约、Workspace Sessions 专项页面测试与真实 API/SSE、Dashboard 摘要 API、未迁移 QueryKey 目录、完整移动端/读屏及 F43 许可证来源审查仍未覆盖，不宣称全产品验收完成。此前核心页面独立报告指出的 Workspace 目录错误/空态混淆已在本次合并代码改为独立错误提示和重试入口；现有错误 fixture 测试尚未断言该可见状态，需独立复验后再关闭该缺口。
