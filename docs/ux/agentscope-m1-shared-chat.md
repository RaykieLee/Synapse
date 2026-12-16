# AgentScope M1 UX 与前后端契约规范：共享资产、模型凭据与原生流式对话

> **分支**：`feat/fast-vben-on-synapse-ui`
> **范围**：Milestone M1（Shared Chat, Credentials & Models）独立 UX 设计与交互契约；不修改产品代码，不涵盖 M2（HITL 工具审批、MCP、Skills、定时任务）与 M2.5（知识库、双模部署清理）实施细节。
> **权威依据**：[tenancy-contract.md](../tenancy-contract.md)、[tenant-optimization-principles-and-gap-review.md](../tenant-optimization-principles-and-gap-review.md)（§2、§3、§7）、[agentscope-platform-integration-design.md](../architecture/agentscope-platform-integration-design.md)、[bootstrap_navigation.py](../../apps/api/app/platform/bootstrap_navigation.py)（L611–L646）。
> **评审角色**：Independent UX Reviewer & Specification Author（2026-12-15）

---

## 1. 信息架构 (IA) 与路由边界

所有 AgentScope M1 工作空间路由均挂载于 `/_authenticated/w/$workspaceId/` 布局之下，受 `WorkspaceGuard` 统一保护，并以 `${tenantId}/${workspaceId}/${userId}` 作为路由级组件重置边界，确保切换租户、工作空间或账号时彻底销毁旧组件状态。

### 1.1 M1 激活路由（5 个可见菜单，统一权限码 `agent:read`）

依据 `apps/api/app/platform/bootstrap_navigation.py`（L611–L646），M1 对外开放以下 5 个工作空间内路由（`is_visible = True`）：

| 顺序 | 路由路径 | Route Name | 菜单标题 | 作用域语义 | M1 定位与核心页面职责 |
| --- | --- | --- | --- | --- | --- |
| 1 | `/w/:workspaceId/agents` | `AgentWorkbench` | 智能体工作台（流程工作台） | Workspace 上下文枢纽 | 作为智能体工作区默认入口/枢纽页：展示当前空间可写/只读状态摘要、共享/个人智能体与模型凭据就绪度卡片、最近个人会话快捷恢复入口，以及快捷跳转至“智能体对话 / 智能体 / 模型与凭据”。**M1 禁止展示虚假的多节点流程图画布或伪造运行历史。** |
| 2 | `/w/:workspaceId/agent-library` | `WorkspaceAgentLibrary` | 智能体 | `workspace` 共享 + `personal` 私有 | 展示当前空间内可见智能体列表（支持按作用域筛选），支持新建、编辑、删除智能体，配置 `name`、`description`、`system_prompt`、`scope` 及可选默认模型绑定（凭据 + Gateway 模型 `<select>` 下拉）。 |
| 3 | `/w/:workspaceId/chat` | `WorkspaceAgentChat` | 智能体对话 | 智能体/凭据可共享，**会话严格 `personal`** | 主交互工作台：支持 URL 参数 `?sessionId=...`（及可选 `?agentId=...`）；桌面端左侧展示个人会话列表（移动端折叠为抽屉），主区顶部为智能体选择器、凭据选择器、Gateway 模型 `<select>` 下拉，中部为消息时间线与原生 SSE 增量渲染（含文本块与折叠工具调用卡片），底部为发送/中断控制栏。 |
| 4 | `/w/:workspaceId/sessions` | `WorkspaceAgentSessions` | 会话管理 | 严格 `personal` 私有 | 展示当前账号在当前工作空间内的个人会话列表：支持关键词搜索、URL 同步分页、状态查看（空闲/生成中/已中断/异常）、重命名、删除确认；点击“进入对话 / 恢复”携带 `?sessionId=...` 跳转至 `/w/:workspaceId/chat?sessionId={id}`。 |
| 5 | `/w/:workspaceId/credential` | `WorkspaceAgentCredentials` | 模型与凭据 | `workspace` 共享 + `personal` 私有 | 管理当前空间内的 Synapse Model Gateway API Key：支持按作用域筛选、掩码展示（如 `sk-syn...****9a2f`）、新建/编辑时强制经网关 `/v1/models` 校验、测试查看可用模型清单及删除确认。 |

### 1.2 M2 / M2.5 延后路由（7 个隐藏路由与 `UnsupportedFeatureNotice`）

以下 7 个路由在菜单中保持 `is_visible = False`，不出现在正常侧栏与 M1 顶部分页导航中；但用户通过书签或直链访问 URL 时，页面必须位于 `WorkspaceGuard` 之内渲染显式 **`UnsupportedFeatureNotice`**，禁止返回空白页、错误页或伪造表单：

| 路由路径 | Route Name | 菜单标题 | 计划里程碑 | `UnsupportedFeatureNotice` 诚实说明要点 |
| --- | --- | --- | --- | --- |
| `/w/:workspaceId/sop` | `WorkspaceAgentSop` | SOP | M2 / M2.5 | 说明“标准作业流程（SOP）编排尚未纳入 M1 交付范围，当前仅开放智能体、模型凭据与单会话流式对话”。 |
| `/w/:workspaceId/knowledge` | `WorkspaceAgentKnowledge` | 知识库 | M2.5 | 说明“空间/行级权限知识库依赖受控文件签名与租户配额检索集成，计划于 M2.5 交付，当前暂未启用”。 |
| `/w/:workspaceId/mcp` | `WorkspaceAgentMcp` | MCP | M2 | 说明“MCP 工具接入需配合 M2 工具风控中间件（HITL）、SSRF 防护与命令白名单审计，当前出于隔离安全暂未开放”。 |
| `/w/:workspaceId/skills` | `WorkspaceAgentSkills` | 技能 | M2 | 说明“技能资源管理与运行策略控制计划于 M2 阶段开放”。 |
| `/w/:workspaceId/schedule` | `WorkspaceAgentSchedule` | 定时任务 | M2 | 说明“定时任务依赖主库分布式租约调度与撤权自动停用联动（M2），当前暂未启用”。 |
| `/w/:workspaceId/channel` | `WorkspaceAgentChannel` | 渠道 | M2 / M2.5 | 说明“外部消息渠道接入尚未通过当前多租户隔离验收，暂不开放”。 |
| `/w/:workspaceId/voice-profile` | `WorkspaceAgentVoice` | 语音配置 | M2.5 / 待定 | 说明“语音合成/配置能力暂未纳入 M1 范围，当前仅支持纯文本与工具调用流式交互”。 |

