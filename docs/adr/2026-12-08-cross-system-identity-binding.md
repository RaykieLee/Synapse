# ADR: Synapse 本地用户与 AI+ / 野火 ID 的关联方案

- 状态：待实施
- 日期：2026-12-08
- 范围：`ExternalObjectBinding` / `SocialClient` / 目录同步与登录链路

## 1. 背景

Synapse 需要在本地同时持有三类外部 ID：

| 系统 | ID 形态 | 用途 | 权威来源 |
| --- | --- | --- | --- |
| Keycloak (OA) | UUID `sub` | OIDC 登录身份 | Keycloak |
| AI+ 后台 | 19 位数字 | 调用 Sherry 督办接口、签发 Teable 用户级 PAT | AI+ `u_user.user_id` |
| 野火 IM | `ap_{aiplusUserId}` / `n_{aiplusUserId}` | IM 通道 | AI+ `u_user.im_user_id`（`U20261119001` 起落库） |

当前的三个硬事实：

1. `ExternalObjectBinding` 的唯一约束是 `(connection_id, object_type, external_id)`，**天然支持同一对象在不同系统有不同 ID**。
2. `_resolve_or_create_identity` 复用已有用户时**只按 email 匹配**，email 冲突直接抛 `EMAIL_CONFLICT`(409)。
3. `_disable_owned_membership` 已有保护：用户在别的连接上仍有有效绑定时，不禁用其租户成员资格。

## 2. 决策

### 2.1 不新建表，用「一个连接一类来源」

每个外部系统建成一个独立的 `SocialClient`，各自持有自己的 binding：

| `connection.code` | `protocol` | `object_type` | `external_id` | 写入方 |
| --- | --- | --- | --- | --- |
| `enterprise-oa` | `oidc` | `user` | Keycloak `sub` | 已有，OIDC 回调 |
| `aiplus` | `oidc` | `user` | 19 位 AI+ ID | 新增，AI+ 目录连接器 |
| `wildfire` | `oidc` | `user` | 野火 `im_user_id` | 新增，野火目录连接器 |

**禁止**把 AI+ ID 或野火 ID 塞进 `enterprise-oa` 那一行的 `metadata_json`：查询要解 JSON、无法建唯一索引、无法按系统单独禁用。

### 2.2 跨系统对齐键是 `user_no`（工号），不是 `external_id`

三条 binding 的 `internal_id` 都指向同一个 `user.id`。匹配顺序固定为：

```
(connection, external_id)  ->  已有 binding，直接复用
(user_no)                  ->  同工号，关联到同一 user
(email)                    ->  仅作兜底，且必须无冲突
(auto_provision)           ->  前面都 miss 才建号
```

`user_no` 是唯一在三个系统里都稳定的值。Keycloak 重建后 `sub` 会变，AI+ ID 和野火 ID 各自独立演进，只有工号不变。

### 2.3 优先走 OIDC 拿 ID，而不是 Admin API 反查

AI+ 的 `OidcLoginResp` 是**唯一一个同时返回 `userId` 和 `imUserId` 的接口**：

```json
{ "userId": "...", "imUserId": "...", "tenantId": "...", "accessToken": "..." }
```

因此推荐路径：Synapse 完成 Keycloak OIDC 回调后，用同一套身份再调一次 AI+ 的 `POST /auth/oidc/token`，把返回的 `userId` 和 `imUserId` 分别写入 `aiplus` 和 `wildfire` 两个 binding。

好处：

- 一次登录同时补齐三个 ID，无需额外批量任务。
- 复用现有 OIDC 信任链，不引入新的凭据。
- 用户首次登录即完成关联，符合 `auto_provision` 语义。

代价：登录链路多一次外部调用。必须做到**失败可降级**——AI+ 不可用时只写 `enterprise-oa`，不阻断登录。

### 2.4 AI+ / 野火连接器不参与「建号」，只做「补绑定」

这是与现有 `directory_sync` 最大的差异。原因：

- AI+ 和野火的用户集合是 OA 的**子集**，且 `ExternalPerson` 要求 email 必填。
- 若允许这两个连接建号，`_resolve_or_create_identity` 的 email 冲突检查会把同一个人判成 `EMAIL_CONFLICT`。

因此新增连接器必须：

1. `allow_create=False`。
2. 匹配顺序：`user_no` -> `email`（仅当无冲突）-> 否则标记 `unlinked`，不建号。
3. 不写 `department` / `post` membership（那是 OA 的职责）。
4. `source_managed=False`，避免触发 `_disable_owned_membership` 的禁用逻辑。

### 2.5 解析方向

对外提供单一查询入口，隐藏三 ID 细节：

```python
resolve_external_ids(user_id) -> {
    "keycloak_sub": str | None,
    "aiplus_user_id": int | None,      # 19 位
    "wildfire_user_id": str | None,    # ap_xxx
    "employee_no": str | None,         # user_no
}
```

反向解析（外部 ID -> Synapse user）同样按 connection 分发，不允许跨 connection 猜。

## 3. 实施顺序

| 阶段 | 内容 | 可独立验证 |
| --- | --- | --- |
| P1 | 新增 `aiplus` / `wildfire` 两个 `SocialClient` 记录（`sync_enabled=false`，先不跑同步） | 是 |
| P2 | OIDC 回调里追加 AI+ `/auth/oidc/token` 调用，写入两个 binding（失败降级） | 是，登录一次即可看到 |
| P3 | 新增 `resolve_external_ids` 服务 + 管理端「外部账号」页展示三列 | 是 |
| P4 | 实现 AI+ / 野火目录连接器（`allow_create=False`），用于全量补齐历史用户 | 是 |
| P5 | Sherry 网关改用 `resolve_external_ids` 取 19 位 ID | 依赖 P3 |

## 4. 风险与待确认

| 项 | 说明 |
| --- | --- |
| AI+ 接口鉴权 | `/internal/agent/*` 需 Agent JWT（`tenantId + agentId + nonce + timestamp` 做 HMAC-SHA256）。需向 AI+ 侧申请 `agentId`/`secret`。 |
| `get-by-mattermost-user-id` 陷阱 | 该接口查 `u_user.mattermost_user_id`，**不是**新加的 `im_user_id`。野火 ID 反查需先确认写入列，否则会查空。 |
| 88 个无邮箱用户 | 仍无法关联（`ExternalPerson` 强制 email）。按既定决策先不同步。 |
| `SocialClient.protocol` | 现有取值 `social` / `oidc`。AI+ 走 OIDC 可复用 `oidc`；若后续要接纯 Admin API 同步，需新增枚举值，涉及 DB 约束变更。 |
| 租户隔离 | `ExternalObjectBinding.tenant_id` 必填。多租户场景下需确认 AI+ 的 `tenantId` 与 Synapse 租户的映射关系。 |

## 5. 被否决的方案

**在 `user` 表加 `aiplus_user_id` / `wildfire_user_id` 列。**
每接一个外部系统就要改一次表结构、发一次迁移；且无法表达「同一用户在多个租户下有不同外部 ID」。`ExternalObjectBinding` 已经是为这个场景设计的。

**用 `metadata_json` 存多系统 ID。**
无法建唯一索引，无法按系统查询/禁用，且 JSON 路径查询在 PostgreSQL 上性能与可维护性都差。

**让 AI+ 连接参与建号。**
会与 OA 连接抢「谁先建号」，且 email 冲突检查会把同一个人判成冲突。建号职责必须单一，归 OA（或 auto_provision）。
