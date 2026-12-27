# Harness 插件迁移验收清单及本地证据

以 01–04 设计及 05 §4–5 修订为准。未标通过的条目均待验收。实施者自测不能替代独立验收。

|阶段|需验证的行为|证据|
|---|---|---|
|M0|单一 manifest 校验四份样例、生命周期及 probe_connection；官方 2.0.13 公开扩展面、禁止补丁与业务层直接依赖；移除 pipeline 冗余项|官方契约 24 通过，见 M0。|
|M1|五表迁移及双层 RLS，跨租户/空间拒绝，制品不可覆盖，AST/密钥/零代码预检，无沙箱拒绝自定义代码；签名控制、无损切换、失败回滚、最小包和插件中心浏览器录屏|预检、RLS、RustFS、双宿主、浏览器通过，见 M1 补验。|
|M2|决策引擎、授权与计划并发单执行、MCP 路径及用户隔离、热态单 RTT；通知队列租约、改写守卫回退、静默不续跑、零 Nacos|见 M2 及通知、预算补验，外部服务模拟。|
|M3|Webhook 与长连接共用契约，过期 epoch 拒写、配置热刷新、五项预处理、群操作幂等、卡片回调及 Web 录屏、Redis 分槽与可靠补偿|通用实现复测见文末，业务对端联验见集成树。|
|M4|业务合并，督办、身份和 OIDC 回归，Wildfire 1102/1103/248 降级及侧栏，双包绑定对账，双员工并发、跨租户灰度压测和回滚|独立集成树验收报告同名，原业务分支未改。|
|升级|隔离环境更换官方依赖，复跑契约、业务回归，比较业务改动文件和行数|初演练 48 通过，最终全量对比见集成树。|

## 05 决策项

D-01 见下。D-02 沙箱拒绝、D-03 通知独立低 RPM 密钥与 allowed_groups、月度 token 硬预算、D-04 版本文档、D-05 签名兼容、D-07 存量单数表及新增表登记、D-08 轨迹脱敏、D-09 可靠投递均待验证。D-06 外仓凭据轮换和第三方接口修复不在本次本地操作内。

## D-01 起点回归

独立工作树 D:/Projects/Synapse-m4-94c6，分支 integration/harness-m4-94c6，实际双亲合并 4477c31（a2e76e0、82406ff），解决 32 处冲突。gitea/loongxiaodu 本地缓存比 loongxiaodu 多 5 个提交，origin 无该分支，Gitea SSH 认证失败，无法确认服务器最新提交。保留 feat 的 agent-service 和 modules/agentscope，督办代理和身份查询移入 modules/loongxiaodu_bridge，路由 URL 保持不变。新增 Alembic 合流版本 94c6a71f0abc，重新生成 OpenAPI、manifest 和 TanStack 路由树。

在临时 PostgreSQL 127.0.0.1 端口 56494 的 m4test 中初次仅升级平台导致 items.item 缺失，81 通过、2 跳过、4 错误。按 prestart.sh 执行 provision_db_roles、app.modules.migrate --edition items、再次授权，配置受限角色后在 apps/api 复跑以下命令，86 通过、4 条 Alembic 弃用警告。已停止临时实例。

    python -m pytest -q tests/platform/test_supervision_proxy.py tests/platform/test_supervision_preferences.py tests/platform/test_aiplus_identity_sync.py tests/platform/test_identity_lookup.py tests/core/test_enterprise_oidc.py tests/core/test_oidc_connections.py tests/api/routes/test_oidc_connections.py

apps/web 使用 pnpm 10.32.1 安装依赖，vitest run src/modules/platform/supervision/supervision.test.ts 通过 3 项。仅本地测试，外部身份源与督办服务未实连，未覆盖浏览器、线上灰度或后续插件代码。

## M0 契约冻结

