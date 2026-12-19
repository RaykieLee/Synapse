# AgentScope P2 MCP、Skill 与工作区文件验证

日期 2026-12-19，分支 `feat/fast-vben-on-synapse-ui`。本报告记录本机实施复验，供独立验收使用。

## 根因与修复

失败截图显示 `reports` 已展开，但目录为空。控制面与 AgentScope 数据面的列表请求均返回 200，磁盘上也有原生 Write 生成的 `reports/observation.txt`。Windows 上 `DirEntry.stat()` 返回的链接计数为 0，而同一文件的 `os.lstat()` 返回 1。目录扫描由此把正常文件排除。Windows 路径现用 `os.lstat()` 获取元数据，Linux 仍使用基于目录描述符的遍历。单硬链接要求、符号链接与重解析点拒绝、路径校验和文件大小限制保持原样。加入嵌套目录列表断言后，Windows 上修复前复现为空列表，修复后通过。生产改动仅涉及 `apps/agent-service/extensions/workspace_file_io.py`，HTTP 契约未变。

## 浏览器与测试桩证据

使用 Microsoft Edge、Playwright 1.59.1 和 1360 × 900 桌面视口。Synapse API、独立 Model Gateway、AgentScope 2.0.13、PostgreSQL 17.9、Redis 8.0.2 及 Vite 实际运行。模型、HTTP MCP 库存服务与 ClawHub 目录和 ZIP 包由本机确定性测试桩提供，使用临时合成凭据。MCP 协议交互、工具执行、Skill 加载及文件读写通过实际运行时完成。

| 场景 | 验证结果 |
| --- | --- |
| MCP 与 Skill | 页面新增的 HTTP MCP 和自定义 Skill 显示已同步。API 不返回 MCP 授权头明文。空 stdio 允许清单拒绝未批准命令，返回 422 和 `STDIO_COMMAND_NOT_ALLOWED`。聊天确认后，原生 AgentScope 调用一次 MCP 库存、两次 Skill 和一次 Write。模型桩确认实际工具返回含 `17 amber lenses`、`silver transit` 和 `polar ledger complete` 后返回最终答复。 |
| Hub | 页面完成列表、搜索、预览及当前工作区安装。Synapse 以签名请求获取 Skill 包并生成 `source=hub`、`scope=workspace`、`mount_state=synced` 的登记项。最终用例中 Hub 搜索计数增加 2、ZIP 下载增加 1，安装的原生 Skill 在聊天中返回预期内容。 |
| 文件浏览与编辑 | 在文件对话框展开 `reports`，打开并读取 Write 产物。取消未保存确认会保留草稿。保存返回 204。按「重新读取」及整页刷新后重开文件，均读到保存内容。 |
| 下载与隔离 | 浏览器下载文件名正确，下载内容和签名 URL 的 HTTP 200 响应均逐字节匹配。格式无效与签名被修改的票据均返回 401，路径越界返回 422，切换工作区访问同一会话返回 404。同空间另一会话看不到 `reports`。下载过期和撤权另由 API 测试覆盖，分别返回 401 和 403。 |

录屏 `D:\Projects\Synapse\docs\verification\artifacts\p2\p2-agentscope-workspace-e2e.webm`，**1,903,680 字节**。SHA-256 为 `f43f319d4a48e844d78a2736038988a44056f898240dcd770d460cc3b5b54422`。Edge 以正常速度播至 `ended`，时长 18.4 秒，1360 × 900，460 帧，零掉帧。录像只保存在本机，受现有 `artifacts/` 规则忽略。

## 接口、隔离与 UX

