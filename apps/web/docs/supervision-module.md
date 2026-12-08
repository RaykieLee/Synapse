# 龙小督督办前端

这个前端是 Synapse 单仓内的子应用，源码位于 `apps/supervision`，挂载在 Synapse 工作空间路由 `/w/{workspaceId}/supervision` 下。其看板和台账视图通过同源 iframe 保持样式与 Redux provider 的隔离。看板和台账切换由宿主控制，也可以用 `?view=board` 或 `?view=panel` 选择初始视图。

## 构建

子应用构建产物直接输出到 `apps/web/public/supervision`，随主应用一起发布：

```powershell
cd apps/supervision
npm install
npm run build
```

也可以用 `apps/web/scripts/sync-supervision-module.ps1` 一次完成安装、构建和文档拷贝。输出资源使用 `/supervision/` 前缀，与 Synapse SPA 和 Docker nginx 一起发布。

## Mattermost 依赖

业务组件原本依赖 `@mattermost/components`、`@mattermost/shared`、`@mattermost/compass-icons`。这三个包通过 `file:` 指向另一台机器的 Mattermost 构建产物，不可移植，已由 `apps/supervision/src/shims/mattermost_*` 下的轻量替身取代，覆盖业务实际用到的 `Button`、`WithTooltip`、`GenericModal` 和 5 个图标。业务源码的 import 路径保持不变，别名在 `vite.config.ts` 和 `tsconfig.json` 中配置。

## 当前数据

这个独立前端仍使用原项目的客户端替身及内存样例数据。此迁移提供统一登录、Synapse 工作空间路由和多用户访问入口；看板数据、跟进操作、附件、导出和人员搜索仍需之后连接其业务服务。本项目后续调整 API 时需把 `src/shims/aiplus_client.ts` 从内存路由替换为真实 transport，并把 `src/shims/actions_aiplus_auth.ts` 与 Mattermost 用户替身接到 Synapse 会话及既有业务身份映射。

目标业务服务的 OpenAPI 盘点与接入限制见 [督办业务 API 盘点](../../../docs/verification/supervision-api-audit-2026-12-08.md)。
