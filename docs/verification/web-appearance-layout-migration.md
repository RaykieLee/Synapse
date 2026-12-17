# Web 顶栏精简与外观布局设置迁移部署验证（`7c9751e`）

> **已被回退**：用户不接受本次 UI 调整，`7c9751e` 已由提交 `6cd4d03` 回退，线上 Web 已恢复调整前效果；详见 [回退验证报告](web-appearance-layout-revert.md)。

- **日期**：2026-12-17
- **分支**：`feat/fast-vben-on-synapse-ui`
- **代码提交**：`7c9751eb6b3b5a5f11b5cd2b68b185dbc4ab54ad`（`feat(web): move theme and layout settings into profile appearance`）
- **部署主机**：`aegixwork-langfuse-2`（`172.16.28.5`）
- **Web 地址**：`http://172.16.28.5:5173`
- **执行方式**：主线程直接完成提交、构建、部署与验证，未启用 UX / 开发 / 独立验收子智能体

---

## 1. 改动范围

将原顶栏的外观与布局弹层迁移到「个人账户与安全 → 外观与显示」：

- 删除 `apps/web/src/components/config-drawer.tsx`；
- 更新 `apps/web/src/context/direction-provider.tsx`、`layout-provider.tsx`，为文字方向、侧边栏样式与布局模式增加暂存/应用分离接口；
- 更新 `apps/web/src/lib/i18n-original-ui.ts`，补充外观、布局、恢复默认及回滚状态的中英文文案；
- 更新 `apps/web/src/modules/platform/profile/appearance-tab.tsx`，整合界面字体、界面主题（跟随系统/浅色/深色）、侧边栏样式、布局模式、文字方向和恢复默认设置；偏好先通过 Cookie 暂存并读回确认，确认后再应用，失败时报告未应用或部分回滚结果；
- 更新 `apps/web/src/modules/platform/shell/app-shell.tsx`，顶栏右侧仅保留快速导航搜索，移除语言切换、明暗主题切换与设置弹层入口，保留 i18n 与 `LanguageSwitch` 组件；
- 新增 `apps/web/src/lib/preference-cookie.ts` 及 `preference-cookie.test.ts`，实现 Cookie 写入确认、失败回滚及回滚校验。

本次未修改 `apps/web/src/modules/build-manifest.ts`，也未运行 `node scripts/build-edition.mjs`；Web 镜像内嵌的 `source_revision` 与 `manifest_digest` 仍保持线上 API 当前值，避免触发“发现新版本部署”横幅。

---

## 2. 本地验证

| 检查项 | 命令/范围 | 结果 |
| --- | --- | --- |
| 差异检查 | `git diff --check` | 通过 |
| 前端单元测试 | `apps/web`：`pnpm run test` | **29 files / 142 passed, 7 skipped**，包含 `src/lib/preference-cookie.test.ts` |
| 前端生产构建 | `apps/web`：`pnpm run build` | 退出码 `0`，`2606 modules transformed`，生成 `dist/assets/app-BJDgsgIn.js` |

---

## 3. 提交、镜像与部署

### 3.1 Git

- 仅暂存并提交本次 8 个 UI 文件，未带入工作区中其他未提交/未跟踪杂项。
- 代码提交 `7c9751eb6b3b5a5f11b5cd2b68b185dbc4ab54ad` 已推送至 `origin`（GitHub）与 `gitea`（内网 Gitea）的 `feat/fast-vben-on-synapse-ui` 分支。

### 3.2 镜像构建

- 从提交 `7c9751e` 通过 `git archive` 导出干净源码（仅 `apps/web` 与 `.dockerignore`）到主机临时目录 `/tmp/synapse-build-web-7c9751e`，构建后已清理。
- 构建命令：

```bash
docker build -f apps/web/Dockerfile \
  --label org.opencontainers.image.revision=7c9751eb6b3b5a5f11b5cd2b68b185dbc4ab54ad \
  --label io.synapse.edition=items \
  --label io.synapse.manifest-digest=sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d \
  -t synapse/web:7c9751e .
```

- 新镜像：`synapse/web:7c9751e`，镜像 ID `sha256:209b09dd207e231d6b9943816dec2d36144352a897d78fa48c9220970a1ba6e1`
- 标签核对：
  - `org.opencontainers.image.revision=7c9751eb6b3b5a5f11b5cd2b68b185dbc4ab54ad`
  - `io.synapse.edition=items`
  - `io.synapse.manifest-digest=sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`