协调方独立 UX 评审要求导入预览展示名称、类型、版本、兼容范围、权限和缺失绑定，错误定位字段且不回显凭据，渠道连通测试与插件健康分开。plugins/manifest.py 的 preview 仅投影展示字段，require_bindings 单独检查安装所需槽位，渠道使用 probe_connection，统一生命周期 setup、health_check、teardown。四个样例共用 parse_manifest，02/04 的归档摘要示意值省略，03 渠道按契约补最小样例，workbuddy 的内容摘要仍为设计占位，均为测试样例。

apps/agent-service 下执行 .venv/Scripts/python.exe -m pytest -q tests/contracts/test_plugin_spi.py tests/contracts/test_agentscope_2_0_13_surface.py 得 24 通过，pytest 提示 strict_config 未识别。官方 2.0.13 真包，未修改其源码。Ruff 按 py312 检查 plugins 和新增契约测试通过。初次使用仓库 py314 规则生成了低版本不兼容的异常语法，已恢复括号并在服务解释器实测。M0 无浏览器页面，未验证安装、真实连接或升级。独立验收待办。

## M1 导入 UX 评审

协调方要求管理员在当前租户和空间预检与确认均鉴权，范围变化清空预览，列出权限变化、版本、来源、摘要、绑定和状态，导入不启用。预检零写入，同版同摘要幂等，异摘要拒绝，存储失败可重试。无沙箱禁用自定义代码。列表搜索、空错与权限态、移动端单列与全屏预览、拖放与键盘、焦点恢复及读屏播报需验证。

### M1 导入实测

- 接口 GET /api/v1/ai/plugins，POST /preview 和 /upload（后两者位于同一前缀）。当前空间 owner/admin 且具备 agent:configure 才能写。预览票据绑定操作者、租户、空间、插件、版本和服务端摘要，600 秒有效。确认复检后导入 draft，不改变运行指针。
- 本地 PostgreSQL m1test 执行 app.modules.migrate --edition items 和 provision_db_roles。五表 FORCE RLS 均为真。以 app_runtime 执行 python -m pytest -q tests/modules/test_agentscope_plugins.py，2 通过。首次越权写被拒后事务清理遮蔽错误，改以保存点断言，复测覆盖跨租户/跨空间读空、写拒绝、普通成员拒绝、模拟存储失败后重试及幂等。
- 服务侧 tests/contracts 下 test_plugin_spi.py、test_plugin_preflight.py、test_agentscope_2_0_13_surface.py 合计 33 通过。覆盖路径逃逸、重复、密钥、脚本、AST、无沙箱拒绝及按 skills/contracts/tests 排序与换行归一的内容摘要。仅提供零代码路径，不执行自定义代码。
- 本地真实 API 58194、Vite 58394、受限 PG 56494。58294 使用独立 FastAPI 测试宿主挂载实际预检路由和签名检查，S3 由内存 HTTP 模拟，并断言 If-None-Match 为星号。未实连 S3 或完整 AgentScope 宿主。首次测试令牌长度不足返回 503，调整隔离配置后成功。platform-minimal 两个并发导入仅产生一次 PUT，同一版本 b1237cbd-138a-42ea-8a08-3c805d56bfcd 返回 existing false/true，预检记录数未变。更换文件、同版异内容、换空间复用票据均 409，新空间列表仍空，不可见空间 404。
- Edge 实测 [1320 桌面](harness-m1-video/desktop.webm) 和 [390 窄屏](harness-m1-video/mobile.webm)。键盘开选择框、展开权限、Esc 恢复焦点、重复确认、空结果与重置、无水平溢出通过。脚本 [import.cjs](harness-m1-video/import.cjs) 需要 M1_URL、M1_WORKSPACE、M1_VIDEO、M1_ARCHIVE 和隔离测试账号环境变量 FIRST_SUPERUSER、FIRST_SUPERUSER_PASSWORD，预先导入相同制品。内容摘要断言在本次浏览器录屏之后加入并经服务侧测试，尚无读屏器实测。自动审批曾拒绝批量后台启动命令，改用独立前台测试进程。
- 待独立验收。下一功能 UX 要求展示目标、影响范围和版本差异，精确绑定与版本号并发保护，区分探活、部分成功和真实生效，允许回滚，验证断线对账和在途排空。

### M1 切换与回滚

