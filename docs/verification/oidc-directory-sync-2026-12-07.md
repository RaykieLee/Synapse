# OIDC、目录同步与独立模型网关验收

日期：2026-12-07。分支 `feat/fast-vben-on-synapse-ui`，基于 `03d514f` 的未提交工作树。按用户最新要求，主线程独立执行工作，不再委托子智能体；本报告不是第二智能体独立验收。

## 范围与实现

- 复用 `SocialClient`、全局账号、租户成员、部门、岗位、UserPost；增加外部绑定、来源多部门/岗位关系、持久同步任务与明细。
- OIDC 使用 Authlib 授权码与 PKCE，验证签名/issuer/audience/nonce/有效期；浏览器 Cookie 绑定 state/ticket，数据库原子消费防重放。
- 同步和首登使用共享 provisioning；禁止通过邮箱或跨源工号接管账号；冲突进入显式管理员绑定。外部账号默认禁止本地密码登录/找回。
- 预览不写业务表；应用引用完整、未过期、配置未变的 snapshot；双 Worker 租约、异常恢复、幂等和来源关系保留均有回归。
- 受控绑定/解绑进入 application service 并与登录/同步使用同一 identity 事务锁；人工解绑不会被下一轮同步恢复。
- 三方客户端、四标签详情、三方账号、部门/岗位来源、人员主/兼职部门与来源岗位页面已接入真实接口。

## 自动回归证据

使用独立 PostgreSQL 数据库 `synapse_identity_test`、Redis DB14，未清理原应用数据。

- 平台迁移从空库升级成功，新增 revision 为 `e9a3c7d5b2f0`；降到 `d8f2b6a4c1e9` 后重新升级成功。
- `alembic check`：`No new upgrade operations detected`。已有 department/tenantmembership 外键环警告仍保留。
- 当前定向套件 132 项通过；涵盖新功能、分页重复页/部分成功、既有登录/人员/社交/岗位、网关及架构边界。
- 受限角色实际执行公开连接 resolver、真实回调/JIT/ticket/用户接口；验证 NOSUPERUSER/NOBYPASSRLS、无作用域不可读、跨租户写入拒绝。
- 签名身份测试拒绝错误 issuer、audience、nonce、过期 token；userinfo subject 不匹配拒绝；另一个浏览器盗用 ticket、state/ticket 重放均拒绝。
- Worker 测试覆盖双领取只有一个成功、租约过期后旧 owner 不可写、采集不完整零目录写入、真实数据库重复 preview/apply。
- 前端 TypeScript、定向 ESLint 通过；目录来源 Vitest 3 项通过；Docker 内完整前端 build 通过。

## 真实 Keycloak 和目录对账

只读取 `oa-1` 的 Admin API，不修改 Keycloak 用户、mapper、角色或上游同步。

| 项目 | 结果 |
| --- | ---: |
| Realm 用户 | 658 |
| OA 来源人员 | 653 |
| OA 有效邮箱 | 565 |
| OA 无邮箱 | 88，跳过 |
| 非 OA 用户 | 5，跳过 |
| OA 来源停用人员 | 124，保留记录并限制来源访问 |
| 部门 | 242 |
| 不同岗位 ID | 170 |
| 人员岗位关系 | 410 |
| 主/兼职部门关系 | 631 |

受限角色在独立验收库连续执行两次完整采集和应用：均为 `succeeded`，565/242/170 及关系数保持不变。

原服务器实际任务：

- 预览 `6eb217a5-fb6d-4ab2-88ad-058b9643db20` → 应用 `d1c6114e-9cec-44f5-8d60-a6b7adc6e51f` 成功。
- 再预览 `8ef96803-5735-4445-9bae-bcf6cc6b4a3f` → 应用 `2fc04efe-7be4-45b4-8e73-c31bf4c47db4` 成功。
- 每次 1070 个对象明细，977 应用、93 跳过、0 失败；第二轮新增 0，来源人员仍 565。
- 手动验收后开启 `sync_schedule_enabled=true`，周期 900 秒。
- 开启后及最终镜像刷新后，最近两个 `scheduled` 任务均为 `succeeded`、失败 0；不仅验证配置已保存。

## 浏览器证据

使用 ego-browser 操作实际前端：连接列表、四标签详情、生成真实预览、确认 apply、执行记录、人员主部门/岗位来源、三方账号工号和绑定展示、部门来源表。浏览器发现并修复 `clients` 父路由吞掉详情页面问题。

窄屏账号页截图 `.artifacts/identity-accounts-mobile.png` 已目视检查；测试浏览器报告无横向文档溢出。截图和含个人信息的采集快照仅保存在忽略目录，不纳入仓库。

原环境 `/gateway/providers` 显示在线、proxy 模式以及公开数据面 `http://172.16.198.71:8011/v1`。

最终镜像刷新后原环境执行记录页面可读到已应用 977、跳过 93、失败 0，检查未出现未翻译 `identity.*` 文案；部门页面显示真实同步来源标记。

## 独立模型网关

- 容器 `synapse-model-gateway-1`，ASGI `app.modules.gateway.standalone_app:app`，单 worker，端口 8011；不与 API 进程混跑。
- API 内部代理地址 `http://model-gateway:8000`；公开数据面与内部管理地址分离。内部共享密钥重新随机生成，不写入源码。
- `/health`、主 API `/gateway/overview`、`/gateway/providers`、`/gateway/groups` 均 200；未授权 `/v1/models` 为 401。
- 最终容器镜像配置 ID `c28f4422cfcf073fe8bb61dd5904593956f65bc616a3d68881ea8346c7d6f726`，API/目录 Worker/网关一致；内存约 446/86/337 MiB，分别受 900/320/512 MiB 限制。
- 临时测试 Key 调用 `/v1/models` 与 `/v1/chat/completions` 均 200，测试后删除 Key。当前只有 3 个明确标注 Mock 的供应商；此证据不证明真实模型供应商推理已接通。

## 尚需人工配合的验收

- 没有真实 OA 用户密码；不猜密码、不重置用户、不调用 impersonation。真实用户交互式 SSO 登录仍需用户在 Keycloak 登录后确认。自动化验证使用测试签名的协议响应，不冒称真实 OA 登录成功。
- 当前回调继续使用已登记的 `http://172.16.198.71:8010/api/v1/login/enterprise-oidc/callback`，不强制增加 mapper 或改客户端范围。
- EAIC → Keycloak 上游自动同步未由本任务开启；下游同步只反映 Keycloak 当前数据。
