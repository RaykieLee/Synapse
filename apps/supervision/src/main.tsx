import React from 'react';
import {createRoot} from 'react-dom/client';
import {IntlProvider} from 'react-intl';
import {Provider} from 'react-redux';

import 'font-awesome/css/font-awesome.css';
import 'bootstrap/dist/css/bootstrap.css';

import App from './App';
import {store} from './store';
import zhCN from './i18n/zh-CN.json';

import './sass/base/_css_variables.scss';
import './sass/layout/_sidebar-right.scss';
import './styles/shell.scss';
import './styles/mattermost-shims.scss';

/**
 * 独立应用没有后端：拦截附件上传 XHR（原实现 POST 到 AI+ 网关 /file/upload）。
 * 这里直接返回与网关一致的 `{code:'0', data:{fileId...}}` 信封，保持上传流程 UI 可走通。
 */
function installUploadXhrMock() {
    const OriginalXHR = window.XMLHttpRequest;

    class MockXHR extends OriginalXHR {
        send(body?: Document | XMLHttpRequestBodyInit | null) {
            if (body instanceof FormData && body.has('file')) {
                const file = body.get('file');
                const fileObj = file instanceof File ? file : null;
                const envelope = {
                    code: '0',
                    message: 'success',
                    data: {
                        fileId: `mock_file_${Date.now()}`,
                        originalName: fileObj?.name || 'attachment',
                        mimeType: fileObj?.type || 'application/octet-stream',
                        sizeBytes: fileObj?.size || 0,
                    },
                };
                const text = JSON.stringify(envelope);

                setTimeout(() => {
                    Object.defineProperty(this, 'readyState', {value: 4, configurable: true});
                    Object.defineProperty(this, 'status', {value: 200, configurable: true});
                    Object.defineProperty(this, 'responseText', {value: text, configurable: true});
                    this.upload?.dispatchEvent(new ProgressEvent('progress', {lengthComputable: true, loaded: fileObj?.size || 0, total: fileObj?.size || 0}));
                    this.dispatchEvent(new Event('load'));
                    this.dispatchEvent(new Event('loadend'));
                }, 300);
                return;
            }
            return super.send(body);
        }
    }

    window.XMLHttpRequest = MockXHR as unknown as typeof XMLHttpRequest;
}

installUploadXhrMock();

function render() {
    const root = createRoot(document.getElementById('root')!);
    root.render(
        <React.StrictMode>
            <Provider store={store}>
                <IntlProvider
                    locale='zh-CN'
                    messages={zhCN as Record<string, string>}
                    textComponent='span'
                    wrapRichTextChunksInFragment={false}
                    onError={(error) => {
                        if (error.code === 'MISSING_TRANSLATION') {
                            return;
                        }
                        console.error(error);
                    }}
                >
                    <App/>
                </IntlProvider>
            </Provider>
        </React.StrictMode>,
    );
}

render();
