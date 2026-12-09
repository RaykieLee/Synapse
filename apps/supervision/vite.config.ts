import path from 'node:path';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
    plugins: [react()],
    define: {
        // styled-components（react-bootstrap 的依赖）在浏览器里读取 process.env.NODE_ENV
        'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'development'),
    },
    resolve: {
        alias: {
            // Mattermost 组件替身：业务源码零改动，import 路径保持原样
            '@mattermost/compass-icons/components': path.resolve(__dirname, 'src/shims/mattermost_compass_icons'),
            '@mattermost/shared/components/button': path.resolve(__dirname, 'src/shims/mattermost_shared_button'),
            '@mattermost/shared/components/tooltip': path.resolve(__dirname, 'src/shims/mattermost_shared_tooltip'),
            '@mattermost/components': path.resolve(__dirname, 'src/shims/mattermost_components_modal'),
            // Sass `@use 'utils/mixins'` 走 Vite 的 sass 解析器（与 JS 同一套 alias），
            // 需指向 src/sass 下的 partial；必须排在通配 `utils` 之前
            'utils/mixins': path.resolve(__dirname, 'src/sass/utils/_mixins.scss'),
            'utils/functions': path.resolve(__dirname, 'src/sass/utils/_functions.scss'),
            'utils/variables': path.resolve(__dirname, 'src/sass/utils/_variables.scss'),
            'components/longxiaodu_ledger_rhs': path.resolve(__dirname, 'src/features/ledger_rhs'),
            'components/static_page': path.resolve(__dirname, 'src/features/tasks_board'),
            // 精确 shim 必须排在通配前缀（utils / components / client / actions）之前
            'utils/utils': path.resolve(__dirname, 'src/shims/utils_utils'),
            'utils/constants': path.resolve(__dirname, 'src/shims/utils_constants'),
            'utils/aiplus': path.resolve(__dirname, 'src/shims/utils_aiplus'),
            'types/store/lhs': path.resolve(__dirname, 'src/shims/types_store_lhs'),
            'mattermost-redux/selectors/entities/users': path.resolve(__dirname, 'src/shims/mattermost_redux_users'),
            'mattermost-redux/selectors/entities/common': path.resolve(__dirname, 'src/shims/mattermost_redux_common'),
            'actions/views/modals': path.resolve(__dirname, 'src/shims/actions_views_modals'),
            'actions/views/lhs': path.resolve(__dirname, 'src/shims/actions_views_lhs'),
            'actions/views/rhs': path.resolve(__dirname, 'src/shims/actions_views_rhs'),
            'actions/aiplus_auth': path.resolve(__dirname, 'src/shims/actions_aiplus_auth'),
            'client/aiplus_client': path.resolve(__dirname, 'src/shims/aiplus_client'),
            features: path.resolve(__dirname, 'src/features'),
            client: path.resolve(__dirname, 'src/client'),
            components: path.resolve(__dirname, 'src/components'),
            utils: path.resolve(__dirname, 'src/utils'),
            sass: path.resolve(__dirname, 'src/sass'),
            images: path.resolve(__dirname, 'src/images'),
            store: path.resolve(__dirname, 'src/store'),
            shims: path.resolve(__dirname, 'src/shims'),
        },
    },
    css: {
        preprocessorOptions: {
            scss: {
                silenceDeprecations: ['mixed-decls'],
            },
        },
    },
    build: {
        // 产物直接落到主应用的静态目录，随 apps/web 一起发布。
        outDir: '../web/public/supervision',
        emptyOutDir: true,
    },
    server: {
        port: 5180,
        strictPort: true,
        proxy: {
            '/api': {
                target: 'http://172.16.198.71:8010',
                changeOrigin: true,
            },
        },
    },
});
