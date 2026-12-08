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

- `client/aiplus_client` → `src/shims/aiplus_client.ts`：按 path 路由到 `src/mock/server.ts` 的内存 mock，
  返回与 AI+ 网关一致的 `{code, message, data}` 信封；`export-excel` 返回 xlsx 占位 blob。
- `actions/aiplus_auth`、`actions/views/*`、`utils/constants`、`utils/utils`、`mattermost-redux/*` 等均为无后端的静态替身。
- `components/resizable_sidebar/resizable_rhs` → `src/shims/resizable_rhs.tsx`：保留原版
  `--overrideRhsWidth` 推挤聊天区、`coverChat` 一键盖满、左缘拖拽分隔条逻辑，去掉 redux 依赖。
- `src/App.tsx` 还原 Mattermost 的 `.main-wrapper` 三列 grid + `.sidebar--right--width-holder` 占位
  + `#sidebar-right` 绝对定位布局，使台账面板的宽度/对半分/展开逻辑成立。
- `src/main.tsx` 提供 `IntlProvider(zh-CN)`、Redux Provider、font-awesome/bootstrap CSS，
  并拦截附件上传 XHR 返回 mock 信封。

## Mock 数据

`src/mock/data.ts` 提供 2 个批次共 8 条台账记录（覆盖全部状态）、10 行看板数据、跟进记录、流转记录、
人员列表等；`src/mock/server.ts` 路由 `/biz/agent/teable/my/*`、`/user/contacts/entries` 等接口。
