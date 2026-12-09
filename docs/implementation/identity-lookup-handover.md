# 跨系统身份查询接口交接

日期：2026-12-09。复用现有本地用户、外部连接和绑定表，无新表、无数据库结构迁移。基线提交 `b2c9e28ebe567ad8d82457e96fdef303c782b8a0`；搜索字段修复提交 `2bfe5fb`，白名单开关见本轮后续提交。

## 接口与调用范围

后端基址：`http://172.16.198.71:8010/api/v1`。

当前租户：`00000000-0000-4000-8000-000000000001`。

| 用途 | 方法与路径 | 请求体 |
| --- | --- | --- |
| ID 转换 | `POST /integrations/identity/{tenant_id}/convert` | `system`、`id`、`target_system` |
| 人员信息及全部可用 ID | `POST /integrations/identity/{tenant_id}/person` | `system`、`id` |
| 人员模糊查询列表 | `POST /integrations/identity/{tenant_id}/users/search` | `keyword`、`page`、`page_size` |

三个接口均无需 Authorization；必须由白名单 IP 直连后端端口。请求体禁止额外字段，所有 ID 必须传 JSON 字符串，19 位 AI+ ID 不得传数字。

`system` / `target_system` 的含义：

| 值 | 标识 |
| --- | --- |
| `synapse` | 本地 User UUID，保留系统名 |
| `enterprise-oa` | 当前 Keycloak 连接的 sub，对应已存外部绑定的 external_id |
| `aiplus` | AI+ 后台用户 ID 字符串 |
| `wildfire` | 野火用户 ID；当前没有独立已确认绑定，使用 `ap_` + AI+ ID 派生 |
| 其他连接 code | 该租户 SocialClient.code 对应的已关联人员 external_id |

新增来源用各自唯一的连接 code 查询，不把所有 Keycloak 实例混在一个名称空间。匹配仅使用落库映射，不依靠邮箱、手机号、工号猜测或实时访问上游。未同步、未绑定、停用、冲突对象均不作为有效外部输入。部门取当前租户成员的 department_id，不读取全局 User 上的历史部门字段。

## 调用示例

以下人员 ID 与资料均为示例，需换成真实已绑定 ID。示例命令在获准的 `.70` / `.71` 服务主机执行，不经过前端代理。

```bash
curl -sS -X POST \
  http://172.16.198.71:8010/api/v1/integrations/identity/00000000-0000-4000-8000-000000000001/convert \
  -H 'Content-Type: application/json' \
  -d '{"system":"wildfire","id":"ap_2080000000000000001","target_system":"aiplus"}'
```

```json
{
  "tenant_id": "00000000-0000-4000-8000-000000000001",
  "user_id": "11111111-1111-4111-8111-111111111111",
  "identities": [
    {"system": "aiplus", "id": "2080000000000000001", "provenance": "binding"}
  ]
}
```

```bash
curl -sS -X POST \
  http://172.16.198.71:8010/api/v1/integrations/identity/00000000-0000-4000-8000-000000000001/person \
  -H 'Content-Type: application/json' \
  -d '{"system":"aiplus","id":"2080000000000000001"}'
```

```json
{
  "tenant_id": "00000000-0000-4000-8000-000000000001",
  "user_id": "11111111-1111-4111-8111-111111111111",
  "full_name": "示例人员",
  "email": "person@example.com",
  "mobile": "13800000000",
  "avatar_url": null,
  "department_id": null,
  "identities": [
    {"system": "aiplus", "id": "2080000000000000001", "provenance": "binding"},
    {"system": "enterprise-oa", "id": "example-keycloak-sub", "provenance": "binding"},
    {"system": "synapse", "id": "11111111-1111-4111-8111-111111111111", "provenance": "local"},
    {"system": "wildfire", "id": "ap_2080000000000000001", "provenance": "derived"}
  ]
}
```

`provenance=local` 是本地 ID，`binding` 是已落库绑定，`derived` 是规则派生。派生野火 ID 仅表示 ID 规则对应，不证明野火账号已开通。拒绝 `apb_` 机器人 ID、`n_` 登录名和旧 Mattermost ID 的自动推断。一旦租户配置了 `wildfire` 连接，即停用派生回退，改为仅接受和返回启用且 linked 的实际野火绑定；即便连接停用也不会被派生绕过。

