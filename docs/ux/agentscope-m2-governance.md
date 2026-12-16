# AgentScope M2 UX 与前后端契约规范：工具治理（HITL）、安全 MCP/Skills 与租约定时任务

> **分支**：`feat/fast-vben-on-synapse-ui`
> **范围**：Milestone M2（Governance: Short-Lived Gateway Tokens, HITL Tool Guard, Safe MCP/Skills & Lease Schedules）独立 UX 设计与交互契约；仅产出本规范，不修改产品代码，不涵盖 M2.5（权限知识库、SOP、渠道、语音配置与双模部署清理）。
> **权威依据**：[tenancy-contract.md](../tenancy-contract.md)、[tenant-optimization-principles-and-gap-review.md](../tenant-optimization-principles-and-gap-review.md)（§2、§3、§7）、[agentscope-platform-integration-design.md](../architecture/agentscope-platform-integration-design.md)、[agentscope-m1-shared-chat.md](agentscope-m1-shared-chat.md)、[bootstrap_navigation.py](../../apps/api/app/platform/bootstrap_navigation.py)（L611–L646）。
> **评审角色**：Independent UX Reviewer & Specification Author（2026-12-15）

---

## 1. 信息架构 (IA) 扩展与路由边界

所有 AgentScope M2 工作空间路由仍挂载于 `/_authenticated/w/$workspaceId/` 布局之下，受 `WorkspaceGuard` 统一保护，并以 `${tenantId}/${workspaceId}/${userId}` 作为路由级组件重置 `key`，确保切换租户、工作空间或账号时彻底销毁旧状态并立即中止活跃请求与 SSE 流。

### 1.1 缺少 `agent:read` 权限的统一前置守卫

