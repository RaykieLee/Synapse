import React, {useEffect, useRef, useState} from 'react';

import LongxiaoduLedgerRhs from 'features/ledger_rhs/longxiaodu_ledger_rhs';
import TasksPage from 'features/tasks_board/tasks_page';
import ModalRoot from 'components/modal_root/ModalRoot';
import ResizableRhs from 'shims/resizable_rhs';

type PageKey = 'board' | 'panel';

const PAGES: Array<{key: PageKey; label: string; hint: string}> = [
    {key: 'board', label: '督办看板', hint: '事项看板'},
    {key: 'panel', label: '督办面板', hint: '督办事项台账'},
];

/**
 * 嵌入模式（?embed=1）：宿主（如 Synapse iframe）已经提供了页面标题和看板/面板切换入口，
 * 子应用不再渲染自己的顶栏，把纵向空间全部让给业务组件。
 */
function isEmbedded(): boolean {
    return new URLSearchParams(window.location.search).get('embed') === '1';
}

/**
 * 台账独占模式（?panelOnly=1）：宿主（如会话侧拉栏）只需要台账本身。
 * 不渲染看板/面板切换、main-wrapper 三列 grid、聊天区占位和输入框占位。
 */
function isPanelOnly(): boolean {
    const params = new URLSearchParams(window.location.search);
    const embeddedPanel = isEmbedded() && window.location.hash.replace('#', '') === 'panel';
    return params.get('panelOnly') === '1' || params.get('panelOnly') === 'true' || embeddedPanel;
}

/**
 * 独立应用外壳：提供「督办看板 / 督办面板」切换。
 * 两大业务组件本身零改动；壳层只负责提供它们原本所在的 Mattermost 容器 id 与 class。
 */
export default function App() {
    const [page, setPage] = useState<PageKey>(() => {
        const hash = window.location.hash.replace('#', '');
        return hash === 'panel' ? 'panel' : 'board';
    });
    const rhsWidthHolderRef = useRef<HTMLDivElement>(null);
    const embedded = isEmbedded();
    const panelOnly = isPanelOnly();

    useEffect(() => {
        window.location.hash = page;
    }, [page]);

    return (
        <div className='StandaloneApp app__body'>
            {!embedded && !panelOnly && (
                <header className='StandaloneApp__topbar'>
                    <div className='StandaloneApp__brand'>
                        <span className='StandaloneApp__logo'>督</span>
                        <span className='StandaloneApp__title'>{'龙小督 · 督办'}</span>
                        <span className='StandaloneApp__subtitle'>{'独立 React 应用'}</span>
                    </div>
                    <nav
                        className='StandaloneApp__nav'
                        aria-label='业务模块'
                    >
                        {PAGES.map((item) => (
                            <button
                                key={item.key}
                                type='button'
                                className={page === item.key ? 'StandaloneApp__tab StandaloneApp__tab--active' : 'StandaloneApp__tab'}
                                aria-pressed={page === item.key}
                                onClick={() => setPage(item.key)}
                            >
                                {item.label}
                            </button>
                        ))}
                    </nav>
                </header>
            )}

            <main className='StandaloneApp__main'>
                {panelOnly ? (
                    <div
                        id='sidebar-right'
                        className='sidebar--right move--left is-open sidebar--right--panel-only'
                    >
                        <LongxiaoduLedgerRhs/>
                    </div>
                ) : page === 'board' ? (
                    <div
                        id='channel_view'
                        className='channel-view StandaloneApp__boardHost'
                    >
                        <TasksPage/>
                    </div>
                ) : (
                    <div className='main-wrapper StandaloneApp__panelHost'>
                        <div
                            id='channel_view'
                            className='channel-view StandaloneApp__panelChat'
                        >
                            <div className='StandaloneApp__panelChatPlaceholder'>
                                {'聊天区（独立应用中为空）'}
                            </div>
                            <div
                                className='StandaloneApp__panelComposer'
                            >
                                {'在此输入消息…'}
                            </div>
                        </div>
                        <div
                            ref={rhsWidthHolderRef}
                            className='sidebar--right sidebar--right--width-holder sidebar--right--push-chat'
                        />
                        <ResizableRhs
                            id='sidebar-right'
                            className='sidebar--right move--left is-open sidebar--right--push-chat'
                            rightWidthHolderRef={rhsWidthHolderRef}
                        >
                            <LongxiaoduLedgerRhs/>
                        </ResizableRhs>
                    </div>
                )}
            </main>

            <ModalRoot/>
        </div>
    );
}