**`UnsupportedFeatureNotice` 组件规范**：
- **信息结构**：标准提示容器展示能力名称、当前状态标签（`计划中 · 尚未开放` + 对应里程碑徽章如 `M2` / `M2.5`）、诚实说明文案（明确说明“未开放原因”与“旧版实验数据不会被误修改”）、以及 1–2 个安全出口按钮（主按钮“返回智能体工作台” → `/w/:workspaceId/agents`，次按钮“前往智能体对话” → `/w/:workspaceId/chat`）。
- **硬性禁令**：**严禁**渲染任何假输入框、假开关、Mock 列表数据、禁用态提交表单或“敬请期待并可填写预约”等误导性控件；下线过渡期临时页 `native-page.tsx` 后，7 个路由均复用同一 `UnsupportedFeatureNotice` 契约组件。

### 1.3 顶部分页/子导航与访问前置守卫

- **子导航显示收敛**：M1 工作区内部子导航（`<nav aria-label="智能体工作区导航">`）**仅渲染 5 个 `is_visible = True` 路由**（智能体工作台、智能体、智能体对话、会话管理、模型与凭据），避免普通用户在导航中频繁误触未开放页面。
- **缺少 `agent:read` 权限**：若当前用户缺少 `agent:read`（非超级管理员且角色权限未授予），5 个激活页面均不发起 `/api/v1/ai/*` 数据请求，直接渲染清晰的只读无权限提示卡片（说明当前工作空间账号缺少 `agent:read` 权限，并提供返回 `/w/:workspaceId` 工作空间主页的链接）。
- **与旧版实现分离**：M1 正式页必须彻底移除 `apps/web/src/modules/agentscope/native-page.tsx` 的轮询机制（`refetchInterval: 1500/3000`）以及 `_legacy/` 中直接要求手动填原始凭证密钥或依赖旧 `/runs` 接口的交互方式。

---

## 2. 作用域（`workspace` vs `personal`）、所有权与权限矩阵

### 2.1 作用域视觉徽章与所有权展示

页面中凡涉及智能体、凭据或会话，均必须显式呈现作用域徽章（**图标 + 文字**组合，不可仅靠颜色区分）：

| 作用域值 | 徽章视觉样式 | 文案与图标 | 所有权与可见性说明（Hover / 辅助文案） |
| --- | --- | --- | --- |
| `workspace` | 中性/品牌浅底边框徽章 | `Users` 图标 + **`空间共享`** | “当前工作空间内具备 `agent:read` 权限的活跃成员均可见并在对话中使用；仅具备 `agent:configure` 且非访客/非归档状态的成员可修改或删除。” |
| `personal` | 柔和琥珀/灰蓝浅底徽章 | `Lock` 图标 + **`个人私有`** | “仅创建者本人在当前租户与工作空间内可见、可用与管理；同空间其他成员（含空间管理员）均不可读取或操作。” |

- **创建者归属提示**：
  - `workspace` 资产卡片/列表行显示：`创建者：{owner_display_name}`（若 `owner_user_id === actorUserId`，附加微弱标签 `由我创建`）。
  - `personal` 资产显示：`仅自己可见`。
  - **会话严格私有标识**：在 `/w/:workspaceId/chat` 与 `/w/:workspaceId/sessions` 页头与空态提示中固定标示 **`个人会话 · 仅当前账号在本工作空间内可见`**，防止用户误以为对话记录会共享给同空间同事。
- **共享凭据脱敏强制规则**：无论是 `workspace` 共享凭据还是 `personal` 个人凭据，列表、详情与下拉选项**只展示 `name` 与服务端脱敏掩码 `key_prefix_masked`（例如 `sk-syn...****9a2f`）**，永不向浏览器下发或回显明文密钥。

### 2.2 全局只读横幅（`viewer` 与 `archived`）

`WorkspaceGuard`（`apps/web/src/modules/platform/workspaces/workspace-guard.tsx`）已在 `workspace.status === 'archived'` 时渲染顶部归档横幅；M1 各智能体页面需在此基础上补充一致的上下文只读语义：

1. **工作空间已归档（`workspace.status === 'archived'`）**：
   - 页面副标题/顶部提示条明确说明：`当前工作空间已归档（只读模式）：可浏览共享智能体、脱敏凭据摘要与本人历史会话，禁止新增、修改、删除或发起/中断对话。`
   - 隐藏或禁用所有创建弹窗入口与编辑/删除操作；Chat 页底部输入区替换为只读提示条（保留已有对话记录滚动阅读与工具详情展开查看）。
2. **工作空间访客角色（`workspace.my_role === 'viewer'`，空间 `active`）**：
   - 渲染信息横幅（`role="status"`）：`当前空间角色为访客（Viewer），仅支持只读查看，无法配置智能体/凭据或发送对话消息。`
   - 禁止所有写按钮与会话发起/发送/中断操作；保留查看共享智能体提示词/模型摘要、脱敏凭据列表与自己过往个人会话历史的只读能力。
3. **缺少细粒度模块权限码（如拥有 `agent:read`，但无 `agent:configure` 或无 `agent:execute`）**：
   - 对于因权限不足而不可执行的动作（如普通成员仅有 `agent:read` + `agent:execute`，无 `agent:configure`）：
     - 在“智能体”和“模型与凭据”页显示友好提示条：`当前账号仅有智能体只读与对话权限，如需新增或修改智能体/共享凭据，请联系具备配置权限的管理员。`
     - 若局部按钮以禁用态保留（如编辑/删除/创建），必须提供可见提示或 `aria-describedby` 说明禁用原因（`需要 agent:configure 权限` / `仅创建者可管理个人资产`），不得让用户点击无反应或困惑。

### 2.3 完整权限矩阵（服务端裁决为唯一权威）

