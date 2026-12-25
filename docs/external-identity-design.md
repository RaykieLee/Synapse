# 外部身份集成设计（Keycloak oa-1 + 未来多 IdP）

状态：历史调研草案，不再作为实现依据。2026-12-07 的实际约束与实现见 `implementation/oidc-directory-sync-contract.md`；邮箱缺失用户跳过，身份按 issuer+subject 匹配，工号不跨来源自动合并，所有同步写入必须进入租户 UoW。下文保留早期讨论，不能据此配置生产系统。数据源事实见 `keycloak-oa1-sync-handover.md`（下称「交接文档」）。

## 1. 结论先行

当前 Synapse 已有一套可用的单 IdP OIDC 登录链路（PKCE + state + nonce + 一次性 ticket 换会话），但它假设「一个企业、一个 Keycloak、用户预先存在且邮箱必填」。接入 oa-1 会同时撞上三个硬约束：

| 约束 | 现状 | 结论 |
| --- | --- | --- |
| 88 个用户无 email | `User.email` 是 `EmailStr` 且 `unique` 非空 | 必须改模型，否则这批人无法登录 |
| 未来有更多外部 IdP | `OIDC_PROVIDER` 是模块级常量 `enterprise_oidc`，配置全在 `settings.ENTERPRISE_OIDC_*` | 必须把 IdP 从「全局单例」改成「可配置实体」 |
| 组织/岗位数据只在 Keycloak | `Department`/`Post` 需要人工维护 | 需要一条组织同步链路，与登录解耦 |

推荐路线：登录走标准 OIDC（复用现有链路，只做泛化），组织走独立同步任务（不混进登录流程）。

## 2. 现状盘点（代码事实）

### 2.1 已具备的能力

| 能力 | 位置 | 评价 |
| --- | --- | --- |
| OIDC 授权码 + PKCE | `app/api/routes/login.py` 的 `start_enterprise_oidc_login` | 完整，含 S256 |
| state/nonce 防重放 | `EnterpriseOidcAuthorizationState`，落库 + hash | 完整 |
| ID Token 校验 | `app/core/enterprise_oidc.py` 的 `validate_identity_token` | 校验 kid/alg/aud/iss/exp/nonce，算法白名单 |
| 外部身份绑定表 | `EnterpriseOidcIdentity`，`UniqueConstraint(provider, subject)` | 已经是多 IdP 友好的结构 |
| 一次性登录票 | `EnterpriseOidcLoginTicket`，TTL 60s，用后即焚 | 完整 |
| 前端回调 | `login-page.tsx` 读 `enterprise_ticket` 换 token | 完整 |
| 角色映射 | `role_codes_from_claims` + `ENTERPRISE_OIDC_ROLE_MAPPING` | 单 IdP，配置在环境变量 |

### 2.2 必须改的地方

**User.email 是 EmailStr 且 unique（`app/platform/core/identity_models.py:14`）**

88/653 用户没有 email，oa-1 的 `emailVerified` 也是混合值、不可作为激活依据。登录标识必须改为「外部身份优先，email 可选」。

**OIDC_PROVIDER 是常量**

```python
# app/core/enterprise_oidc.py
OIDC_PROVIDER = "enterprise_oidc"
```

`resolve_enterprise_oidc_user()` 里写死 `EnterpriseOidcIdentity.provider == OIDC_PROVIDER`。接第二个 IdP 时，同一个 `sub` 在不同 IdP 下会串号。

**登录时强依赖 email 做 fallback 匹配（`login.py:1314-1318`）**

```python
user = (
    session.get(User, identity.user_id) if identity
    else crud.get_user_by_email(session=session, email=email.strip().lower())
)
```

无 email 的用户在这里直接 403。

**ENTERPRISE_OIDC_REQUIRE_VERIFIED_EMAIL 默认 True**

oa-1 的 `emailVerified` 混合，开着会把大量真实用户挡在门外。

## 3. 目标架构

### 3.1 分层

