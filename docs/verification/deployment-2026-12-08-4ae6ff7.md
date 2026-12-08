# 督办子应用迁入与顶栏精简部署验证

日期：2026-12-08（Asia/Shanghai）。本次由主线程完成，未委托子智能体。

## 版本与目标

- 分支：`loongxiaodu`，提交 `4ae6ff7`。
- 目标主机：`172.16.198.71`；Compose 目录：`/opt/docker/dockercompose/Synapse`。
- Web 镜像：`synapse/web:loongxiaodu-4ae6ff7`。
- API 未变更，仍为 `synapse/api:workspace-org-d57f4c2d`。

## 本次包含的代码变化

督办前端从 `D:/Projects/QS/AI+/product/longxiaodu-supervision-standalone`（非 git 目录）迁入单仓 `apps/supervision`，共 125 个源码文件。三个指向兄弟目录的 `file:` 依赖（`@mattermost/components`、`@mattermost/shared`、`@mattermost/compass-icons`）由本地 shim 取代，覆盖业务实际用到的 `Button`、`WithTooltip`、`GenericModal` 与 5 个图标；业务源码的 import 路径未改。构建产物从 2.91MB 降到 2.02MB，直接输出到 `apps/web/public/supervision`。

子应用新增 `?embed=1` 模式，在 Synapse iframe 中不再渲染自己的顶栏；独立访问仍保留「督办看板 / 督办面板」切换。宿主 `SupervisionPage` 去掉重复的标题条，「新窗口打开」改为右下角悬浮按钮。

## 发布过程

本地 `tsc --noEmit` 与 `npm run build` 均通过，随后构建 Web 镜像，校验容器内 `/usr/share/nginx/html/supervision/` 含 `index.html`、`LICENSE.txt`、`README.md` 与全部 assets，且入口 JS 含 `embed` 逻辑。

镜像离线导出为 22.6MB tar，SHA256 `59600f069e40a9abb661c98fb437e63f332bf612b65b7af6f7bf36f70f80319c`，传输后远端校验一致再导入。发布前备份 `/data/synapse/backups/workspace-org-d57f4c2d/web-oidc-4ae6ff7/docker-compose.yml`，原镜像保留 `synapse/web:before-web-oidc-4ae6ff7` 回退标签。

Compose 只替换 Web 镜像一行，`docker compose up -d --no-deps web` 重建单服务。未触碰 API、Worker、数据库、Redis 及同机其他项目。

## 验证结果

- `synapse-web-1` 以新镜像启动，状态 healthy，重启次数 0。
- `http://172.16.198.71:5173/supervision/index.html` 返回 200，引用新产物 `index-C8MzfINs.js` 与 `index-CyJ4Bdtj.css`。
- 浏览器实测 `?embed=1#board`：页面从「事项看板」标题与指标卡片开始，子应用顶栏不再出现；筛选区、10 行看板数据、分页渲染正常。
- 浏览器实测不带 `embed` 的独立入口：顶栏与「督办看板 / 督办面板」切换保留。
- SPA 入口 `/` 返回 200，`/api/v1/utils/health-status` 返回 200，API 保持 healthy。

## 已知待办

- 督办页面数据仍为子应用内置的内存样例，尚未连接 `sherry-dev` 的 23 个业务接口。
- `directory-worker` 与 `schedule-worker` 仍处于暂停状态，OIDC 组织定时同步未恢复。
