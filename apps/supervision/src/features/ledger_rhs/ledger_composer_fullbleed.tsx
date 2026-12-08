// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useEffect} from 'react';

import {
    AIPLUS_SET_RESIZABLE_WIDTH_EVENT,
    getAvailableCenterRhsWidth,
} from 'components/resizable_sidebar/utils';

export const LEDGER_COMPOSER_FULLBLEED_CLASS = 'ledger-composer-fullbleed';
export const LEDGER_COMPOSER_FULLBLEED_READY_CLASS = 'ledger-composer-fullbleed--ready';

const CSS_VAR_LEFT = '--ax-ledger-composer-left';
const CSS_VAR_WIDTH = '--ax-ledger-composer-width';
const CSS_VAR_BOTTOM = '--ax-ledger-composer-bottom';
const CSS_VAR_HEIGHT = '--ax-ledger-composer-height';

/** 布局未稳定时最多重试次数（约 2s @ 60fps） */
const MAX_LAYOUT_RETRY = 120;

function clearComposerFullbleedVars() {
    const root = document.documentElement;
    root.style.removeProperty(CSS_VAR_LEFT);
    root.style.removeProperty(CSS_VAR_WIDTH);
    root.style.removeProperty(CSS_VAR_BOTTOM);
    root.style.removeProperty(CSS_VAR_HEIGHT);
}

/**
 * 校验测量结果是否可信，避免刷新竞态下 left≈0 / width≈100vw。
 * 聊天区应位于左侧栏右侧；通栏宽度应小于视口（去掉左侧栏后的中心区）。
 */
function isComposerGeometryReady(
    channelView: HTMLElement,
    spanWidth: number,
    channelLeft: number,
): boolean {
    const channelRect = channelView.getBoundingClientRect();
    if (channelRect.width < 1 || channelRect.height < 1 || spanWidth < 1) {
        return false;
    }

    const lhs = document.getElementById('SidebarContainer');
    if (lhs) {
        const lhsRect = lhs.getBoundingClientRect();
        if (lhsRect.width > 0) {
            // 聊天区左缘应不早于左侧栏右缘（允许 2px 亚像素误差）
            if (channelLeft < lhsRect.right - 2) {
                return false;
            }
        }
    }

    // 通栏不应接近整窗宽度（否则会盖住左侧栏）
    if (spanWidth >= window.innerWidth - 8) {
        return false;
    }

    return true;
}

/**
 * 将聊天输入框同步为「聊天区左缘 → RHS 右缘」通栏。
 * @returns 是否写入了可信几何；未就绪时不改 CSS 变量，避免闪成整窗通栏。
 */
export function syncLedgerComposerFullbleed(): boolean {
    const channelView = document.getElementById('channel_view');
    const rhs = document.getElementById('sidebar-right');
    const postCreate = document.getElementById('post-create');
    const root = document.documentElement;

    if (!channelView || !rhs || !postCreate) {
        return false;
    }

    // 关闭动效中保持上次几何，避免宽度被收成 0
    if (rhs.classList.contains('sidebar--right--closing')) {
        return Boolean(root.style.getPropertyValue(CSS_VAR_WIDTH));
    }

    const channelRect = channelView.getBoundingClientRect();
    const channelLeft = Math.round(channelRect.left);
    const spanWidth = getAvailableCenterRhsWidth(rhs);

    if (!isComposerGeometryReady(channelView, spanWidth, channelLeft)) {
        return false;
    }

    const composerHeight = Math.ceil(postCreate.getBoundingClientRect().height);
    const bottom = Math.max(0, Math.round(window.innerHeight - channelRect.bottom));

    root.style.setProperty(CSS_VAR_LEFT, `${channelLeft}px`);
    root.style.setProperty(CSS_VAR_WIDTH, `${Math.max(0, spanWidth)}px`);
    root.style.setProperty(CSS_VAR_BOTTOM, `${bottom}px`);
    root.style.setProperty(CSS_VAR_HEIGHT, `${Math.max(composerHeight, 1)}px`);

    document.body.classList.add(LEDGER_COMPOSER_FULLBLEED_READY_CLASS);
    return true;
}

/**
 * 龙小督台账打开期间：聊天输入框通栏展示，不随 RHS 推挤变窄，也不被台账遮挡。
 *
 * 偶现整窗通栏根因：刷新时过早加 fullbleed 类，而 CSS 回退为 left:0 / width:100%；
 * 若此时 #post-create 未挂载或 grid 未排完，同步直接 return，输入框就会盖住左侧栏。
 * 修复：仅在几何可信后加 --ready；挂载后持续重试直至测准。
 */
function LedgerComposerFullbleed() {
    useEffect(() => {
        document.body.classList.add(LEDGER_COMPOSER_FULLBLEED_CLASS);

        let frame = 0;
        let retryCount = 0;
        let resizeObserver: ResizeObserver | null = null;
        let observedPostCreate: Element | null = null;
        let observedRhs: Element | null = null;
        let observedChannelView: Element | null = null;

        const ensureObservers = () => {
            if (typeof ResizeObserver === 'undefined') {
                return;
            }
            if (!resizeObserver) {
                resizeObserver = new ResizeObserver(() => {
                    scheduleSync();
                });
            }

            const postCreate = document.getElementById('post-create');
            const rhs = document.getElementById('sidebar-right');
            const channelView = document.getElementById('channel_view');

            if (postCreate && postCreate !== observedPostCreate) {
                if (observedPostCreate) {
                    resizeObserver.unobserve(observedPostCreate);
                }
                resizeObserver.observe(postCreate);
                observedPostCreate = postCreate;
            }
            if (rhs && rhs !== observedRhs) {
                if (observedRhs) {
                    resizeObserver.unobserve(observedRhs);
                }
                resizeObserver.observe(rhs);
                observedRhs = rhs;
            }
            if (channelView && channelView !== observedChannelView) {
                if (observedChannelView) {
                    resizeObserver.unobserve(observedChannelView);
                }
                resizeObserver.observe(channelView);
                observedChannelView = channelView;
            }
        };

        const scheduleSync = () => {
            window.cancelAnimationFrame(frame);
            frame = window.requestAnimationFrame(() => {
                ensureObservers();
                const ok = syncLedgerComposerFullbleed();
                if (!ok && retryCount < MAX_LAYOUT_RETRY) {
                    retryCount += 1;
                    scheduleSync();
                }
            });
        };

        ensureObservers();
        scheduleSync();

        window.addEventListener('resize', scheduleSync);
        window.addEventListener(AIPLUS_SET_RESIZABLE_WIDTH_EVENT, scheduleSync);

        return () => {
            window.cancelAnimationFrame(frame);
            resizeObserver?.disconnect();
            window.removeEventListener('resize', scheduleSync);
            window.removeEventListener(AIPLUS_SET_RESIZABLE_WIDTH_EVENT, scheduleSync);
            document.body.classList.remove(LEDGER_COMPOSER_FULLBLEED_CLASS);
            document.body.classList.remove(LEDGER_COMPOSER_FULLBLEED_READY_CLASS);
            clearComposerFullbleedVars();
        };
    }, []);

    return null;
}

export default LedgerComposerFullbleed;
