# AgentScope P4 非实时多模态与 Cron 验收

## 实现与契约

| 功能 | 公开契约与交互 |
| --- | --- |
| 图文会话 | `POST /api/v1/ai/sessions/{id}/messages` 与 `POST /api/v1/ai/sessions/{id}/stream` 接受文字及最多 4 张 PNG、JPEG、WebP 或 GIF，每张上限 2 MiB。支持只发图片。API 与 AgentScope 服务分别检查 MIME、扩展名、文件头和大小。原生会话保存 Base64 `DataBlock`，历史返回附件摘要，预览经 `GET /api/v1/ai/sessions/{id}/messages/{message_id}/attachments/{index}` 重新授权读取。 |
| 批量转写 | `POST /api/v1/ai/audio/transcriptions` 接收 WAV、MP3、M4A、WebM 或 OGG，上限 10 MiB。API 和 Gateway 分别校验上传。返回 `text`、`language`、`duration_ms`、`request_id`。供应商可以省略语言或时长。转写结果填入可编辑草稿，用户确认后发送。 |
| 朗读 | `POST /api/v1/ai/audio/speech` 接收文字、模型、声音、可选凭据及输出格式，返回 WAV 或 MP3，设置 `Cache-Control: no-store`。聊天界面使用 WAV，支持合成中、停止、进度控制与失败提示，切换至另一条回复会停止当前音频。 |
| 调度 | 保留固定间隔，以及 `POST /api/v1/ai/schedules/{id}/run`。新增五段 Cron、IANA 时区及有状态和无状态模式。`GET /api/v1/ai/schedules/preview` 返回下次执行时间，`GET /api/v1/ai/schedules/{id}/runs` 返回可链接至私有会话的执行记录，保留旧 `/dispatches` 读取路径。 |

Synapse API 保持独立的签名 HTTP/SSE 客户端，没有引入 AgentScope Python 依赖。语音转发使用绑定租户和 Workspace 的短期 Gateway 执行令牌，图片沿现有 Gateway Chat Completion 发送。会话历史及 SSE 投影剔除原生媒体数据源，附件需要当前账号的私有会话访问权限。只读权限允许查看所属任务和历史，提交消息、音频与变更或执行调度需要 `agent:execute`。

检查本机 AgentScope 2.0.13 后确认，图片和音频由 `DataBlock` 配合 `Base64Source` 或 `URLSource` 表示，未使用独立的 ImageBlock 或 AudioBlock。原生语音模型目录、声音档案和 ASR 分别位于 `/tts-model/`、`/voice-profile/` 与 `/asr/transcriptions`。P4 的 ASR 和 TTS 直接经 Synapse 的模型网关转发，原生语音路由未开放。原生调度接受 `cron_expression`、`timezone` 和 `stateful`。Synapse 保留 PostgreSQL 调度租约和授权复检，使用原生聊天回执验证指定输入对应的回复是否完成，无需同步第二份调度任务。SOP、Pipeline 和实时语音仍未开放。

### UX 取舍

- 沿用聊天布局，用图标入口、文件预览、删除按钮和实时反馈减少操作步骤。批量语音使用文件上传，朗读与转写的模型和声音可在聊天页调整。现有绑定凭据可用时沿用该凭据，否则使用 Workspace 模型路由。
- 新建任务默认使用北京时间和无状态会话，保留旧任务的间隔和新会话行为。生成的会话只对任务所有者可见。历史采用可用 Escape 关闭的抽屉。权限不足与失败状态保留明确提示和可用的会话链接。
- Cron 按本地时区计算并以 UTC 持久化。跨越夏令时缺失的分钟时跳过该分钟。手动运行保持下次自动执行时间，有状态任务在绑定配置变化后开始新的上下文。迁移复用现有表与 RLS 策略。降级会删除 Cron 和会话绑定列，保留已有会话、执行记录及间隔字段。

## 测试命令与结果

本机使用 PostgreSQL 17.9、Redis 8.0.2、真实 Synapse API、Model Gateway、AgentScope 2.0.13 和 Vite。上游使用确定性 OpenAI 兼容测试桩与合成凭据。浏览器为 Edge 159.0.4402.55，由 Playwright 1.59.1 驱动。

