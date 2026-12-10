# 督办看板与台账迁移交接（2026-12-10）

## 结论

龙小督督办看板、督办台账、人员选择、附件上传/下载、草稿和导出已经切到新的
`supervision_business`。浏览器只访问 Synapse 同源地址，不再访问
`172.16.198.70:8081/8082/8084`、`sherry-dev` 或旧 AI+ Gateway。

页面使用真实数据完成验证：

- 看板 29 个事项；
- 台账 30 个批次、30 条跟进记录；
- 责任单位、区级责任人、部门责任人、部门主管、督办人、经办人六类筛选候选均可加载；
- Console 0 错误；
- Network 中没有 `.70`、`8081`、`8082`、`8084`、`sherry` 请求。

## 最终链路

```text
浏览器
  -> Keycloak OIDC 登录 Synapse
  -> http://172.16.198.71:5173/api/v1/integrations/supervision/*
  -> Synapse API
       -> supervision-business-v2:8020
       -> Synapse 本地人员目录 / 文件存储 / 签名下载
  -> supervision_business
       -> identity_service
       -> Teable
```

Synapse 对外地址：

- Web：`http://172.16.198.71:5173`
- API：`http://172.16.198.71:8010`
- 模型网关：`http://172.16.198.71:8011`
- 业务服务宿主健康检查：`http://172.16.198.71:18013/health`

业务服务的页面主链路只走 Docker 内部地址
`http://supervision-business-v2:8020`，浏览器不需要知道该地址。

## 身份与 ID

页面链路已经不再依赖 19 位 AI+ 用户 ID：

1. 浏览器携带 Synapse 登录 token 请求同源代理；
2. Synapse 校验 token、租户和路径白名单；
3. 代理删除请求体里的 `user_id`、`user_email`、`tenant_id`，统一注入当前
   Synapse 用户 UUID；
4. `supervision_business` 通过 `identity_service` 的
   `POST /api/v1/integrations/identity/{tenant_id}/person` 等接口解析姓名、邮箱、
   手机号、部门和跨系统身份；
5. 业务侧继续用邮箱/姓名把人员映射到 Teable 协作人 `usr...` ID。

兼容说明：旧业务 schema 中仍保留 `user_id`、`operator_aiplus_uid` 等字段名，
但在本页面链路中它们的值是 **Synapse UUID**，不是 AI+ 数字 ID。已有
`SocialClient`、`ExternalObjectBinding` 和 `EnterpriseOidcIdentity` 继续保留，
供其他外部系统或后续同步使用，但不再作为看板/台账页面登录或查询的前置条件。

## 接口矩阵

页面统一前缀：

```text
/api/v1/integrations/supervision/biz/agent/teable/my
```

Synapse 映射到业务服务：

```text
http://supervision-business-v2:8020/agent/teable/my/<endpoint>
```

| # | 接口 | 用途 | 当前页面 |
|---|---|---|---|
| 1 | `tasks` | 看板列表、筛选、分页、排序 | 使用 |
| 2 | `task-stats` | 看板指标卡 | 使用 |
| 3 | `task-detail` | 事项详情 + 跟进时间线 | 使用 |
| 4 | `task-flow-details` | 协作/流转明细 | 使用 |
| 5 | `filter-options` | 六类筛选候选 | 使用 |
| 6 | `batches` | 台账批次树、我的待办 | 使用 |
| 7 | `stats` | 我的跟进统计 | 已实现，页面当前未调用 |
| 8 | `follow-details` | 跟进详情行 | 已实现，页面当前未调用 |
| 9 | `follow-save` | 五要素正式提交 | 使用 |
| 10 | `follow-actions` | 当前节点可用动作 | 使用 |
| 11 | `follow-history` | 跟进流转历史 | 使用 |
| 12 | `follow-reject` | 驳回 | 使用 |
| 13 | `follow-withdraw` | 撤回 | 使用 |
| 14 | `batch-alias` | 批次别名 | 使用 |
| 15 | `handler-set` | 设置经办人 | 已实现，页面当前未调用 |
| 16 | `transfer-handler-set` | 一级转办 | 使用 |
| 17 | `sub-transfer-handler-set` | 次级转办 | 使用 |
| 18 | `follow-draft/get` | 读取草稿 | 使用 |
| 19 | `follow-draft/save` | 保存草稿 | 使用 |
| 20 | `export-excel` | 批次 Excel 导出 | 使用；本次未触发成功导出 |
| 21 | `follow-polish` | 三要素润色 | 使用 |
| 22 | `attachment/download-url` | 附件可见性校验并签发下载地址 | 使用 |