```text
┌────────────────────────────────────────────────────────────┐
│ 登录（Online，同步链路挂掉也不影响登录）                    │
│  Browser → /login/oidc/{provider_code} → IdP → callback    │
│  → Identity Resolver → User → Synapse JWT                  │
└────────────────────────────────────────────────────────────┘
                        │ 只读 external_identity
┌────────────────────────────────────────────────────────────┐
│ 组织同步（Offline，独立进程/定时任务）                      │
│  Keycloak Admin API → Department / Post / TenantMembership │
│  → OutboxEvent(platform.identity.synced)                   │
└────────────────────────────────────────────────────────────┘
                        │ 写 external_identity
```

两条链路只通过 `external_identity` 表和 `user_id` 解耦：同步负责「人存在、在哪个部门、什么岗位」，登录负责「这次请求是谁」。任何一边挂掉都不影响另一边。

### 3.2 数据模型

#### identity_provider（新增）

```sql
CREATE TABLE identity_provider (
  id                 UUID PRIMARY KEY,
  code               VARCHAR(64)  NOT NULL UNIQUE,
  display_name       VARCHAR(128) NOT NULL,
  protocol           VARCHAR(32)  NOT NULL DEFAULT 'oidc',
  issuer             TEXT         NOT NULL,
  discovery_url      TEXT,
  client_id          VARCHAR(255) NOT NULL,
  client_secret_enc  TEXT         NOT NULL,
  scopes             VARCHAR(255) NOT NULL DEFAULT 'openid email profile',
  claim_mapping      JSONB        NOT NULL DEFAULT '{}',
  role_mapping       JSONB        NOT NULL DEFAULT '{}',
  auto_provision     BOOLEAN      NOT NULL DEFAULT FALSE,
  require_verified_email BOOLEAN  NOT NULL DEFAULT FALSE,
  is_active          BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at         TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ
);
```

要点：

- `client_secret_enc` 用现有 `SYNAPSE_AGENTSCOPE_CREDENTIAL_ENCRYPTION_KEY` 的 Fernet 加密，不落明文。
- `claim_mapping` 把 IdP 的 claim 映射到标准字段，例如 `{"email": "email", "display_name": "name", "employee_no": "user_no"}`。
- `role_mapping` 替代现有 `ENTERPRISE_OIDC_ROLE_MAPPING`，从全局单例变成 per-provider。
- `auto_provision` 控制首次登录是否自动建 `User`（见 3.4）。

#### external_identity（由 EnterpriseOidcIdentity 改造）

```sql
CREATE TABLE external_identity (
  id                 UUID PRIMARY KEY,
  provider_id        UUID NOT NULL REFERENCES identity_provider(id),
  subject            VARCHAR(500) NOT NULL,
  user_id            UUID NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  external_username  VARCHAR(255),
  external_email     VARCHAR(255),
  external_name      VARCHAR(255),
  employee_no        VARCHAR(64),
  raw_claims         JSONB,
  last_login_at      TIMESTAMPTZ,
  created_at         TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ,
  UNIQUE (provider_id, subject)
);
CREATE UNIQUE INDEX uq_external_identity_email ON external_identity (provider_id, external_email) WHERE external_email IS NOT NULL;
CREATE UNIQUE INDEX uq_external_identity_empno ON external_identity (provider_id, employee_no) WHERE employee_no IS NOT NULL;
```

`provider` 从字符串列升级为 `provider_id` 外键，这样「同一集团多个 realm」也不会串。`raw_claims` 必须剔除 `oa_password_hash`（交接文档 6.5）。

#### User 的改动

```python
class UserIdentityBase(SQLModel):
    email: EmailStr | None = Field(default=None, unique=True, index=True, max_length=255)
    username: str = Field(min_length=1, max_length=64, unique=True, index=True)
```

- `email` 改为可空（保留唯一索引，NULL 不参与唯一性）。
- 新增 `username` 作为稳定登录名，oa-1 用户填 `user_no`（如 `QCSZ000425`）。

