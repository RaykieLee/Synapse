/**
 * `components/resizable_sidebar/resizable_rhs` 的独立应用替身。
 *
 * 原组件依赖 Mattermost 的 `selectors/rhs`（rhsSize / isRhsExpanded）与
 * `stores/hooks`（useGlobalState）。独立应用没有这些 store，这里保留：
 * - 监听 `AIPLUS_SET_RESIZABLE_WIDTH_EVENT` → 写入 `--overrideRhsWidth`（推挤聊天区）
 * - `coverChat` 一键盖满 / 恢复
 * - 左缘拖拽分隔条（与原版 ResizableDivider 行为一致：吸附、上下限、双击复位）
 */
import classNames from 'classnames';
import type {HTMLAttributes, MouseEventHandler, RefObject} from 'react';
import React, {useCallback, useEffect, useRef, useState} from 'react';

import {CssVarKeyForResizable, RHS_MIN_MAX_WIDTH, SidebarSize} from 'components/resizable_sidebar/constants';
import {
    AIPLUS_SET_RESIZABLE_WIDTH_EVENT,
    getAvailableCenterRhsWidth,
    getPushChatMaxWidth,
    RHS_RESIZE_HANDLE_NAME,
} from 'components/resizable_sidebar/utils';
import type {AiplusSetResizableWidthDetail} from 'components/resizable_sidebar/utils';

type Props = HTMLAttributes<'div'> & {
    children: React.ReactNode;
    rightWidthHolderRef: RefObject<HTMLDivElement>;
};

