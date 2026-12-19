# AgentScope P1 Qdrant 与双模式检索验证

日期 2026-12-19。分支 `feat/fast-vben-on-synapse-ui`。本文记录实施者本机复验，独立功能验收由协调方安排。

## 浏览器与 Qdrant 证据

最终用例使用 Playwright 1.59.1 和桌面 Microsoft Edge，视口与录制尺寸为 1360 × 900。真实服务包括 Vite、Synapse API、独立 Model Gateway、AgentScope 2.0.13、PostgreSQL 17.9、Redis 8.0.2、Qdrant 1.20.4。本地确定性 OpenAI 兼容桩只提供 Embedding 和 Chat Completions。模型桩只有在收到注入内容或原生工具返回的文档事实后才返回预期答案，并对带唯一标记的 TXT 首次向量化请求返回 HTTP 400。

| 场景 | 最终结果 |
| --- | --- |
| 共享与隔离 | 从页面创建知识库，选择当前空间共享网关凭据和模型路由组，勾选工作区共享。API 回读为 `KNOWLEDGE_BASE`、`scope=workspace`，换到另一工作区请求同一 ID 返回 404。该用例使用同一账号在两个工作区验证隔离。 |
| 文档与预览 | 从同一文件输入上传 Markdown、PDF、TXT。Markdown 和 PDF 进入就绪，PDF 抽屉展示解析文本及页码，Esc 关闭。TXT 首次进入失败，按「重试索引」得到 202，随后进入就绪。 |
| 真实向量检索 | 实测集合 `kb_7ab1d1b28b704ea68299ebe14b2472b4` 包含 3 个点，向量维度为 4。检索 `aurora inventory` 首项为 `aurora.md`，Qdrant 原始得分 `1.0000001`。 |
| 自动 RAG | 从 Agent 编辑页绑定知识库并启用两种检索。聊天中的回答含 `42 violet lanterns`，展开「参考来源」可见知识库、文件、片段和分数。 |
| 主动检索 | 在另一私有会话中关闭自动检索并保留主动检索。模型桩请求调用原生 `search_knowledge`。聊天工具卡展示查询词、PDF 来源、得分及片段，最终回复含 `seven copper gates`。 |
| 删除清理 | 页面二次确认删除 TXT，点数从 3 降至 2。随后删除知识库，向 Qdrant 获取集合清单确认该集合消失。 |
| 主库隔离 | `public` 中 34 张表启用并强制 RLS，`agentscope` 中 15 张表启用并强制 RLS。知识库及文档元数据表均为 `ENABLE + FORCE`。`app_runtime` 的 `rolsuper`、`rolbypassrls` 均为 false。 |

**录屏**  `D:\Projects\Synapse\docs\verification\artifacts\p1\p1-agentscope-qdrant-rag.webm`  
**大小** 2,869,754 字节  
**SHA-256** `8de8f78f837d5797387656b7167d789f1f5f7b13d74f1efd0d87d273d1f25843`

录屏保存于本机，由仓库现有的 `artifacts/` 忽略规则排除。最终浏览器命令退出码 0。 另用 Playwright 启动 Microsoft Edge，从头播放至结束，浏览器报告 24.64 秒、1360 × 900 和 616 帧。

## 接口与运维

