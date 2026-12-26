# 实时收信与数字员工验收台账

当前工作树的独立复验、补测和录屏见 [独立复验记录](inbound-mail-independent-recheck.md)。以下各阶段保留原实施时的证据与验收范围。

## P0 现有入口基线

2026-12-26，提交 `3a13c8e`，分支 `feat/fast-vben-on-synapse-ui`。主工作树已有首页与主题修改，浏览器 Web 在临时分离工作树启动，复用依赖目录。API 连接新建的本地 PostgreSQL 17 隔离库，使用 `app_runtime`，Web 和 API 仅绑定回环地址。临时测试账号和密钥独立生成。仅本次隔离 API 关闭滑块验证码。

| 断言 | 结果 |
| --- | --- |
| 邮件账户页面及真实列表请求 | API 200，标题可见，新增弹窗出现密码框、无 IMAP 设置，Escape 关闭。 |
| 邮件模板和发送记录页面 | 两个真实列表请求均返回 200，页面标题可见。 |
| Workspace 数字员工库 | 空间 `ai/agents` 请求返回 200，页面标题“智能体”与新建链接可见。 |
| Chromium 页面异常 | 0。 |
| 架构边界 | 完整测试配置 19 项通过。早期跳过 conftest 的诊断漏载目录同步模型，报告 18 通过、1 失败，完整配置复跑已通过。 |

录屏绝对路径 `D:\Projects\Synapse\docs\verification\artifacts\inbound-mail\p0-inbound-mail-browser.webm`。时长 10 秒，1360 × 900，846,076 字节。SHA-256 为 `48ed3273d8d1981a4059b89a70e8e5e3c4b0c907ad878af8e91db30fd7f44dca`。Edge 二次打开时播放时钟超过 0.5 秒，随后可定位至片尾并读取分辨率。录屏按仓库规则忽略。

| 命令 | 结果 |
| --- | --- |
| API 工作目录运行 `.venv/Scripts/python.exe -m app.platform.provision_db_roles`，`.venv/Scripts/python.exe -m app.modules.migrate --edition items`，再次 provision 再以运行角色执行 `.venv/Scripts/python.exe -m app.initial_data` | 新建回环端口 15483 库迁移和种子初始化成功。 |
| API 工作目录运行 `.venv/Scripts/python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 18083` | 本地 API 启动。 |
| baseline Web 工作目录设置 `VITE_API_PROXY_TARGET=http://127.0.0.1:18083`，运行 `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 15183 --strictPort` | 分离工作树 Web 启动。 |
| `apps/web` 运行 `node tests/verification/p0-inbound-mail-e2e.mjs` | 退出 0。 |
| `apps/api` 使用隔离环境执行 `.venv/Scripts/python.exe -m pytest tests/architecture/test_import_boundaries.py -q` | 19 passed，4 项 Alembic 配置弃用警告。 |

P0 使用真实 Web、FastAPI 和 PostgreSQL。本阶段没有调用模型、AgentScope 数据面、SMTP 或 IMAP。独立 UX 审查与独立复验待协调端安排。

## P1 收信配置与 SMTP 回归

真实 Edge 测试从既有 SMTP 配置打开编辑，断言收信默认关闭，启用并保存独立 IMAP 凭据，再次打开时密码为空。API 只返回 `imap_password_configured`，连接测试返回 204 并确认收件箱支持 IDLE。模板页面发信返回 `SMTP_ACCEPTED`，随后用独立的 IMAPS 客户端从实际信封收件人的邮箱读取唯一的对应主题邮件，确认测试邮箱接收。