GET /api/v1/ai/plugins/bindings 展示当前目标与副本确认，PUT 同路径提交 version_id、sha256、expected_revision 和可选共享 agent_id。POST /bindings/{binding_id}/rollback 需 expected_revision。预检、S3 读回摘要、权限和修订号校验后才修改目标。运行态由内部签名 desired 与 report-health 确认。配置独立 AGENTSCOPE_PLUGIN_CONTROL_SECRET（至少 32 字节）启用 HKDF 签名广播与 Redis 作用域索引，AGENTSCOPE_PLUGIN_REPLICAS 指定期望数。无控制密钥时只有本进程通知，未配置期望数时不报全量成功。

- 本地 PostgreSQL、Redis 8.0.2 端口 58494、单副本隔离宿主及模拟 S3。初次内部调用遇到路由缺 tags 导致生成操作 ID 失败，修复后观察到对账 desired 与 report-health 均 200。独立工作空间 cf5f7551-3771-415d-b7cb-4d8e13d2f76e 中 1.0.0 第 1 版，旧 CAS 409，2.0.0 第 2 版，回滚至 1.0.0 第 3 版，单副本报告 healthy。Edge 实测 [桌面](harness-m1-video/rollback-desktop.webm) 和 [窄屏](harness-m1-video/rollback-mobile.webm) 均逐次回滚至 2.0.0 和 1.0.0。
- 服务契约增加 test_plugin_loader.py 和原生 RAG、create_app 回归，合计 45 通过。模拟插件覆盖旧回合取消排空、异常释放、探针失败保留原指针、5 连错熔断回调、模拟缩短轮询周期恢复及签名防篡改防重放。未实测多副本和真实沙箱。当前切换只对零代码且无需外部绑定的包开放，实际引擎接入待 M2。Redis 作用域索引丢失或注册者被撤权后还需重新登记，副本计数暂按当前修订的历史确认而非实时心跳。未独立验收。

## M2 决策确认 UX 评审

独立预审要求只读预检卡显示目标、身份、参数、范围、过期和未执行状态，确认与取消显式操作，作用域、计划版本、有效期及授权均服务端校验。跨端只执行一次，外部超时后仅查询或人工核对，重载保留状态，键盘、窄屏和读屏均可核对。

### M1 补验

RustFS 1.1.0 Windows 官方发布包经 GitHub 发布元数据 SHA-256 4252b25f06682cd08de9b4a97ed5aed95dad3fa0c8cb0cf46b7f08a7276ac664 校验，在 127.0.0.1 端口 58594 使用独立目录。真实 boto3 请求首次 If-None-Match 星号写入 200，同键再写 412，读回原内容。未连接线上 S3。

在同一隔离 PG、Redis 和真实 RustFS 上运行两个独立 FastAPI 测试宿主 pod-a / pod-b（58294 / 58694），挂载产品预检与运行路由，API 期望副本数 2。实际绑定 b8e5dd64-0c20-4396-81a3-917d171102b4，两个进程槽位均从 1.0.0 修订 1 切至 2.0.0 修订 2，旧 CAS 409。测试宿主向 pod-a 业务借用块注入 5 次异常，两端经签名回报与轮询自动恢复到 1.0.0 修订 3，PG 显示 healthy 和两个确认，两个槽位 in_flight 均 0。异常为故障注入，未模拟存储或 Redis。独立宿主未启动完整官方聊天应用，探活失败保留旧指针仍为单进程测试。

### M1 双宿主探活补验

两进程重启后从真实 Redis 登记索引恢复到修订 3，调用隔离测试宿主临时探测入口，使用缺少两个凭据和端点绑定的 workbuddy 清单构造 DataPlugin 候选。两个进程均拒绝不健康候选，均返回 retained true、revision 3，未切换指针。测试入口不在产品代码内。

### M2 决策与计划首轮

