# AgentScope Demo 聊天组件复用与主题按钮合并部署验证（2026-12-22）

- **日期**：2026-12-22
- **分支 / 基线提交**：`feat/fast-vben-on-synapse-ui`（基线 `10818bc`，未提交、未推送）
- **部署主机**：`aegixwork-langfuse-2`（`172.16.28.5`）
- **Web 地址**：`http://172.16.28.5:5173`
- **构建产物（现网）**：`synapse/web:10818bc-chat-theme-r2`（`sha256:6e611d31e298522821de0f97d6887a8ad7a14cfc52d96f97869c0732625baf2b`）
- **回滚镜像（已保留）**：`synapse/web:10818bc`（`sha256:775912d3d169f111d84427a64a9cf84ee3d016f9fb74be37d9e2f7272b60dd54`）
- **配置备份目录**：`/data/app/lgdg/synapse-release/backup-10818bc-chat-theme-20261222-102244/`（权限 `700`，含 `compose.yml`、`compose.override.yml`、`.env`）

---

## 1. AgentScope Demo 源码核对（来源、版本、许可与依赖）

| 核对项 | 实际核查结果 |
| --- | --- |
| 线索目录 | `D:/AI+/Aegix Work/web_ui` 与 `D:/AI+/Aegix Work/web_ui/frontend` |
| 包与版本 | 根 `package.json`: `agentscope-web-ui@1.0.0`（`private: true`）；前端 `package.json`: `frontend@0.0.0`；`pnpm-lock.yaml` 固定依赖 `@agentscope-ai/agentscope@0.0.9` |
| 仓库 / 许可证 | `D:/AI+/Aegix Work/web_ui` 无独立 `.git` 或顶层 `LICENSE` 文件；其核心 SDK `node_modules/.pnpm/@agentscope-ai+agentscope@0.0.9/node_modules/@agentscope-ai/agentscope/LICENSE` 明确为 **Apache License, Version 2.0（Copyright 2026 Alibaba）** |
| 引入依赖 | 新增 `react-markdown@^10.1.0`（MIT）与 `remark-gfm@^4.0.1`（MIT）至 `apps/web/package.json` 及 `apps/web/pnpm-lock.yaml`（`lockfileVersion: '9.0'`，与 Dockerfile `pnpm@9.15.0` 兼容） |
| 复用既有依赖 | `lucide-react`、`@radix-ui/react-collapsible`、`@radix-ui/react-tooltip`、`@radix-ui/react-popover`、`class-variance-authority`、`clsx`、`tailwind-merge`（Synapse 已有，未重复引入） |
| 排除依赖 | 未引入 `@agentscope-ai/agentscope`、`react-router-dom`、`next-themes`、`i18next`、`onborda`、`framer-motion`、`mime-types`、`@tailwindcss/typography`、`shadcn-prose`，全部适配到 Synapse 现有技术栈与自包含 `.chat-prose` 样式 |
| 开源声明更新 | 已在 `docs/source-provenance.md`、`THIRD_PARTY_NOTICES.md` 及各复用/适配文件头部保留来源与修改说明（Apache-2.0 §4(b)），未复制 `.env`、数据库、密钥、上游 `.git` 或 `node_modules` |

---

## 2. 实际复用组件源码路径与适配清单

### 2.1 AgentScope Demo 复用与适配映射

