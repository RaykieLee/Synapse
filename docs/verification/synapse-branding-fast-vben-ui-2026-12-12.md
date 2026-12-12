# Synapse 品牌统一：fast-vben UI 分支

日期：2026-12-12。分支：`feat/fast-vben-on-synapse-ui`。修改前基线：`6f1d9a6`。

本轮将 `loongxiaodu` 分支 `89fdc3b` 中适用的品牌调整迁入本分支，并按当前代码修订说明文档。按用户已确认的要求，由主线程实施与验证，不标记为独立智能体验收或生产发布。

## 范围与分支差异

本分支包含 Platform、`items`、模型网关和原生 AgentScope 接入，没有龙小督督办模块。AgentScope 名称与当前原生服务/认证代理实现保留；现有企业身份集成的连接码、字段、权限及租户/Workspace 边界不变。本轮没有引入另一分支的业务代码。

产品默认名称使用 Synapse。上游版权、许可证、算法来源和历史发布记录保留；贡献指南、问题/PR 模板改为面向当前项目，上游作者赞助配置与 Discussions 跳转移除。`items` 等技术标识与现有 API 路由保留。

界面沿用现有信息架构和布局。偏好写入失败沿用错误反馈与回滚，浏览器存储不可用时网关视图仍可在当前页面切换。未进行本轮浏览器或可访问性实测。

## 名称与兼容契约

| 项目 | 新行为 | 兼容与局限 |
| --- | --- | --- |
| API 与邮件默认名称 | `PROJECT_NAME` 默认 `Synapse`，未配置的发件名称随之采用 Synapse | 显式配置优先 |
| MFA | 新绑定默认 issuer 为 `Synapse` | 不改已存 TOTP 密钥，显式 issuer 配置优先；真实验证器待验 |
| Redis | 默认前缀为 `synapse`，与 `.env.example` 一致 | 显式旧前缀继续有效；不迁移旧默认前缀中的短期缓存/登录挑战 |
| 内置系统名称 | 新播种 `system.name=Synapse`；新增数据迁移处理已存旧默认值 | 仅匹配 `key=system.name`、`value=Fast Vben Admin`、`group=system`、`is_system=true`，保留自定义名称 |
| 公开参数缓存 | 常规初始化额外提升 `PUBLIC_SETTINGS` namespace | 独立执行数据库迁移不连接 Redis；绕过初始化时依赖原 TTL 或显式失效 |
| HTTP 指标 | 主指标使用 `synapse_http_*` | 从同一测量值导出 `fast_vben_http_*` 兼容别名，不重复计数 |
| 网关新 Key | 使用 `synapse_`，展示前缀取前 16 字符 | SHA-256 鉴权算法不变，已有 `mp_` Key 与归属不变 |
| 网关脱敏 | 生成 `__SYNAPSE_<CATEGORY>_<hmac>__` | 同时识别历史 `__MP_…__`，包括流式分片和工具参数；仍按 tenant/key/session scope 还原 |
| 类别与流式长度 | 类别限定为最多 40 个 ASCII 字母、数字或下划线 | 新 token 保持在现有 64 字符缓冲范围内 |
| 本地网关示例 | 新播种演示 Key 为 `synapse_demo_local_dev_key_2026`，页面使用 `<SYNAPSE_API_KEY>` | 不轮换已有 Key；沿用 local 环境与显式 demo 开关限制 |
| 主题偏好 | 默认 Cookie 为 `synapse-theme` | 无有效新值时读取 `vite-ui-theme`，挂载后确认新值再删除旧值；自定义 `storageKey` 独立 |
| 外观保存/重置 | 表单按 Provider 的实际 `storageKey` 读回确认；重置明确保存 `system` | 保留主题/字体暂存、确认与失败回滚，防止遗留旧 Cookie 恢复已重置选择 |
| 网关视图偏好 | 写入 `synapse.gateway.contextLook` | 回退读取 `magpie.ctxLook`，不因存储失败阻断页面 |

新增 Platform revision 为 `f0d7c2b9e4a6`，通过 Alembic `ScriptDirectory` 确认前驱为 `e9a3c7d5b2f0`，未改历史迁移。PostgreSQL 路径逐租户绑定事务局部 `app.tenant_id`，不关闭 FORCE RLS；成功后恢复父作用域，失败由 Alembic 事务回滚。downgrade 保留名称数据，避免误改用户主动选择的 Synapse 名称。

## 改动文件

路径相对于仓库根目录；目录后的文件名均属于该目录。

| 范围 | 文件 |
| --- | --- |
| API 默认值与指标 | `apps/api/app/core/config.py`、`metrics.py` |
| 播种与缓存 | `apps/api/app/platform/bootstrap_configuration.py`、`bootstrap.py` |
| 名称迁移 | `apps/api/app/alembic/versions/f0d7c2b9e4a6_use_synapse_default_system_name.py` |
| 网关 | `apps/api/app/modules/gateway/domain/crypto.py`、`domain/redaction.py`、`infrastructure/seed.py` |
| 主题与外观 | `apps/web/src/lib/theme-preference.ts`、`apps/web/src/context/theme-provider.tsx`、`apps/web/src/modules/platform/profile/appearance-tab.tsx` |
| 网关界面与偏好 | `apps/web/src/modules/gateway/lib/preferences.ts`、`components/ContextMapCard.tsx`、`pages/GatewayPage.tsx`、`pages/MaskingPage.tsx` |
| 新后端测试 | `apps/api/tests/branding/test_gateway_branding.py`、`test_metrics_branding.py`、`test_settings_branding.py`、`test_system_name_migration.py` |
| 既有后端断言 | `apps/api/tests/api/routes/test_utils.py`、`test_system_config.py`、`apps/api/tests/platform/test_bootstrap.py` |
| 前端测试 | `apps/web/src/lib/theme-preference.test.ts`、`apps/web/src/modules/gateway/lib/preferences.test.ts`、`apps/web/src/modules/platform/__tests__/core-isolation.test.ts` |
| 协作模板 | `apps/web/.github/CONTRIBUTING.md`、`PULL_REQUEST_TEMPLATE.md`、`ISSUE_TEMPLATE/config.yml`、两个问题模板；删除 `FUNDING.yml` |
| 项目资料 | `apps/api/README.md`、`apps/api/pyproject.toml`、`apps/web/CHANGELOG.md`、`CONTEXT.md`、`THIRD_PARTY_NOTICES.md`、`docs/source-provenance.md` |
| 交付记录 | `docs/development-status.md`、本报告 |

