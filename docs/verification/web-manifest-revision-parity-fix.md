# 刷新后版本提示残留修复与 Web 重部署验证（`2b46b26`）

- **日期**：2026-12-16
- **分支与修复提交**：`feat/fast-vben-on-synapse-ui` / `2b46b26413de4a6b67f417578cb02769722a9b54`
- **关联部署提交**：`98788a13d34777fb9f33659176d85b05f67125b9`
- **部署主机**：`aegixwork-langfuse-2`（`172.16.28.5`）
- **Web 地址**：`http://172.16.28.5:5173`
- **执行方式**：主线程直接排查、修复、重建与验证，未启用 UX / 开发 / 验收子智能体

---

## 1. 现象与根因

刷新页面后顶部仍显示“发现新版本部署”横幅，技术详情为：

- `Build manifest digest differs from runtime server`
- `Source revision differs from runtime server`
- Client `rev=0eec325f`，Server `rev=98788a13`

根因不是浏览器缓存或 Nginx 缓存，而是前端构建清单版本漂移：

1. 上一次部署 `98788a1` 时，`apps/web/src/modules/build-manifest.ts` 仍沿用旧提交 `0eec325f` 生成的 `source_revision` 与 `manifest_digest`；
2. Web 镜像虽基于 `98788a1` 源码构建，但 `pnpm build` 直接打包了这份旧清单；
3. 同期 API 镜像在构建时以 `SOURCE_REVISION=98788a13...` 生成 runtime manifest，因此每次刷新页面进行比较时都会判定客户端与后端版本不一致，横幅持续出现。

---

## 2. 修复内容

### 2.1 重新生成前端清单

以线上代码版本为修订号重新生成 Edition 清单与前端资源：

```powershell
$env:SOURCE_REVISION='98788a13d34777fb9f33659176d85b05f67125b9'
node scripts/build-edition.mjs --edition items
```

结果：

- `apps/web/src/modules/build-manifest.ts` 的 `source_revision` 更新为 `98788a13d34777fb9f33659176d85b05f67125b9`；
- `manifest_digest` 更新为 `sha256:85173b5f80a762aa6cc562136c703e0a07d1df609adde5eaff77d1770a9ab822`；
- 与线上 API `/api/v1/platform/modules/manifest` 返回值完全一致；
- 前端构建成功（`2607 modules transformed`），定向 Vitest `manifest-compatibility.test.ts` 3 项通过；
- 清单同步提交：`2b46b26413de4a6b67f417578cb02769722a9b54`，已推送 GitHub 与内网 Gitea。

### 2.2 重建并替换 Web 镜像

- 新镜像：`synapse/web:98788a1-r2`（`sha256:339fb203bd158ac44afb8a8923f586c38ad8cfd72e7d110eafc2312707795795`）
- 镜像标签：`org.opencontainers.image.revision=98788a13d34777fb9f33659176d85b05f67125b9`、`io.synapse.edition=items`、`io.synapse.manifest-digest=sha256:85173b5f80a762aa6cc562136c703e0a07d1df609adde5eaff77d1770a9ab822`
- 线上配置备份：`/data/app/lgdg/synapse-release/backup-manifest-r2-20261216-144707/`
- `.env` 更新：
  - `SYNAPSE_WEB_IMAGE=synapse/web:98788a1-r2`
  - `SOURCE_REVISION=98788a13d34777fb9f33659176d85b05f67125b9`
- 原 `synapse/api:98788a1` 与 `synapse/agent-service:98788a1` 保持不变；未执行 `docker compose down -v`，未删除数据库/Redis 卷；同机 `supervision` 容器未受影响。

---

## 3. 线上验证

1. `prestart` 与 `agent-migrate` 退出码均为 `0`；
2. `api`、`web`、`model-gateway` 健康检查均返回 `200`，`web` 容器镜像为 `synapse/web:98788a1-r2`；
3. API runtime manifest：
   - `source_revision=98788a13d34777fb9f33659176d85b05f67125b9`
   - `manifest_digest=sha256:85173b5f80a762aa6cc562136c703e0a07d1df609adde5eaff77d1770a9ab822`
4. 线上 Web 实际提供的前端入口资源 `/assets/app-g_jDepzM.js` 同时包含上述 revision 与 digest，且不再包含旧修订 `0eec325f`；
5. 输出：`MANIFEST_PARITY_OK`；
6. 同机 `supervision-business-supervision-business-1` 状态为 `Up (healthy)`。

---

## 4. 说明与局限

- 客户端编译清单与后端 runtime manifest 的 revision、digest 已完全一致，`compareBuildManifests` 返回 `match`，版本漂移横幅不再触发。
- 本轮未执行真实浏览器截图/交互 E2E；验证依据为线上 HTTP 静态资源内容、API runtime manifest 与 manifest 一致性检查。
- 后续发布若更新 API 契约或代码修订，需在构建 Web 镜像前显式设置本次 `SOURCE_REVISION` 并重新执行 `node scripts/build-edition.mjs --edition items`，避免再次打包旧的 `build-manifest.ts`。

---

## 5. 结论

“发现新版本部署”横幅残留问题已定位并修复，线上 Web 已替换为 revision/digest 与 API 完全一致的 `synapse/web:98788a1-r2` 镜像。
