# 实时收件与审批回复独立复验

2026-12-26，基于当前工作树。原实施阶段和原始证据见 [P0–P7 验收台账](inbound-mail-stages.md)。

## 契约与检查结果

| 检查 | 命令与结果 |
| --- | --- |
| 隔离数据库迁移 | `apps/api/.venv/Scripts/python.exe -m app.modules.migrate --edition items` 在既有隔离库与新建空库均退出 0，完成 Platform、Items、Gateway 和 AgentScope 四个模块迁移。空库通过 `pg_class` 核对收件游标、收件、附件、邮箱授权、规则和运行六张表均启用强制 RLS。 |
| DDD 和后端回归 | `pytest tests/architecture/test_import_boundaries.py tests/platform/test_mail_delivery.py tests/api/routes/test_mail.py -q` 通过 25 项，含 19 项架构边界检查。 |
| UIDVALIDITY 与自动回复 | `pytest tests/platform/test_inbound_mail_worker.py -q` 通过 1 项。模拟 IMAP 返回新 UIDVALIDITY，实际同步与入库逻辑把边界内邮件标为历史。模拟自动回复进入收件存储但没有 Outbox 事件，下一封普通邮件产生唯一事件。测试使用协议和事务替身。 |
| AgentScope 工具权限 | `pytest tests/contracts/test_tool_guard_contract.py -q` 通过 6 项，含通配拒绝规则。邮件专用会话使用通配拒绝策略；模拟上游返回固定文本，该结果衡量权限契约与邮件处理行为。 |
| 并发 claim 锁 | 两条隔离 PostgreSQL `app_runtime` 连接使用实际的 Workspace 锁键并执行 `pg_try_advisory_xact_lock(hashtextextended(key, 0))`。同一时刻首连接获得锁，第二连接失败，首连接回滚后第二连接成功。 |
| 撤权后 worker 复查 | 在隔离库为一次未发送的运行注入 `status='approved'`，SQL 只在邮箱授权已删除且运行仍待审批时更新目标行。实际 schedule worker 把运行置为 `revoked`，GreenMail IMAPS 验证原发件邮箱没有该主题回复。 |
| OpenAPI 和类型 | `node scripts/generate-openapi.mjs --edition items` 退出 0，二次生成的邮件相关产物、Gateway 类型和构建清单哈希一致。`node node_modules/typescript/bin/tsc -b` 退出 0。生成器同步了当前分支已存在的 Gateway trace schema；邮件 API 签名本轮没有修改。 |
| Vite | `node node_modules/vite/bin/vite.js build --outDir <独立临时目录>` 退出 0，保留大 chunk 和 Node deprecation 提示。 |
| 变更文件 lint | 后端 `ruff check` 退出 0，修复 Platform 公共模块导入顺序。前端 ESLint 退出 0，修复五处 QueryKey 依赖，保留三处 Fast Refresh 警告，生成文件按 ESLint 配置忽略。 |
| 原 P0–P7 录屏 | `node tests/verification/check-mail-recording.mjs <WebM>` 对九段原录屏均退出 0，Edge 可播放并定位到片尾。P7 主租户与隔离租户分别为 67.08 秒和 1.92 秒，均为 1360 × 900。 |

Platform 邮箱、游标、收件与附件为租户资源，Workspace 通过显式邮箱授权使用。规则、运行与审批通过 `/api/v1/ai/mail-rules` 按租户和 Workspace 解析作用域，模型凭据与会话维持个人归属。审批操作需要当前执行权限及有效邮箱授权。审批回复由后台任务发送，SMTP 已接收与结果待核对分别建模。前端 QueryKey 补齐用途对应的请求变量，原作用域前缀仍供变更后刷新。

## UX 审阅

- 信息架构把租户通信中心的邮箱、收件与同步记录，以及 Workspace 员工页的规则、触发和审核分开。源邮件、收件人、草稿与审批动作在同一对话框中。
- 源码核对收件箱的加载、空态、失败重试、附件错误和批量部分完成反馈，规则与草稿具备授权失效错误提示。SMTP 已接收、失败和人工核对有独立状态文案。
- Edge 390 × 844 收件箱检查通过。浏览器注入列表 503 后，键盘激活重试，真实请求恢复至筛选空态。搜索框可聚焦，页面无横向溢出和浏览器运行异常。
- 审核对话框增加可访问描述。键盘关闭后将焦点还给审核按钮，原按钮因运行状态变化消失时可回到触发记录标题。
- 关闭审批对话框即释放草稿查询缓存，草稿读取失败时隐藏原邮件与审批控件。服务端撤权返回 404 时，界面显示重试入口。
- 本轮 UX 为事后复验。P0–P6 沿用阶段记录作为历史证据，完整读屏与全部移动端路径仍待专项验收。