| 目录 | 实际命令 | 结果 |
| --- | --- | --- |
| 仓库根目录 | `node apps/web/tests/verification/p4-local-service.mjs migrate` | 顺序执行 AgentScope 的 `.venv/Scripts/python.exe migrate.py`，并在 API 环境执行 `-m app.platform.provision_db_roles`、`-m app.modules.migrate --edition items`、再次配置角色和 `-m app.initial_data`。数据库版本分别为 `0006_session_list_index` 与 `agentscope_p4_cron`。 |
| `apps/agent-service` | `.venv/Scripts/python.exe -m pytest tests -q` | 62 项通过，含 8 项 P4 契约用例。 |
| 仓库根目录 | `node apps/web/tests/verification/p4-local-service.mjs api-test` | 运行全部 10 个 `test_agentscope_*.py`，61 项通过，14 条弃用警告。 |
| 仓库根目录 | `node scripts/generate-openapi.mjs --edition items` | 重新生成 OpenAPI TypeScript 和构建清单。 |
| `apps/web` | `pnpm.cmd exec tsc -b`、`pnpm.cmd test`、`pnpm.cmd build` | 类型检查与构建通过，140 项测试通过，7 项跳过。Vite 保留大分块警告。 |
| 仓库根目录 | `node apps/web/tests/verification/p4-agentscope-e2e.mjs` | 四项场景及视频回放通过，无页面脚本异常。 |

前端命令使用 `%TEMP%/synapse-branding-tools/pnpm/node_modules/.bin/pnpm.cmd`。隔离 PostgreSQL 用 `initdb.exe -D $data -U postgres -A trust --locale=C -E UTF8` 初始化，用 `pg_ctl.exe -D $data -o '-h 127.0.0.1 -p 15462' -l $log -w start` 启动，并依次创建 `agent_p4` 和 `synapse_p4`。Redis 使用 `redis-server.exe --bind 127.0.0.1 --port 16492 --save "" --appendonly no`。应用分别用 `p4-local-service.mjs api`、`gateway`、`agent`、`upstream` 和 `web` 启动。测试夹具位于 `%TEMP%/synapse-p4-e2e`。

## 浏览器与隔离证据

| 场景 | 已核对的证据 |
| --- | --- |
| 图文 | 测试桩收到 48 × 32 PNG，SHA-256 与 Edge 上传的数据完全一致。回复报告该尺寸。聊天气泡即时显示图片，刷新后授权缩略图仍成功加载。另一个 Workspace 请求同一附件返回 404。 |
| ASR | Edge 上传有效 WAV，测试桩收到原始字节和映射后的 ASR 模型名。转写出现在草稿中，经编辑后发送，测试桩收到编辑后的内容。 |
| TTS | Edge 收到 `audio/wav` 与 `no-store`，原生播放器的时间真实推进。切换另一条回复时只存在一个播放器，停止后播放器被移除。合成声音为测试音。 |
| Cron | `Asia/Shanghai` 的有状态任务连续两次链接到 `2100a18b-32f3-45a3-bdfc-fb03f1db782d`，会话保留两次输入。`UTC` 的无状态任务分别链接到 `185fc20d-e6eb-440d-84c8-f9d9c70fed9a` 与 `8192c3be-c985-49cb-bfcc-317c66018f59`，各自只有一次输入。无效 Cron 和 IANA 时区均返回 422，即时显示在表单中。 |
| RLS | PostgreSQL 的 `public.workspace`、`agentscope.runtime_schedule`、`agentscope.runtime_schedule_dispatch` 与 `agentscope.runtime_resource` 均启用并强制执行 RLS。`app_runtime` 的超级用户和 RLS 绕过权限均为假，缺少作用域时无法读到任何调度记录。API 测试分别覆盖租户、Workspace、所有者和只读权限。 |

录制为 [p4-agentscope-multimodal-cron.webm](artifacts/p4/p4-agentscope-multimodal-cron.webm)，大小 **3,485,477 字节**，SHA-256 为 `04648048dca604eed86939614ea21439441eed8cf091d520e23c63506b53b6c8`。Edge 回放触发 `ended`，时长 **31.96 秒**，画面为 **1360 × 900**，共 **799 帧**，掉帧 0。产物按仓库规则由 Git 忽略。

应用进程按本次夹具记录的 PID 关闭，Redis 通过 `redis-cli.exe -p 16492 shutdown nosave` 退出，PostgreSQL 通过 `pg_ctl.exe -D $data -m fast -w stop` 正常关闭。复查确认 `15462`、`16492`、`18230`、`18231`、`18232`、`18233` 与 `15285` 全部释放，未影响同级项目服务。

## P5 接续与验收边界

P5 可沿用 `agentscope_p4_cron` 和更新后的 Web 构建清单。浏览器验收使用本地模拟模型，实测的是 PNG、WAV、手动触发和桌面界面。真实供应商的图像支持、转写准确率、合成音质、其余媒体格式、移动设备和生产定时触发均需专项复验。API 测试覆盖 Cron 时间计算和后台租约。未执行 Git 提交或推送。