#### department / post 的外部键

```sql
ALTER TABLE department ADD COLUMN external_source VARCHAR(32);
ALTER TABLE department ADD COLUMN external_key   VARCHAR(128);
CREATE UNIQUE INDEX uq_department_ext ON department (tenant_id, external_source, external_key) WHERE external_key IS NOT NULL;

ALTER TABLE post ADD COLUMN external_source VARCHAR(32);
ALTER TABLE post ADD COLUMN external_key   VARCHAR(128);
CREATE UNIQUE INDEX uq_post_ext ON post (tenant_id, external_source, external_key) WHERE external_key IS NOT NULL;
```

不新建 `employee` / `employee_post` 表。交接文档 7.2 的建议是通用 HR 系统的设计，Synapse 已有 `User` / `TenantMembership` / `UserPost`，重复建表会导致双写不一致，只在现有表加外部键即可。

### 3.3 登录流程

```text
1. GET /api/v1/login/config
   ← { oidc_providers: [{code, display_name, login_url}], ... }

2. 用户点「使用企业 SSO 登录」
   → 只有一个 provider 时直接 302 到 /login/oidc/{code}
   → 多个 provider 时弹选择器，或按邮箱域名 hint 自动选

3. GET /api/v1/login/oidc/{provider_code}
   → 校验 provider.is_active
   → 生成 state/verifier/nonce，落 EnterpriseOidcAuthorizationState（带 provider_id）
   → 302 到 IdP authorization_endpoint

4. IdP → GET /api/v1/login/oidc/{provider_code}/callback?code&state
   → 消费 state（校验 provider_id 一致）
   → 换 token，校验 ID Token
   → resolve_user(provider, claims)
   → 签发一次性 ticket，302 回前端

5. POST /api/v1/login/oidc/exchange {ticket}
   → 换 Synapse JWT（现有逻辑不变）
```

与现状的差异：只把「全局单 IdP」换成「路径里的 provider_code」，其余 PKCE/state/nonce/ticket 机制原样保留。

### 3.4 resolve_user 的匹配策略

按优先级依次尝试，命中即返回：

| 顺序 | 匹配依据 | 说明 |
| --- | --- | --- |
| 1 | `external_identity (provider_id, sub)` | 最可靠，已绑定用户 |
| 2 | `external_identity (provider_id, employee_no)` | sub 变了但工号没变（Keycloak 删库重建） |
| 3 | `User.email`（email 非空且 provider 允许） | 存量本地账号首次绑定 |
| 4 | `auto_provision` 开启则建新用户 | 否则 403 |

`sub` 不稳定问题：交接文档明确 `id` 删除重建会变，所以必须以 `employee_no` 作为跨 IdP 的业务主键，`sub` 只作为 IdP 内的唯一键。

### 3.5 组织同步

不要放进登录流程。理由：

1. 全量同步要 700+ 次请求、1-2 分钟，登录时做会拖垮响应。
2. 同步失败不应导致登录失败。
3. 同步需要 `view-users`/`query-groups` 的 Admin API 权限，登录只需要 OIDC 标准权限，两者权限模型不同。

建议挂到现有 `schedule-worker`（`app/modules/schedule_worker.py`）的 `schedule_handlers` 机制上，或单独跑一个 CLI：

```powershell
uv run python -m app.platform.identity_sync --provider oa-1 --full
```

同步顺序与交接文档 7.1 一致：

```text
1. 递归拉组树  → department（external_key = oa_dept_id）
2. 分页拉用户  → user + external_identity（external_key = user_no）
3. 解析岗位    → post（external_key = oa_post_ids[i]）+ user_post
4. 逐人拉组    → tenant_membership.department_id（主部门）+ 额外部门关联
```

关键取舍：

- 岗位以 `post_id` 为主键，名称只做属性。170 个 ID 对应 159 个名称，按名称合并会丢数据。
- 离职用户不删除，置 `is_active=false` 并保留 `external_identity`，历史会话、审计日志的关联不断。
- `oa_password_hash` 绝不同步，也不能进日志。
- `oa_main_dept_id` 只能确定主部门，兼职部门必须逐人查 `/users/{id}/groups`。