- 首次迁入相邻 aiplus_harness/aiplus/decision.py 的九类契约与两级校验，未复制上游 AgentScope。选择官方 on_model_call 中间件和 custom_agent_cls，保留原生回复、历史与事件流。默认 native_react，结构化引擎通过独立 MCP 资源授权。普通模型输出 confirm 不会触发写操作。已接入 reply、clarify、readonly、prepare、amend 及显式卡片确认或取消，direct 和多步 workflow 仅有契约，未开放执行。完整模型改写及生产 MCP 票据联调仍待验。
- agentscope_plans_v1 三表已升级。签名 POST /api/v1/ai/internal/decisions/turn 支持 discover、readonly、prepare，GET /api/v1/ai/sessions/{session_id}/plan 查看个人计划，POST 同路径凭快照、摘要和显式 verdict 确认/取消。并发事务先提交唯一 claimed grant，再调用外部服务；结果未知不重发。
- API 受限 app_runtime 运行 tests/modules/test_agentscope_decisions.py 与 test_agentscope_plugins.py 共 4 通过。真实 PostgreSQL，模拟 httpx.MockTransport MCP，双确认只新增一次 /todo/mcp，旧计划或摘要拒绝、取消、过期、超时后刷新不重试、内部服务迟到结果测试通过。真实账号跨人、真实外部签名和迟到回执入口待验。
- 服务 test_decision_dispatch.py 初测误用 reply 流式读取，改用官方 reply_stream(yield_final_msg=True) 后真实 SDK + 模拟模型和工具 3 通过。Agent Studio 6 项既有测试通过。Edge [桌面确认](harness-m2-video/confirm-desktop.webm) 和 [窄屏重载](harness-m2-video/result-mobile.webm) 使用真实 UI、API 与受限 PG，模拟 HTTP MCP 和空消息历史/队列。首轮测试宿主历史接口 404 后补齐模拟，未验证真实聊天生成到确认的整链路。

### 隔离兼容升级

PyPI 官方最新正式版查询为 2.0.13。临时 Python 3.12.16 虚拟环境按 requirements-test.txt 中服务依赖将 SDK 改为 2.0.12 开始演练，未复制原环境。最初 freeze 发现原环境存在两个 cryptography 元数据版本，转为独立解析声明依赖。运行 tests/contracts 下 test_agentscope_2_0_13_surface、test_plugin_spi、test_plugin_preflight、test_plugin_loader、test_native_rag_contract、test_create_app_contract、test_decision_dispatch，升级前 29 通过 19 失败（含版本锁、清单和原生扩展契约）。仅用 uv pip install --no-deps agentscope==2.0.13 更换官方依赖，uv pip check 检查 175 包一致，原套件 48 通过，一条 strict_config 警告。升级过程中业务代码变动 0 文件 0 行，无 SDK 补丁。此为既有迁移路径重演，未验证高于 2.0.13 的版本，不证明未来兼容。

### M2 直接操作与多步预检补验

- direct 仅对个人所有的智能体显式授权的 direct_tools 开放，服务目录须明确 direct、model-and-server、require_confirm=false。引擎和 API 每轮最多两次，持久化预占后外呼，重复参数拒绝，结果未知阻止下一次写入。workflow 按规则查询及 workflow_item_schema 映射，最多 32 项，各自预检，逐步确认，成功回执与下一步快照同事务更新。界面记录步骤顺序、当前目标及阻塞状态。
- 受限 PG 跑 decisions 和 plugins 共 7 通过，含同账号两个真实会话交叉确认 409、独立缓存、直接调用去重及第三次拒绝、超时阻断、工作流刷新续办和旧卡拒绝。官方 2.0.13 test_decision_dispatch.py 4 通过，含自定义 code/label/codes 字段映射与两次上限。MCP 和模型均为模拟。
- Edge [1320 键盘确认并重载](harness-m2-video/workflow-desktop.webm) 及 [390 独立浏览器上下文继续确认](harness-m2-video/workflow-mobile.webm) 通过，实际 API、受限 PG 与前端，模拟聊天历史和本机 HTTP MCP。未覆盖真实业务 MCP、跨用户、多渠道确认或真实模型生成。
补验 test_workspace_peer_cannot_confirm 在 app_runtime 受限 PG 建立同租户第二账号，通过真实登录和空间成员 API 验证其为同一空间 admin。读取和确认个人计划均 403/404，未返回摘要，模拟 MCP 调用量不变。原用户随后确认成功，调用量仅加一。决策及插件 API 回归合计 8 通过。

