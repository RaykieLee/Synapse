# 身份目录与独立网关部署操作

目标：`172.16.198.71`，目录 `/opt/docker/dockercompose/Synapse`。现有 PostgreSQL `sherry-dev-postgres` 和 Redis `agentscope-split-demo-redis-1` 复用，不新建中间件。

## 运行单元

| Compose 服务 | 作用 | 命令 |
| --- | --- | --- |
| api | 管理 API 与 OIDC | 单 FastAPI worker |
| directory-worker | 目录同步 | `python -m app.platform.directory_cli worker` |
| schedule-worker | 逐租户调度 | `python -m app.modules.schedule_worker` |
| outbox-worker | 原有事件处理 | `python -m app.modules.outbox_worker` |
| model-gateway | 独立模型网关 | `uvicorn app.modules.gateway.standalone_app:app --host 0.0.0.0 --port 8000 --workers 1` |
| web | 管理前端 | nginx |

Web `:5173`，API `:8010`，模型数据面 `:8011/v1`。后台工作进程和 API 统一使用受限 `synapse_runtime`；仅 prestart 使用迁移管理员。

## 迁移和接入

1. 备份数据库和原 Compose；保留旧镜像 tag。
2. 本地生成 edition manifest/OpenAPI 并构建镜像，tar 传输到 `/data/synapse/releases`，SHA256 校验后 load。镜像采用 slim Python，避免挤满根分区。
3. prestart 执行 migration、runtime grants 和幂等初始化。不要给运行时账号 superuser/BYPASSRLS。
4. 通过 `python -m app.platform.identity_cli bootstrap-legacy --tenant-id 00000000-0000-4000-8000-000000000001` 导入现有环境变量中的连接；此命令幂等、不打印密钥。
5. 页面手动完整预览/apply、再执行一轮验证无重复后开启 900 秒定时。

本次备份 `/data/synapse/backups/20261207-identity/` 包含 `synapse.dump` 和原 `docker-compose.yml`，目录/文件权限 700/600。旧镜像 tag 为 `synapse/api:before-oidc-20261207`、`synapse/web:before-oidc-20261207`。

## 回退

先停目录和调度 worker，恢复备份 Compose 的镜像/环境配置并重建本栈服务。新增 schema 默认保留，旧版本可忽略；不要直接 downgrade 已导入数据。需完整数据库回退时停全部 Synapse 写入，使用备份 dump 恢复，并明确这会丢失备份后的业务修改。

## 运维注意

- 不运行全机 `docker system prune`，不停止其他栈。根分区空间紧张，后续应规划 Docker data-root，而不是假定 tar 放在 `/data` 就解决镜像空间。
- 现有中间件使用当前已核实的 Docker 网络地址，跨栈容器重建后须重新核对。不要无证据归因于 Tailscale。
- 网关目前是 Mock 供应商演示配置；要真实模型调用，管理员需配置真实上游 Key/endpoint。
- 真正 OA 交互登录需要用户本人在 Keycloak 页面完成，不在聊天或源码记录用户密码。