转换接口只返回目标系统的 `identities`，不返回邮箱、手机号等资料。同一人员在目标系统存在多条有效绑定时返回全部，调用方不能无条件取第一项。一个输入映射到多个人员时返回 409，不自动选择。人员详情返回可用身份列表及白名单字段，不暴露密码、token、连接密钥或原始 metadata。

## 人员模糊查询

Synapse 本地没有独立 `username` 列；返回的用户名取自已启用、`linked` 且 `external_enabled` 的外部绑定 `external_username`。当前 Keycloak 同步会写入该字段，AI+ 对齐也复用同一用户名。

`keyword` 会同时匹配以下字段，均为大小写不敏感的包含匹配：

- 外部绑定的用户名、外部 ID、邮箱、显示名、工号
- 本地用户的姓名、邮箱、手机号
- 当前租户主部门名称
- 当前租户全部岗位名称
- `ap_` + AI+ ID 形式的派生野火 ID

`%`、`_` 和反斜杠会按字面量转义，不会变成通配符。默认每页 20 条，`page` 从 1 开始，`page_size` 最大 100。

```bash
curl -sS -X POST \
  http://172.16.198.71:8010/api/v1/integrations/identity/00000000-0000-4000-8000-000000000001/users/search \
  -H 'Content-Type: application/json' \
  -d '{"keyword":"zhang","page":1,"page_size":20}'
```

```json
{
  "tenant_id": "00000000-0000-4000-8000-000000000001",
  "keyword": "zhang",
  "total": 1,
  "page": 1,
  "page_size": 20,
  "items": [
    {
      "user_id": "11111111-1111-4111-8111-111111111111",
      "username": "zhangsan",
      "full_name": "张三",
      "email": "zhangsan@example.com",
      "mobile": "13800000000",
      "avatar_url": null,
      "department": {"id": "22222222-2222-4222-8222-222222222222", "name": "研发部", "code": "RD"},
      "posts": [{"id": "33333333-3333-4333-8333-333333333333", "name": "工程师", "code": "ENG"}],
      "identities": [
        {"system": "aiplus", "id": "2080000000000000001", "provenance": "binding"},
        {"system": "enterprise-oa", "id": "example-keycloak-sub", "provenance": "binding"},
        {"system": "synapse", "id": "11111111-1111-4111-8111-111111111111", "provenance": "local"},
        {"system": "wildfire", "id": "ap_2080000000000000001", "provenance": "derived"}
      ]
    }
  ]
}
```

结果按用户名排序，只返回当前租户内账号启用、租户成员启用、且至少有一条有效外部用户名绑定的已同步人员。`department` 是该成员的主部门；`posts` 是该成员当前租户的全部岗位，按岗位排序和创建时间稳定输出。`identities` 与人员详情接口使用同一规则，野火仍按实际绑定优先、无实际连接时才派生。查不到时返回 200、`total=0`、`items=[]`，不返回 404。没有 `external_username` 的人员不会被该接口命中；当前已同步人员均有用户名。

## IP 白名单配置

管理页：**系统管理 → 系统参数**，现有页面路由 `/infra/settings`。选择当前租户，搜索参数：

```text
integration.identity.ip_allowlist_enabled
```

名称「身份查询接口 IP 白名单开关」，分组 `integration`，类型 `bool`，默认 `true`。设为 `false` 时三个身份接口允许任意来源 IP；设为 `true` 或删除该参数时恢复白名单校验。修改后每次请求实时读取，无需重启。当前环境按业务要求临时设为 `false`，恢复时改为 `true` 即可。

需要限制来源时，再配置：

```text
integration.identity.allowed_ips
```

名称「身份查询接口 IP 白名单」，分组 `integration`，类型 `json`，非公开参数。管理权限沿用 `system:setting:list` / `system:setting:update`。值为 JSON 字符串数组：

```json
["172.16.198.70", "172.16.198.71"]
```

