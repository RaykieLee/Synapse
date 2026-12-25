# GitHub Actions 自动部署

推送 `main` 或手动触发 `workflow_dispatch` 后，`.github/workflows/deploy.yml` 会依次执行：

1. `api-tests`：在 `apps/api` 中执行 `uv sync --frozen --extra dev` 与 `uv run --frozen pytest -q`。
2. `web-build`：在 `apps/web` 中执行 `pnpm install --frozen-lockfile`、`pnpm lint`、`pnpm build`。
3. `deploy`（依赖 `api-tests` 与 `web-build` 均通过）：使用 Docker Buildx 构建 `apps/api/Dockerfile` 与 `apps/web/Dockerfile`（传入 `VITE_API_BASE_URL=/api/v1`）的 `linux/amd64` 镜像，推送至腾讯云 TCR：
   - API 镜像：`ccr.ccs.tencentyun.com/raykie/synapse-api:<commit-sha>` 与 `:latest`
   - Web 镜像：`ccr.ccs.tencentyun.com/raykie/synapse-web:<commit-sha>` 与 `:latest`
4. 远端更新：通过 SSH 连接目标主机并调用 `/opt/docker/dockercompose/synapse/deploy.sh '<API_IMAGE>' '<WEB_IMAGE>'`（通过标准输入传入 `REGISTRY_PASSWORD`，并传递 `REGISTRY_HOST` 与 `REGISTRY_USERNAME`）。

目标主机不现场编译源码，只拉取并启动已完成 CI 校验的镜像。

## GitHub Secrets

流水线依赖以下仓库 Secrets：

- `TCR_USERNAME`、`TCR_PASSWORD`：腾讯云 TCR（`ccr.ccs.tencentyun.com`）推送与拉取凭据。
- `DEPLOY_HOST`、`DEPLOY_PORT`（默认 `22`）、`DEPLOY_USER`：目标主机 SSH 连接信息。
- `DEPLOY_KNOWN_HOSTS`、`DEPLOY_SSH_KEY`：目标主机指纹校验与部署私钥。

## 服务器配置

目标主机部署目录为 `/opt/docker/dockercompose/synapse/`。基于仓库根目录 `.env.example` 在宿主机准备 `.env`（严禁提交至 Git），至少配置以下参数并替换示例占位符 `change-me`：

- `SECRET_KEY`：强随机值（建议至少 32 字节）；
- `POSTGRES_PASSWORD`：PostgreSQL 管理员密码；
- `APP_RUNTIME_DB_PASSWORD`：受限运行角色 `app_runtime` 密码；
- `FIRST_SUPERUSER_PASSWORD`：初始超级管理员密码；
- 端口、`BACKEND_CORS_ORIGINS` 及其他按需启用的 Redis/SMTP/存储/OIDC/AgentScope 配置。

## 触发与查看

推送到 `main` 自动触发，也可在 GitHub Actions 页面手动运行 `workflow_dispatch`：

```bash
git push origin main
gh run list --workflow deploy.yml --repo RaykieLee/Synapse
gh run watch --repo RaykieLee/Synapse
```

流水线完成后，在目标主机检查服务状态：

```bash
cd /opt/docker/dockercompose/synapse
docker compose ps
```

## 回滚

回滚时在目标主机 `/opt/docker/dockercompose/synapse/` 下切回上一可用版本的镜像标签，例如重新执行部署脚本指定历史 `<prev-sha>` 镜像标签：

```bash
/opt/docker/dockercompose/synapse/deploy.sh \
  "ccr.ccs.tencentyun.com/raykie/synapse-api:<prev-sha>" \
  "ccr.ccs.tencentyun.com/raykie/synapse-web:<prev-sha>"
```

也可在宿主机部署配置中将镜像标签切回上一可用版本后重启服务。发布数据通过 Docker named volumes 持久化，不要执行 `docker compose down -v`，以免删除数据库与持久化卷数据。

## 公网 HTTPS

Compose 本身不终止 TLS。生产环境建议由宿主机反向代理（Nginx/Caddy）或云负载均衡终止 HTTPS，再转发至 Web 容器服务端口，并同步在 `.env` 中配置正确的 `FRONTEND_HOST` 与 `BACKEND_CORS_ORIGINS`。
