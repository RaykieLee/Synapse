# 响应式优化版本部署验证

日期：2026-12-08（Asia/Shanghai）。本次由主线程完成，未委托子智能体。

## 版本与目标

- 分支：`feat/fast-vben-on-synapse-ui`，提交 `87c7ee597ae8e775c60699bc6e846f17b238a0f0`（已推送）。
- 目标主机：`172.16.198.71`；Compose 目录：`/opt/docker/dockercompose/Synapse`。
- 发布标签：`latest-20261208-87c7ee5`。
- API 镜像：`sha256:bcdfdc5b096a349166d2b77a3d4f44b6edb7ff91aaaea05e1940895c129ecb80`。
- Web 镜像：`sha256:eb9d4ba53243ea587e02af0c027428405aff5821032ea6806391d9cdc8da4e77`。
- 构建 manifest：`sha256:23efb656087886270cf905b23742fad6df505763073cd4d8022a1aba22f60c4f`。

## 本次包含的代码变化

`87c7ee5` 完成逐页响应式加固：平板断点提升至 1024 改用抽屉导航，页头/面包屑/操作区窄屏防裁切，弹窗限高可滚动，网关路由组成员标签防溢出，找回密码链接修正为 `/auth/reset-password`，SMTP 拒收时邮件状态记为失败，告警邮件日志改在平台租户作用域内提交。同时提交了三尺寸截图、路由审计与 13 条 E2E 录像脚本，以及 `responsive-review-2026-12-08.md` 审查记录。

## 发布过程

本地以 `SOURCE_REVISION=87c7ee5…` 重新生成 manifest 与 OpenAPI，构建两个镜像并校验 `org.opencontainers.image.revision` 标签。镜像打包为 `latest-20261208-87c7ee5.tar`（255 MiB），SFTP 上传至 `/data/synapse/releases/`，SHA256 校验通过后导入。

发布前备份位于 `/data/synapse/backups/latest-20261208-87c7ee5/`，包含 `synapse.dump`（8.8M）、原 `docker-compose.yml`、已校验的 `docker-compose.next.yml` 与 `release.json`，目录权限 700、文件权限 600。原镜像保留 `synapse/api:before-latest-20261208-87c7ee5` 与 `synapse/web:before-latest-20261208-87c7ee5` 回退标签。

Compose 仅替换镜像与 `SOURCE_REVISION`，逐服务比较确认其余配置一致。复用原 PostgreSQL、Redis、账号、密钥、挂载与资源限制。先暂停三个 Worker，运行 prestart 完成迁移与幂等初始化（退出码 0），再更新六个运行服务。未新建中间件实例，独立模型网关继续复用原容器 `synapse-model-gateway-1`（`:8011`）。

## 服务器检查

- `api`、`web`、`model-gateway` 健康；`directory-worker`、`schedule-worker`、`outbox-worker` 运行。六个容器镜像与 revision 标签一致，重启次数均为 0，无 OOM。
- API 直连与 Web 代理的 `/api/v1/platform/modules/manifest` 均与本地发布清单完全一致。
- Web 登录入口返回 200，入口 JS 资源 SHA256 与本地生产构建一致。
- `/api/v1/utils/health-status`：数据库与 Redis 均可用，无降级。
- 管理员登录后，人员、部门、岗位、外部账号、网关概览/供应商/路由组接口均返回 200。

## 目录与网关

- OIDC 登录入口返回 302，目标为原 `oa-1` Keycloak（`172.16.198.132:8080`），`state`、`nonce`、PKCE S256 参数齐全。
- 预览任务 `edc36cc1-…`：`preview_ready`，1070 个对象，0 冲突。
- 应用任务 `8527cf2a-…`：`succeeded`，977 applied、93 skipped、0 failed。
- OA 导入人员 565；继续跳过 88 个无邮箱 OA 人员与 5 个非 OA 人员。JIT、目录同步、每 900 秒定时同步保持启用。
- 独立网关 `:8011` 健康检查正常，无凭据 `/v1/models` 返回 401；临时 Key 调用 `/v1/models` 与 `/v1/chat/completions` 均 200，测试后已删除 Key。

## 部署后浏览器冒烟

以管理员会话对部署后的 Web 做三尺寸（390×844、768×1024、1440×900）只读冒烟，覆盖登录页、工作台、网关路由组与供应商、登录/操作日志、外部账号、身份同步、重置密码共 10 个页面或状态，每种尺寸 10 张，共 30 张截图，页面错误与 HTTP 异常均为 0。证据位于 `synapse-responsive/deployed/`。

## 验证边界

- 未使用真实 OA 用户执行交互登录，不能据 302 跳转声明完整真实 SSO 验收。
- 网关仍为三组 Mock 供应商，200 冒烟仅证明链路可用，不代表真实模型推理。
- 未改动 Keycloak 上游用户、mapper、权限和 EAIC 同步配置。
