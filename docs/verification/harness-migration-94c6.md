# Harness 插件迁移验收清单及本地证据

以 01–04 设计及 05 §4–5 修订为准。未标通过的条目均待验收。实施者自测不能替代独立验收。

|阶段|需验证的行为|证据|
|---|---|---|
|M0|单一 manifest 校验四份样例、生命周期及 probe_connection；官方 2.0.13 公开扩展面、禁止补丁与业务层直接依赖；移除 pipeline 冗余项|待验|
|M1|五表迁移及双层 RLS，跨租户/空间拒绝，制品不可覆盖，AST/密钥/零代码预检，无沙箱拒绝自定义代码；签名控制、无损切换、失败回滚、最小包和插件中心浏览器录屏|待验|
|M2|决策引擎、授权与计划并发单执行、MCP 路径及用户隔离、热态单 RTT；通知队列租约、改写守卫回退、静默不续跑、零 Nacos|待验|
|M3|Webhook 与长连接共用契约，过期 epoch 拒写、配置热刷新、五项预处理、群操作幂等、卡片回调及 Web 录屏、Redis 分槽与可靠补偿|待验|
|M4|业务合并，督办、身份和 OIDC 回归，Wildfire 1102/1103/248 降级及侧栏，双包绑定对账，双员工并发、跨租户灰度压测和回滚|仅结构合并及部分回归有下列证据|
|升级|隔离环境更换官方依赖，复跑契约、业务回归，比较业务改动文件和行数|待验|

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
