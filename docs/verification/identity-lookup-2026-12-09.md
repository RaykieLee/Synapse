# 跨系统身份查询接口验证记录

日期：2026-12-09。基线提交 `b2c9e28ebe567ad8d82457e96fdef303c782b8a0`，前置提交 `b7ac8c77f668537435e31837e3afd7a6d2e596de`；搜索字段修复见本轮后续提交。交接说明见 [实现文档](../implementation/identity-lookup-handover.md)。

## 实现范围

- 新增 `POST /api/v1/integrations/identity/{tenant_id}/convert`，完成 Synapse、当前 Keycloak 连接、AI+、野火及其他已配置连接之间的 ID 转换。
- 新增 `POST /api/v1/integrations/identity/{tenant_id}/person`，按上述任一 ID 返回本地姓名、邮箱、手机号、头像、主部门及全部可用 ID。
- 新增 `POST /api/v1/integrations/identity/{tenant_id}/users/search`，按用户名、姓名、邮箱、手机号、外部 ID、部门或岗位做大小写不敏感模糊查询，返回用户名、邮箱、手机号、主部门、岗位及全部可用 ID。
- 三个接口无 Bearer 鉴权。租户系统参数 `integration.identity.ip_allowlist_enabled` 控制白名单开关，默认 `true`；开启时使用 `integration.identity.allowed_ips` 做 IP/CIDR 白名单，默认 `[]`，缺失、空值、非法值均拒绝。关闭开关后允许任意来源 IP，但仍拒绝代理转发头。
- 查询复用 `ExternalObjectBinding` 与本地 `User`/`TenantMembership`，无新表、无迁移。要求连接启用、对象 `linked` 且 `external_enabled`，人员及租户成员均启用。
- 野火未配置实际连接时，按 `ap_` + AI+ 19 位 ID 派生并标记 `provenance=derived`；不推断 `apb_` 机器人、`n_` 登录名或旧 Mattermost ID。配置 `wildfire` 连接后只使用已落库绑定，不再派生。
- 接口拒绝 `Forwarded`、`X-Forwarded-For`、`X-Real-IP`，防止伪造来源；成功响应 `Cache-Control: no-store`。操作审计按路径中的已核定租户记录，不记录请求体和人员响应。

## 自动测试

在基于最终镜像的临时容器内挂载独立测试文件执行，不触碰生产测试夹具。

```text
53 passed, 4 warnings in 0.31s
```

覆盖：IPv4/IPv6/CIDR、IPv4-mapped IPv6、空/非法/全放行网段拒绝、四类 ID 查询、16 组转换、大整数保持字符串、未知/停用/跨租户/歧义处理、目标缺失、野火派生与实际绑定切换、用户名模糊查询、通配符转义、分页上限、部门/岗位装配、无 Bearer、代理头拒绝、租户 UoW 进入与清理、响应不含密码和原始 metadata。`ruff check` 与 `git diff --check` 通过；唯一提示是现有 anyio 插件对 pytest 10 的弃用警告。

白名单开关测试覆盖：`true/1/yes/on` 视为开启，`false/0/no/off` 视为关闭，缺失或非法值按安全默认 `true` 处理；关闭后非白名单来源可访问，`X-Forwarded-For` 也放行。

## 白名单临时关闭（2026-12-09）

按业务要求，当前租户的 `integration.identity.ip_allowlist_enabled` 已设为 `false`，三个接口暂时允许任意来源 IP。`integration.identity.allowed_ips` 原配置保留，恢复时把开关改回 `true` 即可，无需重启。

验证方式：从不在白名单内的开发机直接请求 `http://172.16.198.71:8010`，`users/search=200`、`person=200`、`convert=200`；携带 `X-Forwarded-For` 也返回 200。搜索 `张成凯` 仍返回完整邮箱、手机号、部门、岗位和四类 ID。恢复开关为 `true` 后，非白名单来源和代理转发头都会重新返回 403。

## 搜索字段扩展（2026-12-09 修复）

线上回归发现 `users/search` 只匹配 `ExternalObjectBinding.external_username`，因此中文姓名、邮箱、手机号、AI+ ID、派生野火 ID、部门名和岗位名全部返回 0。根因是搜索 SQL 没有把本地 `User`、外部绑定其他字段、`Department`、`Post` 纳入条件。

修复后 `keyword` 同时匹配：绑定用户名/外部 ID/邮箱/显示名/工号、本地姓名/邮箱/手机号、主部门名称、岗位名称，以及 `ap_` + AI+ ID 的派生野火 ID。查询仍限制当前租户、启用连接、`linked`、`external_enabled`、启用成员和启用账号；`%`、`_`、反斜杠保持字面量转义。

真实数据 HTTP 回归（从 `172.16.198.71` 直连，未带 Authorization）：

```text
zhangchengkai           total=1
ZHANGCHENGKAI           total=1
chengkai                total=2
张成凯 / 张成 / 成凯      total=1
张                       total=24
zhangchengkai@lgdg.cc   total=1
lgdg.cc                 total=295
18575504003 / 1857550   total=1
2069970970561540097     total=1
ap_2069970970561540097  total=1
产品技术部               total=10
测试工程师               total=19
% / _ / 不存在的人XYZ     total=0
```

`张` 第 2 页返回 4 条，与 `total=24`、`page_size=20` 一致；通配符未放大结果。搜索命中的 `zhangchengkai` 返回邮箱、手机号、部门「产品技术部」、岗位「测试工程师」及 Synapse/Keycloak/AI+/派生野火四类 ID。

使用生产 `synapse_runtime`（非 superuser、非 bypassrls）做真实数据只读回归：

