# OIDC 与目录同步实施契约

状态：2026-12-07 实施中，适用 `feat/fast-vben-on-synapse-ui`。本文件落实当前目标附件中的 P1–P6。旧 `external-identity-design.md` 中“以工号跨身份源自动归并”“缺少 mapper 已证实”“同步无需租户上下文”等历史描述不作为实施依据。

执行方式变更：用户于本轮明确要求不再委托子智能体，因此实现、复核与部署均由主线程完成；验证材料明确标为主线程回归，不称独立验收。

## 1. 作用域与复用

- 复用 `SocialClient` 保存连接配置；连接全局唯一 `code` 用于登录前的可信定位，数据仍归当前 Synapse 租户。
- 全局 `User` 和 `EnterpriseOidcIdentity` 继续表示账号和登录身份。已验证 `issuer + subject` 是身份匹配入口；工号及邮箱不触发自动合并。
- `ExternalObjectBinding` 保存来源内 user/department/post 映射和冲突。`internal_id` 为空的 conflict 可由有权限的管理员显式绑定。
- 复用 `TenantMembership`、`Department`、`Post`、`UserPost`；新增 `ExternalDepartmentMembership` 和 `ExternalPostMembership` 保存来源关联及来源所有权。
- 无邮箱及非 OA 用户跳过；首次自动建号和批量同步使用同一个 provisioning application。账号默认禁用密码登录，密码只在 Keycloak 输入。
- 普通成员角色按现有租户 RBAC 分配，不创建 Workspace 成员，不导入外部权限角色。
- 外部停用仅影响对应来源身份/租户会话，不全局停用其他租户账号。人工停用不自动恢复。
- 新租户表注册 metadata owner、UoW、强制 RLS、复合外键与 runtime grants。全局登录态和公开连接目录单独实现可信 resolver，不关闭 RLS。

## 2. 代码所有者与模块

- 共享值对象：`app/platform/core/external_identity_contracts.py`。
- 数据模型：已有 `core/identity_models.py` 扩展；新增 `core/external_identity_models.py`。
- Application：`app/platform/application/` 的 connections、external_provisioning、directory_sync。共享规则不写到 router。
- 协议和网络：`app/platform/infra/oidc_client.py`、`keycloak_directory.py`。
- HTTP：`app/platform/infra/identity_router.py`（连接、账号、OIDC）和 `directory_router.py`（同步任务及目录投影）。
- `app.api.routes.social` 可保留兼容 facade，已有逻辑迁到实际所有者；不要复制一套新的 SocialClient CRUD。
- 前端：`src/modules/platform/identity/`、`src/modules/platform/api/identity.ts`；组织页面继续在 `platform/rbac`。

## 3. 共享 application 接口

`KeycloakAdminClient(connection, *, transport=None)` 实现在 infra/keycloak_directory.py：

- `read_person(subject: str) -> ExternalPerson`：用于 Keycloak 首登缺属性时单人回填。普通已绑定用户不要求 Admin API。
- `collect() -> DirectorySnapshot`：完整递归与分页、用户组分页、有限并发、token 续期，返回白名单规范化数据，绝不保存原始用户 attributes。
- 错误转换为 `ExternalIdentityError(code, message, status_code=...)`，错误不包含密钥、密码属性、原始响应或令牌。

`provision_person(session, connection, person, *, allow_create: bool, login: bool = False) -> ProvisionResult` 实现在 application/external_provisioning.py：

- 结果字段 `user`、`identity`、`binding`、`created`。
- 先按已验证 issuer+sub 匹配，再检查该来源 external_id 映射；相同邮箱仅产生冲突。有效绑定可关联多个来源，禁止根据工号跨来源更换 sub。
- 缺邮箱或必需 source 不匹配返回明确领域错误；同步方记录 skipped，登录方映射友好 403。
- 只 flush，不自行 commit，调用方拥有事务。并发可用事务 advisory lock 和唯一约束，禁止 check-then-create 裸奔。
- `login=True` 时检查外部、本地账号、连接、租户和租户成员是否可用；不可自动恢复人工停用。
- 创建普通租户成员并按现有规则赋普通 user 角色；不自动加入协作空间。

## 4. 管理 HTTP

保留现有 `/api/v1/social/clients` CRUD 并扩展字段，分页保持 `items,total,page,page_size`。

| 方法 | 路径 | 语义 |
| --- | --- | --- |
| POST | `/social/clients/{id}/test` | 请求 `{capability: "login"|"sync"|"all"}`；返回分项 `{ok,code,message}` |
| GET | `/social/external-accounts` | 来源绑定投影；支持 connection_id、keyword、status、分页 |
| POST | `/social/external-accounts/{id}/bind` | `{user_id,current_password?}`，管理员显式绑定，要求该租户成员并记录审计 |
| POST | `/social/external-accounts/{id}/unbind` | 解绑当前来源并撤销对应会话；保留审计，不删除全局 User |
| POST | `/social/clients/{id}/sync-runs` | `{mode:"preview"|"apply",preview_id?,idempotency_key?}`，返回 202 与任务 |
| GET | `/social/clients/{id}/sync-runs` | 任务分页 |
| GET | `/social/clients/{id}/sync-runs/{run_id}` | 任务详情及统计 |
| GET | `/social/clients/{id}/sync-runs/{run_id}/items` | 对象明细分页 |
| POST | `/social/clients/{id}/sync-runs/{run_id}/retry` | 创建幂等重试任务，遵守原 snapshot 及对象依赖 |
| GET | `/social/directory/metadata` | `object_type=user|department|post&internal_ids=...`，按既有对象读取权限返回当前租户来源投影 |
| GET | `/social/directory/users/{user_id}` | 人员多部门和来源岗位详情，按人员目录读取权限校验 |