旧兼容入口 `follow-submit` 仍保留，当前独立前端不调用，不计入 22 个页面接口。

另有两个由 Synapse 本地实现的页面接口：

| 接口 | 用途 |
|---|---|
| `GET /api/v1/integrations/supervision/user/contacts/entries` | 从 Synapse 当前租户成员中搜索人员，返回本地 UUID |
| `POST /api/v1/integrations/supervision/file/upload` | 保存台账附件到 Synapse 文件服务，返回 `fileId` 和绝对签名下载地址 |

签名下载入口：

```text
GET /api/v1/integrations/supervision/file/download/{file_id}
```

签名包含 `file_id + tenant_id + expires`，默认有效期 900 秒；签名密钥未单独配置时
回退到 Synapse `SECRET_KEY`。

## 部署版本

服务器：`172.16.198.71`

| 组件 | 镜像/版本 | 状态 |
|---|---|---|
| Synapse API | `synapse/api:supervision-v2-20261210-r4` | healthy |
| Synapse Web | `synapse/web:supervision-li-zixi-20261210-r2` | running |
| 业务 API | `supervision-business:20261210-18` | healthy |
| 业务 worker | `supervision-business:20261210-18` | running |
| 模型网关 | 现有镜像，未重建 | healthy |

EAIC 旧客户端链路仍保留 AI+ Gateway 登录鉴权，但业务请求已切到新服务：

```text
EAIC -> AI+ Gateway 8080 -> aiplus-biz-service:supervision-v2
     -> http://172.16.198.71:18013/agent/teable/my/*
```

`.70` 的 AI+ Biz 容器为 `aiplus-biz-service`，端口 `8084`；Gateway 未重建。
Compose 回滚备份为
`/home/aiplus-backend/docker-compose.yml.before-20261210-supervision-v2`。

Compose 目录：

- Synapse：`/opt/docker/dockercompose/Synapse`
- 业务：`/opt/docker/docker-compose/supervision-business-v2`

部署前备份：

- `/opt/docker/dockercompose/Synapse/docker-compose.yml.before-20261210-r4`
- `/opt/docker/docker-compose/supervision-business-v2/docker-compose.yaml.before-20261210-03`

## 验证证据

### 定向测试

| 仓库 | 命令范围 | 结果 |
|---|---|---|
| Synapse API | `tests/platform/test_supervision_proxy.py` | 7 passed |
| supervision_business | 附件、身份、导出、草稿、看板、批次别名 | 14 passed |
| 两个仓库 | 本次修改文件 Ruff | 通过 |
| 两个仓库 | `git diff --check` | 通过 |

### 真实接口

使用真实 Synapse 登录态请求 `172.16.198.71:8010`：

2026-12-10 复验使用真实租户用户，经 Synapse 同源代理调用
`batches`、`tasks`、`stats`、`task-stats`、`follow-details`、`task-detail`、
`task-flow-details`、六类 `filter-options`、`follow-history`、
`follow-actions`、`follow-draft/get` 和 `follow-polish`，全部返回
`code="0"`；通讯录搜索返回 `total=331`。

| 检查项 | 结果 |
|---|---|
| `batches` | 30 个批次、30 条记录 |
| `stats` | 30 条我的跟进记录 |
| `tasks` | 29 个事项 |
| `task-stats` | `total_tasks=29` |
| `follow-details` | 可返回分页行 |
| `task-detail` | `NB20260156` 返回 2 条跟进 |
| `task-flow-details` | `NB20260180 / recWOn5aR9fy2tssCJ0` 返回 1 条协作记录 |
| `follow-history` | 可读取历史 |
| `follow-actions` | 当前用户返回 `submit`、`transfer`、`edit_draft` |
| `follow-draft/get` | `ok=true` |
| `contacts` | 关键词“李”返回 26 人，含本地 UUID、邮箱、部门 |
| 六类 `filter-options` | `5 / 1 / 0 / 1 / 5 / 7` |

附件链路分别验证了直连 API 和经 Web Nginx 两条路径：

- `8010 /file/upload` 返回 `http://172.16.198.71:8010/...` 绝对地址；
- `5173 /file/upload` 返回 `http://172.16.198.71:5173/...` 绝对地址；
- 两个路径下载后的 SHA-256 均与上传文件一致；
- 测试 `FileAsset`、物理文件和临时文件已清理。

### 浏览器