## P7 浏览器复跑与录屏

`node tests/verification/p5-p7-inbound-mail-e2e.mjs p7` 退出 0，测试批次 `p7-e6e896d9`。两封普通邮件分别获得原生运行回执和独立私有会话。Edge 从移动端用键盘打开审核弹窗，显示恶意 HTML 邮件的纯文本正文，隐藏脚本内容，Escape 关闭并恢复焦点。带 `Auto-Submitted: auto-replied` 的邮件真实入库，未创建运行或回复。

批准编辑后的第一封回复，IMAPS 实查原发件邮箱收到唯一同线程回复，线程头、正文及稳定 Message-ID 均符合预期。将该发送记录注入为过期租约后，后台转为待核对，IMAPS 仍只有一封回复。第二封待审批时撤销邮箱授权，重开弹窗提示草稿加载失败，既读正文和审批框均不可见。再次提交审批返回 409，原发件邮箱没有第二封回复。另一租户持续无法读取第一租户邮件，且其未获准的 IMAP 端点报错。

两段新录屏均通过 `check-mail-recording.mjs` 的 Edge 播放与片尾定位，尺寸 1360 × 900。原录屏保留。

| 录屏 | 时长 | SHA-256 |
| --- | --- | --- |
| [P7 主租户](artifacts/inbound-mail/p7-independent-recheck-browser.webm) | 162.68 秒 | `0c0dfa24db9750dd9b6a8590185e6c7c1781cb30212a357bc554233ee2caa065` |
| [P7 隔离租户](artifacts/inbound-mail/p7-independent-recheck-other-tenant.webm) | 2.20 秒 | `e97047cb7454bf4ab98da637a08544d4c9ea7c3856f93e2e57795209d2a6992f` |

## 隔离环境和剩余范围

复跑使用回环地址上的 Web 15188、FastAPI 18088、Gateway 18089、AgentScope 18090、模拟模型 18091、PostgreSQL 15483、Redis 16483，以及 GreenMail SMTP 15325、SMTPS 15465 和 IMAPS 15993。独立启动 `app.platform.application.mail_receive_worker`、`app.modules.outbox_worker` 和 `app.modules.schedule_worker`。服务仅使用本机临时测试凭据。本地 SMTP、IMAPS、数据库和 AgentScope 请求实际执行，模型由确定性本地替身响应。

当前工作树的 AgentScope 依赖固定为 2.0.13，与 ADR 和仓库协作约定记录的 2.0.12 存在版本差异，2.0.12 兼容性仍待验收。真实邮件供应商、STARTTLS、真实服务端更换 UIDVALIDITY、生产模型的注入对抗、两个租户都成功发信的并发全链路与长期压力测试也仍待验收。

隔离复跑初次因模拟上游缺少临时工作目录配置而返回 500。恢复该配置后，撤权断言按真实接口契约调整为审批 POST 返回 409，并检查统一错误体的 `message` 字段。撤权后的草稿 GET 返回 404。重新授权建立了新的时间边界，旧邮件草稿仍不可读，因此最终脚本先验证第一封获批回复，再用第二封待审批邮件验证撤权阻止发送。

## 本轮文件

- Web 审核与授权组件 `apps/web/src/modules/agentscope/agents/components/mail-rules-tab.tsx`、`apps/web/src/modules/platform/mail/mail-workspace-grants.tsx`。
- 后端导入排序 `apps/api/app/platform/public_api/__init__.py`，生成类型 `apps/web/src/modules/gateway/api/generated/openapi.ts`。
- 回归入口 `apps/api/tests/platform/test_inbound_mail_worker.py`、`apps/web/tests/verification/p5-p7-inbound-mail-e2e.mjs`。
- 台账 `docs/development-status.md`、`docs/verification/inbound-mail-stages.md` 与本报告。