### 3.6 多 IdP 扩展性

扩展点：

| 新增场景 | 改动 |
| --- | --- |
| 新增一个 Keycloak realm | `identity_provider` 插一行，code 和 issuer 不同，零代码 |
| 新增非 Keycloak 的 OIDC（Okta/Authing/钉钉） | 同上，`claim_mapping` 配字段映射，零代码 |
| 新增非 OIDC 协议（SAML/CAS/LDAP） | 实现 `IdentityProviderAdapter` 协议适配器，`protocol` 加枚举值 |
| 同一个人在多个 IdP 存在 | `external_identity` 多行指向同一个 `user_id`，靠 `employee_no` 归并 |

未来协议差异变大时再抽适配器：

```python
class IdentityProviderAdapter(Protocol):
    protocol: ClassVar[str]
    def build_authorization_url(self, provider, state, nonce, verifier) -> str: ...
    def exchange_code(self, provider, code, verifier) -> IdentityClaims: ...
```

现在只有 OIDC 一种，先不抽，避免过度设计。

## 4. 安全

| 项 | 要求 |
| --- | --- |
| client_secret | Fernet 加密落库，密钥来自 `SYNAPSE_AGENTSCOPE_CREDENTIAL_ENCRYPTION_KEY` |
| oa_password_hash | 同步时显式排除，不写库不写日志 |
| state | 落库存 hash，一次性消费，TTL 300s |
| nonce | 与 ID Token 的 nonce 比对 |
| PKCE | S256，verifier 只存服务端 |
| ID Token | 校验 kid/alg（白名单）/aud/iss/exp/iat/sub |
| 登录票 | 60s TTL，用后即焚，hash 落库 |
| 账号枚举 | OIDC 失败统一返回 `AUTH_ENTERPRISE_OIDC_USER_INVALID`，不区分「用户不存在」和「已停用」 |
| `<oidc-client-id>` 权限 | 交接文档已警告是 realm-admin，必须降为 `view-users` + `query-groups` + `view-realm` |
| 回调地址 | 生产必须 HTTPS，`require_secure_url` 已有 |

## 5. 分阶段落地

### 阶段 1：模型泛化（不改行为）

- 新增 `identity_provider` 表 + CRUD（仅 superuser）。
- `EnterpriseOidcIdentity` → `external_identity`（Alembic 迁移，数据搬迁）。
- `User.email` 改可空，新增 `User.username`。
- 现有 OIDC 登录改为读 `identity_provider` 表（单 provider 时行为完全等价）。
- 验收：现有单 IdP 登录不回归。

### 阶段 2：接 oa-1 登录

- 在 `identity_provider` 里配 oa-1（`issuer=http://172.16.198.132:8080/realms/oa-1`）。
- 打开 `auto_provision`，或先人工导入用户。
- 关闭 per-provider 的 `require_verified_email`。
- 验收：oa-1 用户能登录，88 个无 email 用户能登录。

### 阶段 3：组织同步

- 实现 `app.platform.identity_sync`，接 `schedule_handlers`。
- 支持手动 CLI 全量 + 定时增量。
- 验收：242 部门 / 653 用户 / 170 岗位入库，`oa_main_dept_id` 100% 匹配。

### 阶段 4：多 IdP

- 前端 provider 选择器。
- `claim_mapping` 可视化配置。
- 验收：两个 IdP 并存，同一人可归并。

## 6. 已确认的决策（2026-12-07）

| 议题 | 决策 |
| --- | --- |
| 88 个无 email 用户 | **先不同步**。首轮只导入 565 个有 email 的用户，剩余 88 人待 OA 侧补全后再处理 |
| 租户归属 | 653 人**全部进同一个租户**，不按 `company_code` 拆分 |
| 账号创建方式 | **两者都要**：既支持首次登录 `auto_provision`，也提供全量同步能力 |