- 录屏 `D:\Projects\Synapse\docs\verification\artifacts\inbound-mail\p1-inbound-mail-browser.webm`，14.64 秒，1360 × 900，1,291,949 字节。SHA-256 为 `86ef2d4c09b52a9019615bf3ff421a841587612ee868a66c1efac6f2b05b0b4b`。Edge 播放与片尾 seek 通过。
- `node tests/verification/p1-inbound-mail-e2e.mjs` 和 `node tests/verification/check-mail-recording.mjs <录屏路径>` 均通过。运行 Web 15184，API 18084，数据库 15483，GreenMail 2.1.9 SMTP 15325 和 IMAPS 15993，全部绑定回环。GreenMail 是隔离的协议测试服务，实际收发使用 SMTP 和经验证的 TLS，未调用外部模型。
- PostgreSQL `app_runtime` 验证 FORCE RLS 生效，该角色无超级权限和 BYPASSRLS。其他作用域看不到邮件账户，所属租户查询验证独立 IMAP 密码存储为受保护密文。未记录密文和测试密码。
- `pytest tests/architecture/test_import_boundaries.py tests/platform/test_mail_delivery.py tests/api/routes/test_mail.py -q` 共 25 项通过，含 19 项 DDD 边界检查。测试套件的发送替身与 GreenMail 浏览器实测分别记录。前端 TypeScript 检查通过，邮件 Vitest 4 项通过。
- API 运行时采用 `MAIL_IMAP_ALLOWED_NETWORKS_BY_PORT` 显式批准端口对应的 CIDR。默认无出站权限。测试通过 `MAIL_IMAP_CA_FILE` 信任隔离证书。浏览器本次覆盖隐式 TLS，STARTTLS 与独立复验待办。

## P2 独立 IMAP 同步

`node tests/verification/p2-inbound-mail-e2e.mjs` 通过。隔离 GreenMail 2.1.9 实际接收 SMTP 投递。登录浏览器打开账户编辑，断言监听状态、同步时间和 IMAP 测试成功。数据库断言启动前邮件标为历史，监听后投递邮件标为实时，两个正文正确，附件文件名去除路径，附件字节数正确。

- 录屏 `D:\Projects\Synapse\docs\verification\artifacts\inbound-mail\p2-inbound-mail-browser.webm`，4.84 秒，1360 × 900，522,242 字节。SHA-256 `4dc7e9dc6c282f51371df1e49729f8e16d2ba96a0ac6e9cf25afd5ae4c166eb1`，Edge 播放与定位片尾通过。
- 独立 `app_runtime` 进程以 `.venv/Scripts/python.exe -m app.platform.application.mail_receive_worker` 启动。额外停止该进程，向本地 SMTP 投递 `p2-disconnected-evidence`，数据库记录为 0。重启独立进程，等待原租约过期后两个账号分别补收 1 封，均标为实时。再两次分别投递唤醒邮件，`%TEMP%\synapse-mail-task2195\receive-worker.log` 记录两个账户各两次 `EXISTS`。再次查询共 6 行分组，每个账号与主题组合均只入库一次。
- 独立解释器从 `app.platform.sensitive_values` 首先导入再导入 worker 成功，修复了直接 worker 启动时加载公开包的循环依赖。完整 DDD 边界 19 项通过，合并邮件回归 25 项通过。Alembic `c25f244428d1` 在隔离库升级成功。
- UIDVALIDITY 切换、超大服务器响应、跨租户并发和独立验收仍待实测。本阶段未启用数字员工触发。

## P3 收件箱

`node tests/verification/p3-inbound-mail-e2e.mjs` 通过。使用 P2 的真实协议导入邮件，经 Edge 断言按邮箱和关键字筛选、正文详情、实际附件下载内容、页内批量已读、未读过滤、星标、归档、回收站删除和恢复、同步记录；页面异常为 0。

- 录屏 `D:\Projects\Synapse\docs\verification\artifacts\inbound-mail\p3-inbound-mail-browser.webm`，9.4 秒，1360 × 900，1,093,694 字节。SHA-256 `d56f50aa57f20f581ef46ebd451bce1afd2a47fbc89c5f251e0affa809cff693`，Edge 播放与定位片尾通过。
- Web 15186 与运行角色 API 18086，真实 PostgreSQL 隔离库。TypeScript 检查通过。独立验收、无权或跨租户附件下载、UTC 日期边界及部分成功浏览器录像待补。

## P4 规则与 Outbox

`node tests/verification/p4-inbound-mail-e2e.mjs` 通过。Edge 从邮件账户编辑授权指定 Workspace，在真实 AgentScope Studio 保存、启用、试跑及停用。断言全部/任意条件、收件人地址大小写归一及主题，保存按线程和每日上限 1。另一个空间的邮箱列表为空，创建规则返回 404，数据库运行数为 0。