### M2 持久化网页通知

- 04 三表迁移 agentscope_notifications_v1 在隔离 PG 升级成功。POST /api/v1/ai/notifications 预览与摘要确认，GET 同路径仅返回本人网页通知，GET /status 供空间管理员查脱敏状态。生产调度每 5 秒执行，按收件人独立改写，PG 行锁抢占及租约令牌拒绝旧回执。投递状态未知禁止盲重发，仅明确 retry 进入有界退避。结构化引擎下一轮 discover 消费个人静默记录，不触发官方 inbox。
- 真实受限 PG tests/modules/test_agentscope_{notifications,decisions,plugins}.py 共 17 通过。覆盖 3 并发去重、租约过期接管、旧写拒绝、部分恢复、隔离渲染、五维拒绝、超时回退、两次签名 discover 仅首次取到静默通知。D-03 已实际签发独立 Gateway key（notification-rewrite 单组、6 RPM），停用后拒绝重签。未使用线上供应商。
- [桌面键盘](harness-m2-video/notice-desktop.webm) 和 [390 窄屏](harness-m2-video/notice-mobile.webm) 经真实 API、PG、已绑定最小包、独立本地工作进程执行。首次脚本未传登录环境变量导致 422，修复后两端均确认送达一条且兜底一条。模型超时由注入模拟。尚未验证真实调度进程、生产模型、外部 IM 和跨渠道回执。当前静默上下文为 PG 消费标记，尚无 Redis 辅助缓存与原生引擎接入。
M2 POST /api/v1/ai/llm/text 采用当前工作区 agent:execute、可见智能体、启用路由组与短时执行票据。未指定模型时选择 default 或唯一非空路由组，多组无 default 时返回 422。受限 PG test_agentscope_text.py 两项通过，覆盖非流式、SSE 完整末片优先、用量、拒绝超限输入和不可用模型组。Gateway 票据和 HTTP 响应模拟，未验证生产模型。

### M3 D-03 月度预算

- gateway_monthly_budget 升级已在隔离库执行。ApiKey 新增 token_quota_monthly，空值不启用，0 拒绝，通知专用密钥默认 1,000,000，6 RPM，限 notification-rewrite 组。按 UTC 月在转发前原子预留，超限 429。并发 6 连接，1 放行、5 拦截，模拟旧月用量重置，未指定输出上限 422。受限 PG test_gateway_budget、test_agentscope_notifications、test_gateway、test_gateway_rerank 合计 19 通过。
- 当前预算按序列化文本 UTF-8 字节、消息开销及最大输出保守预占，不按供应商 tokenizer 精算，失败或中断不退预占。受预算约束的 key 仅允许有明确上限的单路文本，音频、嵌入与重排拒绝。该结果证明 PG 并发预占上限，不能保证外部供应商计费或金额上限。

### 通知与预算补验

- 用独立 Redis silent_context:{user}:{session} 队列传递 delivery ID，受限 PG 复核归属并在漏发布时补偿。SilentContextMiddleware 在经认证的根会话 on_reply 入口消费，排除外部渠道。真实 Redis 验证用户隔离及消费清空。真实 SDK 三轮 reply_stream 与模拟模型观测到通知依次为无、有、无，回合内到达未续跑。脚本中的 SDK 监听用内存模拟队列，API 侧另测真实 PG 和 Redis。
- gateway_budget_receipts 实际迁移成功。预占后按可靠 usage 结算；路由解析失败和脱敏拦截释放，缺用量或中断保留预占。真实受限 PG 四线程重复回执只有一次冲减，模拟跨月迟到结算不影响新月。Gateway budget、notifications、gateway、gateway_rerank 共 20 通过，未对接真实计费方。

### M3 渠道第一轮

