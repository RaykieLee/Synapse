# 跨系统身份查询接口验证记录

日期：2026-12-09。代码提交 `b7ac8c77f668537435e31837e3afd7a6d2e596de`，按用户要求仅本地 commit，未 push。交接说明见 [实现文档](../implementation/identity-lookup-handover.md)。

## 实现范围

- 新增 `POST /api/v1/integrations/identity/{tenant_id}/convert`，完成 Synapse、当前 Keycloak 连接、AI+、野火及其他已配置连接之间的 ID 转换。
- 新增 `POST /api/v1/integrations/identity/{tenant_id}/person`，按上述任一 ID 返回本地姓名、邮箱、手机号、头像、主部门及全部可用 ID。
- 两个接口无 Bearer 鉴权，使用租户系统参数 `integration.identity.allowed_ips` 做 IP/CIDR 白名单；默认 `[]`，缺失、空值、非法值均拒绝。
- 查询复用 `ExternalObjectBinding` 与本地 `User`/`TenantMembership`，无新表、无迁移。要求连接启用、对象 `linked` 且 `external_enabled`，人员及租户成员均启用。
- 野火未配置实际连接时，按 `ap_` + AI+ 19 位 ID 派生并标记 `provenance=derived`；不推断 `apb_` 机器人、`n_` 登录名或旧 Mattermost ID。配置 `wildfire` 连接后只使用已落库绑定，不再派生。
- 接口拒绝 `Forwarded`、`X-Forwarded-For`、`X-Real-IP`，防止伪造来源；成功响应 `Cache-Control: no-store`。操作审计按路径中的已核定租户记录，不记录请求体和人员响应。

## 自动测试

在基于最终镜像的临时容器内挂载独立测试文件执行，不触碰生产测试夹具。

```text
34 passed, 1 warning in 1.67s
```

覆盖：IPv4/IPv6/CIDR、IPv4-mapped IPv6、空/非法/全放行网段拒绝、四类 ID 查询、16 组转换、大整数保持字符串、未知/停用/跨租户/歧义处理、目标缺失、野火派生与实际绑定切换、无 Bearer、代理头拒绝、租户 UoW 进入与清理、响应不含密码和原始 metadata。`ruff check` 与 `git diff --check` 通过；唯一提示是现有 anyio 插件对 pytest 10 的弃用警告。

使用生产 `synapse_runtime`（非 superuser、非 bypassrls）做真实数据只读回归：

```text
active_people_all_ids_roundtrip = 329
total_aiplus_bindings = 329
cross_tenant_negative_and_scope_cleanup = passed
```

329 名启用人员均能用 AI+ ID 查到本地人员，并对其返回的每个可用 ID 反向查到同一 `user_id`；均返回邮箱和手机号。跨租户查询本地 User UUID 失败，UoW 退出后无租户上下文残留，事务最终回滚。

## 线上 HTTP 验证

从允许的服务器本机调用，未携带 Authorization：

```json
{
  "conversion_pairs_without_auth": 16,
  "numeric_id_rejected": true,
  "openapi_no_bearer_security": true,
  "other_tenant_denied": true,
  "person_queries_without_auth": 4,
  "spoofed_forwarding_headers_denied": 6,
  "unknown_source_404": 2,
  "unknown_target_404": true
}
```

- 同一名已同步人员的 Synapse UUID、Keycloak sub、AI+ ID、派生野火 ID 四种输入均返回同一人员，邮箱、手机号、部门一致。
- 四种来源到四种目标的 16 组转换全部成功，转换响应不含邮箱和手机号。
- 两个接口在 OpenAPI 中均无 security requirement，实际请求未带 Bearer 仍返回 200。
- 未知来源返回 404 `IDENTITY_NOT_FOUND`，未知目标返回 404 `TARGET_IDENTITY_NOT_FOUND`，其他租户返回 403 `IDENTITY_IP_DENIED`，数字型 AI+ ID 返回 422。
- 携带任一代理转发头返回 403 `IDENTITY_IP_DENIED`。
- 非白名单开发机直连两个接口均返回 403 `IDENTITY_IP_DENIED`。

白名单实际值已核为 `["172.16.198.70","172.16.198.71"]`，`value_type=json`、`is_public=false`；系统参数页可编辑该值。验证产生的操作审计记录 33 条，租户归属正确。

## 部署与故障处理

部署目录 `/opt/docker/dockercompose/Synapse`，最终镜像 `synapse/api:identity-lookup-20261209`，原 Compose 备份 `docker-compose.yml.before-identity-lookup-20261209`。

首次增量镜像仅替换源码、沿用旧构建清单，启动校验发现 OpenAPI 哈希与清单不一致；立即回滚到 `synapse/api:directory-profile-20261209`，API 恢复 healthy。随后用最终代码提交重新生成 `/app/build/build-manifest.json`，在临时容器验证完整 `app.main` 导入、清单匹配及两条无鉴权路由，再构建并发布最终镜像。故障期间没有修改数据库结构或删除数据。

最终状态：

```text
synapse-api-1                running healthy restarts=0
synapse-directory-worker-1   running         restarts=0
synapse-schedule-worker-1    running         restarts=0
health_http=200
deployed_source_hashes_match=True
```

API、directory-worker、schedule-worker 均使用同一最终镜像；前端、PostgreSQL、Redis 和其他已有服务未重建。五个后端变动文件的容器内 SHA-256 与本机一致。

## 局限与后续

- 未执行完整 PostgreSQL 管理员/RLS 测试套件；已完成受限 `synapse_runtime` 下的 329 人读回归、跨租户负向和 UoW 清理。完整隔离回归仍应纳入后续发布门禁。
- 野火 ID 当前为派生值，不是已验证的野火账号绑定。野火正式开通后应创建 `wildfire` 连接并同步实际 ID，接口会自动停止派生。
- 118 名无有效邮箱人员继续跳过同步；本次接口不会为未同步人员虚构资料。
- 线上 HTTP 仅对一名样例人员做四来源和 16 组互换，全量 329 人使用应用服务层验证。未做高并发和性能压测。
- 白名单按 TCP 对端地址判断；如未来经反向代理调用，必须先设计可信代理链，不能简单允许转发头。当前设计明确不支持经现有前端 Nginx 调用。
- 本次仅本地 commit，未推送远端；交接方如需在另一台机器复现，应从本地仓库导出该提交。
