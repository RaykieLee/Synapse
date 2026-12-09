# MDM 目录字段补齐与部署验证

日期：2026-12-09，Asia/Shanghai。执行方式：单智能体；用户明确要求自行实现、发布并启动同步进程，部门继续启用。

## 发布内容

- Keycloak 人员 phone → 本地 mobile；优先使用 attributes.name，过滤姓名中的单独占位连字符。
- 人员来源资料采用固定白名单，保存在 tenant/connection 所属 binding.source_profile，包含性别、公司、用工类型、排序和 OA 关联 ID；部门来源编码、类型和排序一并补齐。
- 新字段贯穿采集、持久快照、旧快照兼容、重试和托管资料更新。登录不会清空缺失的手机号/来源资料，也不会用 claim 占位姓名覆盖目录姓名。
- 保留无有效邮箱跳过、账号冲突、人工绑定/资料托管、来源成员停用、部门人工禁用和上游缺失对象历史保留规则。不采集密码和密码哈希，不自动创建野火映射。

## 部署

- 服务器：`172.16.198.71`；目录：`/opt/docker/dockercompose/Synapse`。
- 原 API 镜像：`synapse/api:aiplus-sync-215f58f-name2`。
- 新 API/目录/调度镜像：`synapse/api:directory-profile-20261209`。
- 发布采用原运行镜像加本次六个后端源码文件的增量构建；没有替换无关前端改动，未新建数据库、Redis 或 Agent 服务。
- Compose 仅修改 api、directory-worker、schedule-worker 镜像，并移除后两个服务的 paused profile。使用 `docker compose up -d --no-deps api directory-worker schedule-worker`。
- 原 Compose 备份：服务器同目录 `docker-compose.yml.before-directory-profile-20261209`。回退时先停止目录与调度 worker，恢复备份，再仅更新 api；无需执行数据库 downgrade。
- API healthy，目录和调度进程持续运行；当前来源 `MDM`，定时开关开启，周期 900 秒。

## 真实同步与对账

过期任务 `ea1f5c66-2496-4373-913a-c0f5705f036f` 自动通过租约接管，attempts=2，16:53:18 完成。恢复后的第二个定时任务 `fb212e63-ead8-4e3c-a8b3-7e943487ff8f` 于 16:54:02 完成，两轮均为 applied=720、failed=42、skipped=317，状态 partial。

另通过实时 Keycloak 完整采集与本地只读查询逐人比较，未仅依赖任务计数：上游 719 人，其中 MDM 582 人，当前组织 89 个；MDM 118 人无有效邮箱，按原规则跳过。

| 对账项目 | 一致数 |
| --- | ---: |
| 启用关联用户邮箱 | 329 / 329 |
| 手机号有值且与上游相同 | 329 / 329 |
| 姓名与上游相同，尾部占位符已清除 | 329 / 329 |
| 人员来源扩展资料 | 329 / 329 |
| 主部门 | 329 / 329 |
| 兼职部门集合 | 329 / 329 |
| 岗位集合 | 329 / 329 |
| 部门排序 | 89 / 89 |
| 部门启用状态 | 89 / 89 |
| 部门来源扩展资料 | 89 / 89 |
| 当前 MDM 已停用绑定的来源状态 | 135 / 135 |

启用关联人员来源字段覆盖：sex=329、sort_order=329、oa_user_id=329、oa_main_id=329、company_code=305、oa_roster_id=312、employ_type=9。上游缺失的属性没有编造。

42 条失败明细仍为 `KEYCLOAK_DEPARTMENT_UNKNOWN`：停用人员引用了当前上游组织树不存在的部门；这些人员另有 applied 记录。未隐藏告警、删除历史部门或将部门统一停用。

## 测试与局限

测试在与新镜像相同运行配置的临时容器内执行，测试文件独立挂载，使用 MockTransport/假 Session，不访问生产测试夹具或初始化生产数据库。范围包含 Keycloak 采集、快照、托管资料、手机号冲突、来源白名单、旧快照、岗位重试、OIDC 占位姓名回归以及现有 OIDC 协议测试。

结果：27 项测试通过，ruff 与 diff whitespace 检查通过；有一条现有 anyio 插件对未来 pytest 10 的弃用提示。发布后六个后端文件逐一 SHA-256 比对全部一致，API/目录/调度容器均 running、重启次数为 0，网页 HTTP 200。

未运行完整 PostgreSQL 管理员/RLS 数据库测试，也未执行人工浏览器 OIDC 登录；真实生产数据对账不等价于完整隔离回归。线上已有数据权限和 schema 未调整。