```text
active_people_all_ids_roundtrip = 329
total_aiplus_bindings = 329
cross_tenant_negative_and_scope_cleanup = passed
```

329 名启用人员均能用 AI+ ID 查到本地人员，并对其返回的每个可用 ID 反向查到同一 `user_id`；均返回邮箱和手机号。跨租户查询本地 User UUID 失败，UoW 退出后无租户上下文残留，事务最终回滚。

用户名查询真实数据回归：

```json
{
  "source_bindings": 329,
  "username_search_roundtrips": 329,
  "with_department": 329,
  "with_mobile": 329,
  "with_posts": 327,
  "with_all_four_ids": 328,
  "partial_case_insensitive": true,
  "pagination": true,
  "wildcard_escaped": true,
  "cross_tenant_empty": true
}
```

329 个当前 Keycloak 用户名逐一精确查询均命中对应 `user_id`；唯一子串大写查询能命中样例，验证了大小写不敏感的部分匹配。329 人均返回主部门和手机号，327 人有岗位，328 人具备 Synapse/Keycloak/AI+/野火四类 ID。两处数据差异是来源资料本身缺失，接口未编造；其余字段完整。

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
- 三个接口在 OpenAPI 中均无 security requirement，实际请求未带 Bearer 仍返回 200。
- 未知来源返回 404 `IDENTITY_NOT_FOUND`，未知目标返回 404 `TARGET_IDENTITY_NOT_FOUND`，其他租户返回 403 `IDENTITY_IP_DENIED`，数字型 AI+ ID 返回 422。
- 携带任一代理转发头返回 403 `IDENTITY_IP_DENIED`。
- 非白名单开发机直连三个接口均返回 403 `IDENTITY_IP_DENIED`。

用户名查询线上 HTTP 结果：

```json
{
  "partial_username_search": true,
  "profile_fields": true,
  "department_and_posts": true,
  "identity_count": 4,
  "post_count": 1,
  "empty_result_200": true,
  "page_size_limit": true,
  "spoofed_headers_denied": 3,
  "other_tenant_denied": true,
  "openapi_three_routes_no_security": true
}
```

未携带 Authorization 的部分用户名查询返回 200，结果包含用户名、邮箱、手机号、主部门、岗位和四类 ID；空结果返回 200；`page_size=101` 返回 422；三个代理转发头均返回 403；其他租户返回 403。原 person/convert 接口仍返回 200。非白名单开发机直连三个接口均为 403 `IDENTITY_IP_DENIED`。用户名查询操作审计已按当前租户记录。

白名单实际值已核为 `["172.16.198.70","172.16.198.71"]`，`value_type=json`、`is_public=false`；系统参数页可编辑该值。验证产生的操作审计记录：前两接口 33 条，用户名搜索 9 条，租户归属正确。

## 部署与故障处理

部署目录 `/opt/docker/dockercompose/Synapse`。白名单开关与搜索字段修复后的镜像为 `synapse/api:identity-allow-any-ip-20261209`，Compose 备份 `docker-compose.yml.before-identity-allow-any-ip-20261209`；修复前镜像为 `synapse/api:identity-search-fix-20261209`。

首次增量镜像仅替换源码、沿用旧构建清单，启动校验发现 OpenAPI 哈希与清单不一致；立即回滚到 `synapse/api:directory-profile-20261209`，API 恢复 healthy。随后用最终代码提交重新生成 `/app/build/build-manifest.json`，在临时容器验证完整 `app.main` 导入、清单匹配及无鉴权路由，再构建并发布最终镜像。本次新增用户名查询后再次重新生成清单，最终入口校验确认三条路由、清单 source_revision 与 `b2c9e28` 一致。故障期间没有修改数据库结构或删除数据。

最终状态：

```text
synapse-api-1                running healthy (identity-search-fix-20261209)
synapse-directory-worker-1   running         restarts=0
synapse-schedule-worker-1    running         restarts=0
health_http=200
openapi_http=200
search_keyword_matrix_passed=True
any_ip_users_search=200
any_ip_person=200
any_ip_convert=200
forwarded_header_allowed_when_disabled=200
```

仅重建并替换了 API 容器；directory-worker、schedule-worker 保持 `synapse/api:identity-search-20261209`，前端、PostgreSQL、Redis 和其他已有服务未重建。搜索修复镜像启动后健康检查与 OpenAPI 均返回 200，日志无异常。

## 局限与后续

- 未执行完整 PostgreSQL 管理员/RLS 测试套件；已完成受限 `synapse_runtime` 下的 329 人读回归、跨租户负向和 UoW 清理。完整隔离回归仍应纳入后续发布门禁。
- 野火 ID 当前为派生值，不是已验证的野火账号绑定。野火正式开通后应创建 `wildfire` 连接并同步实际 ID，接口会自动停止派生。
- 人员搜索的返回项仍要求至少一条有效 `external_username` 绑定；当前已同步人员均有该字段。若未来人员没有用户名，仍可通过 ID 查询接口获取，但不会出现在搜索列表中。
- 118 名无有效邮箱人员继续跳过同步；本次接口不会为未同步人员虚构资料。
- 线上 HTTP 仅对一名样例人员做四来源和 16 组互换，全量 329 人使用应用服务层验证。未做高并发和性能压测。
- 白名单按 TCP 对端地址判断；如未来经反向代理调用，必须先设计可信代理链，不能简单允许转发头。当前设计明确不支持经现有前端 Nginx 调用。
- 本轮修复完成后已提交并推送至远端 `loongxiaodu` 分支。