- GreenMail 实际重复 SMTP 投递同一 Message-ID，同一邮箱导入两封，Outbox 与消费回执各两条，同一规则只创建一次运行，规则快照为版本 2、`all`。该账户五封历史邮件无 Outbox 事件。此录屏验收阶段未启动执行 worker。
- 录屏 `D:\Projects\Synapse\docs\verification\artifacts\inbound-mail\p4-inbound-mail-browser.webm`，18.2 秒，1360 × 900，1,521,808 字节。SHA-256 `16274746881b8bb450bf5d1b1e612226e567348ad97fcdc5b612f15045187899`，Edge 播放与定位片尾通过。
- 本地使用真实 Platform API、PostgreSQL、AgentScope 数据面、Redis 和 GreenMail。此阶段无模型推理。独立 `app.modules.outbox_worker --poll-seconds 0.5` 以运行角色实际订阅、消费。完整 DDD 边界 19 项通过。

## P5 数字员工执行与恢复

`node tests/verification/p5-p7-inbound-mail-e2e.mjs p5` 通过。真实本地 AgentScope 2.0.13、独立 PostgreSQL 和 Redis、真实 Model Gateway。模型输出由确定性 OpenAI 兼容测试上游模拟。真实 GreenMail SMTP → IMAPS 输入。通过 SessionService 创建私有会话，使用稳定输入 ID 调用原生 `POST /chat/`，并通过 `GET /sessions/{id}/inputs/{input_id}/result` 获取真实执行回执。两封同线程邮件共用会话，第三封达到规则日上限。两个草稿进入待人工审批，测试邮箱无回复。

- 恢复故障注入将主库已完成运行退回到过期租约的运行态，保留提交标记，并清空已记录的回复 ID。worker 从原生收据恢复同一回复，输入 ID `6f61d6b32cd146be92724469b17d2fc0`，回复 ID `482bde5e9aab4adc86b77f8872d0fac3`。恢复前后浏览原生会话历史同一输入各一条，同一回复各一条，完整消息 ID 列表相同。
- AgentScope 2.0.13 普通对话拒绝 `submission_id`，该参数只适用于语音通道。实现改为持久化提交意图、使用确定性消息 ID、轮询原生结果。提交结果未知时保留待核对状态，避免再次执行。提交意图已落库而原生尚未收件的窗口仍需人工核对。
- 录屏 `D:\Projects\Synapse\docs\verification\artifacts\inbound-mail\p5-inbound-mail-browser.webm`，48.12 秒，1360 × 900，3,535,150 字节。SHA-256 `81da644040b2924d155d51cb1b59171c5f96b2f98de2478fbebb96eff29e8961`，Edge 播放与定位片尾通过。

## P6 人工审批与线程回复

`node tests/verification/p5-p7-inbound-mail-e2e.mjs p6` 通过。两封邮件独立会话。Edge 打开草稿，拒绝一封并确认测试邮箱没有对应回复，编辑并批准另一封。UI 显示 SMTP 已接收，独立 IMAPS 查询发件人测试邮箱实际读到唯一回复。断言回复正文等于人审后的文本，Message-ID 使用命令身份，In-Reply-To 与 References 都包含原邮件 ID，Auto-Submitted 为 `auto-replied`。再次提交审批返回 409，测试邮箱仍只有一封对应回复。

- 录屏 `D:\Projects\Synapse\docs\verification\artifacts\inbound-mail\p6-inbound-mail-browser.webm`，45.32 秒，1360 × 900，2,548,043 字节。SHA-256 `770d334cfb90e74760e725280728ddbd424b04a820e7c99fc0b202f30681a471`，Edge 播放与定位片尾通过。
- GreenMail SMTP 15325、SMTPS 15465、IMAPS 15993 仅绑定回环。回复出站使用独立端口/CIDR 和证书信任，经过真实 TLS。

## P7 端到端与故障验证

`node tests/verification/p5-p7-inbound-mail-e2e.mjs p7` 通过。从隔离 SMTP 投递开始，经过 IMAP IDLE、收件持久化、Outbox、私有数字员工会话、审批、SMTPS 和最终 IMAPS 邮箱读取。另一个实际租户的邮箱因出站未授权进入失败状态，其浏览器无法看到前一租户邮件，前一租户同时完成收件、执行及回复。