上线时仅为当前租户初始化已知服务主机；已有配置会保留。开关为 `true` 且其他租户缺少 `allowed_ips` 时拒绝；新租户默认 `[]`，不复制当前租户的放行配置。保存后每次请求实时读取，无需重启。

支持单个 IPv4、IPv6、CIDR；IPv4-mapped IPv6 地址按 IPv4 处理。空数组、非法配置、非数组、任意非法条目、`0.0.0.0/0`、`::/0` 一律拒绝。不要放行整个 Docker 网段，需按应用实际来源配置。

来源校验采用 TCP 对端地址。开关为 `true` 时，请求携带 `Forwarded`、`X-Forwarded-For` 或 `X-Real-IP` 任意一个头会拒绝，避免把任意代理头当作可信来源；开关为 `false` 时不做 IP 判断，也不再拦截这些头，允许经网关调用。若业务部署在容器中，需确认出站 NAT 后源 IP；不命中时先核对网络路径，再由管理员更新所需的精确 IP。

租户 UUID 只是路由选择，不能授予访问权限：白名单开关为 `true` 时必须命中**该租户自己的**白名单；开关为 `false` 时允许任意来源 IP。之后必须同时满足 User 启用、租户生命周期有效、TenantMembership 启用。数据库查询在 PlatformTenantUnitOfWork 内执行，使用 ORM tenant 过滤及现有 PG RLS。成功响应设置 `Cache-Control: no-store`。访问记录复用现有操作审计，已放行请求按核定租户记录，不记录请求体与人员响应。

## 错误处理

沿用全站错误信封 `{"code":"...","message":"...","details":{}}`。

| HTTP | code | 说明 |
| --- | --- | --- |
| 403 | `IDENTITY_IP_DENIED` | 白名单开启时的非放行来源、参数缺失/非法，或存在代理转发头 |
| 404 | `IDENTITY_NOT_FOUND` | 输入未知、绑定/连接停用、账号/租户成员不可用或不属于该租户 |
| 404 | `TARGET_IDENTITY_NOT_FOUND` | 人员有效，但没有目标系统的可用 ID |
| 409 | `IDENTITY_AMBIGUOUS` | 输入对应多个本地用户 |
| 422 | `VALIDATION_ERROR` | 缺少字段、ID 非字符串、非法租户 UUID 或多余字段 |

用户名查询无结果属于正常空结果，返回 200；只有白名单、租户或参数错误才返回 403/422。接口为本地查询；上游数据缺失不会被编造。尚未同步的无有效邮箱人员继续跳过。同步调度和手机号字段补齐沿用前一轮实现，部门继续启用。

## 发布与回滚

部署目录：`/opt/docker/dockercompose/Synapse`。

本次后端镜像：`synapse/api:identity-allow-any-ip-20261209`。基于 `synapse/api:identity-search-fix-20261209`，加入白名单开关；前端及已有中间件复用，不重建。

搜索字段修复提交：`2bfe5fb`。白名单开关提交见本轮后续提交；镜像内构建清单沿用当前 edition，本轮路由契约未变化，启动校验通过。

**新增接口必须重新生成构建清单。** 在已加载原部署环境的临时容器中，读取原 `/app/build/build-manifest.json` 的 edition，调用 `app.modules.manifest.build_manifest(edition=..., source_revision_override=代码提交完整 SHA)`，将新的 JSON 与源码一起复制进新镜像。不能直接沿用旧清单，也不能关闭启动校验。发布前用临时容器导入 `app.main` 并生成 OpenAPI，确认完整入口和清单匹配。本轮首次增量镜像因沿用旧清单未通过启动校验，已回滚后按此步骤修复并重新发布。

仅更新 API 容器，执行：

```bash
docker compose up -d --no-deps api
```

原 Compose 备份：`docker-compose.yml.before-identity-allow-any-ip-20261209`；上一版备份 `docker-compose.yml.before-identity-search-fix-20261209` 仍保留。回滚时将 API 的 image 改回 `synapse/api:identity-search-fix-20261209`，再执行同一命令；directory-worker、schedule-worker 保持 `identity-search-20261209` 不变。白名单参数可保留。

验收结果、线上正反向调用证据及限制见 [验证记录](../verification/identity-lookup-2026-12-09.md)。