| 能力 / 操作 | 所需权限码 | 工作空间状态 | 允许的空间角色 | 资产作用域 & 归属约束 | UI 呈现与交互约束 |
| --- | --- | --- | --- | --- | --- |
| 浏览工作台、查看智能体列表/详情、查看脱敏凭据、拉取 `/v1/ai/models` | `agent:read` | `active` / `archived` | `owner` / `admin` / `member` / `viewer` | `workspace`（全空间可读）或 `personal`（仅 `owner_user_id === actorUserId`） | 正常展示；不展示他人 `personal` 资产；凭据密钥仅掩码。 |
| 创建 `workspace` 或 `personal` 智能体 / 凭据 | `agent:configure` | 仅 `active` | `owner` / `admin` / `member`（**禁止 `viewer`**） | 新建时显式选择 `workspace` 或 `personal` | `viewer` 或 `archived` 或无 `agent:configure` 时不开放创建表单/禁用创建按钮并说明原因。 |
| 编辑 / 删除 `workspace` 共享智能体或共享凭据 | `agent:configure` | 仅 `active` | `owner` / `admin` / `member`（**禁止 `viewer`**） | `scope === 'workspace'` | 可操作；删除共享凭据或共享智能体时提示“影响同空间所有成员”。 |
| 编辑 / 删除 `personal` 个人智能体或个人凭据 | `agent:configure` | 仅 `active` | `owner` / `admin` / `member`（**禁止 `viewer`**） | `scope === 'personal'` **且 `owner_user_id === actorUserId`** | 仅所有者本人可见该条目及操作按钮；他人（含管理员）完全不可见且服务端返 `404`。 |
| 发起、查看、重命名、删除个人会话；发送消息；建立 SSE 流；中断生成 | `agent:execute`（查看自身历史仅需 `agent:read`） | 写操作仅 `active`；读历史含 `archived` | 写操作：`owner` / `admin` / `member`（**禁止 `viewer`**）；读历史含 `viewer` | `sessions` 严格为 `personal`（仅 `owner_user_id === actorUserId`） | 只读态隐藏/禁用“新建会话”“重命名”“删除”“发送”“停止”，保留历史消息查看与展开工具细节。 |

> **安全边界提醒**：前端基于权限码和 `workspace.my_role` 的隐藏/禁用仅用于优化体验；任何请求仍由服务端（`apps/api` + PostgreSQL 双层 RLS + `agent-service` 签名上下文）最终裁决。若会话期间管理员在后台撤权或归档空间，前端收到 `403` / `409` 时必须立刻同步退化为错误/只读态（详见第 4.4 节）。

---

## 3. 模型凭据管理与 Gateway 模型下拉交互状态

对应路由：`/w/:workspaceId/credential`（管理）及跨页复用的 Gateway 模型选择组件（`/w/:workspaceId/agent-library`、`/w/:workspaceId/chat`）。

### 3.1 凭据列表页交互状态（`/w/:workspaceId/credential`）

- **页面顶部**：
  - 标题“模型与凭据” + 作用域说明微文案（“所有模型流量均强制通过 Synapse Model Gateway 路由；凭据按工作空间共享或个人私有隔离存储，列表永不显示明文密钥”）。
  - 筛选栏：分段过滤 `全部` / `空间共享` / `个人私有`（URL 或受控状态过滤，显示各分类数量）。
  - 主操作按钮：`+ 添加凭据`（仅 `active` + 非 `viewer` + `agent:configure` 可用）。
  - 快捷外链：若用户具备 `gateway:provider:list` 或 `gateway:group:list` 租户权限，可保留辅助链接“前往网关路由配置”（标注为租户级控制台入口）。
- **状态分支**：
  1. **加载中**：显示 3 行结构化骨架屏（名称 + 作用域徽章占位 + 掩码占位），不闪烁空状态文案。
  2. **空状态**：
     - 全部为空时：说明当前工作空间暂无可用模型凭据；若可配置提供“添加第一条凭据”主 CTA，若只读则提示联系管理员配置共享凭据。
     - 仅筛选子集为空时：展示“当前筛选条件下暂无凭据”+“查看全部”重置按钮。
  3. **正常列表项**：每行/卡片展示：
     - 凭据名称（`name`，支持换行不溢出）
     - 作用域徽章（`空间共享` / `个人私有`）与归属（共享凭据展示创建者）
     - 脱敏掩码（等宽字体 `key_prefix_masked`，如 `sk-syn...****9a2f`）
     - 最近更新时间戳
     - 操作区：`查看可用模型`（触发/展开该凭据的实时模型测试面板，调用 `GET /api/v1/ai/models?credential_id=...`）、`编辑`、`删除`。
  4. **列表读取失败**：`role="alert"` 报错卡片（含失败原因、可选折叠展示 `X-Request-ID` 与“重试”按钮）。

### 3.2 新建 / 编辑凭据弹窗与 `422` Gateway 校验交互

- **字段设计**（全部绑定 `<label htmlFor>`）：
  1. **凭据名称（`name`）**：必填，去首尾空格，1–80 字符。
  2. **作用域（`scope`）**：新建时单选 `personal`（个人私有，仅自己可用）或 `workspace`（空间共享，同空间成员可在对话与智能体中选择）。编辑时**锁定作用域不可修改**（明确提示“为防止空间共享密钥意外回收或个人密钥外泄，作用域创建后不可更改，如需切换请新建凭据”）。
  3. **Synapse 模型网关 API Key（`api_key`）**：`type="password"`、`autoComplete="off"`，右侧提供可访问的眼睛切换按钮（`aria-label="显示密钥"` / `"隐藏密钥"`）。
     - 新建时：**必填**。
     - 编辑时：**选填**，提示“留空则保持当前已加密密钥不变；输入新密钥将立即重新通过模型网关校验并覆盖保存”。
  4. **无自定义端点输入框**：表单不提供 `base_url` 输入框，下方提示说明“模型网关地址由平台统一托管，保存前将自动验证当前租户与工作空间的路由可达性”。
- **提交流程与失败状态**：
  - **提交中**：提交按钮显示加载态并禁用（`正在通过模型网关校验并保存…`），禁止通过点击遮罩层关闭弹窗；状态栏暂不变更。
  - **Gateway 校验失败（HTTP `422`）**：
    - 服务端在录入前携带 `X-Synapse-Key-Tenant` + `X-Synapse-Key-Workspace` 校验 `model-gateway` `GET /v1/models`；非 `200` 返回 `422`。
    - **前端必须保留所有已填表单内容（包括名称、作用域与当前输入的 Key）**，在 `api_key` 输入框下方内联展示字段错误（`role="alert"`，`aria-invalid="true"` + `aria-describedby`），文案明确指向原因：“模型网关校验未通过：密钥无效、已停用，或不属于当前租户/工作空间，请核对后重试。”同时在下方小字展示可复制的 `X-Request-ID` 以便排障。
  - **名称冲突（HTTP `409`）**：内联绑定至 `name` 字段提示“当前作用域下已存在同名凭据，请更换名称”。
  - **网关服务不可达（HTTP `502` / `503`）**：弹窗顶部 `role="alert"` 提示“模型网关暂不可用，尚未保存凭据，请稍后重试”并保留输入，展示 `X-Request-ID`。
  - **成功**：立即清空内存中的明文 `api_key` 状态，关闭弹窗，失效相关凭据缓存（并刷新关联的 `/v1/ai/models` 缓存），触发 Toast 提示“凭据已通过网关校验并保存”。

### 3.3 跨空间 / 个人隔离 `404` 处理