- 确认邮件实际送达测试邮箱，并断言线程头与草稿内容。模拟 SMTP 已接受且发送结果提交丢失，用过期 `sending` 租约故障注入而非杀死 SMTP 进程。worker 将状态转换为待核对，测试邮箱仍只收到一封。撤销邮箱授予后，原草稿详情返回 404。
- 主录屏 `D:\Projects\Synapse\docs\verification\artifacts\inbound-mail\p7-inbound-mail-browser.webm`，67.08 秒，1360 × 900，4,738,084 字节。SHA-256 `9bdea1cd736f975a53b09f1689781a7a691191fe308d87488a0f3fa460b92335`。另租户录屏 `D:\Projects\Synapse\docs\verification\artifacts\inbound-mail\p7-other-tenant-browser.webm`，1.92 秒，1360 × 900，104,986 字节。SHA-256 `f0f4a5e06af4ababca1d4f72de5b891a1d94cec82bb1b5cdcf0b7de61909e2b7`。两段均通过 Edge 播放及定位片尾。最终复跑还断言待核对状态返回的 Message-ID 与 IMAP 邮箱中的唯一回复完全一致。
- 在 PostgreSQL 使用两条运行角色连接持有并竞争同一 Workspace 的事务锁，第二个 claim 被拒绝，回滚第一条事务后可获取锁。这个补测验证了 claim 并发入口，未覆盖多实例长时间压力。
- 完整 DDD 边界 19 项通过。合并 SMTP 和 API 邮件回归，后端 25 项通过。前端 TypeScript 检查通过，邮件 Vitest 4 项通过。另验证 HTML 安全纯文本回退、自动发信头识别、稳定回复 Message-ID 及五个匹配字段。Compose YAML 可解析，未运行容器。
- 本地真实协议与运行服务范围为 GreenMail 2.1.9、Edge、Synapse FastAPI、PostgreSQL 17、Redis、AgentScope 2.0.13 和 Model Gateway。模型生成是确定性模拟上游。未发往公网、未推送、未部署。

## 验收边界

待协调端安排独立 UX 与独立验收。真实外部模型和生产级邮件供应商未接入，STARTTLS、UIDVALIDITY 实际换代、双租户均成功的并发全链路、撤权瞬间的并发竞态、提示注入对抗模型评估与移动端无障碍仍待专项验收。P7 第二租户覆盖隔离及连接故障。录屏均为实施者本地真实浏览器证据。

## 改动文件与复跑入口

- Platform 接收、存储及接口位于 `apps/api/app/platform/{application,infra,public_api}` 的 `mail_receive_worker.py`、`imap_connection.py`、`inbound_mime.py`、`mail_models.py`、`mail_router.py`、`mail_inbox_router.py`、`workspace_mail_directory.py`、`mail_reply.py` 及邮件公开契约。同步更新平台迁移、RLS 注册、导航和依赖装配。
- AgentScope 规则匹配、事件消费、任务执行及审批位于 `apps/api/app/modules/agentscope` 的 `mail_rule.py`、`mail_events.py`、`mail_run_worker.py`、`mail_rule_models.py`、`mail_rules.py` 和 `migrations/versions/agentscope_mail_*.py`。私有会话复用现有 `session_service.py`、运行端口及 HTTP 适配器。
- Web 邮件管理和收件箱位于 `apps/web/src/modules/platform/mail`，员工规则和审批位于 `apps/web/src/modules/agentscope/agents/components/mail-rules-tab.tsx`。同步更新 Studio、系统路由、权限导航、译文与生成的 OpenAPI 类型。
- 在 `apps/web` 运行各阶段的 `tests/verification/p0-inbound-mail-e2e.mjs` 至 `p4-inbound-mail-e2e.mjs` 和 `p5-p7-inbound-mail-e2e.mjs p5|p6|p7`。复播用 `node tests/verification/check-mail-recording.mjs <绝对路径>`。本机数据库 15483，Redis 16483，P7 Web 15188，API 18088，Gateway 18089，AgentScope 18090，模拟上游 18091。AgentScope 原生库使用 `postgresql+asyncpg`，启动前执行 `migrate.py`，本次隔离运行使用 trusted local workspace 配置。敏感文件只在本机临时目录。
