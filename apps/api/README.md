# Synapse API

Synapse 的 FastAPI 后端，提供全局账号、租户、Workspace 和已装配业务模块的 API。本分支通过 `/api/v1/ai/native/` 认证代理接入原生 AgentScope 服务；运行方式与当前限制见 [AgentScope 服务说明](../../docs/architecture/agentscope-native-service.md)。

## Development

```bash
uv sync --locked
uv run fastapi dev app/main.py
```

The API is mounted under `/api/v1`.

Useful local URLs:

- API docs: http://localhost:8000/docs
- OpenAPI schema: http://localhost:8000/api/v1/openapi.json
- Health check: http://localhost:8000/api/v1/utils/health-check

默认产品名称、MFA 验证器名称和 Redis 前缀分别为 `Synapse`、`Synapse` 和 `synapse`；显式配置仍优先。环境变量示例以仓库根目录 `.env.example` 为准，数据库使用 PostgreSQL。

网关新建 API Key 使用 `synapse_` 前缀，已有 Key 继续按完整值的哈希鉴权。脱敏输出使用 `__SYNAPSE_…__`。`/metrics` 提供 `synapse_http_*` 指标。
