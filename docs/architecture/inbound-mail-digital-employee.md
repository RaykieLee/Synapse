# 实时收信与数字员工邮件处理

实施契约。数据隔离遵循 [租户契约](../tenancy-contract.md)，部署边界遵循 [ADR 0004](../adr/0004-independent-data-plane-services.md)。实测范围见 [验收台账](../verification/inbound-mail-stages.md)。

## 归属与依赖

- Platform 通信中心拥有邮箱配置、接收游标、邮件和附件、同步记录及发送记录。租户级 RLS 与同租户复合外键同时生效。现有 SMTP 帐号默认不启用收信，既有发信调用保持兼容。收信凭据单独维护，回显只给配置状态，清除与保留显式区分。
- Workspace 邮箱授权是租户管理员显式建立的可撤销关联。数字员工规则、运行、待审批草稿归 AgentScope 模块，受租户与空间双作用域保护。规则操作者必须同时是有效租户成员与空间成员。会话和模型凭据保持绑定个人主体，由 SessionService 查验。
- Platform 通过公开契约提供授权后的最小邮件快照、结构化回复命令和 `mail.received@1`。事件只带作用域与标识，正文、附件和凭据留在邮件所有方。AgentScope 通过模块声明注册真实订阅，通信中心不依赖 AgentScope 内部实现。

## 阶段契约与验收

| 阶段 | 约束与浏览器断言 |
| --- | --- |
| P0 | 用隔离数据库与真实 API 打开邮件账户管理、模板、发送记录和 Workspace 数字员工库。记录现有入口及范围。 |
| P1 | 邮箱编辑提供收信开关、主机、端口和 TLS 模式、独立认证。仅验证 TLS 的隐式连接或强制 STARTTLS。运营配置授权可访问网段与端口，每次连接按已校验地址连接，TLS 仍校验配置主机。浏览器验证旧账号仍可编辑、新凭据不回显、测试 SMTP 发信回归和 RLS 隔离。 |
| P2 | 独立 worker 按邮件账户取带防陈旧写入标记的租约。先捕获历史边界，再按 UID 补拉并进入 IDLE。以邮箱、UIDVALIDITY、UID 建唯一键，历史导入与 UIDVALIDITY 变化均不得生成历史触发。邮件和接收游标同事务提交。正文以安全纯文本展示，MIME 解析限制字节、部件及嵌套深度，附件无可执行预览。浏览器展示连接测试、同步时间及可重试失败。 |
| P3 | 收件箱查询参数写入 URL。支持账号、状态、时间筛选和主题、地址、正文检索，按接收时间及 ID 倒序，计数与查询同范围。附件下载重新鉴权，应用安全下载头。已读、星标、归档与软删除为应用本地状态，批量操作限当前页，按 ID 回报成功及失败。 |
| P4 | 新收件与版本化 Outbox 同事务写入，消费副作用与 InboxReceipt 同事务。规则支持邮箱、发件人、收件人、主题、正文和附件条件、全部或任意匹配、指令、试跑与启停。试跑只解释匹配结果。测试全部/任意、条件空值、地址规范化、越权和授权撤销。 |
| P5 | 运行锁定规则版本及有效配置快照，按规则与邮件 ID 唯一。支持每封独立私有会话及按已验证邮件线程复用私有会话。对单规则、邮箱和空间限制并发及执行额度。使用确定性输入 ID 调用 SessionService 并恢复已存在运行。邮件及附件元数据作为不可信数据传递，邮件工具无自动发信权限。执行和恢复时重新检查当前授权。 |
| P6 | 草稿页面显示原邮件、目标地址、回复正文及生成来源。拒绝不触发 SMTP。获批后以稳定发送命令、固定 Message-ID、In-Reply-To 和 References 进入发送 worker。过滤本系统邮件和自动回复。SMTP 接受记录为 `SMTP_ACCEPTED`。发送结果不明需要人工核对，禁止自动重发。 |
| P7 | 两个隔离租户并发走真实 SMTP 入站、IMAP IDLE 接收、规则运行、人工审批，再查询测试邮箱收到同线程回复。重复投递、重连、租约过期与撤权各有失败用例。真实协议服务与模拟模型分开标识，架构依赖检查需复跑。 |

## 交互与失败处理

通信中心在邮件账户中管理收信连接，以独立收件箱显示接收与同步历史。数字员工详情配置空间已获授权的邮箱、规则、会话策略和执行限额，运行列表提供与私有会话及草稿审批关联的入口。只读状态仍显示已授权的配置与状态。授权失效时阻止对应动作并更新列表。

列表区分加载、无数据、无匹配及加载失败。详情在窄屏使用整页布局，筛选和批量动作支持键盘，焦点关闭时返回触发位置，异步结果通过状态区域播报。触发和审批失败保留用户输入，停用规则后待执行任务重新校验当前规则状态。批量部分完成只保留失败项供重试。草稿提交、SMTP 接受与经测试邮箱确认收件各有明确状态。

## API 和运行组件

- Platform 在既有 `POST /api/v1/mail/accounts`、`PATCH /api/v1/mail/accounts/{id}` 增加 `imap_*` 选项。更新时省略 `imap_password` 保留原值。发送显式 `null` 可清除，清除前需关闭收信。带 TLS 的 `POST /mail/accounts/{id}/test-imap` 检查登录、收件箱和 IDLE 能力。同步状态来自 `GET /mail/accounts/{id}/receive-status`。
- `/api/v1/mail/inbox` 提供分页搜索、详情、单封与批量状态更新、附件下载、邮箱选择和同步记录。相关权限为 `system:mail-inbox:list`、`system:mail-inbox:update`。邮箱授权由 `system:mail-account:share` 管理，使用 `/mail/accounts/{id}/workspace-grants`。
- `/api/v1/ai/mail-rules` 提供已授权邮箱、试跑、按员工管理规则、查看运行和处理回复。写入要求 `agent:configure`，审批要求 `agent:execute`。规则更新使用版本校验。邮件运行只能读取出现在其租户、空间和规则授权范围内的来源。一封邮件多次投递时，以来源邮箱、发送地址和 Message-ID 约束规则重复执行。按线程复用要求父 Message-ID 命中同规则版本、同私有主体和同发件地址。From 和 In-Reply-To 仍属于邮件服务器提供的不可信头部。
- 独立接收进程运行 `python -m app.platform.application.mail_receive_worker`。`app.modules.outbox_worker` 分发 `mail.received@1`，`app.modules.schedule_worker` 执行 AgentScope 任务及获批邮件发送。三个入口均使用 `app_runtime`。本仓库 Compose 声明了 `mail-receive-worker`。
- API 与接收进程需要一致的敏感值保护配置。以 `MAIL_IMAP_ALLOWED_NETWORKS_BY_PORT` 配置 IMAP 端口到 CIDR 的 JSON 映射，以 `MAIL_REPLY_ALLOWED_NETWORKS_BY_PORT` 配置审批回复的 SMTP 出站范围。默认均为空。可分别通过 `MAIL_IMAP_CA_FILE`、`MAIL_REPLY_CA_FILE` 指定信任文件，使用实际配置主机校验证书。已有手工模板 SMTP 路径继续使用既有设置。
- 原生 AgentScope 普通对话使用持久提交意图和稳定输入 ID。因网络中断而无法确认请求是否提交时，查询原生 durable result，同一消息不再发起。无结果超过等待窗口标为 `runtime_unknown`。SMTP 进程失败留下的已开始发送记录转为 `send_unknown`，保留命令的稳定 Message-ID 供核对。两种未知状态均需人工确认。