- Synapse 提供 `/api/v1/ai/knowledge-bases` 的分页列表、创建、详情、更新和删除，并在其下提供文档分页、多格式上传、重试、删除、切片分页及检索测试。上传每个请求处理一个文件，单文件上限 20 MB。服务端从允许的扩展名确定解析类型。原生 `parsing`、`chunking`、`indexing` 统一呈现为 `indexing`，`error` 映射为 `failed`。
- Synapse 的 `agentscope.runtime_knowledge_base` 保存业务 UUID、租户和工作区归属、可见性、网关凭据绑定及原生记录映射。KB 原生运行记录由租户及工作区派生的运行分区隔离，集合由原生 `CollectionPerKbManager` 分配。文档状态、文档数据和向量由 AgentScope、Blob Store 与 Qdrant 管理。浏览器不接收原生身份和网关令牌。
- API 到 AgentScope 使用签名 HTTP/SSE 和租户、工作区、操作者上下文。数据面通过签名回调取得短期执行令牌，每次向量化前执行 Synapse 作用域、凭据和模型绑定校验，随后调用 Model Gateway 的 `/v1/embeddings`。原生 KB 凭据只存 Synapse 引用。正常对话仍使用 P0 的 Gateway 聊天执行令牌。
- Agent 的 `rag_binding` 支持分别开启自动检索和主动检索。私有会话的 `GET/PUT /api/v1/ai/sessions/{id}/knowledge` 支持覆盖配置，提交 `null` 恢复 Agent 设置。每一轮运行重新读取当前可见、仍存在的知识库，共享智能体的默认绑定仅允许共享知识库。
- 旧版关键词知识库保留独立入口及历史数据。Alembic 修订 `agentscope_p1_native_rag` 追加可空的原生映射与配置列，已有行无原生映射，不自动重建向量。已建库的 Embedding 和切片参数固定。若需换模型或切片策略，创建新库并重新上传。停用 Qdrant 前应先导出所需原文并保留主库和数据面备份，回退迁移不会删除 Qdrant 数据。
- Compose 的 `agentscope` profile 配置了内部 Qdrant 服务及持久卷，AgentScope 使用独立 Blob 卷。K8s 配置 Qdrant StatefulSet、PVC 和网络策略。K8s 运行需要 `agentscope-runtime` Secret 中的 `AGENTSCOPE_BLOB_S3_BUCKET` 及相应 S3 授权，可用 `AGENTSCOPE_BLOB_S3_ENDPOINT` 指向集群内 S3 兼容服务。附带策略允许同命名空间中带 `app=agentscope-blob-store` 标签的服务端点，经 443 或 9000 访问。接入外部托管 Blob 或 Qdrant 时需按环境配置最小出站策略。Qdrant API key 可选，生产用 Secret 注入。

## UX 取舍

- 依独立 UX 审查方案，知识库列表展示归属、Embedding 模型、文档统计和更新时间。详情分文档列表、检索测试、设置与共享。上传支持拖放与多选，逐文件显示结果。状态使用图标与文字，异步状态由 `aria-live` 播报。工作区共享成员看到只读标记，具备写权限的所有者可管理共享与内容。
- 切片抽屉分页显示序号、字符数、PDF 页码和可展开元数据，支持复制与首个关键词高亮。检索测试提供 Top-K、最低相似度、耗时和零命中提示。文档索引期间停用删除，避免在同一条索引流水线尚未完成时删除。库与文档删除均需二次确认。
- Agent 编辑器和聊天侧栏共享同一绑定控件，只允许新选至少有一个就绪文档的库。自动检索来源折叠在回复下，主动检索通过可展开的工具卡呈现。Embedding 候选来自当前凭据可见的网关目录。目录可能包含仅用于聊天的模型，保存时真实 Embedding 探测失败将在表单内提示并阻止创建。

## 执行记录