任务 DTO 采用模型字段名：`id,connection_id,mode,status,stage,preview_id,stats_json,error_code,error_message,attempts,created_at,started_at,completed_at`。明细使用 `object_type,external_id,display_name,internal_id,action,status,reason_code,message,before_json,after_json`。快照及租约内部字段不返回浏览器。

来源 DTO 包括 `id,connection_id,connection_name,object_type,external_id,internal_id,identity_id,user_no,external_username,email,display_name,external_enabled,status,reason_code,last_seen_at`；不返回 token 或密码哈希。

连接公开模型掩码 `client_secret` 和 `sync_client_secret`；空密钥/掩码编辑表示保留原值。`last_sync_at/status` 只读。更换 issuer/code 对已有身份的影响必须校验，不得静默重定向已有绑定。

## 5. 登录 HTTP 与会话

- `GET /login/oidc/connections` 返回可公开启用的最小连接投影 `id,code,name,tenant_name,login_url`，通过只读 resolver 查询，登录前不开放管理表。
- `GET /login/oidc/{code}`、`GET /login/oidc/{code}/callback`、`POST /login/oidc/exchange` 使用数据库配置；旧 enterprise-oidc 路由/已登记回调保持兼容并按 state 定位连接。
- state 固定 connection/tenant、浏览器绑定和安全返回路径；state 与 ticket 条件更新原子消费，重放被拒绝。
- Authlib 负责 code+PKCE 及验证；外部 token 留服务器。现有 Synapse JWT+UserSession 机制保留。
- `UserSession.identity_connection_id/external_identity_id` 标识登录来源；ticket 也固定 tenant/source。
- 本地登录和密码找回检查 `User.password_login_enabled`，外部建号不通过本地密码找回绕过 IdP。

## 6. 同步与调度

- Worker 从数据库领取任务，网络采集期间不持有数据库事务；短事务续租和写入。
- 完整 snapshot 才生成可执行预览。页面手动 apply 引用预览；定时任务内部完整采集/预览后 apply。预览不写用户/部门/岗位业务表。
- 用户组、根和子组织均完整分页；字段缺失时查单对象。岗位数组不匹配产生对象异常，不截断配对。
- 主部门/兼职部门不自动扩大数据权限：本期既有 DataScope 仍按主部门，兼职展示不等于授权。
- 同来源锁、幂等键、租约和重试处理至少一次执行；部分失败保留已完成证据及依赖关系。
- 从未完成采集推断删除/停用被禁止，缺失对象默认保留。检测到明确 external disabled 则保留记录、撤销对应来源会话，成员来源停用策略需保护其他授权来源。
- `schedule-worker` 只创建租户任务，目录 Worker 执行；CLI 与 HTTP 使用同一 application 接口。
- 当前 Keycloak→Synapse 同步不触发上游 EAIC SPI 的写操作；上游新鲜度在详情页明确说明。
- `sync_enabled` 控制手动同步能力，`sync_schedule_enabled` 单独控制定时任务；默认关闭定时，手动验收后开启 900 秒周期。
- 565 名有邮箱人员含 124 名来源停用人员；停用人员保留内部记录、部门岗位历史并关闭该来源创建的租户成员访问，不把全局账号停用扩散到其他租户。

## 7. 验收

### 2026-12-09 来源资料补充

- 人员姓名优先取 Keycloak `attributes.name`，回退拼接 firstName/lastName 时忽略单独的 `-` 占位值。已关联身份登录优先沿用目录绑定姓名，避免 token 中的占位姓名重新覆盖。
- `attributes.phone`（回退 `mobile`）写入受来源托管的 `User.mobile`；手机号与其他账号冲突时该对象返回 `MOBILE_CONFLICT`，超过 32 字符返回 `MOBILE_INVALID`，由既有对象事务回滚。缺失手机号的旧快照和登录不会清空已有手机号；显式空字符串可清空。
- 人员 `sex/company_code/employ_type/sort_order/oa_user_id/oa_main_id/oa_roster_id/locale` 仅保存于 `ExternalObjectBinding.metadata_json.source_profile`。字段为来源字符串，按 tenant + connection 归属；未返回的键保留已有值，不据此执行删除。密码、密码哈希和未登记自定义属性不采集、不落快照。
- 部门排序优先取 `attributes.sort_order`；部门 `org_code/org_type/oa_parent_id/oa_main_id/company_code/sync_source/oa_type` 存入同一来源 binding 的 `source_profile`。不覆盖本地用于多来源唯一性的 code；暂不映射 `oa_status`，保持来源启用及既有人工禁用保护。
- 快照序列化、反序列化、岗位局部重试均保留新增字段；旧快照新增字段使用默认值。复用既有 JSON 字段，无数据库迁移，也不新增 HTTP 接口。手机号继续通过既有本地用户资料接口返回，来源扩展资料不新增公开投影。

逐批独立验证：两个连接和跨租户隔离；真实 JIT 及重复登录；无邮箱/非OA/停用/冲突；完整分页与兼职部门；岗位重名和数组异常；预览零业务写入；第二次同步幂等；双 worker 租约；部分失败不误停；人工数据不覆盖；受限 PG 角色；完整浏览器页面；最后离线镜像部署与真实 API 对账。
