// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {SidebarSize, SIDEBAR_SNAP_SIZE, SIDEBAR_SNAP_SPEED_LIMIT} from './constants';

export const isSizeLessThanSnapSize = (size: number) => {
    return Math.abs(size) <= SIDEBAR_SNAP_SIZE;
};

export const isSnapableSpeed = (speed: number) => {
    return Math.abs(speed) <= SIDEBAR_SNAP_SPEED_LIMIT;
};

export const shouldSnapWhenSizeGrown = (newWidth: number, prevWidth: number, defaultWidth: number) => {
    const diff = defaultWidth - newWidth;
    const isGrowing = newWidth > prevWidth;

    return diff >= 0 && diff <= SIDEBAR_SNAP_SIZE && isGrowing;
};

export const shouldSnapWhenSizeShrunk = (newWidth: number, prevWidth: number, defaultWidth: number) => {
    const diff = newWidth - defaultWidth;
    const isShrinking = newWidth < prevWidth;

    return diff >= 0 && diff <= SIDEBAR_SNAP_SIZE && isShrinking;
};

export const shouldRhsOverlapChannelView = (size: SidebarSize) => size === SidebarSize.MEDIUM;

/** 推挤布局下左侧聊天内容区允许缩到的最小宽度 */
export const CHANNEL_VIEW_MIN_WIDTH = 400;

/**
 * 中心区可用总宽：#channel_view 左缘到 RHS 右缘（聊天区 + 右侧栏）。
 * 拖拽过程中两侧此值保持稳定，适合计算对半分与最大可拖宽度。
 */
export function getAvailableCenterRhsWidth(rhsEl: HTMLElement): number {
    const channelView = document.getElementById('channel_view');
    const rhsRight = rhsEl.getBoundingClientRect().right;

    if (channelView) {
        const channelLeft = channelView.getBoundingClientRect().left;
        return Math.max(0, Math.floor(rhsRight - channelLeft));
    }

    const mainWrapper = document.querySelector('.main-wrapper');
    if (mainWrapper) {
        const mainRect = mainWrapper.getBoundingClientRect();
        return Math.max(0, Math.floor(mainRect.width));
    }

    return Math.floor(window.innerWidth);
}

/** @deprecated 使用 getAvailableCenterRhsWidth；保留别名以免外部旧引用断裂 */
export const getCoverChatMaxWidth = getAvailableCenterRhsWidth;

/**
 * 推挤布局下 RHS 可拖到的最大宽度：保证左侧聊天内容区 ≥ minChannelWidth。
 */
export function getPushChatMaxWidth(
    rhsEl: HTMLElement,
    minChannelWidth = CHANNEL_VIEW_MIN_WIDTH,
): number {
    const total = getAvailableCenterRhsWidth(rhsEl);
    return Math.max(0, total - minChannelWidth);
}

/**
 * 聊天内容区与龙小督台账默认对半分的宽度。
 * 以 #channel_view 左缘到 RHS 右缘为总宽（即中心区可用宽度）。
 */
export function getHalfChatSplitWidth(rhsEl: HTMLElement, minWidth = 304): number {
    const total = getAvailableCenterRhsWidth(rhsEl);
    if (total <= 0) {
        return minWidth;
    }
    const half = Math.max(minWidth, Math.floor(total / 2));
    const pushMax = getPushChatMaxWidth(rhsEl);
    if (pushMax > 0) {
        return Math.min(half, Math.max(minWidth, pushMax));
    }
    return half;
}

/** 与 ResizableRhs 中 ResizableDivider 的 name 保持一致 */
export const RHS_RESIZE_HANDLE_NAME = 'rhsResizeHandle';

export const AIPLUS_SET_RESIZABLE_WIDTH_EVENT = 'aiplus:resizable-set-width';

export type AiplusSetResizableWidthDetail = {
    name: string;
    width: number;

    /**
     * 一键全屏扩展：盖住聊天区。为 true 时允许宽度超过手动拖动上限；
     * 为 false 时退出覆盖并恢复推挤布局。
     */
    coverChat?: boolean;
};

export type SetResizableSidebarWidthOptions = {
    coverChat?: boolean;
};

/** 程序化设置可拖拽侧栏宽度（与手动拖动共用同一持久化状态） */
export function setResizableSidebarWidth(
    name: string,
    width: number,
    options?: SetResizableSidebarWidthOptions,
) {
    window.dispatchEvent(new CustomEvent<AiplusSetResizableWidthDetail>(AIPLUS_SET_RESIZABLE_WIDTH_EVENT, {
        detail: {
            name,
            width,
            coverChat: options?.coverChat,
        },
    }));
}

export const RHS_CLOSING_CLASS = 'sidebar--right--closing';

/** 与 --ax-duration-slow 对齐，关闭动效超时兜底略加余量 */
const RHS_CLOSE_ANIMATION_MS = 320;

let rhsCloseAnimating = false;

/**
 * 关闭右侧栏前先收窄宽度，避免龙小督台账等宽面板瞬间消失。
 * 动效结束后再执行 onComplete（通常为 closeRightHandSide）。
 */
export function animateRhsPanelClose(onComplete: () => void): void {
    if (rhsCloseAnimating) {
        return;
    }

    const rhs = document.getElementById('sidebar-right');
    const holder = document.querySelector('.sidebar--right--width-holder');

    if (!(rhs instanceof HTMLElement)) {
        onComplete();
        return;
    }

    rhsCloseAnimating = true;

    const rhsWidth = Math.round(rhs.getBoundingClientRect().width);
    const holderEl = holder instanceof HTMLElement ? holder : null;
    const holderWidth = holderEl ? Math.round(holderEl.getBoundingClientRect().width) : rhsWidth;

    rhs.classList.add(RHS_CLOSING_CLASS);
    holderEl?.classList.add(RHS_CLOSING_CLASS);

    rhs.style.setProperty('width', `${Math.max(rhsWidth, 1)}px`);
    rhs.style.setProperty('min-width', '0');
    rhs.style.setProperty('max-width', 'none');
    if (holderEl) {
        holderEl.style.setProperty('width', `${Math.max(holderWidth, 1)}px`);
        holderEl.style.setProperty('min-width', '0');
        holderEl.style.setProperty('max-width', 'none');
    }

    // 强制回流后再收到 0，触发 transition
    void rhs.offsetWidth;

    rhs.style.setProperty('width', '0px');
    if (holderEl) {
        holderEl.style.setProperty('width', '0px');
    }

    let finished = false;
    const finish = () => {
        if (finished) {
            return;
        }
        finished = true;
        rhsCloseAnimating = false;
        rhs.removeEventListener('transitionend', onTransitionEnd);
        window.clearTimeout(timeoutId);
        onComplete();
    };

    const onTransitionEnd = (event: TransitionEvent) => {
        if (event.target !== rhs) {
            return;
        }
        if (event.propertyName === 'width' || event.propertyName === 'opacity') {
            finish();
        }
    };

    rhs.addEventListener('transitionend', onTransitionEnd);
    const timeoutId = window.setTimeout(finish, RHS_CLOSE_ANIMATION_MS);
}