| 目录 | 实际命令 | 结果 |
| --- | --- | --- |
| `apps/agent-service` | `uv pip install --python .venv/Scripts/python.exe -r requirements.txt` | 安装 AgentScope 2.0.13 的 RAG、Qdrant、S3 依赖。 |
| `apps/agent-service` | `.venv/Scripts/python.exe migrate.py` | 隔离原生库 `agent_p1` 迁移成功。 |
| `apps/agent-service` | `.venv/Scripts/python.exe -m pytest tests -q` | 32 通过。 |
| `apps/api` | `.venv/Scripts/python.exe -m app.platform.provision_db_roles`、`.venv/Scripts/python.exe -m app.modules.migrate --edition items`、再次 provision 后以运行角色执行 `.venv/Scripts/python.exe -m app.initial_data` | `synapse_p1` 迁移及初始化成功，AgentScope 子模块 head 为 `agentscope_p1_native_rag`。 |
| `apps/api` | PowerShell `$files=Get-ChildItem tests/modules/test_agentscope_*.py \| ForEach-Object FullName`，随后 `.venv/Scripts/python.exe -m pytest -q $files tests/modules/test_gateway_request_headers.py::test_routing_passes_request_headers_to_chat_stream_and_embeddings` | 46 通过，含已有 Embedding 执行令牌隔离测试。 |
| 仓库根目录 | `node scripts/generate-openapi.mjs --edition items` | 生成 TypeScript API 类型和 `build-manifest.ts`。 |
| `apps/web` | `npm.cmd exec --yes --package=pnpm@10.32.1 -- pnpm exec tsc -b` | 通过。 |
| `apps/web` | `npm.cmd exec --yes --package=pnpm@10.32.1 -- pnpm test` | 28 测试文件，140 通过，7 跳过。 |
| `apps/web` | `npm.cmd exec --yes --package=pnpm@10.32.1 -- pnpm build` | 通过，Vite 转换 2,615 个模块并报告既有包体积阈值告警。 |
| `apps/web` | `node tests/verification/p1-agentscope-e2e.mjs` | 最终浏览器用例退出码 0。 |
| 仓库根目录 | `git diff --check` | 通过。Compose 与 K8s 文件已用 PyYAML 解析。 |

本地启动使用 `node apps/web/tests/verification/p1-local-service.mjs api`、`gateway`、`agent`、`upstream`、`web` 五个独立进程。命令分别启动 `uvicorn app.main:app --host 127.0.0.1 --port 18110`、`uvicorn app.modules.gateway.standalone_app:app --host 127.0.0.1 --port 18111`、`uvicorn main:create --factory --host 127.0.0.1 --port 18112`、`uvicorn p1_rag_upstream:app --app-dir tests/fixtures --host 127.0.0.1 --port 18113` 以及 `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 15183 --strictPort`。脚本从当前用户临时目录的 `synapse-p1-e2e` 读取合成凭据，未复制上游运行数据库或真实 `.env`。

PostgreSQL 使用隔离目录 `%TEMP%\synapse-p1-e2e\pg-data`，执行 `initdb.exe -D $data -U postgres -A trust --locale=C -E UTF8`，随后 `pg_ctl.exe -D $data -o '-h 127.0.0.1 -p 15459' -l $log -w start`，再用 `createdb.exe -h 127.0.0.1 -p 15459 -U postgres <db>` 建立两个 P1 库。Redis 执行 `redis-server.exe --bind 127.0.0.1 --port 16489 --save '' --appendonly no`。Qdrant 使用官方 Windows 原生发布包，压缩包 SHA-256 为 `ed34c8209086a91829e1315bb8771611ada1ea6ac92d5a3d81630dad3e33d0a0`。运行 `qdrant.exe` 时设置 `QDRANT__SERVICE__HOST=127.0.0.1`、`QDRANT__SERVICE__HTTP_PORT=16333`、`QDRANT__SERVICE__GRPC_PORT=16334` 与独立 `QDRANT__STORAGE__STORAGE_PATH`。

## 待独立复验

本地浏览器覆盖桌面与 Esc 关抽屉。未实测移动端、屏幕阅读器、第二账号的共享视图、真实外部模型、Docker 或 Kubernetes 上的 S3 及多副本故障恢复。兼容的 DOCX、CSV、JSON 解析器契约已固定，最终录屏覆盖 Markdown、PDF 和 TXT。大规模批量索引与并发重试、删除、进程中断后的跨库补偿仍需验证。AgentScope 独立数据库继续遵循 ADR 0004 的应用层分区。未部署、未提交 Git、未推送。