| AgentScope Demo 源码路径（`D:/AI+/Aegix Work/web_ui/frontend/`） | Synapse 目标路径（`apps/web/`） | 适配要点与保留能力 |
| --- | --- | --- |
| `src/components/chat/MessageBubble.tsx` | `src/modules/agentscope/chat/message-bubble.tsx` | 复用消息气泡排版、Markdown+GFM 渲染与代码块复制按钮、`<details>` 思考过程展示、`HintBlock` 折叠卡、同工具分组与底部状态徽章（运行态旋转/完成勾/耗时/输入输出 Token）；保留 Synapse 历史与待发送图片预览、`ToolApprovalCard`、`KnowledgeReferences`、TTS 朗读入口、SSE 断线恢复与检查凭据入口；修复 Python/AgentScope 无时区 UTC ISO 时间戳导致的实时计时器 8 小时偏移 |
| `src/components/chat/TextInput.tsx` | `src/modules/agentscope/chat/chat-composer.tsx` | 复用圆角输入容器、顶部附件预览芯片（缩略图/加载态/移除按钮）、无边框自适应高度输入框、`Enter` 发送 / `Shift+Enter` 换行及 IME 组合输入保护、聚焦才显露的快捷键提示与圆形操作按钮栏；将图片格式说明和音频设置从常驻说明收进 Tooltip 与 Popover；保留 Synapse 图片上传/校验、ASR 语音转文字、流式中断按钮与排队发送语义 |
| `src/components/chat/Empty.tsx`、`src/components/ui/empty.tsx` | `src/modules/agentscope/chat/empty-message.tsx`、`src/components/ui/empty.tsx` | 复用空状态组件结构，精简对话区常驻说明 |
| `src/components/ui/kbd.tsx` | `src/components/ui/kbd.tsx` | 复用 `Kbd` / `KbdGroup` 快捷键徽标组件 |
| `src/components/chat/tool-renderers/_shared.tsx`、`assets/images/line-corner.svg`、`line-vertical.svg` | `src/modules/agentscope/chat/tool-renderers/shared.tsx` | 复用树形连接线、状态圆点（运行中脉动/成功绿/失败红/中断黄）与列表容器；连接线改为内联 `currentColor` SVG，适配浅/深色主题 |
| `src/components/chat/tool-renderers/types.ts`、`index.ts`、`DefaultRenderer.tsx` | `src/modules/agentscope/chat/tool-renderers/types.ts`、`index.ts`、`default-renderer.tsx` | 复用工具分组 `groupChatBlocks` 与默认 7 行截断预览，同时补齐点击展开完整参数与输出检查面板，去除 `mime-types` 依赖 |
| `src/components/chat/tool-renderers/BashRenderer.tsx`、`ReadRenderer.tsx`、`WriteRenderer.tsx`、`EditRenderer.tsx`、`GlobRenderer.tsx`、`GrepRenderer.tsx`、`TaskCreateRenderer.tsx` | `src/modules/agentscope/chat/tool-renderers/bash-renderer.tsx`、`file-renderers.tsx`、`task-create-renderer.tsx`、`knowledge-renderer.tsx` | 复用常用代码/文件/命令/任务工具的专用摘要视图（含按路径归并的 `Read` 折叠组、内联 `Glob`/`Grep`、`TaskCreate` 任务卡片），并新增 `KnowledgeSearchRenderer` 保留 Synapse `search_knowledge` 检索命中卡片 |
| `src/utils/common.ts`、`src/utils/platform.ts` | `src/modules/agentscope/chat/format-utils.ts` | 复用 `formatNumber`、`formatTime`、`copyToClipboard`、`isMacPlatform`，新增 `parseIsoTimestampMs` 处理无时区 UTC ISO 时间戳 |
| `src/pages/chat/ChatViewport.tsx` + `src/components/chat/ChatContent.tsx`（布局参考） | `src/modules/agentscope/chat/chat-page.tsx`、`stream-reducer.ts`、`src/styles/index.css` | 对话区居中阅读列（`max-w-3xl`）与精简文案；`stream-reducer.ts` 补齐 `THINKING_BLOCK_START/DELTA/END`、`MODEL_CALL_END`（Token 统计）、非知识库 `HINT_BLOCK`、`REPLY_START/END` 时间戳及历史 `thinking` 块回显；完整保留 Synapse 会话权限守卫、404 隔离清理、右侧配置栏（智能体/模型路由/知识库覆盖/工作区文件/后台任务/团队/长期记忆/追踪）、SSE 重连与中断、`InteractionCard`、`QueueBar` 与图音频能力 |

### 2.2 一并打包的工作区主题按钮改动（排除无关杂项）

- 已一并构建进本次镜像：
  - `apps/web/src/components/theme-switch.tsx`
  - `apps/web/src/components/theme-switch.test.tsx`
  - `apps/web/src/context/theme-provider.tsx`
  - `apps/web/src/lib/theme-preference.ts`
  - `apps/web/src/lib/theme-preference.test.ts`
  - `apps/web/src/lib/i18n.ts`
- 已排除工作区无关未跟踪文件：`NUL`、任何 `.env*`、`node_modules`、`dist`。
- 未修改 `apps/web/src/modules/build-manifest.ts`（与线上 API runtime manifest 一致）。

---