- 若编辑、删除或“查看可用模型”时后端返回 **`404`**：
  - 服务端对跨工作空间、跨租户及他人 `personal` 凭据统一返回 `404`，不泄露目标是否存在。
  - 前端立即关闭编辑/删除弹窗（或在卡片/测试区展示 `role="alert"` 提示：“该凭据不存在、已被删除，或不属于当前账号与工作空间”），**同步从本地 Query 缓存中清除该凭据 ID 并触发凭据列表刷新**，禁止自动重试；若该凭据正被 Chat 或 Agent 表单选中，立即清空当前选中的 `credential_id` 与模型选择。

### 3.4 删除确认（`AlertDialog`）

- 点击“删除”弹出 `AlertDialog`（不使用原生 `window.confirm`）：
  - 展示凭据名称、掩码后缀与作用域徽章。
  - **共享影响警告**：若为 `workspace` 共享凭据，显示琥珀色警告区：“此凭据为当前空间共享资产。删除后，空间内所有绑定该凭据的智能体与新对话将无法继续选择或调用模型（已生成的历史消息不受影响）。”
  - **个人影响提示**：若为 `personal` 个人凭据，提示“删除后，您绑定的个人智能体或新会话需重新选择其他凭据”。
  - 确认按钮为破坏性样式（`确认删除`），提交中禁用取消/关闭与确认按钮；失败时在对话框内展示 `role="alert"` 错误（含 `404` 清理或 `403`/`409` 说明与 `X-Request-ID`）。

### 3.5 Gateway 模型 `<select>` 下拉五态契约（`GET /api/v1/ai/models?credential_id=...`）

该交互契约统一适用于 **智能体对话页（Chat）**、**智能体创建/编辑表单（Agent Library）** 与 **凭据页“可用模型测试”抽屉/展开区**：

| 状态 | 触发条件 | 控件与交互行为 | 文案与引导 CTA |
| --- | --- | --- | --- |
| **0. 无可用凭据** | 空间内既无共享凭据，用户也无个人凭据 | 禁用凭据与模型 `<select>`，展示内联提示卡片 | 若有 `agent:configure` 且空间可写：提示“暂无可用模型凭据” + 主按钮 **`前往配置模型凭据`**（跳转 `/w/:workspaceId/credential`）；若无配置权限/只读：提示“当前工作空间暂无可用模型凭据，请联系管理员配置空间共享凭据”。 |
| **1. 未选择凭据** | `credential_id` 为空 | 模型 `<select>` 为 `disabled`，默认占位 option 为“请先选择凭据” | 辅助提示：`选择凭据后将自动从模型网关加载可用模型列表`。 |
| **2. 加载中** | 选中或切换 `credential_id` 后请求未返回 | 立即清空旧凭据残留的 `models` 与失效的 `model` 选中值；模型 `<select>` `disabled` 并显示 Spinner/加载态 | 占位文案：`正在从模型网关获取可用模型…`（防止把凭据 A 的模型误提交给凭据 B）。 |
| **3. 正常返回列表** | HTTP `200` 且 `models.length > 0` | 启用可访问 `<select>`，渲染全部真实返回的模型 ID / 路由组名称；若表单原有 `model` 值不在本次返回列表内，自动重置为空并提示“原绑定模型在当前凭据下不可用，请重新选择” | **严禁在失败或空列表时静默回退至硬编码的假模型列表（如伪造 `gpt-4o` 等选项）。** |
| **4. 空模型列表** | HTTP `200` 且 `models.length === 0` | 模型 `<select>` 保持 `disabled`，阻断以此配置发起对话或保存强绑定 | 提示区（`role="status"`）：“该凭据已连接网关，但当前未授权任何可用模型或网关路由组为空。”附次按钮/链接 **`前往模型与凭据`**（`/w/:workspaceId/credential`）或刷新按钮。 |
| **5. 请求失败** | `422`（凭据失效）、`404`（隔离/已删）、`502`/`503`（网关异常）或网络错误 | 模型 `<select>` `disabled`，`role="alert"` 展示明确错误与 `X-Request-ID` | 若为 `404`：立即清除已选失效凭据并刷新凭据列表，**禁止自动重试**；若为 `422`/`502`/`503`：提供显式 **`重试加载模型`** 按钮 + 前往 `/w/:workspaceId/credential` 检查凭据的 CTA。 |

---

## 4. 智能体配置、个人会话与原生 SSE 流式对话交互状态

### 4.1 智能体管理（`/w/:workspaceId/agent-library`）

- **列表与筛选**：支持按作用域（`全部` / `空间共享` / `个人私有`）与名称搜索过滤（优先 URL 参数或可控筛选状态）；每张智能体卡片/行展示：
  - 名称（`name`）、作用域徽章（`空间共享` / `个人私有`）、创建者；
  - 简介/系统提示词摘要（单行或两行截断）；
  - 默认模型配置摘要（`凭据名称 · 模型名` 或 `未预设默认模型，对话时选择`；若绑定的凭据已不可见/失效，展示警告徽章 `关联凭据不可用，请重新配置`）。
- **操作能力**：
  - **`使用该智能体对话`**：所有具备 `agent:read` + `agent:execute`（且工作空间 `active`、非 `viewer`）的用户均可直接点击跳转 `/w/:workspaceId/chat?agentId={id}` 零配置开聊。
  - **`查看详情`**：只读态或仅有 `agent:read` 的成员可打开只读抽屉/弹窗查看完整 `system_prompt` 与默认模型名称（不泄露任何凭据明文）。
  - **`新建 / 编辑 / 删除`**：严格按第 2.3 节权限矩阵控制；删除共享智能体时在 `AlertDialog` 中提示“同空间成员将无法再使用该智能体新建会话，历史个人会话记录保留只读或受影响状态说明”。

### 4.2 会话管理（`/w/:workspaceId/sessions`）

- **URL 状态契约**：`?q=...&page=1&page_size=20`；变更搜索条件时页码自动重置为 `1`。
- **列表内容**：每条个人会话显示：
  - 会话标题（`name` 或自动生成的首句摘要）
  - 关联智能体名称与智能体当前作用域徽章（若原共享智能体已被删除或个人不可见，显式标注 `关联智能体已移除（仅可查看历史）`）
  - 当前会话绑定模型快照（`credential_name · model`，若凭据失效标注提醒）
  - 运行状态徽章（`空闲` / `回复中` / `已停止` / `异常`）与最后更新时间
