# 最新分支部署验证

日期：2026-12-08（Asia/Shanghai）。本次由主线程完成，未委托子智能体。

## 版本与目标

- 分支：`feat/fast-vben-on-synapse-ui`。
- 从 `612aae3` 快进拉取到 `f4c5fbcc3b4595c99289753e2fe8832790f56ece`，构建前再次核对本地与远端分支一致。
- 目标主机：`172.16.198.71`；Compose 目录：`/opt/docker/dockercompose/Synapse`。
- 发布标签：`latest-20261208-f4c5fbc`。
- API 镜像配置 ID：`sha256:6f802211bea0266131bf02a44bc1a6eec49e892ba2fa0566f5d1bfc0da2a1c8f`。
- Web 镜像配置 ID：`sha256:343961e94af1edb0e59568ad26b0d517660d7a14b9ef77ffbc35f38ca08f7951`。
- 构建 manifest digest：`sha256:e7e09a4c79e9d643eb29a3d9d2cf8393df000f1669058ab3ffbbe620fccafc62`。

## 本次包含的代码变化

`f4c5fbc` 修复并恢复了审计日志页面（登录日志 `/logs/login`、操作日志 `/logs/operation` 及兜底路由），修正 OAuth2 客户端与 `items` 模块的 API 契约，并完善配置、文件、通知、邮件、短信、菜单等模块的交互细节。

## 发布过程

本地重新生成版本清单和 OpenAPI，显式设置本次 `SOURCE_REVISION`（本地 `.env` 中原有的旧值会在构建时覆盖 Git 提交号，已替换为本次提交的完整 SHA），完成生产前端与两个 Docker 镜像构建。镜像离线传输到 `/data/synapse/releases/latest-20261208-f4c5fbc.tar`，SHA256 校验成功后导入。

发布前备份保存在 `/data/synapse/backups/latest-20261208-f4c5fbc/`，包括 `synapse.dump`、原 `docker-compose.yml`、版本信息和已校验的 `docker-compose.next.yml`；备份目录权限 700，文件权限 600。原镜像保留 `synapse/api:before-latest-20261208-f4c5fbc` 与 `synapse/web:before-latest-20261208-f4c5fbc` 回退标签。

对原 Compose 只替换镜像与 `SOURCE_REVISION`，逐服务比较确认其余配置一致。复用原 PostgreSQL、Redis、账号、密钥、挂载目录与资源限制。先暂停三个 Worker，执行 prestart，确认迁移和幂等初始化退出码为 0，再更新六个运行服务。未改动同机其他项目，未新建任何中间件实例。

## 服务器检查

- `api`、`web`、`model-gateway` 健康；`directory-worker`、`schedule-worker`、`outbox-worker` 运行。六个容器镜像版本、revision 标签一致，检查时重启次数均为 0，无 OOM。
- API 直连和 Web 代理的 `/api/v1/platform/modules/manifest` 都与本地发布清单完全一致，`source_revision` 为 `f4c5fbc…`。
- Web 登录入口返回 200，其 JavaScript 入口文件 SHA256 与本地生产构建相同。
- `/api/v1/utils/health-status`：数据库和 Redis 均可用，无降级。
- 管理员登录后，人员、部门、岗位、外部账号、网关概览、供应商和路由组接口均返回 200。
- OIDC 登录入口返回 302，目标为原 `oa-1` Keycloak；state、nonce、PKCE S256 参数存在。
- `synapse_runtime` 仍为 `NOSUPERUSER NOBYPASSRLS`。

## 本次新增页面的浏览器验证

使用 Playwright 以管理员会话直接访问部署后的 Web 容器：

- `/logs/login` 渲染登录日志列表，含时间、邮箱、IP、状态、原因列和「查看详情」操作，接口无 4xx/5xx。
- `/logs/operation` 渲染操作日志列表，含方法、路径、状态码、耗时列，接口无 4xx/5xx。
- 两个页面均正确显示新版本侧边栏「审计日志 → 登录日志 / 操作日志」导航。

## 目录与网关实际验证

- 预览任务：`0ccf9ddc-5cff-41f9-9986-22fa264e8835`，`preview_ready`，1070 个对象，0 冲突。
- 应用任务：`e14f018b-6f19-4fd4-a27b-bd31b2b4b634`，`succeeded`；977 applied、93 skipped、0 failed。
- OA 已导入人员仍为 565；继续跳过 88 个无邮箱 OA 人员和 5 个非 OA 人员。
- JIT、目录同步、每 900 秒定时同步保持启用，`last_sync_status=succeeded`。
- 独立网关运行在 `:8011`，`/health` 正常，无凭据 `/v1/models` 返回 401。
- 临时测试 Key 调用 `/v1/models` 和 `/v1/chat/completions` 均返回 200，测试后已删除 Key。

## 验证边界

本次未使用真实 OA 用户执行交互登录，不能据 302 跳转声明完整真实 SSO 验收。网关仍为原三组 Mock 供应商，200 冒烟结果仅证明网关链路可用，不代表真实模型推理。未改动 Keycloak 上游用户、mapper、权限和 EAIC 同步配置。