| 页面 | 结果 |
|---|---|
| 独立看板 `/supervision/index.html?embed=1#board` | 29 个事项 |
| 独立台账 `/supervision/index.html?embed=1&panelOnly=1` | 30 个批次 |
| Workspace 看板 `?view=board` | 29 个事项 |
| Workspace 台账 `?view=panel` | 30 个批次 |

最终复验时 Console 错误为 0；Network 中的业务请求全部是
`172.16.198.71:5173/api/v1/integrations/supervision/...`。

### 台账待办范围修复（2026-12-10）

李梓熙账号排查结果：

- 共 34 条跟进记录，其中 22 条为本人待办；
- 全部 22 条本人待办均返回 `submit`、`transfer`、`edit_draft`；
- 6 条仅有 `withdraw` 的记录均为纯督办人，当前节点分别等待经办人、转办人或
  次级转办人处理；
- 其余 6 条为督办人已审核、待督办人审核、已撤回或归集人只读节点，不返回写动作
  属于状态机预期行为。

页面问题根因不是动作接口，而是「事项合集」默认展示所选批次的全部协作者记录：
李梓熙打开的第一条 `NB20260159` 是「待次级转办人填报 · 詹少鹏」，她在该记录中
只是督办人，因此只出现「撤回事项」。页面没有明确区分「我的待办」和「全部事项」，
且默认排序未优先本人待办，造成“纯经办人也只有撤回”的误判。

修复内容：

1. 台账默认切到「我的待办」，可切换「全部事项」；
2. 全部事项视图仍将本人待办排在前面；
3. 汇总项「待处理」改为更准确的「未办结」；
4. 仅督办人可撤回时，底部明确提示当前节点等待其他协作者处理。

验证证据：

| 检查项 | 结果 |
|---|---|
| `npm run typecheck` | 通过 |
| `npm run build` | 通过 |
| 线上入口 | `http://172.16.198.71:5173/supervision/index.html` 200 |
| 线上 JS | `assets/index-BNH_kFns.js` |
| Bundle 包含「我的待办 / 全部事项 / 仅有督办人权限 / 未办结」 | 是 |
| `synapse-web-1` | `synapse/web:supervision-li-zixi-20261210-r2`，running |

回滚保留：

- `/opt/docker/dockercompose/Synapse/web-panelonly-supervision-backup-*`
- `/opt/docker/dockercompose/Synapse/docker-compose.yml.before-li-zixi-*`
- 旧 Web 镜像标签 `synapse/web:supervision-ui-fix-20261210-before-li-zixi`

## 已知边界

1. 看板指标卡中正常、风险、逾期、推进中、已落实、已滞后当前为 0，原因是 Teable
   主表的「事项状态」「进度评价」字段当前真实为空。`total_tasks=29` 和其他接口均正常，
   不要在前端伪造派生状态；应在业务数据源补齐字段。
2. 本次没有调用会归档真实批次的成功导出。`export-excel` 已实现并有代码测试，
   正式验收时应选择一个明确允许归档的测试批次执行。
3. `.70` 上旧 AI+、Sherry 和 Nacos 配置仍存在，但没有进入页面主链路。后续确认无回滚
   需求后再单独下线，不能先删除仍被其他系统使用的中间件。
4. 当前环境按运维要求关闭了身份服务 IP 白名单。生产启用白名单时，需要把业务容器
   经 Docker 网络访问身份服务时的实际来源地址加入
   `integration.identity.allowed_ips`，再打开
   `integration.identity.ip_allowlist_enabled`。
5. `stats`、`follow-details`、`handler-set` 已实现但当前前端未调用，不能因为页面没有
   请求就删除接口。

## 回滚

Synapse：

```bash
cd /opt/docker/dockercompose/Synapse
cp docker-compose.yml.before-20261210-r4 docker-compose.yml
docker compose up -d --no-deps api web
```

业务服务：

```bash
cd /opt/docker/docker-compose/supervision-business-v2
cp docker-compose.yaml.before-20261210-03 docker-compose.yaml
docker compose up -d --no-deps supervision-business notification-worker
```

回滚不会修改 Teable 中的业务数据；但已经由导出触发的批次归档不会自动撤销。

## 交接要点

- 新业务事实源仍是 Teable，`supervision_business` 不复制一份员工表或督办主表。
- 新外部系统优先新增 `SocialClient` 和 `ExternalObjectBinding`，用稳定工号做跨系统对齐键，
  不要把 Keycloak `sub`、AI+ ID 或野火 ID 当成本地用户主键。
- 浏览器永远不直连业务服务、Teable、旧 AI+ 或 Nacos。
- 新增页面接口时，必须同时更新 Synapse 路径白名单、业务路由、前端客户端和本文接口矩阵。