- **交互动作**：
  - **`继续对话`**：跳转 `/w/:workspaceId/chat?sessionId={id}`。
  - **`重命名`**：仅非只读且 `agent:execute` 可用；弹窗修改名称并校验非空。
  - **`删除`**：`AlertDialog` 二次确认（提示“将永久删除本会话及全部历史消息”）；若该会话当前正在流式运行中服务端返回 **`409`**，提示“该会话正在生成回复，请先进入对话页点击‘停止生成’后再删除”，并提供一键跳转 `/w/:workspaceId/chat?sessionId={id}` 按钮。

### 4.3 智能体对话主工作台（`/w/:workspaceId/chat`）

- **布局结构**：
  - **桌面端（`>= lg`）**：左侧固定宽度个人会话侧栏（`17rem–18rem`：含 `+ 新建会话`、会话列表、状态点与快速切换）+ 右侧自适应对话主区（顶部模型/智能体配置条 + 中部消息时间线 + 底部输入与中断控制区）。
  - **URL 同步**：`?sessionId=...`（及可选 `?agentId=...`）。
    - 切换左侧会话时同步更新 URL `?sessionId=...`；
    - 首次进入且带有 `?sessionId=...` 时加载会话详情与历史消息；若返回 **`404`**，立即移除 URL 中的 `?sessionId`、清空本地选中态与失效缓存，弹出明确提示“会话不存在或无权访问”，不进入重试循环。
- **配置与开聊**：
  - 顶部配置区包含 3 个关联选择器：`智能体`、`模型凭据`、`模型`（遵循第 3.5 节 5 态模型下拉规范）。
  - 若当前选中现有会话，顶部显示该会话当前绑定的智能体与模型配置；允许有 `agent:execute` 权限的用户通过 `PATCH /api/v1/ai/sessions/{session_id}` 切换模型配置（流式输出进行中锁定模型与智能体切换，防止半轮模型上下文撕裂）。
  - **零配置直接开聊体验**：若用户进入 `/chat` 尚未选中会话，只需选择好智能体、凭据与模型（或自动带出智能体的默认模型配置）并在输入框键入首条消息点击发送，前端按序执行 `POST /api/v1/ai/sessions` 创建个人会话 → 将返回 `session_id` 写入 URL `?sessionId=...` → 立即发起消息发送并接入原生 SSE 流，无需强制多点一次弹窗。
- **发送前/中保护与草稿保留**：
  - 发送按钮禁用条件：`!canExecute`（只读/`viewer`/`archived`/缺权限）、消息纯空白、未选定智能体/凭据/模型、模型列表加载中/空/出错，或当前会话正处于 `streaming` / `interrupting` 状态。
  - 若发送接口返回错误（`422`/`409`/`503`/网络错误），**必须完整保留输入框内的用户草稿文本**，并在输入区上方显示 `role="alert"` 错误提示（`409` 时提示“当前会话已有未完成的回复，请等待结束或先停止”）。

### 4.4 原生 AgentScope SSE 流式渲染与生命周期控制

所有 SSE 请求与事件解析统一收口于单一前端模块（如 `apps/web/src/modules/agentscope/api/stream.ts`），业务组件只消费归约后的视图状态。连接需携带 `Authorization: Bearer <token>`、`X-Workspace-ID: <workspaceId>`、`X-Request-ID`，断线重连携带 `Last-Event-ID`。

#### 4.4.1 原生 SSE 事件增量渲染规则

| 原生 SSE 事件类型 | 视图状态机变化 | UI 渲染与滚动行为 |
| --- | --- | --- |
| `REPLY_START` | 创建或激活当前轮次助手回复节点，置会话状态为 `streaming`（生成中）；记录 `message_id` / `reply_id`；锁定并发发送，启用“停止生成”按钮。 | 在用户消息下方渲染助手消息气泡占位，显示轻量呼吸光标/“正在生成回复…”指示；触发一次 `aria-live="polite"` 状态通告。 |
| `TEXT_BLOCK_START` | 在当前助手回复的 `blocks[]` 末尾追加一个新的 `text` 块（记录 `block_id` / `index`，`status: 'streaming'`）。 | 准备流式文本渲染容器，支持同一回复内出现“文本 → 工具调用 → 文本”多段交错。 |
| `TEXT_BLOCK_DELTA` | 按 `block_id`（或当前活跃文本块）追加增量 `delta` 字符串。 | **高频节流/微任务合并渲染**，支持安全 Markdown 增量显示；**仅当用户滚动位置接近底部（如距底部 `<= 48px`）时自动跟随滚动**；若用户上滑查阅前文，保持视口位置并浮现“回到底部”按钮。**不触发 `aria-live` 逐字播报。** |
| `TEXT_BLOCK_END` | 将对应文本块置为 `status: 'done'`，完成最终块级排版收口。 | 固化代码块复制按钮等富文本交互。 |
| `TOOL_CALL_START` | 在 `blocks[]` 中插入一个 `tool_call` 块（记录 `tool_call_id`、`name`、`status: 'running'`，默认折叠）。 | 渲染内联折叠卡片：`Wrench` 图标 + 工具名称 + `执行中` 动态指示；触发一次轻量 `aria-live="polite"` 通告（`正在调用工具：{name}`）。 |
| `TOOL_CALL_DELTA` | 将流式参数片段或输出片段追加至对应 `tool_call_id` 块（截断保护防超大 JSON 卡死 DOM）。 | 仅当用户主动展开卡片时实时更新等宽代码参数/输出区，不影响折叠态高度稳定。 |
| `TOOL_CALL_END` | 将对应 `tool_call_id` 块置为 `completed` 或 `failed`，记录最终摘要/错误片段。 | 状态徽章切换为 `已完成`（或 `执行失败`）；展开区展示结构化入参与结果预览（M1 仅展示原生调用结果，M2 将在此扩展 HITL 审批操作）。 |
| `REPLY_END` | 退出 `streaming` 状态，清空重连计数，解除输入与模型切换锁定，隐藏“停止生成”按钮。 | 保留完整流式渲染结果；触发 `aria-live="polite"` 通告（`回复已完成`）；静默失效/刷新当前会话列表与消息快照以对齐服务端持久化 ID 与时间戳（确保无视觉跳变）。 |
| `ERROR` | 立即终止当前流并**停止自动重连**；将当前助手消息置为 `error` 终止态，**严禁清空已收到的任何 `TEXT_BLOCK_*` 与 `TOOL_CALL_*` 部分内容**。 | 在已输出的局部内容下方渲染 `role="alert"` 内联错误框：显示可读错误原因 + 可复制 `X-Request-ID` + **`重试`** / **`检查凭据`** 操作按钮；恢复输入框可用，保留用户未清空或可编辑重发能力。 |

#### 4.4.2 中断执行（`POST /api/v1/ai/sessions/{session_id}/interrupt`）