与 M1 一致：若当前账号缺少 `agent:read`（非超级管理员且未授予该权限），**所有 8 个激活页面均不得发起 `/api/v1/ai/*` 请求**，直接复用 [MissingReadPermissionCard](../../apps/web/src/modules/agentscope/shared-badges.tsx#L44-L65) 渲染只读无权限提示卡片，引导返回 `/w/:workspaceId`。

### 1.2 M2 激活路由（5 → 8 个可见菜单，统一入口权限码 `agent:read`）

依据 [bootstrap_navigation.py](../../apps/api/app/platform/bootstrap_navigation.py#L611-L646) 的路由与排序定义，M2 将原 `mcp`、`skills`、`schedule` 3 个菜单由 `is_visible = False` 调整为 `is_visible = True`，对外开放共 **8 个**工作空间内路由：

| 顺序 (`sort`) | 路由路径 | Route Name | 菜单标题 | 作用域与权限语义 | M2 页面职责与 M1 增量边界 |
| --- | --- | --- | --- | --- | --- |
| 1 (`10`) | `/w/:workspaceId/agents` | `AgentWorkbench` | 智能体工作台 | Workspace 上下文枢纽（读 `agent:read`） | 在 M1 就绪度卡片与最近会话基础上，诚实补充当前空间已配置 MCP 数量、技能数量及个人定时任务状态摘要（含 `paused_revoked` 异常提醒条）与快捷跳转入口；禁止展示虚假工作流画布。 |
| 2 (`11`) | `/w/:workspaceId/agent-library` | `WorkspaceAgentLibrary` | 智能体 | `workspace` 共享 + `personal` 私有（写 `agent:configure`） | 保持 M1 智能体管理与 `<ModelSelector>` 契约；只读/`viewer`/归档态禁止写操作。 |
| 3 (`12`) | `/w/:workspaceId/chat` | `WorkspaceAgentChat` | 智能体对话 | 智能体/凭据可共享，**会话严格 `personal`**（执行 `agent:execute`） | **M2 核心增强**：新增原生 SSE **HITL 工具审批卡片**，支持入参预览、单次允许/拒绝防重锁定、`409`/`410` 收敛与只读阻断。 |
| 4 (`13`) | `/w/:workspaceId/sessions` | `WorkspaceAgentSessions` | 会话管理 | 严格 `personal` 私有（写 `agent:execute`） | 保持 M1 搜索、URL 分页与状态管理；若会话因待审批工具挂起，可在状态显示中明确同步。 |
| 5 (`15`) | `/w/:workspaceId/credential` | `WorkspaceAgentCredentials` | 模型与凭据 | `workspace` 共享 + `personal` 私有（写 `agent:configure`） | 后端切换为网关短期作用域执行 Token，**前端保持零明文 Key**，并在页头/弹窗补充短期令牌安全说明微文案（见 §6.2）。 |
| 6 (`17`) | `/w/:workspaceId/mcp` | `WorkspaceAgentMcp` | MCP | 服务资源 `workspace` / `personal`（写 `agent:configure`）；风控规则 `workspace` 级（写 `agent:configure`）；审计日志 `agent:read` | **M2 新点亮**：双标签页（`?tab=endpoints|governance`）：① 安全 MCP 接入（SSRF `422` 保留表单、受限 `stdio` 白名单警告、`auth_header` 只写掩码）；② 工作空间工具风控策略（`allow`/`ask`/`deny`）与脱敏审计日志筛选。 |
| 7 (`18`) | `/w/:workspaceId/skills` | `WorkspaceAgentSkills` | 技能 | `workspace` 共享 + `personal` 私有（写 `agent:configure`） | **M2 新点亮**：管理工作空间共享与个人可复用技能指令（CRUD、作用域筛选、详情只读查看与共享影响删除确认）。 |
| 8 (`19`) | `/w/:workspaceId/schedule` | `WorkspaceAgentSchedule` | 定时任务 | 严格 `personal` 所有者执行（**写/立即运行需 `agent:execute`**） | **M2 新点亮**：个人定时任务管理，复用 `<ModelSelector>`、启停切换、`立即运行`（处理 `409 PREVIOUS_RUN_ACTIVE`）、执行记录（`running`/`succeeded`/`failed`/`revoked`）与 **`paused_revoked`** 撤权/归档告警恢复指引。 |

### 1.3 M2.5 延后路由（4 个隐藏菜单与 `UnsupportedFeatureNotice`）

以下 4 个路由在 [bootstrap_navigation.py](../../apps/api/app/platform/bootstrap_navigation.py#L637-L645) 中继续保持 `is_visible = False`；通过直链或书签访问时，在 `WorkspaceGuard` 内部渲染 [UnsupportedFeatureNotice](../../apps/web/src/modules/agentscope/unsupported-notice.tsx)（需从 `DEFERRED_AGENT_FEATURES` 中移除已点亮的 `mcp`、`skills`、`schedule`）：

| 路由路径 | Route Name | 菜单标题 | 目标里程碑 | `UnsupportedFeatureNotice` 诚实说明要点 |
| --- | --- | --- | --- | --- |
| `/w/:workspaceId/sop` | `WorkspaceAgentSop` | SOP | M2.5 | 说明“标准作业流程（SOP）编排尚未纳入 M2 交付范围，当前已开放智能体、对话审批、MCP/技能与定时任务”。 |
| `/w/:workspaceId/knowledge` | `WorkspaceAgentKnowledge` | 知识库 | M2.5 | 说明“空间/行级权限知识库依赖受控文件签名与向量配额检索集成，计划于 M2.5 交付，当前暂未启用”。 |
| `/w/:workspaceId/channel` | `WorkspaceAgentChannel` | 渠道 | M2.5 | 说明“外部消息渠道接入尚未完成多租户凭据与回调隔离验收，暂不开放”。 |
| `/w/:workspaceId/voice-profile` | `WorkspaceAgentVoice` | 语音配置 | M2.5 | 说明“语音合成与音色配置能力尚未纳入 M2 范围，当前仅支持文本、工具调用与审批交互”。 |

> **硬性禁令延续**：4 个延后页面继续禁止出现任何假表单、Mock 列表、禁用态提交控件或预约占位框，保留“返回智能体工作台”（`/w/:workspaceId/agents`）与“前往智能体对话”（`/w/:workspaceId/chat`）两个安全出口。

### 1.4 `AgentPagesNav` 子导航扩展

[AgentPagesNav](../../apps/web/src/modules/agentscope/agent-pages-nav.tsx) 由 `ACTIVE_M1_PAGES`（5 项）扩展为 `ACTIVE_M2_PAGES`（8 项），严格按菜单 `sort` 顺序排列：
1. `智能体工作台`（`/agents`）
2. `智能体`（`/agent-library`）
3. `智能体对话`（`/chat`）
4. `会话管理`（`/sessions`）
5. `模型与凭据`（`/credential`）
6. `MCP`（`/mcp`）
7. `技能`（`/skills`）
8. `定时任务`（`/schedule`）

**导航交互规则**：
- 保持 `<nav aria-label="智能体工作区导航">`，当前路由设置 `aria-current="page"`（`exact: true, includeSearch: false`，确保 `/mcp?tab=governance` 或 `/chat?sessionId=...` 下仍保持高亮）。
- 全部导航项保留 `min-h-11`（`44px`）触控高度，桌面端紧凑横排、窄屏与移动端通过 `flex-wrap` 自动折行对齐（2–3 行自然换行），严禁使用横向滚动裁切导致右侧菜单项被遮挡。

---

## 2. `/w/:workspaceId/chat` 原生 HITL 工具审批卡片交互契约

M2 在 M1 原生 SSE 工具调用卡片（[ToolCallCard](../../apps/web/src/modules/agentscope/chat/chat-page.tsx#L91-L161)）基础上引入 **人工审批（Human-in-the-Loop, HITL）内联审批卡片**，使 `ask` 策略及内置高危工具能够在不离开对话时间线的前提下完成可审计、幂等、可恢复的人工决策。

### 2.1 原生 SSE 事件解析与状态归约（`stream.ts` + `stream-reducer.ts`）

所有 HITL 事件解析必须收口在 [stream.ts](../../apps/web/src/modules/agentscope/api/stream.ts) 与 [stream-reducer.ts](../../apps/web/src/modules/agentscope/chat/stream-reducer.ts) 中，不允许页面组件直接解析原始 SSE 帧：

| 原生 SSE 事件名 | 字段归一规则 | 视图状态机变化 | 幂等与重连去重规则 |
| --- | --- | --- | --- |
| `TOOL_APPROVAL_REQUIRED`<br>`CONFIRMATION_REQUIRED`<br>`PERMISSION_REQUEST` | 三类上游事件名统一归一为 `tool_approval` 内容块；提取 `approval_id`（必填）、`tool_call_id`（可选关联）、`tool_name`（或 `name`）、`arguments` / `input`、`reason` / `policy_reason`、`risk_level`、`expires_at`。 | 若关联的 `tool_call_id` 块已存在则附着/关联审批状态，否则在当前助手 `blocks[]` 末尾插入 `tool_approval` 块，状态置为 `pending`（`待人工审批`）；触发离散 `aria-live` 通告。 | 按事件 `id` 与 `approval_id` 去重：若相同 `approval_id` 已存在且处于终态（`approved`/`denied`/`expired`），禁止重放事件将其倒退回 `pending`。 |
| `TOOL_APPROVAL_RESOLVED` | 提取 `approval_id`、`approved`（布尔值）或 `decision`（`approved`/`denied`/`expired`）、`reason`、`resolved_at`。 | 将对应 `approval_id` 块的本地提交态收敛为终态（`approved` / `denied` / `expired`），记录备注并解除提交锁；触发一次离散 `aria-live` 通告。 | 若历史消息重载（`LOAD_HISTORY`）或断线重连后收到回放事件，已终态卡片保持只读摘要态，不重复弹窗或重新锁定。 |

- **历史消息加载（`GET /api/v1/ai/sessions/{session_id}/messages`）对齐**：若历史快照中包含尚未超时的 `pending` 审批块（例如页面刷新、多端打开或重连后恢复），前端必须直接将其渲染为可交互的待审批卡片（受当前权限与只读态约束）；若 `expires_at` 已过或后端已标记 `expired`/`resolved`，直接以终态渲染。
- **待审批期间的发送区约束**：当当前会话存在 `status === 'pending'` 的审批块且未发生中断时，底部发送区上方显示状态条（`role="status"`）：`当前有待审批的工具调用，请先在对话卡片中完成“允许/拒绝”或点击“停止生成”`，暂时禁用新消息发送以免交错上下文，同时**完整保留用户草稿**；点击“停止生成”（`/interrupt`）可随时中止整轮运行并将未决审批收敛为已取消/已停止。

### 2.2 HITL 卡片信息结构与入参预览

卡片作为独立语义区（`<section role="region" aria-labelledby={headingId}>`）内嵌于助手消息气泡时间线中：

1. **头部栏**：
   - 工具标识：`ShieldAlert`（待审批）/ `ShieldCheck`（已允许）/ `ShieldX`（已拒绝）/ `Clock`（已过期）图标 + 工具名称（等宽字体 `font-mono break-all`）。
   - 来源与策略徽章（**图标 + 文字**，不靠颜色独占）：如 `人工确认 · ask`、可选 `高危工具` 或关联 MCP 服务名称。
   - 状态徽章：`待审批` / `正在提交…` / `已允许本次执行` / `已拒绝执行` / `已超时失效`。
   - 超时提示（若返回 `expires_at`）：显示可读过期时间（如 `有效期至 HH:mm:ss`）。
2. **入参预览区（防盲批原则）**：
   - `pending` 态**默认展开**参数预览，确保审批者看到完整调用意图后再决策；已收敛终态（`approved`/`denied`/`expired`）默认折叠为紧凑摘要并保留展开按钮供回溯。
   - 参数格式化为等宽 JSON（`<pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all">`），沿用 `MAX_TOOL_TEXT_CHARS`（`32768` 字符）截断保护，超出时明确提示 `…（入参过长已截断预览，完整记录请以工具审计为准）`。若入参为空对象 `{}`，显式展示 `无额外入参`。
3. **可选审批备注（`reason`）**：
   - 仅在 `pending` 且允许操作时展示单行/双行输入框（`<label htmlFor>` 绑定“审批备注（可选）”），最大 500 字符；占位文案：`可选：说明允许或拒绝原因，将记入工作空间工具审计日志`。
4. **操作按钮区**：
   - **`允许本次执行`**：主确认按钮，明确传达“仅授权当前这一次调用（`approval_id`），不会永久修改空间策略为放行”。
   - **`拒绝执行`**：次级破坏性/警示按钮，拒绝本次调用并将拒绝决定（及可选 `reason`）回传给模型上下文与工具审计。
   - 两按钮均满足 `min-h-11`（`>= 44px`），在 `< sm` 窄屏自动等宽换行或纵向堆叠。

### 2.3 点击防重锁定与提交后状态流转

- **接口契约**：`POST /api/v1/ai/sessions/{session_id}/approvals/{approval_id}`，请求体 `{ approved: boolean, reason?: string }`，请求头必带 `Authorization`、`X-Workspace-ID`、`X-Request-ID`。
- **防重锁定**：
  - 用户点击任一按钮瞬间，前端对当前 `approval_id` 立即置 `submittingDecision: 'approve' | 'deny'`：
    - 两个操作按钮与 `reason` 输入框**同时置为 `disabled`**；
    - 被点击按钮显示加载态 Spinner 与文案 `正在提交允许…` / `正在提交拒绝…`（并置 `aria-busy="true"`）；
    - 组件与请求层按 `approval_id` 记录在途集合，严禁在响应返回前发出第二次相同请求。
- **成功响应（`200` / `202`）**：
  - 立即将本地卡片更新为对应终态（`approved` 或 `denied`），展示操作者备注；若上游 SSE 仍在流式继续（工具随后开始执行并产出 `TOOL_CALL_START` / `TEXT_BLOCK_DELTA`），保持当前连接平滑接续；
  - 若随后收到同 `approval_id` 的 `TOOL_APPROVAL_RESOLVED` SSE 事件，幂等合并、不重复播报。
  - **焦点保持**：按钮在提交成功后被替换为只读状态标签时，禁止让焦点丢失到 `document.body`，应将焦点平滑移至该卡片状态摘要容器（`tabIndex={-1}`）或继续保留在所在消息卡片容器内。

### 2.4 `409` / `410` 过期或已处理收敛与异常边界

| HTTP 状态码 | 场景 | 内联卡片收敛行为 | 错误提示与缓存同步 |
| --- | --- | --- | --- |
| **`410 Gone`** | 审批请求超出有效期（超时未决），工具未执行 | 卡片立即收敛为 **`已超时失效（expired）`** 终态，移除/禁用审批按钮，保留原始入参供查看。 | 卡片内联显示 `role="status"`（或 `role="alert"`）提示：`该工具审批已超时失效，系统已自动取消本次执行；您可以重新发送请求。` + [RequestIdCopyLine](../../apps/web/src/modules/agentscope/shared-badges.tsx#L67-L109)。 |
| **`409 Conflict`** | ① 该 `approval_id` 已被其他标签页/恢复流程提前处理；② 会话已中断；③ 工作空间已归档（`WORKSPACE_INACTIVE`） | 不可继续停留于可点击 `pending` 态：立刻解除本地提交锁，触发一次 `session-messages` 查询刷新同步权威状态；若为空间归档，同时刷新 `workspace-detail`。 | ① 若为审批已被处理：内联更新为服务端最新结果并给出轻提示 `该审批已由其他操作完成，已同步最新状态` + `X-Request-ID`；② 若为空间归档：切换至只读态并说明“空间已归档，无法提交审批”。 |
| **`403 Forbidden`** | `viewer` 只读、缺少 `agent:execute`、或成员在会话期间被撤权 | 立即解除锁定并禁用按钮，若为成员/租户撤权同步中止 SSE（禁止重连）。 | 卡片内联渲染 `role="alert"` 权限拒绝提示 + `X-Request-ID`，刷新 `workspace-detail` 与权限上下文。 |
| **`404 Not Found`** | 会话或审批 ID 不存在 / 跨租户跨空间隔离 | 停止重连并遵循 M1 `404` 规则：移除无效 URL `?sessionId`、清理选中态与缓存。 | 展示 `role="alert"` 提示“会话或审批请求不存在，或无权访问”。 |
| **网络 / `5xx`** | 瞬时网络错误或 `agent-service` 暂不可达 | **保留 `reason` 输入与 `pending` 状态**（只要未过期），解锁按钮允许用户手动重试。 | 卡片内联 `role="alert"` 展示失败原因、`X-Request-ID` 与可重新点击的按钮。 |

### 2.5 只读态严禁审批

当 `workspace.status === 'archived'`、`workspace.my_role === 'viewer'` 或 `!perms.canExecute` 时：
- 即使历史记录中存在未处理的 `pending` 审批块，**必须隐藏或禁用“允许本次执行 / 拒绝执行”按钮与备注输入框**；
- 在卡片底部渲染清晰的只读说明：`当前处于只读状态（${perms.chatReadOnlyReason}），无法提交工具审批决策。`

### 2.6 离散 `aria-live="polite"` 通告策略（延续防刷屏原则）

复用 `/chat` 页面单一状态通告区（`aria-live="polite" aria-atomic="true"`），仅在以下 HITL 状态跃迁时更新一次文本，绝不播报增量入参或计时器读秒：
1. 收到 `TOOL_APPROVAL_REQUIRED` / `CONFIRMATION_REQUIRED` / `PERMISSION_REQUEST` → `工具 {toolName} 需要人工审批，请查看参数并决定允许或拒绝`
2. 审批提交成功或收到 `TOOL_APPROVAL_RESOLVED` → `已允许工具 {toolName} 本次执行` / `已拒绝工具 {toolName} 执行`
3. 收到 `409` / `410` 收敛 → `工具 {toolName} 的审批已过期或已被处理`

---

## 3. 安全 MCP、Skills 与工作空间工具风控策略 / 审计交互规范

### 3.1 页面路由与导航结构

1. **`/w/:workspaceId/mcp`（MCP 与工具风控）**：
   - 页头：标题 `MCP 与工具治理`，副标题说明“接入受 SSRF 与白名单保护的 MCP 工具服务，配置工作空间级工具执行风控策略并追溯工具调用审计日志”。
   - 若 `!canConfigure` / `viewer` / `archived`，顶部展示 [WorkspaceReadOnlyBanner](../../apps/web/src/modules/agentscope/shared-badges.tsx#L33-L42)。
   - **双标签页结构**（建议 URL 同步 `?tab=endpoints|governance`，默认 `endpoints`；支持键盘左右/Tab 切换与 `min-h-11` 触控）：
     - **Tab 1：`MCP 服务`**（对应 `GET/POST /api/v1/ai/resources/mcp`、`PATCH/DELETE /api/v1/ai/resources/mcp/{id}`）
     - **Tab 2：`风控策略与审计`**（上半区：工作空间工具风控策略 `GET/PUT/DELETE /api/v1/ai/tool-policies`；下半区：工作空间工具审计日志 `GET /api/v1/ai/tool-audits`）
2. **`/w/:workspaceId/skills`（技能管理）**：
   - 页头：标题 `技能管理`，副标题说明“沉淀工作空间共享或个人私有的可复用技能指令”。
   - 对应接口：`GET/POST /api/v1/ai/resources/skill`、`PATCH/DELETE /api/v1/ai/resources/skill/{id}`。

### 3.2 `workspace` vs `personal` 徽章与权限边界（MCP & Skills）

MCP 服务与 Skills 均复用 M1 的作用域模型与 [ScopeBadge](../../apps/web/src/modules/agentscope/shared-badges.tsx#L16-L31)（图标 + 文字）：

| 资产类型 | 作用域 | 徽章样式 | 读取权限 | 创建 / 编辑 / 删除权限 | 所有权展示与删除确认 |
| --- | --- | --- | --- | --- | --- |
| **MCP 服务** (`kind=mcp`)<br>**技能** (`kind=skill`) | `workspace` | `Users` + `空间共享` | `agent:read`（含 `viewer` 与 `archived`） | `agent:configure` + `active` + 非 `viewer` | 卡片显示 `创建者：{owner_display_name}`（本人加注 `由我创建`）；删除弹出 `AlertDialog` 警告“将影响同空间所有成员及已引用智能体”。 |
| **MCP 服务** (`kind=mcp`)<br>**技能** (`kind=skill`) | `personal` | `Lock` + `个人私有` | `agent:read` 且 **`owner_user_id === actorUserId`** | `agent:configure` + `active` + 非 `viewer` 且 **仅创建者本人** | 卡片显示 `仅自己可见`；他人（含管理员）完全不可见且服务端访问统一返 `404`。 |

- **编辑时锁定作用域**：与 M1 凭据/智能体规则完全一致，编辑弹窗中 `scope` 只读锁定并提示“为防止个人私有配置外泄或意外收回共享资源，作用域创建后不可修改”。
- **只读查看详情**：仅有 `agent:read`（无 `agent:configure`、`viewer` 或 `archived`）的成员可点击 `查看详情` 打开只读抽屉/弹窗查看描述、传输方式、脱敏鉴权头状态或技能指令全文，禁止渲染写入按钮。

### 3.3 安全 MCP 表单、SSRF `422` 保留输入、`stdio` 警告与凭据头只写掩码

#### 3.3.1 传输模式与 `stdio` 安全提示
创建/编辑 MCP 弹窗提供受控字段（全部显式绑定 `<label htmlFor>`）：
1. **名称（`name`）**：必填，1–120 字符；重名 `409` 内联绑定至 `name` 字段。
2. **作用域（`scope`）**：新建时单选 `personal` / `workspace`，编辑时锁定。
3. **传输方式（`transport`）**：单选 **`远端 HTTP / SSE`（`http` / `sse`，推荐）** 与 **`受限本地命令`（`stdio`）**。
   - **选择 `stdio` 时强制展示显式安全提示框（`role="status"`）**：
     > **安全沙箱限制提示**：`stdio` 模式仅允许执行平台安全白名单（`allowed_stdio_commands`）内的命令；在无沙箱或默认生产环境中白名单通常为空，提交非白名单命令将被服务端返回 `422` 拒绝。建议优先接入远端 HTTP / SSE MCP 服务。
   - `stdio` 模式字段：可执行命令（`command`，单个命令名，禁止提示或鼓励填入管道符/复合 shell 脚本）+ 参数列表（`args`，按行或标签输入数组，不直接拼接 shell 字符串）。
4. **远端服务地址（`url`，`http`/`sse` 模式必填）**：
   - 下方辅助说明：`仅支持合规远端 HTTP/HTTPS 端点；服务端将在保存前解析 DNS 并阻断内网、环回（127.0.0.1 / localhost）、链路本地（169.254.x.x）及保留地址以防范 SSRF。`

#### 3.3.2 `422` SSRF / `stdio` 白名单拒绝对齐契约
- 提交中禁用关闭/遮罩点击，按钮展示 `正在校验安全策略并保存…`。
- 当后端返回 **`422`**（SSRF 私网/环回/DNS 校验失败、非法协议或 `stdio` 命令不在白名单内）：
  1. **严禁关闭弹窗，严禁清空任何已填写的表单字段**（包括 `name`、`scope`、`transport`、`url`/`command`/`args`、`description` 与当前填写的 `auth_header`）；
  2. 将校验错误内联绑定至对应字段（如 `url` 或 `command`），设置 `aria-invalid="true"` + `aria-describedby` 指向错误消息 ID（`role="alert"`），清晰呈现后端安全拦截原因；
  3. 在弹窗错误区底部附带 [RequestIdCopyLine](../../apps/web/src/modules/agentscope/shared-badges.tsx#L67-L109)（`X-Request-ID`）。

#### 3.3.3 鉴权凭据头（`auth_header`）只写掩码契约
- **列表/详情回显**：后端响应仅包含 `has_auth_header: boolean` 与 `auth_header_masked: string | null`（例如 `Bear...****8f2a`），**永不下发明文**。卡片展示徽章：`ShieldCheck` + `已加密鉴权头：{auth_header_masked}` 或 `未配置鉴权头`。
- **表单输入**：
  - 使用 `type="password"`、`autoComplete="off"`，配备可访问的明文切换按钮（`aria-label="显示鉴权头"` / `"隐藏鉴权头"`，`min-h-11`）。
  - **新建**：选填（无鉴权头可留空）。
  - **编辑**：输入框**初始为空**，标签/辅助说明明确写出：
    > 当前状态：{`has_auth_header` ? `已存在加密鉴权头（掩码：${auth_header_masked}）。**留空提交将保留原加密密钥不变**；输入新值将覆盖保存。` : `尚未配置鉴权头，留空保持无鉴权。`}
  - 若需支持显式清空已有鉴权头，可提供独立复选框 `清除现有鉴权头`（勾选后清空并禁用密码框，仅在编辑且 `has_auth_header === true` 时显示；未勾选且留空则前端不发送覆盖或传 `null/undefined` 按契约保留原值）。
  - 提交成功后**立即清空组件内存中的明文 `auth_header` 状态**。

### 3.4 Skills 页面（`/w/:workspaceId/skills`）交互规范

- **列表与筛选**：作用域分段筛选（`全部` / `空间共享` / `个人私有`）+ 关键字搜索；展示技能名称、`ScopeBadge`、创建者、说明摘要、指令预览片段（最多 2–3 行截断）及最后更新时间。
- **表单字段**：`name`（必填）、`scope`（新建可选/编辑锁定）、`description`（选填简介）、`instructions`（必填技能指令/提示词正文，等宽或舒适多行文本域，保留输入草稿应对 `422`/`409`）。
- **四态完备**：加载骨架屏、全局空态 vs 筛选无结果空态（带重置按钮）、失败 `role="alert"` 含重试与 `X-Request-ID`、`404` 隔离清理缓存。

### 3.5 工作空间工具风控策略（`GET/PUT/DELETE /api/v1/ai/tool-policies`）

工具风控策略作用于**当前工作空间**全体智能体对话与工具执行（中间件位于 `apps/agent-service/extensions/tool_guard.py`）：

- **权限边界**：`agent:read` 可查看规则列表与内置默认基线；仅 **`agent:configure` + `active` + 非 `viewer`** 可新增、修改或删除空间自定义策略。
- **内置基线提示（不可静默隐藏）**：
  - 策略区顶部展示只读说明卡（`role="status"`）：`工作空间安全基线：未显式配置规则的内置高危工具（如命令执行、文件写删、代码执行等）默认采用“人工审批（ask）”策略，确保每次高危调用前需经过对话内人工确认。`
- **策略动作语义（Icon + Text + 语义色）**：

| 策略值 (`action`) | 视觉呈现（图标 + 中文标签） | 运行时语义 | 交互提示 |
| --- | --- | --- | --- |
| `allow` | `CheckCircle2` + **`自动放行`** | 工具直接执行并记录审计，不打断对话流。 | 将高危工具设置为 `allow` 时，表单展示琥珀色风险提示：“自动放行将跳过人工确认，请确保提示词注入风险可控且仅授予可信工具”。 |
| `ask` | `ShieldAlert` + **`人工审批`** | 触发 `/chat` 原生 HITL 审批卡片，需人工点击允许或拒绝。 | 推荐用于外部写入、命令执行或敏感 MCP 工具。 |
| `deny` | `ShieldOff` + **`禁止执行`** | 直接拦截执行并返回拒绝原因，记入审计日志。 | 适用于工作空间内明确禁用的高风险工具。 |

- **新增 / 编辑 / 删除规则交互**：
  - 表单字段：`tool_name`（工具名称或匹配标识，`<label htmlFor>`，新建输入/编辑锁定或支持调整）、`action`（三选一：`allow` / `ask` / `deny`）、可选 `description` / `reason`（说明为何设置此策略）。
  - 删除自定义策略（`DELETE /api/v1/ai/tool-policies`）：弹出 `AlertDialog` 明确提示“删除自定义规则后，工具 `{tool_name}` 将立即恢复为平台默认安全基线（高危工具默认为 `人工审批 ask`）”。

### 3.6 工具执行审计日志（`GET /api/v1/ai/tool-audits`）

- **权限与隐私底线**：仅需 `agent:read` 即可查看当前工作空间的工具调用审计记录；**严禁向普通成员或管理员泄露其他用户个人会话的聊天正文或明文密钥**（审计仅呈现结构化元数据、脱敏/截断入参摘要与决策轨迹）。
- **筛选条件（URL 状态或受控同步，变更筛选自动重置 `page = 1`）**：
  - 工具名称搜索（`tool_name` / `q`）
  - 策略/裁决结果筛选（`action` / `decision`：`全部` / `自动放行 (allow)` / `待审与人工批准 (approved)` / `人工拒绝 (denied)` / `审批过期 (expired)` / `策略拒绝 (deny)` / `执行失败 (error)`）
  - 起止时间边界（UTC 校准，前端拦截倒置起止时间并内联提示）
  - `request_id` 精确筛选（便于按工单报错复制的 `X-Request-ID` 秒级定位）
  - 分页控件（`page` / `page_size` / `total`）
- **展示字段（桌面表格 / `< md` 卡片堆叠）**：
  - 发生时间（本地化时间 + UTC hover）、工具名称（`font-mono`）、触发成员（`actor_display_name`）、命中策略（`allow`/`ask`/`deny`）、最终结果徽章（图标 + 文字）、决策备注（如有）、可折叠/截断的脱敏参数摘要，以及可一键复制的 `X-Request-ID`。

---

## 4. 定时任务管理交互规范（`/w/:workspaceId/schedule`）

### 4.1 个人执行身份与权限模型

定时任务在 M2 中是**严格的个人执行资源**：
- **页头安全声明**：固定展示 `Lock` 图标 + **`个人定时任务 · 仅以本人身份可见与调度`**，并说明：“所有任务仅由本人创建和查看，触发前由主库分布式租约锁防止多实例重复执行，并实时复检当前工作空间成员资格与 `agent:execute` 权限。”
- **权限边界（区分于 MCP/Skills 的 `agent:configure`）**：
  - 查看任务列表与执行记录：**`agent:read`**。
  - 新建、编辑、启停、立即运行、删除：**`agent:execute` + 工作空间 `active` + 非 `viewer`**（且仅所有者本人可见可改）。
  - 缺少 `agent:execute`、`viewer` 或 `archived` 时，顶部展示 `WorkspaceReadOnlyBanner` 说明不可创建/启停/触发运行，保留只读查看历史与状态原因。

### 4.2 创建 / 编辑定时任务表单与 `<ModelSelector>` 复用

表单字段全部绑定 `<label htmlFor>`，且任何 `422` / `409` / `503` 错误均**保留用户输入草稿**：
1. **任务名称（`name`）**：必填，1–120 字符。
2. **执行智能体（`agent_id`）**：下拉仅列出当前空间内用户有权使用的智能体（`workspace` 共享 + 本人 `personal`）；选择智能体后若未手动选择凭据，自动预填其 `default_credential_id` 与 `default_model`（当可用时）。
3. **模型配置（复用 [ModelSelector](../../apps/web/src/modules/agentscope/model-selector.tsx)）**：
   - 完整继承 M1 `<ModelSelector>` 五态契约（无可用凭据引导去 `/credential`、未选凭据禁用模型下拉、加载中清空旧列表防串选、空模型列表阻断提交、`404` 凭据隔离清理缓存、错误附带 `X-Request-ID` 与重试）。
   - 仅当选定了有效凭据与模型时才允许保存激活态任务（或明确以智能体有效默认模型绑定保存）。
4. **Cron 表达式（`cron_expr`）与时区（`timezone`）**：
   - 提供快捷预设芯片（如 `每小时`、`每日 09:00`、`工作日 09:00`、`每周一 09:00`）一键填充 + 手动 Cron 输入框（下方展示规则示例与格式提示）；时区下拉默认选中 `Asia/Shanghai`（或用户本地时区）。
5. **执行提示词（`prompt`）**：必填 `<Textarea>`，输入定时触发时发送给智能体的指令内容。
6. **任务开关（创建时可选启用/暂停）**：默认 `active`，也可保存为 `paused` 先不触发。

### 4.3 任务状态机、启停与 `paused_revoked` 撤权告警及恢复指引

| 任务状态 (`status`) | 视觉徽章（图标 + 文字） | 允许操作 | 交互与告警规范 |
| --- | --- | --- | --- |
| `active` | `PlayCircle` + **`已启用`** | 立即运行、暂停、编辑、删除、查看执行记录 | 展示下一次预计调度时间（`next_due_at`）、最近一次运行状态与绑定智能体/模型摘要。 |
| `paused` | `PauseCircle` + **`已暂停`** | 恢复启用、立即运行（可选由后端决定，若后端仅允许 `active` 运行则禁用并提示“请先启用任务”）、编辑、删除、查看执行记录 | 不进入自动调度队列；提示 `任务已手动暂停，不会按 Cron 自动触发`。 |
| `paused_revoked` | `ShieldAlert` + **`已撤权停用`** | 仅允许**查看原因、编辑配置、核对并恢复启用（受限）或删除**；**严禁点击`立即运行`** | **显式高亮告警**（详见下条）。 |

**`paused_revoked` 强制告警与恢复指引规范**：
1. **全局汇总横幅**：只要当前列表存在任意 `status === 'paused_revoked'` 的任务，页面顶部必须展示 `role="alert"` 醒目警告横幅：`存在 ${count} 个定时任务因权限撤销、空间归档或绑定资源失效被系统自动停用（paused_revoked），恢复相关权限或配置后需手动重新启用。`
2. **卡片内联原因与恢复步骤**：每张 `paused_revoked` 卡片内嵌入警告块，展示服务端返回的 **`status_reason`**（不可只写“已停用”），并按场景输出清晰恢复指引：
   - **成员被移除/停用或撤销 `agent:execute` 后重新授权**：明确说明遵循安全契约**“成员权限恢复后定时任务不会自动复活”**；需用户确认自身执行权限已恢复后，手动点击 **`核对并恢复启用`**。
   - **工作空间处于 `archived`**：说明“当前工作空间已归档，需管理员恢复空间活跃状态后才可重新启用”。
   - **关联智能体或模型凭据已被删除/不可见**：提示“原绑定智能体或模型凭据已失效”，提供快捷按钮 **`编辑并重选配置`** 打开编辑弹窗重新绑定有效智能体与 `<ModelSelector>` 后再启用。
   - 若用户点击 `核对并恢复启用` 时后端实时复检仍不通过（返回 `403`/`409`/`422`），内联展示失败原因、`status_reason` 与 `X-Request-ID`，保持 `paused_revoked` 状态不变。

### 4.4 立即运行（`POST /api/v1/ai/schedules/{schedule_id}/run`）与 `409 PREVIOUS_RUN_ACTIVE`

- 点击 **`立即运行`** 后，该任务行按钮立即切换为禁用态 `正在触发…` + Spinner，防止同一任务连续双击。
- **成功（`200` / `202`）**：Toast 与局部 `role="status"` 提示“已派发立即执行任务”，立即失效并刷新该任务的 `schedules` 与 `schedule-dispatches` 查询。
- **`409`（错误码 `PREVIOUS_RUN_ACTIVE`）**：
  - **严禁视为未知崩溃或隐藏提示**，在任务卡片内联（及 Toast）以温和警示呈现：`上一次执行尚未结束（分布式租约仍处于占用状态），为防止并发重复运行已拦截本次触发，请在下方执行记录中查看进度或稍后重试。` + `RequestIdCopyLine`，并自动触发刷新该任务的执行记录列表以便用户直接看到 `running` 记录。
- **`403` / `409`（撤权/归档/配置不可用）**：即时刷新 `schedules` 与 `workspace-detail`，若任务已被后端联动置为 `paused_revoked` 则立即呈现撤权告警框与恢复指引。

### 4.5 执行记录（`GET /api/v1/ai/schedules/{schedule_id}/dispatches`）

每个任务支持展开或打开右侧抽屉/对话框查看历史派发与执行记录，包含以下 4 类规范化状态（**图标 + 文字**）：
- `running`（`Loader2` + **`执行中`**）：提示当前正在占用租约运行；提供手动 **`刷新记录`** 按钮（遵循 M1 反静默轮询原则，不强制高频暴力轮询，或仅在抽屉打开且存在 `running` 记录时提供克制的手工刷新/温和状态更新）。
- `succeeded`（`CheckCircle2` + **`执行成功`**）：展示起止时间、耗时；若返回个人 `session_id`，提供 **`查看对应对话`** 链接直达 `/w/:workspaceId/chat?sessionId={session_id}`。
- `failed`（`XCircle` + **`执行失败`**）：展示可读 `error_message` 与可复制 `X-Request-ID`。
- `revoked`（`ShieldOff` + **`权限未通过 · 已拦截`**）：展示触发前实时权限复检失败原因（如成员撤权、空间归档或凭据不可用），明确告知**“上游模型与智能体未被触发（0 执行）”**。

---

## 5. 移动端响应式（`390px` 零溢出）与可访问性 (a11y) 规范

### 5.1 移动端布局规则（`390px` 视口 `scrollWidth <= clientWidth`）

| 区域 / 页面 | `< md`（含 `390px`）响应规则 | 触控与防溢出强制要求 |
| --- | --- | --- |
| **`AgentPagesNav`** | 8 个路由项采用 `flex-wrap gap-1.5`，自动折行呈 2–3 行整齐展示，禁止横滑裁切。 | 所有链接项 `min-h-11`（`44px`），内边距紧凑，确保任意两项不重叠。 |
| **`/chat` HITL 审批卡片** | 卡片全宽嵌入消息流；头部工具名与策略徽章自动换行；`允许本次执行` 与 `拒绝执行` 按钮在极窄屏自动换行/纵向等宽对齐（`flex-wrap` 或 `grid-cols-1 sm:grid-cols-2`）。 | 按钮、备注输入框、折叠展开触发器均满足 `min-h-11`；JSON 参数 `<pre>` 内部 `overflow-x-auto max-w-full` 局部滚动，卡片与气泡强制 `min-w-0`。 |
| **`/mcp` 与 `/skills`** | 标签页切换栏使用 `flex-wrap` 自动换行；MCP 服务卡片、Skills 卡片、工具策略列表与工具审计日志在 `< md` **全部改用纵向卡片堆叠**（隐藏多列表格，避免列挤压溢出）。 | 每张堆叠卡片底部操作区左对齐换行，所有编辑/删除/详情/复制请求 ID 按钮高度 `>= 44px`（或触控扩展达 `44×44px`）。 |
| **`/schedule`** | 顶部 `+ 新建定时任务` 按钮独立换行；任务卡片元信息（Cron、时区、智能体、状态、`paused_revoked` 警示）纵向排列；执行记录抽屉/面板使用 `Sheet` 或 `max-w-[calc(100vw-1rem)] max-h-[90dvh]` 弹窗内滚动。 | Cron 预设芯片组换行对齐、每枚 `min-h-11`；`<ModelSelector>` 自动转为单列竖向双下拉。 |

### 5.2 可访问性 (a11y) 强制检查点

1. **地标与标题层级**：每页严格单一 `<h1>`；子导航 `<nav aria-label="智能体工作区导航">` + `aria-current="page"`；`/mcp` 标签页遵循 WAI-ARIA `Tabs` 语义（`role="tablist"`、`role="tab"`、`aria-selected`、`aria-controls`、`role="tabpanel"`）。
2. **表单与错误绑定**：所有新增字段（MCP `transport`/`url`/`command`/`args`/`auth_header`、HITL `reason`、Tool Policy `tool_name`/`action`、Audit 筛选、Schedule `name`/`agent`/`cron`/`timezone`/`prompt`）必须显式绑定 `<label htmlFor>`；`422`/`409` 字段错绑 `aria-invalid="true"` + `aria-describedby`，配合 `role="alert"`。
3. **语义通知与 `aria-live` 节制**：
   - `role="alert"`：HITL 提交失败、MCP `422` SSRF 校验失败、`paused_revoked` 全局及卡片告警、`403` 撤权、工具策略配置失败。
   - `role="status"`：只读模式横幅、MCP `stdio` 白名单安全提示、空列表/筛选无结果提示、HITL `410` 过期或 `409` 状态同步提示、定时任务派发成功提示。
   - `/chat` `aria-live="polite" aria-atomic="true"` 严格仅播报离散状态跃迁（包含新增的 HITL 待审批到达、已允许/已拒绝、已过期/已收敛），严禁逐字或按秒播报。
4. **焦点管理与键盘操作**：
   - 弹窗/抽屉/确认框打开聚焦首交互控件，关闭或 `Escape` 退出后焦点必须退回原触发器（移动端触发器需配 `aria-expanded` 与 `aria-controls`）。
   - HITL 卡片操作按钮因提交成功切换为只读终态标签时，须程序化保护焦点不丢失到 `body`（落焦于卡片状态摘要容器）。
   - 全站保留 `:focus-visible` 焦点环；纯图标按钮（密码显隐、复制 `X-Request-ID`、刷新记录、折叠参数）必须具备清晰中文 `aria-label`。
5. **非颜色独占语义**：所有状态（`workspace` vs `personal`、HITL 四态、Tool Policy `allow`/`ask`/`deny`、Schedule `active`/`paused`/`paused_revoked`、Dispatch `running`/`succeeded`/`failed`/`revoked`）必须同时输出**图标 + 文字标签**。

---

## 6. M2 前后端 REST/SSE 与 TanStack Query 缓存失效对齐清单

### 6.1 必需 HTTP 请求 / 响应头与四跳追踪

沿用 M1 头部契约（见 [agentscope-m1-shared-chat.md §7.1](agentscope-m1-shared-chat.md#L303-L310)）：
- `Authorization: Bearer <accessToken>`
- `X-Workspace-ID: <workspaceId>`（严格取自当前路由参数，禁止取全局默认值）
- `Last-Event-ID`（SSE 断线重连携带）
- **`X-Request-ID`**：由浏览器为每次写请求、审批请求、MCP/策略保存、定时任务触发与 SSE 连接生成并在 JSON 错误响应或 SSE 响应头回传；贯穿 `浏览器 → apps/api → apps/agent-service → model-gateway / schedule-worker` 四跳链路。成功态不抢占版面，**凡错误态或拦截告警均展示 [RequestIdCopyLine](../../apps/web/src/modules/agentscope/shared-badges.tsx#L67-L109)**。

### 6.2 网关短期执行 Token 对前端的“无感”边界与 `/credential` 安全文案补充

- **架构对齐**：M2 后端在 `model-gateway` 与 `apps/api` 之间升级为短期作用域执行 Token（绑定 `tenant_id`、`workspace_id`、`key_id` 与短 TTL），逐步清理 M1 写入 `agent-db` 的长期受控 Key。
- **前端边界**：前端浏览器**完全不感知、不请求、不存储也不传递短期执行 Token**，所有配置与对话请求仍只传递 `credential_id`（UUID），列表中依然**零明文密钥**（仅 `key_prefix_masked`）。
- **UX 文案补充（`/w/:workspaceId/credential`）**：在 [CredentialsPage](../../apps/web/src/modules/agentscope/credentials-page.tsx) 页头说明与新建/编辑弹窗提示中补充以下清晰、诚实的安全背书文案：
  > 所有模型凭据仅加密托管于 Synapse 主库，列表与接口永不下发明文；对话与定时任务执行时仅由平台按需向模型网关换取限定当前空间与短暂有效期的执行令牌，独立运行数据面不保留长期明文密钥。

### 6.3 M2 新增与增强端点契约对齐表（纳入 OpenAPI 代码生成 + 原生 SSE）

> **生成纪律**：所有新增 REST 端点必须标注 `include_in_schema=True` 并经 `scripts/generate-openapi.mjs --edition items` 同步生成至 `apps/web/src/modules/agentscope/api/generated/`（同时更新 `build-manifest.ts`），前端禁止手写漂移路径。

| 功能域 | 方法与路径 | 权限与作用域要求 | 关键状态码与前端契约处理 |
| --- | --- | --- | --- |
| **HITL 工具审批决策** | `POST /api/v1/ai/sessions/{session_id}/approvals/{approval_id}`<br>Body: `{ approved: boolean, reason?: string }` | `agent:execute` + `active` + 非 `viewer` + 严格本人 `personal` 会话 | `200`/`202` 更新内联卡片并记入审计；`403` 撤权/只读提示；`404` 清理无效会话；`409` 已处理或空间归档同步刷新收敛；`410` 超时过期收敛为 `expired`；`422` 备注校验保留输入。 |
| **原生 HITL SSE 事件** | `POST/GET /api/v1/ai/sessions/{session_id}/stream` | `agent:execute`（发起）/ `agent:read`（恢复） + 本人会话 | 解析 `TOOL_APPROVAL_REQUIRED` / `CONFIRMATION_REQUIRED` / `PERMISSION_REQUEST` 与 `TOOL_APPROVAL_RESOLVED`；按事件 `id` 与 `approval_id` 幂等去重；保持 `AbortController` 与 `Last-Event-ID` 规则。 |
| **MCP 与 Skills 资源 CRUD** | `GET /api/v1/ai/resources/{kind}`<br>`POST /api/v1/ai/resources/{kind}`<br>`PATCH/DELETE /api/v1/ai/resources/{kind}/{resource_id}`<br>（`kind` ∈ `mcp`, `skill`） | 读：`agent:read`<br>写：`agent:configure` + `active` + 非 `viewer`（`personal` 仅本人） | **`422`**：SSRF（私网/环回/DNS 失败）或 `stdio` 命令不在白名单，**保留全部输入并内联报错**；MCP `auth_header` 只写加密，仅返 `has_auth_header` + `auth_header_masked`，编辑留空保留原密钥；`404` 跨空间/他人私有清理缓存；`409` 同名或归档只读。 |
| **工具风控策略 CRUD** | `GET /api/v1/ai/tool-policies`<br>`PUT /api/v1/ai/tool-policies`<br>`DELETE /api/v1/ai/tool-policies` | 读：`agent:read`<br>写：`agent:configure` + `active` + 非 `viewer`（Workspace 级） | 动作枚举：`allow` \| `ask` \| `deny`；内置高危默认 `ask`；删除自定义规则时 `AlertDialog` 说明将回退默认基线；`403`/`409`/`422` 内联提示与 `X-Request-ID`。 |
| **工具审计日志查询** | `GET /api/v1/ai/tool-audits` | `agent:read`（严格当前租户 + Workspace 脱敏范围） | 支持分页（`page`/`page_size`/`total`）与 `tool_name`、`action`/`decision`、`from`/`to`、`request_id` 筛选；绝不回传他人会话正文或密钥明文。 |
| **个人定时任务管理** | `GET/POST /api/v1/ai/schedules`<br>`PATCH/DELETE /api/v1/ai/schedules/{schedule_id}` | 读：`agent:read`<br>写：**`agent:execute`** + `active` + 非 `viewer` + **严格 `personal` 所有者** | 状态枚举：`active` \| `paused` \| `paused_revoked`；含 `status_reason` 供卡片告警与恢复指引展示；`404` 隔离清理；`422` 保留表单草稿。 |
| **定时任务立即运行与执行记录** | `POST /api/v1/ai/schedules/{schedule_id}/run`<br>`GET /api/v1/ai/schedules/{schedule_id}/dispatches` | 运行：**`agent:execute`** + `active` + 非 `viewer` + 本人<br>查看记录：`agent:read` + 本人 | 立即运行遇 **`409 PREVIOUS_RUN_ACTIVE`** 明确提示上轮未结束并刷新执行记录；执行状态：`running` \| `succeeded` \| `failed` \| `revoked`。 |

### 6.4 TanStack Query 缓存键与失效规则（遵循 `synapseQueryKey`）

严格遵循 [query-keys.ts](../../apps/web/src/lib/query-keys.ts) 中的键前缀格式 `['synapse', actorUserId, tenantId ?? 'global', workspaceId ?? 'tenant', 'agentscope', ...]`：

| 数据域 | 推荐 Query Key 结构 | 触发失效（Invalidate / Remove）时机 |
| --- | --- | --- |
| **MCP / Skills 列表** | `synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'resources', kind, normalizedFilters)` | `POST`/`PATCH`/`DELETE /resources/{kind}` 成功；收到 `404` 时移除对应失效缓存并刷新列表。 |
| **工作空间工具策略** | `synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'tool-policies', normalizedFilters)` | `PUT`/`DELETE /tool-policies` 成功。 |
| **工具审计日志** | `synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'tool-audits', normalizedFilters)` | 用户手动刷新/变更筛选；HITL 审批决策完成或对话工具调用结束后可按需失效当前列表前缀。 |
| **个人定时任务列表** | `synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'schedules', normalizedFilters)` | `POST`/`PATCH`/`DELETE /schedules`、`POST /run` 成功；收到 `403`/`409`（含 `PREVIOUS_RUN_ACTIVE` 或空间归档）刷新任务最新状态。 |
| **任务执行记录** | `synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'schedule-dispatches', scheduleId, normalizedFilters)` | `POST /run` 成功或返回 `409 PREVIOUS_RUN_ACTIVE`；用户点击手动刷新记录。 |
| **对话与审批同步** | `synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'session-messages', sessionId, cursor)` | `POST .../approvals/{approval_id}` 收到 `409` 已处理冲突时立即刷新 `session-messages` 与 `session`；`REPLY_END` 后同步刷新列表与 `tool-audits`。 |

> **全局撤权与上下文切换清理纪律**：切换租户、切换 Workspace、登出或收到 `403`（`WORKSPACE_MEMBERSHIP_REQUIRED` / `MEMBERSHIP_INACTIVE`）时，**必须先同步调用活跃 SSE 的 `AbortController.abort()`**，随后通过 `workspaceQueryPrefix` / `tenantQueryPrefix` 清理或失效全部 M1+M2 缓存并刷新 `workspace-detail`；遇到 `401` 立即中止请求与流并调用 `triggerAuthExpirationOnce()`。