## 3. 本地校验结果

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| 差异检查 | `git diff --check` | 退出码 `0` |
| TypeScript 类型检查 | `apps/web`: `tsc -b` | 退出码 `0` |
| 定向 ESLint | `apps/web`: `eslint`（覆盖全部新增/改动聊天与主题文件） | 新增与改造文件 **0 error**（仅既有未改文件 `agent-feature-panels.tsx`、`queue-and-tasks.tsx`、`workspace-file-explorer.tsx` 及 `chat-page.tsx` 原有 `mediaScope` effect 存在存量告警/错误） |
| 单元测试 | `apps/web`: `vitest run` | **32 passed (32)**，**153 passed \| 12 skipped (165)**（含 `chat-components.test.tsx` 3/3、`stream.test.ts` 13/13、`theme-preference.test.ts` 13/13、`theme-switch.test.tsx` SSR 2/2） |
| 生产构建 | `apps/web`: `vite build` | 退出码 `0`，`2912 modules transformed`，主包 `dist/assets/app-CKj_ldeU.js`（2,889.71 kB） |

---

## 4. 部署与健康检查（`172.16.28.5:5173`）

### 4.1 镜像版本与标签

- **当前线上镜像**：`synapse/web:10818bc-chat-theme-r2`
  - Image ID：`sha256:6e611d31e298522821de0f97d6887a8ad7a14cfc52d96f97869c0732625baf2b`
  - Labels：`org.opencontainers.image.revision=7eb2c86528095476dd9a9826c85b97348d972ead`、`io.synapse.edition=items`、`io.synapse.manifest-digest=sha256:c1d216fe9b240ea32504013ee90848801e0fc9712e083d830d1f7937307a3959`、`io.synapse.worktree-base=10818bc`
  - 构建日志：`/data/app/lgdg/dockercompose/synapse/build-web-10818bc-chat-theme-r2.log`
- **保留回滚镜像**：`synapse/web:10818bc`（`sha256:775912d3d169f111d84427a64a9cf84ee3d016f9fb74be37d9e2f7272b60dd54`），未覆盖、未删除。
- **变更范围**：仅更新 `/data/app/lgdg/dockercompose/synapse/.env` 中 `SYNAPSE_WEB_IMAGE`，通过 `docker compose -f compose.yml -f compose.override.yml up -d --no-deps --wait web` 单服务滚动替换，未执行 `down -v`，未重启 API、Model Gateway、Agent Service、Worker、数据库、Redis、Qdrant 及同机 `supervision`。

### 4.2 服务与健康检查

| 检查项 | 结果 |
| --- | --- |
| `synapse-web-1` | `synapse/web:10818bc-chat-theme-r2` · `Up (healthy)` |
| `synapse-api-1` | `synapse/api:10818bc` · `Up (healthy)`（未变） |
| `synapse-model-gateway-1` | `synapse/api:10818bc` · `Up (healthy)`（未变） |
| `synapse-agent-service-1` | `synapse/agent-service:10818bc` · `Up (healthy)`（未变） |
| `GET http://172.16.28.5:5173/` | `HTTP 200`，引用 `/assets/index-BEbuEhm-.js` 与新包 `app-CKj_ldeU.js` |
| `GET http://127.0.0.1:8000/api/v1/utils/health-check` | `HTTP 200` |
| `GET http://127.0.0.1:8011/health` | `HTTP 200` |
| Runtime Manifest 一致性 | 线上 Web 与 API `source_revision`（`7eb2c86528095476dd9a9826c85b97348d972ead`）与 `manifest_digest`（`sha256:c1d216fe9b240ea32504013ee90848801e0fc9712e083d830d1f7937307a3959`）一致 |

---

## 5. 在线浏览器实测验证（Orca 内置浏览器）

1. **主题切换（浅色 → 深色 → 跟随系统 → 浅色，无下拉菜单及刷新持久化）**：
   - 初始浅色：`data-theme-mode="light"`、`aria-label="切换主题：当前为浅色，点击切换为深色"`、`aria-haspopup=null`、`[role=menu]` 计数 `0`、`html.light`、`meta[name=theme-color]="#fff"`、Cookie `synapse-theme=light`。
   - 点击 1（浅色 → 深色）：`data-theme-mode="dark"`、`html.dark`、`theme-color="#020817"`、Cookie `synapse-theme=dark`、无菜单弹出；整页刷新后保持 `dark`。
   - 点击 2（深色 → 跟随系统）：`data-theme-mode="system"`、Cookie `synapse-theme=system`、无菜单弹出。
   - 点击 3（跟随系统 → 浅色）：`data-theme-mode="light"`、`html.light`、Cookie `synapse-theme=light`、无菜单弹出；整页刷新后保持 `light`。