1. **触发与防重**：仅在会话处于 `streaming` / `reconnecting` 时显示“停止生成”按钮。用户点击后，按钮立即切换为 `正在停止…` 并置为 `disabled` 防止连点，同时前端做好优雅收敛准备。
2. **成功收敛**：服务端返回成功（`200`/`202`）且流收到结束或中断回执后，**完整保留已输出的所有部分文本与已完成工具块**，在消息末尾显示柔和的 `已停止生成` 状态标签（不使用红色报错样式），立即恢复输入框与发送按钮可用，允许用户继续输入追问。
3. **并发竞态处理（`409`）**：若点击停止瞬间回复已自然完成导致服务端返回 `409`（非运行态），前端不弹出报错弹窗，直接对齐消息快照并退出运行态。

#### 4.4.3 断线重连（`Last-Event-ID` + 有界指数退避）

1. **游标维护**：流客户端在内存中保存当前会话对应的最后一个非空 SSE `id`（`lastEventId`）与已消费事件集合/块索引。
2. **重连条件**：仅当连接在 `REPLY_END` 之前意外断开（如网络抖动、网关超时、代理断流），且**不是**主动 `AbortController.abort()`、**不是** `ERROR` 事件、**不是** `401 / 403 / 404 / 409 / 422` 等终止性 HTTP 错误时，触发重连。
3. **退避策略**：采用**有界指数退避 + 随机抖动**（建议基准：`1000ms → 2000ms → 4000ms → 8000ms → 15000ms`，封顶 `15s`，最大自动重试 `5` 次）；每次重连请求均在请求头携带 **`Last-Event-ID: <lastEventId>`**。
4. **重连 UI 与去重**：
   - 重连期间在对话状态条显示柔和的 `role="status"` 提示：`连接中断，正在尝试恢复流式连接（第 N/5 次）…`，**已渲染的部分内容保持原地可见不闪烁、不清空**。
   - 收到重连事件时按事件 `id` / `block_id` 做幂等去重，避免重复拼接同一段文本。
   - 若超过 5 次仍未能恢复，停止自动重连，将状态条切换为可操作提示：`流连接已中断，已保留当前生成内容` + **`恢复连接`** / **`刷新历史消息`** 按钮。

#### 4.4.4 `AbortController` 生命周期清理（杜绝跨空间/跨会话串流）

每个活跃的 SSE 请求及重连定时器必须绑定独立的 `AbortController`：
- 以下任意事件发生时，必须**同步且立即**调用 `controller.abort()` 并 `clearTimeout(reconnectTimer)`：
  1. 对话组件卸载（路由离开 `/w/:workspaceId/chat`）；
  2. `workspaceId`、`tenantId` 或 `actorUserId` 发生任意变化（如通过 `DualSwitcher` 切换工作空间、切换租户或退出登录）；
  3. 当前选中的 `sessionId` 发生变化（切换左侧会话、点击新建会话、清空当前会话）；
  4. 发起新连接或新轮次之前，强制中止残留旧连接。
- 凡捕获到 `AbortError` 或 `signal.aborted === true` 时，**静默丢弃后续回调与状态更新**，绝不允许旧工作空间或旧会话的流数据写入新上下文状态或触发错误告警。

#### 4.4.5 `401` / `403` / `404` / `409` 立即中止与错误提示（严格禁止重试循环）

| HTTP 状态码 | 典型场景 | 流与重连行为 | UI 状态与缓存清理规则 |
| --- | --- | --- | --- |
| **`401`** | Access Token 过期、已登出或会话失效 | 立即 `abort()`，停止重连 | 触发平台统一登录过期处理（`triggerAuthExpirationOnce()`），引导用户重新认证并保留安全回跳路径；提示“登录状态已过期，请重新登录”。 |
| **`403`** | `viewer` 只读、缺少 `agent:execute`、租户或工作空间成员资格被撤销（`WORKSPACE_MEMBERSHIP_REQUIRED` / `MEMBERSHIP_INACTIVE`） | 立即 `abort()`，**严禁重连** | 渲染醒目的 `role="alert"` 权限横幅（附可复制 `X-Request-ID`）；若为空间/租户成员撤权码，按 `tenancy-contract.md §4` 立即清除或失效受影响作用域缓存并刷新权限/工作空间状态，不再继续轮询或发送请求。 |
| **`404`** | 会话不存在、已被删除，或跨租户 / 跨工作空间 / 跨个人隐私隔离拦截 | 立即 `abort()`，**严禁重连** | 展示 `role="alert"` 明确提示：“该会话不存在、已被删除，或不属于当前账号与工作空间。”**同步清理无效的当前活跃会话选中态**（移除 URL `?sessionId`，置空本地 `activeSessionId`，移除该会话的 Query 缓存并刷新个人会话列表），防止界面卡死或死循环。 |
| **`409`** | 工作空间已归档（`WORKSPACE_INACTIVE`）或同会话已有运行中轮次 | 立即 `abort()` 写操作，停止重试 | 若为 `WORKSPACE_INACTIVE`：刷新 `workspace-detail` 切换至归档只读态并保留草稿；若为并发运行冲突：提示当前正在运行并保持当前流或刷新最新状态。 |
| **`422` / `503`** | 凭据被网关拒绝、模型不可用或上游 AgentScope 不可达 | 立即终止当前请求，不自动死循环 | 保留用户草稿与已输出部分内容，内联展示错误原因、`X-Request-ID` 与手动重试/去检查凭据入口。 |

- **`X-Request-ID` 运维可追溯呈现**：正常成功态不占版面；只要任意接口或 SSE 流出现报错（`ERROR` 事件或 `4xx`/`5xx`），错误提示区底部必须提供折叠或紧凑的次要信息行：`请求 ID：{X-Request-ID}` + 一键复制按钮（复制成功给出轻微文字/图标反馈），以便串联浏览器 → `apps/api` → `apps/agent-service` → `model-gateway` 四跳日志。

---

## 5. 移动端响应式布局规范（`390px` 基准，零水平溢出）

所有 5 个激活路由与 7 个 `UnsupportedFeatureNotice` 页面在 `390px` 窄屏下必须保持 **0px 水平溢出**（`scrollWidth <= clientWidth`）：

1. **工作区子导航（`AgentPagesNav`）**：
   - 桌面端：横向紧凑标签栏；
   - 移动端（`< md`）：使用 `flex-wrap` 自动折行展示 5 个核心入口（每项高度 `>= 44px`），或窄屏紧凑两行对齐，禁止横向裁切导致最后一个菜单按钮不可点。
