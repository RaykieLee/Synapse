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

看板与台账不再使用内存模拟数据，统一通过 Synapse 同源代理访问 `172.16.198.70` 上已有的业务服务：

| 页面能力 | 代理路径 | 上游服务 |
|---|---|---|
| 督办任务、批次、统计、导出 | `/api/v1/integrations/supervision/biz/agent/teable/my/*` | `http://172.16.198.70:8084` |
| 通讯录人员搜索 | `/api/v1/integrations/supervision/user/contacts/*` | `http://172.16.198.70:8081` |
| 附件上传 | `/api/v1/integrations/supervision/file/*` | `http://172.16.198.70:8082` |

代理只放行上述路径前缀，并要求 Synapse 登录态。服务端优先按当前用户的 `aiplus` 外部身份绑定解析 AI+ 用户 ID，缺失时再用邮箱在 `.70` 通讯录反查；随后注入可信的 `X-User-Id` 和 `X-Tenant-Id`，并移除前端请求体中的 `user_id`，避免前端伪造经办人。上游地址、超时和上传上限通过 `SUPERVISION_BIZ_BASE_URL`、`SUPERVISION_USER_BASE_URL`、`SUPERVISION_FILE_BASE_URL`、`SUPERVISION_HTTP_TIMEOUT_SECONDS`、`SUPERVISION_MAX_UPLOAD_BYTES` 配置。

上游 `task-stats` 缺少「事项状态」统计字段时，代理会用真实的 `tasks` 和 `batches` 数据派生指标，并返回 `X-Supervision-Stats-Source: derived`；上游恢复后自动使用原始统计。事项状态按截止时间推导为正常、风险（7 天内）或逾期，行级 `item_status`、`progress` 仍以上游返回为准，不伪造前端数据。

未在 `.70` 通讯录建立 AI+ 身份的用户会收到 `409 AIPLUS_IDENTITY_NOT_LINKED`，需要先补齐通讯录或 `aiplus` 外部身份绑定。上游接口盘点见 [督办业务 API 盘点](../../../docs/verification/supervision-api-audit-2026-12-08.md)，真实接入与部署证据见 [督办真实接口接入验收](../../../docs/verification/supervision-real-integration-2026-12-09.md)。