### 对设计的影响

**「先不同步 88 人」意味着 `User.email` 可以暂不改成可空。**

但要注意：`auto_provision` 打开后，这 88 人如果尝试登录，会在 `email` 非空约束上失败。所以 `resolve_user` 必须显式处理这种情况：

```python
if not claims.get("email"):
    # 无 email 用户：拒绝并记录原因，不要抛 500
    raise HTTPException(
        status_code=403,
        detail="AUTH_ENTERPRISE_OIDC_EMAIL_REQUIRED",
    )
```

这样 88 人登录会得到明确的 403 而不是服务器错误，等 OA 补全 email 后自动可用。

**「两者都要」意味着同步和登录必须能共存，且不能重复建号。**

这是本设计里最需要小心的地方。两个入口都会创建 `User`：

```text
入口 A：定时全量同步  → 建 User + ExternalIdentity
入口 B：用户首次登录  → resolve_user → 建 User + ExternalIdentity
```

必须保证幂等。方案：**以 `(provider_id, employee_no)` 作为唯一锚点**，两个入口都先查后建：

```python
def resolve_or_provision(session, provider, claims) -> User:
    employee_no = extract_employee_no(claims)   # 从 claim_mapping 取

    # 1. 先按 employee_no 找（同步可能已经建过了）
    if employee_no:
        existing = find_by_employee_no(session, provider.id, employee_no)
        if existing:
            return link_subject_if_needed(existing, claims)

    # 2. 再按 (provider, sub) 找
    existing = find_by_subject(session, provider.id, claims["sub"])
    if existing:
        return existing

    # 3. 都没有，走 auto_provision
    if not provider.auto_provision:
        raise HTTPException(403, "AUTH_ENTERPRISE_OIDC_USER_INVALID")
    return create_user_and_identity(session, provider, claims)
```

`link_subject_if_needed` 处理「同步先建了用户但 sub 未知」的情况——登录成功后把 `sub` 回填到 `external_identity`，下次就能走快路径。

**同步侧的幂等键**：

```text
department  → (tenant_id, external_source='keycloak-oa-1', external_key=oa_dept_id)
post        → (tenant_id, external_source, external_key=oa_post_id)
user        → (provider_id, employee_no=user_no)
```

同一 `oa_dept_id` 重复同步只更新不新建，离职用户置 `is_active=false` 不删除。

**同步和登录的写入冲突**：如果同步任务正在跑，用户同时登录，可能出现「同步要建、登录也要建」。用数据库唯一约束兜底，捕获 `IntegrityError` 后重试一次查询即可。

## 7. 实测结论（2026-12-07 部署联调）

### 7.1 SSO 链路已验证走通

部署到 `172.16.198.71` 后，用真实 Keycloak 账号 `lizixi@lgdg.cc` 完整走了一遍：

```text
✅ 302 → Keycloak 授权端点（PKCE S256 + state + nonce 全部正确）
✅ Keycloak 登录页 → 输入账号密码
✅ 回调 /api/v1/login/enterprise-oidc/callback?code&state
✅ code 换 token 成功
✅ ID Token 校验通过（kid/alg/aud/iss/exp/nonce）
✅ 解析出 email = lizixi@lgdg.cc
❌ resolve_user → 403 AUTH_ENTERPRISE_OIDC_USER_INVALID
```

**这一步失败是预期的**：本地库里只有 `admin@example.com`，`enterpriseoidcidentity` 表是空的。当前代码没有 auto-provision，只能匹配已存在的本地账号。

所以**原方案里"auto_provision 是可选项"这个判断需要修正**——对 oa-1 场景它是**必选项**，否则 653 个 OA 用户一个都登不进来。

### 7.2 `<oidc-client-id>` 权限不足，同步现在跑不了

实测该服务账号的 token：

```json
{
  "realm_access": { "roles": ["offline_access", "default-roles-oa-1", "uma_authorization"] },
  "resource_access": { "realm-management": {}, "account": {} }
}
```

