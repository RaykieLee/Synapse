# 离线与受限主机部署方案及约束

状态：离线/资源受限主机通用部署参考。具体服务启用、身份目录同步操作及验证见 [identity-deployment-runbook.md](./identity-deployment-runbook.md)。

## 1. 常见主机资源现状与约束检查清单

| 检查项 | 典型受限场景 | 处理策略 |
| --- | --- | --- |
| 根分区 | `/` 剩余空间有限 | 镜像、构建缓存与持久化数据卷全部迁移到独立数据盘（例如 `/data`），配置目录只保留 `docker-compose.yml` 与 `.env` |
| 出网能力 | 主机无法直连公网/镜像仓库 | 在可出网构建机执行 `docker build` → `docker save` → `scp` → 离线主机 `docker load`（或使用内网镜像加速代理基础镜像） |
| 内存预算 | 与其他 Compose 服务混部 | 为各容器显式配置 `mem_limit`，API 与独立网关使用 `--workers 1` 控制常驻内存 |
| 端口占用 | 宿主机已有反向代理或业务容器 | 部署前排查宿主机已监听端口，按需调整暴露端口 |

## 2. 四个核心工程约束

### 2.1 保护根分区：镜像与数据卷落盘到 `/data`

若 Docker 默认 `/var/lib/docker` 位于根分区，直接执行大容量 `docker load` 容易写满根盘。建议目录布局：

```text
/data/synapse/                       # 大容量数据盘
  ├── images/                        # 导入后的镜像 tar（load 后可清理）
  ├── postgres/                      # PostgreSQL 数据（如自建实例）
  ├── redis/                         # Redis 数据（如自建实例）
  ├── uploads/                       # 上传文件持久化
  └── backups/                       # 发布前数据库与配置备份
/opt/docker/dockercompose/Synapse/   # 仅放编排配置与启停脚本
  ├── docker-compose.yml
  ├── .env
  └── deploy.sh
```

### 2.2 离线镜像构建与传输

`apps/web/Dockerfile` 与 `apps/api/Dockerfile` 在构建阶段需要安装 npm/PyPI 依赖，受限离线主机应由构建机预先打包镜像后再传输导入：

```bash
# 1. 构建机生成发行清单与镜像
node scripts/build-edition.mjs --edition items --images

# 2. 导出并校验
docker save synapse/api:items synapse/web:items | gzip > synapse-images.tar.gz
sha256sum synapse-images.tar.gz > synapse-images.tar.gz.sha256

# 3. 传输并在目标主机导入
scp synapse-images.tar.gz* <USER>@<DEPLOY_HOST>:/data/synapse/images/
ssh <USER>@<DEPLOY_HOST> 'sha256sum -c /data/synapse/images/synapse-images.tar.gz.sha256 && gunzip -c /data/synapse/images/synapse-images.tar.gz | docker load'
```

### 2.3 容器内存限额与 Worker 数量

与既有服务混部时应显式设置内存上限，并将 `apps/api` 单进程 worker 控制为 `1`：

```yaml
api:
  mem_limit: 900m
directory-worker:
  mem_limit: 320m
outbox-worker:
  mem_limit: 400m
schedule-worker:
  mem_limit: 400m
model-gateway:
  mem_limit: 512m
```

### 2.4 网络与跨栈中间件复用排查要点

1. **网络命名前缀**：Compose 会为桥接网络添加项目前缀（例如 `<project>_synapse-net`）。若复用宿主机已有 PostgreSQL / Redis 容器，需确认连接到实际的运行网络名称。
2. **容器 DNS 核查**：部分宿主机（如启用 Tailscale MagicDNS 或自定义 `/etc/resolv.conf`）可能导致跨栈 `--alias` 解析异常，跨栈直连时应以经核实的容器内网地址或独立 Docker 网络为准，并在容器重建后复核环境变量 `POSTGRES_SERVER` 与 `REDIS_URL`。
3. **双角色权限分离**：`prestart.sh` 需要数据库管理员账号（如 `synapse_admin`）执行 migration 与 `provision_db_roles` 初始化授权；运行时容器（`api`、`outbox-worker`、`schedule-worker`、`directory-worker`、`model-gateway`）必须使用受限低权限角色 `synapse_runtime`（`NOSUPERUSER NOBYPASSRLS`）。

## 3. OIDC / Keycloak 接入配置参考

确保后端服务端与用户浏览器均能访问目标 Keycloak Realm 的 Discovery / Issuer 地址（如 `http://<KEYCLOAK_HOST>:8080/realms/<REALM>`）：

```text
Keycloak Clients → Create client
  Client type:          OpenID Connect
  Client ID:            synapse
  Client authentication: ON
  Authentication flow:  Standard flow
  Valid redirect URIs:  http://<DEPLOY_HOST>:8010/api/v1/login/oidc/<CONNECTION_CODE>/callback
                        (或兼容回调 http://<DEPLOY_HOST>:8010/api/v1/login/enterprise-oidc/callback)
  Web origins:          http://<DEPLOY_HOST>:5173
```

目录同步所使用的独立服务账号（Client Credentials）建议遵循最小权限原则：

```text
Realm → Clients → <SYNC_CLIENT_ID> → Service account roles
  仅授予只读目录所需角色：realm-management / view-users, query-groups, view-realm
```