- 构建日志归档：`/data/app/lgdg/dockercompose/synapse/build-web-7c9751e.log`
- 本次仅构建/替换 Web 镜像，未重建 API、Model Gateway 或 Agent Service 镜像。

### 3.3 配置备份与部署

- 部署前基线确认：`synapse-api-1`、`synapse-model-gateway-1`、`synapse-web-1` 与 Worker 均为 `9a4ad25`，`synapse-agent-service-1` 为 `f62826e`；`.env` 的 `SYNAPSE_WEB_IMAGE` 仍为 `synapse/web:9a4ad25`。
- 实际 Compose 工作目录由容器标签确认为 `/data/app/lgdg/dockercompose/synapse`；历史备份统一存放于 `/data/app/lgdg/synapse-release`。
- 配置备份：`/data/app/lgdg/synapse-release/backup-7c9751e-20261217-141015/`（含 `compose.yml`、`compose.override.yml`、`.env`）。
- `.env` 仅修改一行：
  - `SYNAPSE_WEB_IMAGE=synapse/web:9a4ad25` → `SYNAPSE_WEB_IMAGE=synapse/web:7c9751e`
  - `SOURCE_REVISION`、`SYNAPSE_API_IMAGE=synapse/api:9a4ad25`、`SYNAPSE_AGENT_IMAGE=synapse/agent-service:f62826e` 等其他配置保持不变。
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

- 未执行 `docker compose down -v`，未删除或重启数据库、Redis、Worker 及同机 `supervision` 容器。

---

## 4. 线上验证

1. **容器状态**：
   - `synapse-web-1`：`synapse/web:7c9751e`，`Up (healthy)`，容器镜像 ID `sha256:209b09dd...`；
   - `synapse-api-1`、`synapse-model-gateway-1`、`outbox-worker`、`schedule-worker`、`directory-worker`：保持 `synapse/api:9a4ad25`，核心服务健康；
   - `synapse-agent-service-1`：保持 `synapse/agent-service:f62826e`，`healthy`；
   - 数据库、Redis、Agent DB/Redis 与 `supervision-business-supervision-business-1` 均保持 `healthy`。
2. **HTTP 与健康检查**：
   - `GET http://172.16.28.5:5173/` → `200`
   - `GET http://127.0.0.1:8000/api/v1/utils/health-check` → `200`
   - `GET http://127.0.0.1:8011/health` → `200`，响应 `{"status":"ok","service":"synapse-model-gateway"}`
3. **线上 bundle 核对**：
   - 首页引用 `/assets/app-BJDgsgIn.js`，HTTP `200`，大小 `2,547,812` 字节；
   - 线上资源 SHA-256 为 `cdf34b733d32c401925955d8159fcf73a88cb3f4e3f71850032d7e76709513ea`，与新镜像内同名文件一致；
   - bundle 包含新增文案/键 `profile.appearance.restoreDefaults`、`profile.appearance.sidebarOpen`、`profile.appearance.failureNotApplied`、`config.sidebarDesc`、`config.layoutDesc`、`config.dirDesc`；
   - bundle 不再包含旧设置入口 `config.openSettings`；上一版镜像 `synapse/web:9a4ad25` 的 `app-BUSchu8C.js` 不含 `profile.appearance.restoreDefaults`。
4. **清单一致性**：
   - bundle 内嵌 `9a4ad25a1c5b672514de525c07d57ed3d62fc3f8` 与 `sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`；
   - API `GET http://127.0.0.1:8000/api/v1/platform/modules/manifest` 返回 `200`，`source_revision=9a4ad25a1c5b672514de525c07d57ed3d62fc3f8`、`manifest_digest=sha256:b926672fa45ab698d65c1f798fcb1bea74e65d889f2c33e2a6270358bde0bd9d`，与 Web bundle 完全一致。

---

## 5. 局限

- 未在真实浏览器中逐项操作外观与显示表单（字体、主题、侧边栏、布局、方向、恢复默认及 Cookie 失败路径）；本轮验证依据为 Vitest、生产构建、线上静态资源内容、HTTP 健康检查与容器状态。
- 本次未改动 API 契约、数据库结构或后端代码，未重跑后端测试。
- 未启用 UX 或独立验收子智能体验收；后续如需视觉/交互结论，仍需独立浏览器验收。

---

## 6. 结论

顶栏精简与外观布局设置迁移已提交为 `7c9751e` 并推送至 GitHub 与内网 Gitea；`langfuse-2` 的 Web 服务已替换为 `synapse/web:7c9751e`，容器健康，线上 bundle 包含本次新增界面逻辑并与 API manifest 保持一致，其余核心服务与同机 supervision 未受影响。
