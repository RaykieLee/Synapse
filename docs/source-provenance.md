# 源码来源

本地源码快照是迁移起点；迁移时应继续记录针对上游的改动。

| 项目 | 来源 | 上游快照 / 当前集成依据 |
| --- | --- | --- |
| shadcn-admin | https://github.com/satnaing/shadcn-admin | e16c87f213a5ba5e45964e9b67c792105ec74d26 |
| Synapt backend | https://github.com/RaykieLee/synapt-backend | c634b387da9d27c4777fd66a3c8c5bbe8a028f0a |
| AgentScope 历史迁移快照 | https://github.com/agentscope-ai/agentscope | 原始迁移快照 `72f3f6fa0b2fc38b8517f408ab616f0f2bd229e6`；旧集成记录见 `apps/api/agentscope-revision.txt` |
| AgentScope 原生服务 | https://github.com/agentscope-ai/agentscope | `apps/agent-service/requirements.txt` 固定 `agentscope[service,storage-sql,storage-redis,workspace-k8s]==2.0.12`；当前接入方式见 `architecture/agentscope-native-service.md` |
| AgentScope Web UI Demo | 本地快照 `D:/AI+/Aegix Work/web_ui/frontend`（`agentscope-web-ui@1.0.0`，基于 `@agentscope-ai/agentscope@0.0.9`，Apache License 2.0，Copyright 2026 Alibaba） | 复用并适配聊天消息气泡、Markdown/代码块复制、思考过程、分组工具渲染器、输入框与空状态组件到 `apps/web/src/modules/agentscope/chat/` 与 `apps/web/src/components/ui/{kbd,empty}.tsx`；许可证见 `THIRD_PARTY_NOTICES.md` |
| Fast-Vben-Admin | https://github.com/LoD-Dawn/Fast-Vben-Admin | 后端模块化底座、Edition 与参考模块；本仓库未记录固定上游提交，许可证见 `THIRD_PARTY_NOTICES.md` |
| Magpie 模型网关 | RaykieLee/magpie-python-gateway、yetone/magpie | `apps/api/app/modules/gateway/`、`apps/web/src/modules/gateway/`；来源依据为现有模块与算法注释，未记录固定上游提交 |

前端模板许可证随 apps/web/LICENSE 保留。AgentScope 引入时需保留其许可证和固定的版本/提交引用。Synapt 来源目录存在本地开发适配，迁移按功能提取并记录，不复制现有运行数据库或凭据。

产品默认名称、网关新 Key/脱敏 token 和新浏览器偏好使用 Synapse 命名。旧协议兼容、上游算法来源、版权和历史发布记录继续保留原名称。AgentScope 和本分支已有的企业身份集成不因品牌整理重命名其连接码、字段或资源路径；本分支没有龙小督督办模块。本清单补充代码中已有的来源记录，不代替对未固定快照的许可证范围核验。
