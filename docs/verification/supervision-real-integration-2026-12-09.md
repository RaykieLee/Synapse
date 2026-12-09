# 督办真实接口接入验收（2026-12-09）

> 本文记录 2026-12-09 的阶段性接入，部分上游地址和结论已被
> [督办看板与台账迁移交接（2026-12-10）](supervision-business-v2-20261210.md) 取代。
> 当前页面主链路不再访问 `.70:8084/8081/8082`，而是访问
> `supervision-business-v2:8020` 和 Synapse 本地人员/文件能力。

## 范围

将 Synapse 工作空间内的龙小督督办看板和督办面板从内存模拟数据切换为 `172.16.198.70` 上的既有业务服务，不新建 AI+、MinIO 或数据库实例。

| 页面能力 | Synapse 代理路径 | 上游 |
|---|---|---|
| 督办任务、批次、统计、导出 | `/api/v1/integrations/supervision/biz/agent/teable/my/*` | `http://172.16.198.70:8084` |
| 通讯录人员搜索 | `/api/v1/integrations/supervision/user/contacts/*` | `http://172.16.198.70:8081` |
| 附件上传 | `/api/v1/integrations/supervision/file/*` | `http://172.16.198.70:8082` |

复用容器：`aiplus-biz-service`、`aiplus-user-service`、`aiplus-file-service`。`aiplus-gateway:8080` 和 MinIO 不参与本次页面链路。

## 实现

- 后端新增 `apps/api/app/platform/infra/supervision_router.py`，校验 Synapse JWT，仅放行上述路径前缀，拒绝 `..`、反斜杠和未授权路径。
- 代理优先读取 `SocialClient.code='aiplus'` 对应的 `ExternalObjectBinding`；没有绑定时用当前用户邮箱在 `.70` 通讯录反查 AI+ 用户 ID，仍未命中返回 `409 AIPLUS_IDENTITY_NOT_LINKED`。
- 代理删除前端传入的 `user_id`，注入服务端解析的 `X-User-Id`、`X-Tenant-Id`。
- 支持 Excel 二进制响应和 `Content-Disposition`，上传上限 50MB，超时 120 秒。
- 前端 `apps/supervision` 删除 `src/mock`，`aiplus_client` 改为携带 Synapse 访问令牌请求同源代理；宿主监听 `synapse:auth-expired` 并触发统一重新登录。
- `task-stats` 上游返回「Teable 主表缺少统计字段: 事项状态」时，代理用真实 `tasks` 和 `batches` 派生指标，并返回 `X-Supervision-Stats-Source: derived`。上游修复后自动使用上游统计。

## 部署

目标：`172.16.198.71`，目录 `/opt/docker/dockercompose/Synapse`。

| 服务 | 镜像 | 状态 |
|---|---|---|
| `synapse-api-1` | `synapse/api:supervision-real-20261209-v3` | healthy |
| `synapse-web-1` | `synapse/web:supervision-real-20261209` | running |
| `synapse-schedule-worker-1` | `synapse/api:identity-search-20261209` | running |
| `synapse-directory-worker-1` | `synapse/api:identity-search-20261209` | running |

访问地址：`http://172.16.198.71:8010`（API）、`http://172.16.198.71:5173`（Web）。

部署前 Compose 备份：`docker-compose.yml.before-supervision-real-20261209-v3`。回滚时恢复该文件并重新 `docker compose up -d api web`。

## 验证

- `apps/supervision`: `npm run typecheck`、`npm run build` 通过。
- `apps/web`: `pnpm install --frozen-lockfile`、`pnpm build` 通过。
- `apps/api`: `ruff check` 通过；`pytest tests/platform/test_supervision_proxy.py -q` 为 `11 passed`。
- 部署后 `GET /api/v1/utils/health-check` 返回 200；Web 首页返回 200；`/supervision/index.html` 引用 `assets/index-Ds2-5pKr.js`。
- 未携带登录态访问代理返回 401。
- 浏览器使用真实登录态：看板加载 27 条任务、面板加载 26 个批次，网络请求均走 `/api/v1/integrations/supervision/...`，面板无 Console error。看板截图：`C:\Users\Lenovo\.playwright-mcp\board-page-20261209.png`。
- 派生统计：`total_tasks=27`、`normal=1`、`risk=6`、`overdue=20`、`in_progress=4`、`done=0`、`lagging=23`。

## 限制与后续

- `.70` 上游 `tasks` 的 `item_status`、`progress` 仍大量为空，页面行级状态可能为空；本次没有伪造行级数据。需要精确事项状态时，应在 `.70` 侧补齐 Teable 字段映射。
- 当前 AI+ 身份解析以邮箱反查为主，尚未落 `aiplus` 外部身份绑定。未在 `.70` 通讯录中的 Synapse 用户会得到 409，需要补齐通讯录或执行身份同步。
- 本次未使用 `.71:18013` 的 `supervision-business-v2`，其响应结构和数据源与页面契约不一致，不能静默替换。
