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

## 数据链路

看板与台账不再使用内存模拟数据，统一通过 Synapse 同源代理访问新业务服务：

| 页面能力 | 代理路径 | 上游服务 |
|---|---|---|
| 督办任务、批次、统计、导出 | `/api/v1/integrations/supervision/biz/agent/teable/my/*` | `http://supervision-business-v2:8020` |
| 通讯录人员搜索 | `/api/v1/integrations/supervision/user/contacts/entries` | Synapse 本地人员目录 |
| 附件上传与签名下载 | `/api/v1/integrations/supervision/file/*` | Synapse 本地文件服务 |

代理只放行上述路径前缀，并要求 Synapse 登录态。服务端移除请求体中的 `user_id`、
`user_email` 和 `tenant_id`，统一注入当前 Synapse 用户 UUID；业务服务再通过统一身份服务
解析人员资料。浏览器和业务服务都不需要 AI+ 数字 ID。

上游地址、超时和上传上限通过 `SUPERVISION_BIZ_BASE_URL`、
`SUPERVISION_HTTP_TIMEOUT_SECONDS`、`SUPERVISION_MAX_UPLOAD_BYTES` 配置。
`SUPERVISION_USER_BASE_URL`、`SUPERVISION_FILE_BASE_URL` 仅在需要临时切回外部服务时使用，
当前环境留空。签名下载默认有效期由 `SUPERVISION_SIGNED_URL_TTL_SECONDS` 控制，
外部公开地址可由 `SUPERVISION_PUBLIC_BASE_URL` 固定。

`task-stats` 当前 `total_tasks=29`，但事项状态和进度评价来源字段为空，因此各状态卡为 0；
这是 Teable 数据待补齐，不是接口未接通。完整接口矩阵、部署和验证证据见
[督办看板与台账迁移交接](../../../docs/verification/supervision-business-v2-20261210.md)。
