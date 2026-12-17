# Web 顶栏精简与外观布局设置迁移回退部署验证（`6cd4d03`）

- **日期**：2026-12-17
- **分支**：`feat/fast-vben-on-synapse-ui`
- **回退提交**：`6cd4d034fc9bba7aa39149b3aae8520657dbf09a`（`Revert "feat(web): move theme and layout settings into profile appearance"`）
- **被回退提交**：`7c9751eb6b3b5a5f11b5cd2b68b185dbc4ab54ad`
- **部署主机**：`aegixwork-langfuse-2`（`172.16.28.5`）
- **Web 地址**：`http://172.16.28.5:5173`
- **执行方式**：主线程完成回退、构建、部署与验证，未启用 UX / 开发 / 独立验收子智能体

---

## 1. 回退范围

用户不接受 `7c9751e` 的 UI 调整，要求回退该提交涉及的 8 个 UI 文件并恢复线上调整前效果。执行 `git revert --no-edit 7c9751e`（无冲突），生成提交 `6cd4d03`，仅涉及以下 8 个文件：

- 恢复 `apps/web/src/components/config-drawer.tsx`（367 行）
- 恢复 `apps/web/src/context/direction-provider.tsx`、`layout-provider.tsx`
- 恢复 `apps/web/src/lib/i18n-original-ui.ts`
- 移除 `apps/web/src/lib/preference-cookie.ts` 与 `preference-cookie.test.ts`
- 恢复 `apps/web/src/modules/platform/profile/appearance-tab.tsx`
- 恢复 `apps/web/src/modules/platform/shell/app-shell.tsx`

回退后 `git diff 7c9751e^ HEAD -- <8 files>` 为空，8 个文件内容与 `7c9751e^` 逐字节一致；未带入其他文件改动。未修改 `apps/web/src/modules/build-manifest.ts` 或任何 manifest 文件，未运行 `node scripts/build-edition.mjs`。

---

## 2. 本地验证

| 检查项 | 命令/范围 | 结果 |
| --- | --- | --- |
| 差异检查 | `git show --check 6cd4d03`、`git diff --check 7c9751e^ HEAD` | 通过 |
| 前端单元测试 | `apps/web`：`pnpm run test` | **28 files / 137 passed, 7 skipped**（移除 `preference-cookie.test.ts` 后与调整前一致） |
| 前端生产构建 | `apps/web`：`pnpm run build` | 退出码 `0`，`2609 modules transformed`，生成 `dist/assets/app-BUSchu8C.js`（2,553,513 字节，SHA-256 `7a4fa0b282d034e9874e63b3543dc1a26b62532100f784916696cdde7204ee8d`） |

本地构建产物的文件名与 SHA-256 与调整前旧镜像 `synapse/web:9a4ad25` 中的 `/usr/share/nginx/html/assets/app-BUSchu8C.js` 完全一致。

---

## 3. 提交、镜像与部署

### 3.1 Git

- 回退提交 `6cd4d034fc9bba7aa39149b3aae8520657dbf09a` 已推送至 `origin`（GitHub）与 `gitea`（内网 Gitea）的 `feat/fast-vben-on-synapse-ui` 分支（`b86cc6d..6cd4d03`，普通推送，未强推）。
- 工作区未跟踪杂项文件（`$out`、`$out2`、`.gitea_id_ed25519*`、`NUL`）保持未动。

### 3.2 镜像构建

- 从 `6cd4d03` 通过 `git archive` 导出干净源码（仅 `apps/web` 与 `.dockerignore`）到主机临时目录 `/tmp/synapse-build-web-6cd4d03`，构建后已清理。
- 构建命令：

```bash
docker build -f apps/web/Dockerfile \
  --label org.opencontainers.image.revision=6cd4d034fc9bba7aa39149b3aae8520657dbf09a \
  --label io.synapse.edition=items \
  --label io.synapse.manifest-digest=sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d \
  -t synapse/web:6cd4d03 .
```

- 新镜像：`synapse/web:6cd4d03`，镜像 ID `sha256:7d10cf9b559a400e7dd1f4a0ef3eddbe15981fa9d907a8865d19ce280f1271a5`
- 标签核对：
  - `org.opencontainers.image.revision=6cd4d034fc9bba7aa39149b3aae8520657dbf09a`
  - `io.synapse.edition=items`
  - `io.synapse.manifest-digest=sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`
- 镜像内 `/usr/share/nginx/html/assets/app-BUSchu8C.js`：2,553,513 字节，SHA-256 `7a4fa0b282d034e9874e63b3543dc1a26b62532100f784916696cdde7204ee8d`，与旧镜像 `synapse/web:9a4ad25` 中的同名文件一致。
- 构建日志归档：`/data/app/lgdg/dockercompose/synapse/build-web-6cd4d03.log`。

### 3.3 配置备份与部署

- 部署前确认：`synapse-web-1` 仍为 `synapse/web:7c9751e`，`.env` 的 `SYNAPSE_WEB_IMAGE` 仍为 `synapse/web:7c9751e`，未被他人改动。
- 配置备份：`/data/app/lgdg/synapse-release/backup-6cd4d03-20261217-145050/`（含 `compose.yml`、`compose.override.yml`、`.env`，目录权限 `700`）。
- 仅修改实际部署目录 `/data/app/lgdg/dockercompose/synapse/.env` 第 22 行：

```diff
- SYNAPSE_WEB_IMAGE=synapse/web:7c9751e
+ SYNAPSE_WEB_IMAGE=synapse/web:6cd4d03
```