2. **对话页（`/w/:workspaceId/chat`）侧栏与控制条折叠**：
   - `< lg` 时隐藏常驻左侧会话栏，改为**单列全宽主对话流**；
   - 顶部操作条左侧放置 **`会话列表`** 按钮（触发左侧 `Sheet` 抽屉展示个人会话列表与 `+ 新建会话`），右侧放置 **`当前模型配置`** 折叠开关（点击展开/收起智能体、凭据、模型三个全宽竖向选择器，未展开时以一行紧凑摘要呈现：`{智能体名} · {模型名}`，所有文字设置 `min-w-0 truncate`）。
   - 底部输入栏：输入框与“发送 / 停止”按钮自适应底部空间，适配移动浏览器安全区域（`pb-[env(safe-area-inset-bottom)]`），避免长消息列表把输入区挤出视口或与按钮重叠。
3. **列表、表格与表单卡片堆叠（`agent-library` / `sessions` / `credential`）**：
   - `< md` 禁止多列表格横向溢出，统一采用**纵向卡片堆叠**：顶部为名称 + 作用域徽章，中部为脱敏掩码/模型摘要/时间，底部为换行左对齐的等高操作按钮组。
   - 所有弹窗（新建/编辑/删除确认）使用 `max-w-[calc(100vw-1rem)] max-h-[90dvh]`，弹窗主体内滚动、底部按钮区固定可达。
4. **触控目标与长文本截断**：
   - 所有可点击元素（导航项、按钮、抽屉触发器、模型 `<select>`、工具折叠标题、复制 `X-Request-ID` 按钮）最小可点击高度/尺寸满足 **`44×44px`**（`min-h-11` 或等效触控扩展）；
   - 长模型名（如 `anthropic/claude-3-7-sonnet-20250219`）、长凭据名、长会话标题与代码块必须强制 `min-w-0`、`break-words` 或容器内独立横向滚动（仅代码块内部允许局部 `overflow-x-auto`，不得撑宽整页）。

---

## 6. 可访问性 (a11y) 规范

| 维度 | 强制实现规范 | 验收检查点 |
| --- | --- | --- |
| **导航与地标语义** | 子导航使用 `<nav aria-label="智能体工作区导航">`；当前激活链接显式设置 `aria-current="page"`；会话列表、消息区（`role="log"` 或 `aria-label="对话消息记录"`）、输入区结构层次清晰（单页面严格单一 `<h1>`）。 | 屏幕阅读器可区分页面标题、工作区子导航与对话消息区。 |
| **流式输出 `aria-live` 防刷屏** | **严禁**对每个 `TEXT_BLOCK_DELTA` 文本增量块设置 `aria-live`。应在页面内设置专用轻量状态通告区（`aria-live="polite" aria-atomic="true"`），**仅在离散状态跃迁时更新文本**：<br>1. `REPLY_START` → “智能体正在生成回复”<br>2. `TOOL_CALL_START` / `END` → “正在调用工具 {name}” / “工具 {name} 执行完成”<br>3. 重连中 → “流连接中断，正在尝试重连”<br>4. 用户中断 → “已停止生成回复”<br>5. `REPLY_END` → “回复已完成” | 流式打字过程中读屏器不被逐字/逐句打断，且能感知关键状态切换。 |
| **错误与警告通知** | API 失败、表单校验（`422`）、模型列表加载失败、SSE `ERROR` 事件、`403` 权限拒绝横幅统一使用 **`role="alert"`**；工作空间归档/`viewer`/空模型列表状态提示使用 `role="status"`；校验失败的字段同时绑定 `aria-invalid="true"` 与 `aria-describedby` 指向错误文本 ID。 | 表单校验出错或对话失败时读屏器立即播报，键盘用户能定位错误来源。 |
| **完整键盘可达与焦点管理** | 1. 全部页面流、弹窗、工具折叠卡片、模型 `<select>`、`UnsupportedFeatureNotice` 均支持纯键盘（`Tab`/`Shift+Tab`/`Enter`/`Space`/`Escape`）操作。<br>2. 打开 `Dialog` / `AlertDialog` / 移动端 `Sheet` 时焦点自动进入弹窗首元素并受限在内；关闭后焦点必须回退至原触发按钮（注意：移动端抽屉 trigger 必须绑定 `aria-expanded` 与 `aria-controls`）。<br>3. 消息输入框支持 **`Enter` 发送、`Shift+Enter` 换行**，且**必须检测 `event.nativeEvent.isComposing`（中文/日文输入法组词选词按回车时禁止误发送）**。<br>4. 全站保留清晰的 `:focus-visible` 焦点环。 | 中文输入法选字按 Enter 不触发发送；关闭抽屉/弹窗焦点不丢失到 `body`。 |
| **标签绑定与图标命名** | 所有 `<input>`、`<textarea>`、`<select>` 必须使用显式 `<label htmlFor="...">` 绑定 `id`（禁止仅靠 `placeholder` 充当标签）；所有纯图标按钮（显示/隐藏密钥、关闭抽屉、展开工具详情、停止生成、复制 `X-Request-ID`）必须配置准确中文 `aria-label`。 | Lighthouse / axe-core 无未命名控件或未绑定表单标签报错。 |
| **非颜色独占语义** | 作用域（`空间共享` vs `个人私有`）、流状态（生成中/重连中/已停止/失败）、只读警告（`Viewer`/`已归档`）必须同时包含**图标 + 清晰文字标签**，不单独依靠红/绿/黄背景色传达状态。 | 色弱或高对比度模式下状态与隔离边界完全可辨识。 |

---

## 7. 前后端契约对齐清单

### 7.1 必需 HTTP 请求与响应头

| Header | 方向 | 规则与说明 |
| --- | --- | --- |
| `Authorization` | 请求头 | `Bearer <accessToken>`，由统一 `apiClient` / `stream.ts` 注入；缺失或过期返回 `401`。 |
| `X-Workspace-ID` | 请求头 | 当前路由参数 `workspaceId`（UUID）；**严禁从全局默认 store 错拿旧空间 ID**。缺失返回 `400 WORKSPACE_CONTEXT_REQUIRED`，与路径或上下文冲突返回 `400 CONTEXT_MISMATCH`。 |
| `Last-Event-ID` | 请求头（SSE 重连） | SSE 断线重连请求时由 `stream.ts` 附带最近一条有效事件的 `id`，由 `apps/api` 透传至 `apps/agent-service` 恢复增量流。 |
| `X-Request-ID` | 双向透传 | 前端可为每次写请求/流连接生成唯一 ID 写入 `X-Request-ID`，服务端校验/补齐并在 JSON 错误响应或 SSE 响应头回传；前端在错误详情中展示并支持复制以关联四跳日志。 |