2. **历史会话、右侧配置与音频设置**：
   - 点击历史会话后正常加载历史消息、`System Runtime State` 折叠提示卡、`<details>思考过程</details>`、`.chat-prose` Markdown 与底部 `朗读` 按钮；右侧配置栏完整保留智能体选择、网关路由/自定义凭据、模型选择、`会话知识库`、`工作区文件`、`后台任务`、`智能体团队`、`长期记忆`、`回复追踪`。
   - 点击 `音频模型设置` 图标弹出 Popover，包含 `转写模型 (ASR)`、`朗读模型 (TTS)`、`朗读声音`，常驻界面无冗长说明。
3. **空状态与图片附件添加/移除**：
   - 点击 `新会话` 后显示精简空态 `暂无消息 / 发送消息开始对话`。
   - 通过回形针按钮上传 `test-attachment.png`，输入框顶部出现缩略图与 `移除图片 test-attachment.png` 芯片，发送按钮自动启用；点击移除后芯片消失、发送按钮恢复禁用。
4. **真实聊天发送与 SSE 流式回显**：
   - 初次 `r1` 实测捕获到流式进行中计时器因服务端无时区 UTC ISO 时间戳显示 `7h/8h` 的缺陷；修复后部署 `r2` 复测：
     - `t=1s`：`streaming=true`，计时器 `0s`
     - `t=2s`：`streaming=true`，计时器 `2s`
     - `t=3s`：`completed=true`，`<strong>OK</strong>`、`<code>200</code>`、`<details>思考过程</details>` 全部渲染，底部状态徽章显示 `2s 7.89k 31` + `朗读` 按钮，浏览器控制台错误数 `0`。

### 脱敏截图（已遮盖左下角账号/邮箱与右侧凭据下拉框掩码）

- 浅色模式 + 流式回复 + 展开思考过程：[chat-light-thinking-redacted.png](artifacts/chat-demo-reuse-20261222/chat-light-thinking-redacted.png)
- 深色主题切换效果（顶栏月亮图标，无下拉菜单）：[chat-dark-theme-redacted.png](artifacts/chat-demo-reuse-20261222/chat-dark-theme-redacted.png)
- 音频模型与声音设置 Popover：[chat-audio-popover-redacted.png](artifacts/chat-demo-reuse-20261222/chat-audio-popover-redacted.png)
- 图片附件预览芯片与激活发送按钮：[chat-attachment-chip-redacted.png](artifacts/chat-demo-reuse-20261222/chat-attachment-chip-redacted.png)

---

## 6. 未验证项与局限

1. **真实工具调用流与 HITL 审批卡片（`REQUIRE_USER_CONFIRM` / `AskUser`）**：本次线上智能体回复未触发工具执行与人工审批事件；分组工具渲染器（`Bash`/`Read`/`Write`/`Edit`/`Glob`/`Grep`/`TaskCreate`/`search_knowledge`）及 `stream-reducer` 审批状态机已通过 Vitest 单元测试验证，线上真实触发待具备工具调用场景时补充复验。
2. **多模态图片真实发往视觉模型与真实 ASR/TTS 音频接口往返**：本次线上已验证图片选择/缩略图芯片/移除及音频设置 Popover 交互，未向视觉模型发送图片帧或调用真实 `/ai/audio/transcriptions`、`/ai/audio/speech` 上游服务。
3. **移动端窄屏（`390px`）与只读/无权限角色实时浏览器巡检**：本次在线截图为 `1440×900` 桌面端登录态；移动端抽屉与只读角色权限守卫待后续补充实机浏览器验收。
4. **临时验证会话残留**：线上测试产生的两条 `请用两行 Markdown 回复…` 个人会话尚未通过会话管理页删除（因该页采用卡片列表而非 `<table>` 结构），可直接在会话管理页手动删除，不影响业务数据。
5. **Git 状态**：按要求未执行 `git commit` 或 `git push`，所有改动保留在本地工作区 `feat/fast-vben-on-synapse-ui`。