- 资源走 `/api/v1/ai/resources/{mcp|skill}`。Hub 提供 `/api/v1/ai/hub/{kind}`、`/{kind}/detail`、`/{kind}/install`，服务端校验当前空间的配置写权限。会话目录、文本保存和删除、签名票据及下载走 `/api/v1/ai/sessions/{id}/files` 及子路径。文件必须归当前账号的私有会话。已有文件用 `revision` 防止覆盖已变化的内容。签名下载票据有效期 60 秒，绑定账号、租户、工作区、会话和路径，实际下载时重检权限。
- API 环境实查未安装 AgentScope SDK。API 到独立 AgentScope 使用 HMAC 签名转发。保留 `allowed_stdio_commands` 和 `SynapseToolGuardMiddleware`。未引入 SOP、Pipeline 或 RealtimeAgent。
- PostgreSQL 实查 `public` 有 34 张表、`agentscope` 有 15 张表同时启用和强制 RLS。`agentscope.runtime_resource` 的 `USING` 与 `WITH CHECK` 均检查 `app.tenant_id` 和 `app.workspace_id`。`app_runtime` 不是超级用户且无绕过 RLS 权限。独立原生库及会话文件遵循 ADR 0004 的应用层隔离，本次使用受信任的 Windows 本地工作区。
- 桌面目录与编辑器并排，窄屏可通过「目录」展开。标题、文件名、展开状态和编辑器有可访问名称或状态。只读视图说明写权限要求，二进制和超在线编辑大小的文件保留下载入口。编辑器保留未保存确认并播报反馈，资源同步有部分失败提示。本次浏览器覆盖桌面、未保存确认和 Esc，窄屏、读屏、只读角色界面和部分失败提示仍待独立复验。

## 实际执行命令

| 目录 | 命令 | 结果 |
| --- | --- | --- |
| `apps/agent-service` | `.venv/Scripts/python.exe -m pytest tests/contracts/test_workspace_p2_contract.py::test_files_crud_revision_and_download_limits -q` | 修复前 1 失败，确认普通文件未列出。 |
| `apps/agent-service` | `.venv/Scripts/python.exe -m pytest tests -q` | 50 通过，含目录、CRUD、链接与大小限制。 |
| 仓库根目录 | `node apps/web/tests/verification/p2-local-service.mjs api-test` | 47 通过，14 条弃用警告。脚本在 `apps/api` 用 `.venv/Scripts/python.exe -m pytest -q` 执行全部 8 个 `tests/modules/test_agentscope_*.py` 文件。新增 P2 路由测试以 SQLite 和模拟运行时验证挂载请求、Hub、文件 CRUD、越界、下载过期、篡改与撤权。 |
| 仓库根目录 | `node scripts/generate-openapi.mjs --edition items` | 生成成功。 |
| `apps/web` | `npm.cmd exec --yes --package=pnpm@10.32.1 -- pnpm exec tsc -b` | 通过。 |
| `apps/web` | `npm.cmd exec --yes --package=pnpm@10.32.1 -- pnpm test` | 28 个测试文件，140 通过、7 跳过。 |
| `apps/web` | `npm.cmd exec --yes --package=pnpm@10.32.1 -- pnpm build` | 通过，Vite 转换 2,619 个模块，报告包体积告警。 |
| 仓库根目录 | `node apps/web/tests/verification/p2-agentscope-e2e.mjs` | 最终退出码 0，录屏及回放检查通过。重启后首次调用遇到 API 尚未就绪而返回 502，待服务就绪后两次浏览器复跑均通过。 |
| 仓库根目录 | `git diff --check` | 通过。 |

本机复验复用 `%TEMP%\synapse-p2-e2e` 的隔离夹具。以 `pg_ctl.exe -D $data -o '-h 127.0.0.1 -p 15460' -l $log -w start` 重启 PostgreSQL。Redis 使用 `redis-server.exe --bind 127.0.0.1 --port 16490 --save "" --appendonly no`。用 `node apps/web/tests/verification/p2-local-service.mjs` 分别启动 `api`、`gateway`、`agent`、`upstream`、`web`。运行结束后关闭这些进程与隔离数据库，7 个测试端口均释放，保留夹具便于复验。

## 待独立验收与 P3 接续

真实外部模型、第三方 MCP、GitHub MCP Hub 安装、已批准的 stdio 工具在容器沙箱中的实际执行、Linux/Kubernetes 文件存储和第二账号及跨租户场景仍待独立验收。P3 可复用 P2 隔离夹具和录屏脚本，本报告只确认上述本机验收和覆盖边界。无数据库结构改动，未提交 Git，未推送。