### 7.2 端点契约对齐表（纳入 OpenAPI 代码生成 + 原生 SSE 透传）

> **实现对齐提示**：[agentscope-platform-integration-design.md](../architecture/agentscope-platform-integration-design.md) §3.4 草案曾提及 `/sessions/{session_id}/chat`，而 M1 后端任务契约已明确收敛为 `/sessions/{session_id}/messages` + `POST/GET /sessions/{session_id}/stream` + `/interrupt`。前端REST 调用应严格基于 `scripts/generate-openapi.mjs` 产出的 `apps/web/src/modules/agentscope/api/generated/` 类型化客户端，禁止手写漂移路径。

| 功能域 | 方法与端点 | 作用域与权限要求 | 关键状态码与前端契约处理 |
| --- | --- | --- | --- |
| **智能体 CRUD** | `GET /api/v1/ai/agents`<br>`POST /api/v1/ai/agents`<br>`GET/PATCH/DELETE /api/v1/ai/agents/{agent_id}` | 读：`agent:read`<br>写：`agent:configure` + `active` + 非 `viewer`（`personal` 限本人） | `200/201/204`；`403` 权限提示；`404` 跨空间/他人私有隔离清理；`409` 同名或归档空间只读；`422` 字段校验。 |
| **模型凭据 CRUD** | `GET /api/v1/ai/credentials`<br>`POST /api/v1/ai/credentials`<br>`PATCH/DELETE /api/v1/ai/credentials/{credential_id}` | 读：`agent:read`（仅返回 `key_prefix_masked`）<br>写：`agent:configure` + `active` + 非 `viewer`（`personal` 限本人） | **`422`**：Gateway `GET /v1/models` 校验不通过，保留弹窗输入并在密钥字段内联提示；`404`：清理失效缓存与选中态；`409`：重名或归档空间。 |
| **Gateway 模型下拉** | `GET /api/v1/ai/models?credential_id={id}` | `agent:read`（仅限当前用户可见的 `workspace` 或本人 `personal` 凭据） | `200` 返回真实可用模型数组（可为空）；`404` 凭据不可见/已删（清除选中）；`422`/`502`/`503` 网关错误展示重试与去凭据页引导，**无假模型兜底**。 |
| **个人会话管理** | `GET /api/v1/ai/sessions`<br>`POST /api/v1/ai/sessions`<br>`GET/PATCH/DELETE /api/v1/ai/sessions/{session_id}`<br>`GET /api/v1/ai/sessions/{session_id}/messages` | 读：`agent:read`（严格仅本人 `personal` 会话）<br>写：`agent:execute` + `active` + 非 `viewer` | `404` 不存在或跨空间/跨人隔离：立即清除 URL `?sessionId`、清空本地选中态与缓存；`409` 删除运行中会话或空间归档提示先停止。 |
| **发消息与 SSE 流** | `POST /api/v1/ai/sessions/{session_id}/messages`<br>`POST/GET /api/v1/ai/sessions/{session_id}/stream` | `agent:execute`（发起消息与触发流） / `agent:read`（只读订阅或恢复流） + 严格本人会话归属 | 流式传输 `text/event-stream`，响应头含 `Cache-Control: no-cache`、`X-Accel-Buffering: no`、`X-Request-ID`；解析 `REPLY_START`、`TEXT_BLOCK_*`、`TOOL_CALL_*`、`REPLY_END`、`ERROR`；支持 `Last-Event-ID` 有界退避重连及 `AbortController` 立即中止；`401/403/404` 立即中止并停重连。 |
| **中断执行** | `POST /api/v1/ai/sessions/{session_id}/interrupt` | `agent:execute` + `active` + 非 `viewer` + 本人会话 | `200/202` 收敛至 `已停止生成` 并保留部分输出；`409` 运行已结束平滑刷新；`401/403/404` 中止流并按异常处理。 |

### 7.3 状态码全局处置矩阵

- **`401 Unauthorized`**：立即中止进行中的请求与 SSE 流，触发平台认证过期跳转（`triggerAuthExpirationOnce()`），保留安全回跳路径。
- **`403 Forbidden`**：立即中止流并**停止重连**；展示 `role="alert"` 权限横幅与 `X-Request-ID`；如错误码为 `WORKSPACE_MEMBERSHIP_REQUIRED` / `MEMBERSHIP_INACTIVE`，按租户契约清理/失效当前空间缓存并引导返回安全视图。
- **`404 Not Found`**：立即中止流并**停止重连**；清除对应失效资源（如 URL `?sessionId` 或选中的 `credential_id`）的本地选中状态与 Query 缓存，刷新所属列表，绝不死循环重试。
- **`409 Conflict`**：区分 `WORKSPACE_INACTIVE`（刷新 `workspace-detail` 进入归档只读态并保留用户草稿）与业务并发冲突（如运行中不可删除、会话已有在途回复、凭据重名）。
- **`422 Unprocessable Entity`**：内联绑定具体字段或操作区域，保留用户输入草稿与 `X-Request-ID`。
- **`503 Service Unavailable`**：提示网关或 AgentScope 运行时暂不可用，提供手动重试，**禁止静默降级为本地假数据**。

### 7.4 TanStack Query 缓存键与失效规则

严格遵循 `apps/web/src/lib/query-keys.ts` 中 `synapseQueryKey` 规范（`['synapse', actorUserId, tenantId ?? 'global', workspaceId ?? 'tenant', 'agentscope', ...]`）：

- 智能体列表：`synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'agents', normalizedFilters)`
- 智能体详情：`synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'agent', agentId)`
- 凭据列表：`synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'credentials', normalizedFilters)`
- 网关模型下拉：`synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'models', { credentialId })`
- 个人会话列表：`synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'sessions', normalizedFilters)`
- 会话详情 / 消息列表：`synapseQueryKey(actorUserId, tenantId, workspaceId, 'agentscope', 'session', sessionId)`、`['...', 'agentscope', 'session-messages', sessionId, cursor]`

**失效与清理纪律**：
1. 新建/修改/删除凭据后，失效 `['synapse', actorUserId, tenantId, workspaceId, 'agentscope', 'credentials']` 与 `['...', 'agentscope', 'models']`；删除凭据时同步清除失效 `credentialId` 关联的模型缓存。
2. 新建/重命名/删除会话或收到 `REPLY_END` 后，失效会话列表前缀并在必要时同步消息快照。
3. 切换租户、切换 Workspace、登出或收到 `403` 空间撤权时，通过 `workspaceQueryPrefix` / `tenantQueryPrefix` 清理受影响缓存，同时先于缓存清理同步触发活跃 SSE 的 `AbortController.abort()`。