- 原有飞书、钉钉、Discord 通过 IMChannelPlugin 验签、探测、文本投递。配置修改复核 revision，候选凭据测试通过才加密保存。GatewayLease 独立 Redis Lua 接管、续约、释放、重试、群操作去重，新增 PG runtime_channel 水位及签名 heartbeat。长连接插件实接与业务回执链路待 M4。
- 真实隔离 Redis + 2 个逻辑租约持有者、模拟群操作和飞书 challenge，重放控制签名丢弃，含 SDK 决策测试共 7 通过。初次心跳路由缺标签导致 4 项 IndexError，修正后 API 受限 PG 与 Redis 通知、决策、插件、P5、Gateway budget、text 共 25 通过，含旧 epoch、候选探测失败、旧版本更新拒绝及跨空间隔离。
- [1320 键盘轮换](harness-m3-video/rotate-desktop.webm)、[390 窄屏轮换](harness-m3-video/rotate-mobile.webm)。初次种子缺 default_model 创建返回 422，补入隔离测试模型组后通过。实际 UI、API、签名 channel_worker，模拟外部连接探测，双方每次依次返回 502、200、200。未验证真实飞书账号。

### M3 卡片与管线第二轮

- agentscope_cards_v1 已建持久化绑定与回调配置双层 RLS。飞书计划卡只在已设置 owner_open_id 和 encrypt_key 的本人私聊展示交互，拒绝群聊确认。卡片事件通过飞书验签后直接走个人计划确认事务，跳过模型，旧卡和重放拒绝。真实受限 PG test_persisted_dm_card 使用模拟事件和 MCP，跨人、跨群拒绝，独立连接并发仅一次执行、旧回执拒绝、网页重新查询同一终态。API 相关套件 26 通过。
- test_harness_cards、test_im_gateway、test_decision_dispatch 共 10 通过。Web 与飞书编码的 UTF-8 等值阈值、减 1 字节、中文大载荷、敏感内容拒绝、终态不能更新时发新卡都有测试。超限回退仅告知进入登录后原会话，未提供跳转。真实 Redis 10 并发群消息去重、增量水位、全体提及静默、6 条分 5+1、私聊指针、附件短引用和跨人拒绝、只读裁剪及卡片优先级已通过组件验证。
- 未验证真实飞书消息、表单业务回调、终态远端更新或跨进程实时推送。五项预处理尚需长连接接入，当前网页计划卡沿用 M2 录屏。Gateway 可靠队列未核实的发送中断保留 pending 记录，禁止无条件重发。
槽位补验：共享智能体的 decision_services 逐一匹配服务别名、工作区 HTTP MCP、加密凭据、prepare 工具及 pin_exact content_bundles。候选启用强制刷新发现，运行发现按作用域缓存。test_mcp_slot_and_digest 在受限 PG 模拟目录验证个人资源拒绝、正确摘要通过和漂移拒绝；API 合计 27、服务合计 38 通过。挂载时提供技能索引及有界 composer 知识。

## M3 通用能力最终补验

通用分支不带业务插件或业务数据。补充 plugins/gateway_worker.py 工厂宿主、Redis 发送前接管与结果未知隔离、签名配置刷新及群操作 API、路由/渠道/智能体的管线选择、只读保留轮数、表单档案回调和 Web 详情及表单。凭据按作用域解密，终态和回执不含输入原文。Web 与 IM 共享持久绑定，过期、旧卡及越权拒绝。强制并发单执行，回调超时结果待核实。

以本地 m1test、受限 app_runtime 和 Redis 测试，API 的通知、决策、插件、P5、预算和纯文本 28 通过，含飞书成功及超时两种模拟回调，Web 与 IM 竞争一次。Agent 服务 test_plugin_loader、test_plugin_preflight、test_plugin_spi、test_harness_cards、test_im_gateway、test_decision_dispatch 共 38 通过。前端 tsc -b 退出 0。通用分支未运行外部渠道。独立集成树 D:/Projects/Synapse-m4-94c6 的 docs/verification/harness-migration-94c6.md 记录业务包、双员工、长连接、录屏和完整升级复演。未推送部署，独立验收仍待协调方完成。
