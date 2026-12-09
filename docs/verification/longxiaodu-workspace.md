# 龙小督督办前端与 MDM 空间成员验收

## 已完成

- `apps/web/public/supervision` 承载独立督办应用生产构建，通过 Synapse 同源静态资源和工作空间路由嵌入。看板、督办台账、原有样式、Redux 模态框和视图切换保持隔离。
- `/_authenticated/w/$workspaceId/supervision` 继承现有 `WorkspaceGuard`。Synapse 侧栏仅在 `loongxiaodu` 工作空间显示「龙小督督办」入口，默认登录页面支持看板和督办面板。
- 租户设置 `login.default_route` 可配置默认 OIDC 连接、自动跳转 OIDC 和登录后首页。该设置通过既有公开租户设置读取、系统参数更新 API 保存。登录错误和自动跳转等待界面保留密码登录入口。
- 用 Keycloak 上同步绑定、用户和租户成员记录进行只读核对，按 Keycloak MDM 已启用成员集合与空间现有成员求差，并通过工作空间批量 API 开通 MDM 账号。

## 线上证据

- 目标空间：`督办空间`，slug `loongxiaodu`，状态 active。
- 目标集合：329 个唯一 MDM 来源、已启用、有邮箱并绑定有效 Synapse 普通账号及活跃租户成员的身份。未获取此条件集合以外的账号。
- 批量结果：新加入 308 人，已有成员跳过 21 人，目标空间的 active 成员总数为 330 人（包含原有空间 owner）。所有 MDM 人员使用 `member` 协作角色。
- Synapse 前端 TypeScript 与生产构建通过。独立子应用 TypeScript 与生产构建通过，资源以 `/supervision/` 公共前缀构建。
- Mattermost 渠道源码授权文本随发布资源保留在 `apps/web/public/supervision/LICENSE.txt`。可用 [重建脚本](../../apps/web/scripts/sync-supervision-module.ps1) 更新独立前端资源。

## 范围与限制

- 本文记录工作空间与静态嵌入的初始验收。督办业务接口已于 2026-12-09 切换为 `172.16.198.70` 的真实服务，见 [督办真实接口接入验收](supervision-real-integration-2026-12-09.md)。
- 实际使用页面前，将 `login.default_route` 设置为默认连接 `enterprise-oa`、首页 `/w/7cc523be-aff1-486c-8389-de19336d6e30/supervision?view=board`，并开启 OIDC 自动跳转。多个连接存在时可指定编码，避免无配置时选择错误身份源。
