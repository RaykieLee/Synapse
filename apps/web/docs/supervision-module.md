# 龙小督督办前端

这个独立前端挂载在 Synapse 工作空间路由 `/w/{workspaceId}/supervision` 下。其原有看板和台账视图通过同源 iframe 保持样式、Redux provider 与 Mattermost 弹层之间的隔离。看板和台账切换由子应用自身控制，也可以用 `?view=board` 或 `?view=panel` 选择初始视图。

## 构建

子应用的可维护源代码位于 `D:/Projects/QS/AI+/product/longxiaodu-supervision-standalone`。在 Synapse 项目内重新生成 `apps/web/public/supervision`：

```powershell
powershell -ExecutionPolicy Bypass -File apps/web/scripts/sync-supervision-module.ps1 `
  -SourceProject 'D:/Projects/QS/AI+/product/longxiaodu-supervision-standalone' `
  -MattermostChannelLicense 'D:/Projects/QS/AI+/product/ai_plus_fontend/webapp/channels/LICENSE.txt'
```

输出资源使用 `/supervision/` 前缀，与 Synapse SPA 和 Docker nginx 一起发布。Mattermost 渠道模块授权文本随发布文件保存在 `LICENSE.txt`。

## 当前数据

这个独立前端仍使用原项目的客户端替身及内存样例数据。此迁移提供统一登录、Synapse 工作空间路由和多用户访问入口；看板数据、跟进操作、附件、导出和人员搜索仍需之后连接其业务服务。本项目后续调整 API 时需把 `src/shims/aiplus_client.ts` 从内存路由替换为真实 transport，并把 `src/shims/actions_aiplus_auth.ts` 与 Mattermost 用户替身接到 Synapse 会话及既有业务身份映射。

目标业务服务的 OpenAPI 盘点与接入限制见 [督办业务 API 盘点](../../../docs/verification/supervision-api-audit-2026-12-08.md)。