`realm-management` 是**空对象**，没有 `view-users` / `query-groups`。调用 `/admin/realms/oa-1/*` 返回 **403 Forbidden**。

**结论**：交接文档说的"`<oidc-client-id>` 是 `realm-admin`"已经不成立了（可能你已经降权了）。但降过头了——同步需要的三个角色一个都没有。

需要补授（oa-1 → Clients → `<oidc-client-id>` → Service accounts roles → Assign role → 过滤 `realm-management`）：

| 角色 | 用途 |
| --- | --- |
| `view-users` | 读用户列表、用户属性、用户组 |
| `query-groups` | 递归读组树 |
| `view-realm` | 读 realm 元数据（可选） |

### 7.3 补充的设计要点

**1. `resolve_user` 的匹配顺序要调整**

原方案写的是 `(provider, sub)` → `employee_no` → `email` → `auto_provision`。实测发现 oa-1 的 ID Token **只带 `email`，不带工号**：

```text
ID Token claims: sub, email, email_verified, preferred_username, name, groups
（没有 user_no / oa_user_id）
```

因为 `oa_post_ids`、`user_no` 这些是 Keycloak **用户属性**，默认不会进 ID Token，除非在 client 里配 Protocol Mapper。

所以首轮 SSO 只能靠 `email` 匹配。要让 `employee_no` 生效，需要二选一：

| 方案 | 做法 | 代价 |
| --- | --- | --- |
| A. 加 Protocol Mapper | oa-1 → Clients → `<oidc-client-id>` → Client scopes → 添加 `user_no` mapper（User Property → ID Token） | 需要你在 Keycloak 上点几下 |
| B. 靠同步回填 | 同步任务用 Admin API 拉 `user_no` 写进 `external_identity`，登录时按 email 查 | 无需改 Keycloak，但首次登录前必须先跑同步 |

**推荐 A + B 都做**：A 保证新用户首次登录就能拿到工号，B 保证存量数据一致。

**2. `groups` claim 现在是空的**

实测 token 里 `groups` 存在但没有业务组。原因是 Keycloak 组不会自动进 token，也需要 mapper。**同步组织必须走 Admin API，不能靠 claim。**

**3. 部署环境的两个额外约束**

| 约束 | 影响 |
| --- | --- |
| 服务器 Tailscale 接管 DNS | 容器间只能用 IP 直连，重启后 IP 可能变 |
| 根盘只剩 4.6G | 同步任务的日志、临时文件要写 `/data` |

**4. 同步任务的落地位置**

现有 `schedule-worker` 的 `schedule_handlers` 机制可用，但要注意：

- 它是**按租户遍历**的（`list_enabled_tenant_ids`），同步任务本身不需要租户上下文，建议单独跑 CLI 而不是挂进去。
- 同步要调 Keycloak Admin API，需要 `client_credentials`，这个凭据应该放在 `identity_provider` 表里加密，而不是环境变量。

**5. 88 个无 email 用户的新处理方式**

你已决定首轮不同步这 88 人。但要注意 `auto_provision` 开启后，如果这 88 人里有 Keycloak 账号且能登录，会在建号时因 `email` 非空约束失败。

建议在 `resolve_user` 里显式拦截：

```python
if not claims.get("email"):
    raise HTTPException(403, "AUTH_ENTERPRISE_OIDC_EMAIL_REQUIRED")
```

这样是明确的 403，而不是 500。

## 8. 仍待确认

1. 离职用户：141 人是「同步但禁用」还是「直接不导入」？建议前者（保留历史数据关联）。
2. 岗位是否需要独立管理：当前只是用户属性，若要「岗位体系」需 EAIC 补数据。
3. 上游同步已关闭：Keycloak 侧是快照，人员变动不会自动反映。是否需要在 Keycloak 手动触发同步，或直连 EAIC？
4. 88 人的登录兜底：前端是否要给出「请联系管理员补全邮箱」的明确提示？