- 其余配置未变：`SOURCE_REVISION=9a4ad25a1c5b672514de525c07d57ed3d62fc3f8`、`SYNAPSE_API_IMAGE=synapse/api:9a4ad25`、`SYNAPSE_AGENT_IMAGE=synapse/agent-service:f62826e`；`compose.yml` 与 `compose.override.yml` 与备份逐字节一致。
- 部署命令：

```bash
cd /data/app/lgdg/dockercompose/synapse
docker compose -f compose.yml -f compose.override.yml up -d --no-deps web
```

- 输出：

```text
 Container synapse-web-1 Recreate
 Container synapse-web-1 Recreated
 Container synapse-web-1 Starting
 Container synapse-web-1 Started
```

- 未执行 `docker compose down -v`；未重启或修改 API、Model Gateway、Agent Service、数据库、Redis、Worker 与同机 `supervision`。

---

## 4. 线上验证

### 4.1 容器状态

| 容器 | 镜像 | 状态 |
| --- | --- | --- |
| `synapse-web-1` | `synapse/web:6cd4d03` | `Up (healthy)`，容器镜像 ID `sha256:7d10cf9b…` |
| `synapse-api-1` | `synapse/api:9a4ad25` | `Up (healthy)`（未变） |
| `synapse-model-gateway-1` | `synapse/api:9a4ad25` | `Up (healthy)`（未变） |
| `synapse-outbox-worker-1`、`synapse-schedule-worker-1`、`synapse-directory-worker-1` | `synapse/api:9a4ad25` | `Up`（未变） |
| `synapse-agent-service-1` | `synapse/agent-service:f62826e` | `Up (healthy)`（未变） |
| `supervision-business-supervision-business-1` | `supervision-business:4a7a8fe` | `Up (healthy)`（未变） |

### 4.2 HTTP 与健康检查

- `GET http://172.16.28.5:5173/` → `200`
- `GET http://127.0.0.1:8000/api/v1/utils/health-check` → `200`，响应 `true`
- `GET http://127.0.0.1:8011/health` → `200`，响应 `{"status":"ok","service":"synapse-model-gateway"}`

### 4.3 线上 bundle 与标记核对

首页引用 `/assets/app-BUSchu8C.js`，HTTP `200`，2,553,513 字节，SHA-256 `7a4fa0b282d034e9874e63b3543dc1a26b62532100f784916696cdde7204ee8d`（与旧镜像 `synapse/web:9a4ad25` 一致）。线上 bundle `grep -o -F` 计数：

| 标记 | 次数 | 说明 |
| --- | --- | --- |
| `config.openSettings` | 2 | 调整前旧设置入口恢复 |
| `config.themeResetAria` | 2 | 旧重置主题标记恢复 |
| `config.layoutResetAria` | 2 | 旧重置布局标记恢复 |
| `config.resetAllAria` | 2 | 旧重置全部标记恢复 |
| `common.switchLanguage` | 2 | 旧语言切换入口标记恢复 |
| `common.toggleTheme` | 2 | 旧明暗主题入口标记恢复 |
| `profile.appearance.restoreDefaults` | 0 | `7c9751e` 新增键已消失 |
| `profile.appearance.sidebarOpen` | 0 | `7c9751e` 新增键已消失 |
| `profile.appearance.failureNotApplied` | 0 | `7c9751e` 新增键已消失 |
| `profile.appearance.rollbackRestored` | 0 | `7c9751e` 新增键已消失 |
| `profile.appearance.rollbackUnconfirmed` | 0 | `7c9751e` 新增键已消失 |
| `profile.appearance.rollbackUnreadable` | 0 | `7c9751e` 新增键已消失 |
| `profile.appearance.failurePartial` | 0 | `7c9751e` 新增键已消失 |

### 4.4 manifest 一致性

- API `GET http://127.0.0.1:8000/api/v1/platform/modules/manifest` 返回 `200`：`edition=items`、`source_revision=9a4ad25a1c5b672514de525c07d57ed3d62fc3f8`、`manifest_digest=sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`。
- 线上 Web bundle 内嵌 `9a4ad25a1c5b672514de525c07d57ed3d62fc3f8` 与 `sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d` 各 1 处，与 API manifest 一致。

---

## 5. 局限

- 未做真实浏览器交互验收（未在浏览器中点击顶栏语言切换、主题切换、设置弹层或检查外观与显示页）；本次依据为回退后源码与 `7c9751e^` 逐字节一致、旧镜像 bundle 哈希一致、线上 bundle 标记 grep、HTTP 状态、容器健康与 manifest 一致性。
- 本次未改后端代码、API 契约、数据库结构或 Worker；未重跑后端测试。
- 仅恢复调整前行为，未对 `7c9751e` 引入的新偏好 Cookie 逻辑另做清理（相关文件已随回退删除）。

---

## 6. 结论

`7c9751e` 已回退为 `6cd4d03` 并推送至 GitHub `origin` 与内网 Gitea；`langfuse-2` 的 `synapse-web-1` 已替换为 `synapse/web:6cd4d03`（healthy）。线上首页引用的 `app-BUSchu8C.js` 与调整前旧镜像 `synapse/web:9a4ad25` 的 bundle 哈希一致，`config.openSettings` 及旧语言/主题入口标记恢复，`profile.appearance.*` 新增键全部消失；API manifest 与 Web bundle 内嵌 revision/digest 一致，API、Model Gateway、Agent Service、Worker 与同机 `supervision` 均未受影响。
