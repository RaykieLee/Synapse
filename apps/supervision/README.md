# 龙小督 · 督办（独立 React 应用）

从 Mattermost（`product/ai_plus_fontend`）中抽出的 **龙小督 · 督办** 两大业务模块，
保持原有样式与交互不变，脱离 Mattermost 宿主独立运行：

| 模块 | 源码位置（Mattermost） | 本应用位置 |
|---|---|---|
| 督办看板（事项看板） | `webapp/channels/src/components/static_page/tasks_page.tsx` 等 | `src/features/tasks_board/` |
| 督办面板（督办事项台账 RHS） | `webapp/channels/src/components/longxiaodu_ledger_rhs/*` | `src/features/ledger_rhs/` |
| Teable 客户端 / 统计 store | `client/supervision_teable_client.ts`、`supervision_stats_store.ts` | `src/client/` |
| 共享组件（日期选择、Toast、无限滚动列表、可拖拽侧栏、Modal） | `components/{date_picker,info_toast,common/infinite_virtual_list,resizable_sidebar,modal_controller}` | `src/components/` |
| 样式 token 与布局 | `sass/base/_css_variables.scss`（`--ax-*`）、`sass/layout/_sidebar-right.scss`、`sass/utils/*` | `src/sass/` |
| 图片资源 | `images/aiplus/**` | `src/images/aiplus/` |
| 国际化 | `i18n/zh-CN.json` | `src/i18n/` |

## 运行

```bash
npm install        # 首次（@mattermost/* 通过 file: 指向本机 Mattermost node_modules）
npm run dev        # http://localhost:5180/
npm run build      # 生产构建 → dist/
npm run typecheck  # tsc --noEmit
```

页面切换：顶栏「督办看板 / 督办面板」，或直接访问 `/#board`、`/#panel`。

## 适配说明（业务代码零改动）

业务 TSX/SCSS 按原样复制，Mattermost 宿主依赖通过 `src/shims/` 替身与 `vite.config.ts` 别名接入：

- `client/aiplus_client` → `src/shims/aiplus_client.ts`：携带 Synapse 访问令牌请求同源代理
  `/api/v1/integrations/supervision/*`，由后端解析 AI+ 身份并转发到 `.70` 的真实业务服务。
- `actions/aiplus_auth`、`actions/views/*`、`utils/constants`、`utils/utils`、`mattermost-redux/*` 等替身读取 Synapse 会话，
  不再返回固定的演示身份。
- `components/resizable_sidebar/resizable_rhs` → `src/shims/resizable_rhs.tsx`：保留原版
  `--overrideRhsWidth` 推挤聊天区、`coverChat` 一键盖满、左缘拖拽分隔条逻辑，去掉 redux 依赖。
- `src/App.tsx` 还原 Mattermost 的 `.main-wrapper` 三列 grid + `.sidebar--right--width-holder` 占位
  + `#sidebar-right` 绝对定位布局，使台账面板的宽度/对半分/展开逻辑成立。
- `src/main.tsx` 提供 `IntlProvider(zh-CN)`、Redux Provider、font-awesome/bootstrap CSS；
  附件上传直接走同源代理，不再拦截 XHR。

## 数据来源

看板和台账统一调用 Synapse 同源接口
`/api/v1/integrations/supervision/*`：

- 业务查询和写操作转发到 `supervision-business-v2:8020`；
- 人员搜索使用 Synapse 当前租户成员目录；
- 附件上传、签名下载和草稿文件校验由 Synapse 本地完成；
- 浏览器不再访问 `172.16.198.70`、Sherry、AI+ Gateway 或 Teable。

Synapse 会删除前端提交的 `user_id`、`user_email`、`tenant_id`，并注入当前登录用户的
本地 UUID。业务服务通过统一身份服务把本地 UUID 解析为姓名、邮箱、手机号和部门，
再映射到 Teable 协作人；页面链路不再依赖 19 位 AI+ 用户 ID。

完整接口矩阵、部署版本和验收证据见
[督办看板与台账迁移交接](../../docs/verification/supervision-business-v2-20261210.md)。