## 实际验证

| 检查 | 结果 | 证据与限制 |
| --- | --- | --- |
| 后端定向测试 | **27/27 通过** | `tests/branding/`：20 项网关、2 项指标、2 项配置、3 项迁移测试；排除全项目数据库 fixture |
| Key 与脱敏兼容 | **通过** | 新 Key 与旧哈希、新旧 token 混用、每个双分片切点、多种分片长度、未知/不完整 token、响应正文和工具参数、跨 tenant/key/session 不还原 |
| HTTP 指标 | **通过** | 隔离 FastAPI 应用发起真实本地测试请求，确认新旧计数/耗时次数/在途值一致，关闭采集时均不计数 |
| 系统名称数据迁移 | **通过，SQLite 隔离数据** | 多租户旧默认值更新；自定义名称、非系统记录、其他参数与已有 Synapse 值保留；重复执行幂等、降级保留 |
| PostgreSQL 作用域调用 | **通过，模拟** | 包装连接模拟 `current_setting`/`set_config`，验证逐租户绑定与父 scope 恢复；不能作为真实 RLS 或失败事务回滚验收 |
| Alembic 图 | **通过** | 修改前唯一 head=`e9a3c7d5b2f0`；修改后唯一 head=`f0d7c2b9e4a6` |
| 前端定向测试 | **30/30 通过，4 个文件** | 主题兼容 12 项、网关偏好 6 项，及既有 core-isolation/configuration 测试 |
| TypeScript | **通过** | `pnpm exec tsc -b --noEmit` |
| 定向 Ruff | **通过** | 变更的后端实现、迁移、新测试和既有测试断言 |
| 定向 ESLint | **0 errors / 4 warnings** | 10 个 TS/TSX 文件；警告均来自 `ContextMapCard.tsx` 既有非组件导出 |
| 新前端文件格式 | **通过** | 新增的主题/网关偏好实现及测试共 4 个文件通过 Prettier 检查 |
| 空白与保护范围 | **通过** | `git diff --check`；原生 AgentScope 服务、代理、前端、部署/Edition、环境示例、Web 许可证及依赖锁文件与基线无差异 |

前端复现命令，在 `apps/web` 运行：

```text
pnpm exec vitest run src/lib/theme-preference.test.ts src/modules/gateway/lib/preferences.test.ts src/modules/platform/__tests__/core-isolation.test.ts src/modules/platform/__tests__/configuration.test.ts
pnpm exec tsc -b --noEmit
```

后端从空临时工作目录执行，使用合成环境变量，`PYTHONPATH` 指向本仓库 `apps/api`，`POSTGRES_PORT=1`、`REDIS_URL` 为空，不连接已有服务。提供合成的 `POSTGRES_SERVER`、`POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`FIRST_SUPERUSER`、`FIRST_SUPERUSER_PASSWORD`、`SECRET_KEY` 后运行：

```text
<仓库>/apps/api/.venv/Scripts/python.exe -m pytest --confcutdir=<仓库>/apps/api/tests/branding <仓库>/apps/api/tests/branding -q
```

## 提交前复核

以 `6f1d9a6` 到本次工作树为范围，按 code-review 的规范与需求两条检查线由主线程复核，没有发现阻止本次提交的问题。

| 检查线 | 结论 | 复核依据 |
| --- | --- | --- |
| 仓库规范 | 未发现新增违规 | 新迁移接实际 head，不改历史 revision；没有新增模型归属、跨模块 ORM 依赖或鉴权边界；版权原文逐字比较一致；分支已有服务、企业身份集成与部署文件无差异 |
| 用户需求 | 未发现缺失或越界 | 默认品牌改为 Synapse，旧 Key/指标/token/偏好保留兼容；自定义租户名称和显式配置优先；AgentScope 及上游来源保留，未引入本分支不存在的督办模块 |

已刷新远端分支，提交前本地与 `origin/feat/fast-vben-on-synapse-ui` 均位于 `6f1d9a6`，没有其他人的新增提交需要合并。本轮测试结果对应当前产品代码；之后仅补充交付记录。

## 待验收与保留痕迹

- 真实 PostgreSQL 上的新迁移、`app_runtime` RLS、失败事务回滚和 Redis 缓存失效尚未验证。
- 已同步既有数据库测试断言，但本轮未运行其完整数据库 fixture；原生 AgentScope 仅确认代码未改，没有重新进行运行时验收。
- 浏览器外观保存/回滚、移动端与可访问性、真实 MFA 绑定和真实模型供应商调用仍待验证。
- 本轮没有操作真实环境文件、运行数据库、现有 Key 或服务器部署。
- 源码中保留的旧名称用于兼容、迁移匹配、测试、上游来源/算法注释、版权和历史记录。历史文档保留其当时的分支和产品名称。
