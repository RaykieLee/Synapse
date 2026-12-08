## AI+ 身份对齐部署验证（2026-12-08）

### 结论

329/329 个 OA 已绑定用户全部取得 19 位 AI+ `userId` 并写入 `aiplus` 连接的
`ExternalObjectBinding`，零未匹配、零重复。

### 部署信息

| 项 | 值 |
|---|---|
| 服务器 | 172.16.198.71 |
| 部署路径 | `/opt/docker/dockercompose/Synapse` |
| API 镜像 | `synapse/api:aiplus-sync-215f58f-name2` |
| 分支 / 提交 | `loongxiaodu` / `13e488e` |
| 健康状态 | `healthy` |
| 回滚镜像 | `synapse/api:before-aiplus-9cb3330` |

### 同步结果

| 指标 | 值 |
|---|---|
| OA 绑定总数 | 329 |
| AI+ 已关联（`linked`） | **329** |
| 未匹配（`not_found`） | 0 |
| 失败（`failed`） | 0 |
| 重复 `internal_id` | 0 |
| 重复 `external_id` | 0 |
| 19 位纯数字 ID | ✅ |
| 全部有 `internal_id` | ✅ |
| 全部 `source_managed=False` | ✅ |

### 数据链路

```
Synapse User.id  ←──  aiplus binding (external_id = 19位 userId, user_no = 工号)
        ↑                ↑
        └── enterprise-oa binding (external_id = Keycloak sub, user_no = 工号)
```

Sherry / 督办调用时：`当前用户 → 工号(user_no) → aiplus binding → 19 位 userId`，
不需要再走邮箱兜底。

### 匹配策略与踩坑

1. **`users/query` 是前缀模糊匹配**。`username=chengkai` 会带出 `zhangchengkai`，
   因此必须再按 `username` 精确筛一次（`_match_username`）。
2. **`users/query` 无条件查询会被拒（90001）**，至少要带一个过滤条件。
3. **姓名兜底必须归一化**。OA 的 `display_name` 常带 `" -"` 尾部标记（如
   `邓颖 -`），AI+ 侧是 `邓颖`；直接比对会永远 miss。`_clean_display_name`
   负责剥掉这类标记。
4. **`unresolved:{user_id}` 占位行**：未命中的用户会写一条 `unlinked` 占位，
   后续匹配成功后必须删掉，否则同一用户两行（`_drop_unresolved_binding`）。
5. **跳过逻辑只跳 `status == "linked"`**，否则 `unlinked` 的用户永远不被重试。

### 复现方式

同步逻辑在 `apps/api/app/platform/application/aiplus_identity_sync.py`，
HTTP 入口：`POST /social/aiplus/sync-identities`、
`GET /social/aiplus/identities`。
管理端脚本执行方式见 ADR
`docs/adr/2026-12-08-cross-system-identity-binding.md`。

### 待办

- 野火 `imUserId` 尚未落库。`users/detail` 不返回该字段，
  `get-by-mattermost-user-id` 对 `ap_` / `n_` 前缀均返回 `10008`，
  需 AI+ 侧在接口中补充 `imUserId` 或开放直接读取 `u_user.im_user_id`。
