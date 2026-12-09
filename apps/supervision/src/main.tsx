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
