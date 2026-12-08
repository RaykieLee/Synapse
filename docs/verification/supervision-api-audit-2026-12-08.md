# 督办业务 API 盘点

检查对象：`172.16.198.71:18001` 上现有 `sherry-dev` 容器。该服务报告版本 `2.0.10`，`/health` 在提供 `X-User-Id` 后返回健康状态。本文只记录 API 契约，不包含业务记录或用户名单。

## 已提供的业务接口

OpenAPI 共列出 23 个督办接口，均为 JSON 请求；Excel 导出另外返回二进制文件。

| 功能 | 接口 |
| --- | --- |
| 看板 | `tasks`、`task-stats`、`task-detail`、`task-flow-details`、`filter-options` |
| 个人台账 | `stats`、`batches`、`follow-details`、`follow-history`、`export-excel`、`batch-alias` |
| 跟进与草稿 | `follow-save`、`follow-submit`、`follow-actions`、`follow-reject`、`follow-withdraw`、`follow-polish`、`follow-draft/get`、`follow-draft/save` |
| 人员与转办 | `handler-set`、`transfer-handler-set`、`sub-transfer-handler-set` |
| 附件 | `attachment/download-url` |

完整路径都位于 `/agent/teable/my/` 下。服务按 `{ok, ...}` 返回 JSON；它不使用当前独立前端所期待的 AI+ `{code, message, data}` 外层信封。

## 接入限制

- OpenAPI 没有 `securitySchemes`。服务要求 `X-User-Id` 请求头，但没有校验 Synapse Bearer Token；健康检查在缺少该头时返回 422，任意非空探测值即可通过健康检查。
- `X-Tenant-Id` 可选，但必须是正整数。当前 Synapse 使用 UUID 租户 ID，不能直接把它当作此服务的租户号。单租户接入应使用 Sherry 已配置的默认租户；多租户启用前需增加明确的租户映射。
- 多数接口要求请求体 `user_id`。部分读取接口允许提供 `user_email`，可以按 Synapse 当前账号邮箱定位；跟进、审批、转办、草稿及部分台账操作仍要求数字型 AI+ 用户 ID。
- `filter-options` 支持事项筛选候选值；人员字段返回 Teable 用户 ID。它不能代替负责转办的 AI+ 用户 ID，也不能替代完整通讯录。
- 前端使用的 `GET /user/contacts/entries` 和 `POST /file/upload` 不在 OpenAPI 中，实测都返回 404。服务只有附件下载 URL 接口，暂不能上传新附件。
- 当前 Synapse 嵌入页面仍使用原项目的内存 mock。直连 `sherry-dev` 会让浏览器自行提交 `X-User-Id` 和 `user_id`，不能作为可信身份边界。

## 推荐接入方式

将 Sherry 调用放在 Synapse API 服务端。API 校验登录 Token、当前租户成员和督办 Workspace 成员身份，再固定目标路由白名单，并由服务端从当前 Synapse 用户及外部身份关联中填充业务邮箱、AI+ 用户 ID 和 Sherry 租户 ID。浏览器不直接连接 Sherry，也不能覆盖这些身份字段。

现有 `ExternalObjectBinding` 已按连接保存来源用户、邮箱和 `user_no`。只有当 `user_no` 已明确映射到 AI+ 的 19 位用户 ID 时才能复用；否则应补充显式的 provider 用户映射，不能把 Keycloak `sub`、Synapse UUID、邮箱或 Teable `usr...` ID 伪装成 AI+ ID。

接入前需落实两项业务配置：

1. 确认 Keycloak 同步的哪个字段与 AI+ 19 位用户 ID 对应，并核对现有绑定是否有唯一、可验证的映射。
2. 确认通讯录和附件上传接口由 Sherry 服务补齐，或明确改用 Synapse 的成员目录和已存在的文件服务。

`18001` 当前映射到宿主机所有网卡。上线前应限制其网络可达范围；Synapse API 只通过现有 Docker 网络访问 `sherry-dev:8001`，不要把这个端口暴露给浏览器。