export default function ResizableRhs({children, id, className, rightWidthHolderRef}: Props) {
    const containerRef = useRef<HTMLDivElement>(null);
    const resizeLineRef = useRef<HTMLDivElement>(null);

    const sizeLimits = RHS_MIN_MAX_WIDTH[SidebarSize.LARGE];
    const defaultWidth = sizeLimits.default;
    const minWidth = sizeLimits.min;

    const [isCoverExpanded, setIsCoverExpanded] = useState(false);
    const coverExpandedRef = useRef(false);
    const holderPinWidthRef = useRef<number | null>(null);

    const [isActive, setIsActive] = useState(false);
    const startWidth = useRef(0);
    const lastWidth = useRef<number | null>(null);
    const previousClientX = useRef(0);
    const cssVarProp = `--${CssVarKeyForResizable.RHS}`;

    const pinWidthHolder = useCallback((pinWidth: number) => {
        rightWidthHolderRef.current?.style.setProperty(cssVarProp, `${pinWidth}px`);
    }, [cssVarProp, rightWidthHolderRef]);

    const enterCoverExpanded = useCallback(() => {
        const holder = rightWidthHolderRef.current;
        const pinWidth = holder ? Math.round(holder.getBoundingClientRect().width) : defaultWidth;
        holderPinWidthRef.current = pinWidth;
        coverExpandedRef.current = true;
        setIsCoverExpanded(true);
        pinWidthHolder(pinWidth);
        containerRef.current?.style.setProperty(cssVarProp, `${pinWidth}px`);
    }, [containerRef, cssVarProp, defaultWidth, pinWidthHolder, rightWidthHolderRef]);

    const exitCoverExpanded = useCallback(() => {
        coverExpandedRef.current = false;
        holderPinWidthRef.current = null;
        setIsCoverExpanded(false);
        rightWidthHolderRef.current?.style.removeProperty(cssVarProp);
    }, [cssVarProp, rightWidthHolderRef]);

    // 与 setResizableSidebarWidth 的 coverChat 同步（一键盖满 / 恢复）
    useEffect(() => {
        const handleSetWidth = (event: Event) => {
            const detail = (event as CustomEvent<AiplusSetResizableWidthDetail>).detail;
            if (!detail || detail.name !== RHS_RESIZE_HANDLE_NAME) {
                return;
            }
            if (typeof detail.width === 'number') {
                if (detail.coverChat === true) {
                    enterCoverExpanded();
                    return;
                }
                if (detail.coverChat === false) {
                    exitCoverExpanded();
                }
                const nextWidth = Math.min(resolveMaxWidth(), Math.max(minWidth, detail.width));
                containerRef.current?.style.setProperty(cssVarProp, `${nextWidth}px`);
                rightWidthHolderRef.current?.style.setProperty(cssVarProp, `${nextWidth}px`);
                return;
            }
            if (detail.coverChat === true) {
                enterCoverExpanded();
                return;
            }
            if (detail.coverChat === false) {
                exitCoverExpanded();
            }
        };

        window.addEventListener(AIPLUS_SET_RESIZABLE_WIDTH_EVENT, handleSetWidth);
        return () => {
            window.removeEventListener(AIPLUS_SET_RESIZABLE_WIDTH_EVENT, handleSetWidth);
        };
    }, [enterCoverExpanded, exitCoverExpanded]);

    const resolveMaxWidth = useCallback(() => {
        if (!containerRef.current) {
            return sizeLimits.max;
        }
        if (coverExpandedRef.current) {
            return Math.max(minWidth, getAvailableCenterRhsWidth(containerRef.current));
        }
        return Math.max(minWidth, getPushChatMaxWidth(containerRef.current));
    }, [minWidth, sizeLimits.max]);

    const clampWidth = (width: number) => Math.min(resolveMaxWidth(), Math.max(minWidth, width));

    const handleResize = (width: number) => {
        if (!rightWidthHolderRef.current) {
            return;
        }
        const applyWidth = (value: number) => {
            containerRef.current?.style.setProperty(cssVarProp, `${value}px`);
            rightWidthHolderRef.current?.style.setProperty(cssVarProp, `${value}px`);
        };
        if (coverExpandedRef.current) {
            const pushMax = containerRef.current ? getPushChatMaxWidth(containerRef.current) : minWidth;
            if (width <= pushMax) {
                exitCoverExpanded();
                applyWidth(width);
            } else {
                const pinWidth = holderPinWidthRef.current;
                if (pinWidth != null) {
                    pinWidthHolder(pinWidth);
                    containerRef.current?.style.setProperty(cssVarProp, `${pinWidth}px`);
                }
            }
            return;
        }
        applyWidth(width);
    };

    const handleResizeEnd = (width: number) => {
        if (!rightWidthHolderRef.current) {
            return;
        }
        if (coverExpandedRef.current) {
            const pushMax = containerRef.current ? getPushChatMaxWidth(containerRef.current) : minWidth;
            if (width <= pushMax) {
                exitCoverExpanded();
                return;
            }
            const pinWidth = holderPinWidthRef.current;
            if (pinWidth != null) {
                pinWidthHolder(pinWidth);
            }
            return;
        }
        rightWidthHolderRef.current.style.removeProperty(cssVarProp);
        containerRef.current?.style.removeProperty(cssVarProp);
    };

    const reset = () => {
        startWidth.current = 0;
        previousClientX.current = 0;
        lastWidth.current = null;
    };

    const onMouseDown: MouseEventHandler<HTMLDivElement> = (event) => {
        if (!containerRef.current) {
            return;
        }
        previousClientX.current = event.clientX;
        const currentWidth = containerRef.current.getBoundingClientRect().width;
        startWidth.current = currentWidth;
        lastWidth.current = currentWidth;
        setIsActive(true);
        handleResize(startWidth.current);
        document.body.classList.add('layout-changing');
    };

    useEffect(() => {
        if (!isActive) {
            reset();
            return undefined;
        }

        const onMouseMove = (event: MouseEvent) => {
            if (!isActive || !resizeLineRef.current) {
                return;
            }
            event.preventDefault();

            let previousWidth = lastWidth.current;
            if (previousWidth === null || previousWidth === 0) {
                const currentWidth = containerRef.current?.getBoundingClientRect().width ?? 0;
                if (currentWidth > 0) {
                    previousWidth = currentWidth;
                    lastWidth.current = currentWidth;
                    previousClientX.current = event.clientX;
                    return;
                }
                return;
            }

            // RHS 位于右侧：向左拖动（clientX 变小）宽度增加
            const widthDiff = previousClientX.current - event.clientX;
            previousClientX.current = event.clientX;

            const clamped = clampWidth(previousWidth + widthDiff);
            lastWidth.current = clamped;
            handleResize(clamped);
        };

        const onMouseUp = () => {
            const finalWidth = containerRef.current?.getBoundingClientRect().width;
            if (isActive && finalWidth) {
                handleResizeEnd(finalWidth);
            }
            document.body.classList.remove('layout-changing');
            reset();
            setIsActive(false);
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
        return () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        };
    }, [isActive]);

    const mergedClassName = classNames(
        className,
        isCoverExpanded ? 'sidebar--right--cover-expanded' : null,
    );

    return (
        <div
            id={id}
            className={mergedClassName}
            ref={containerRef}
            role='region'
            aria-labelledby='rhsPanelTitle'
        >
            {children}
            <div
                className={classNames('StandaloneApp__rhsDivider', isActive && 'StandaloneApp__rhsDivider--active')}
                ref={resizeLineRef}
                onMouseDown={onMouseDown}
            />
        </div>
    );
}
