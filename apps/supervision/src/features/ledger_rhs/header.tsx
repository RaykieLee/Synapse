// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {useIntl} from 'react-intl';

import {WithTooltip} from '@mattermost/shared/components/tooltip';

import {RHS_MIN_MAX_WIDTH, SidebarSize} from 'components/resizable_sidebar/constants';
import {
    getAvailableCenterRhsWidth,
    getHalfChatSplitWidth,
    RHS_RESIZE_HANDLE_NAME,
    setResizableSidebarWidth,
} from 'components/resizable_sidebar/utils';

import panelArrowLeftIcon from 'images/aiplus/channel_header/rhs-close.svg';
import panelArrowRightIcon from 'images/aiplus/channel_header/collapse.svg';
import ledgerRefreshIcon from 'images/aiplus/channel_header/ledger-refresh.svg';

type Props = {
    onRefresh?: () => void;
    refreshing?: boolean;
    refreshDisabled?: boolean;
    hostControlled?: boolean;
};

export function isHostControlledPanel(): boolean {
    const params = new URLSearchParams(window.location.search);
    return params.get('panelOnly') === '1' || params.get('panelOnly') === 'true';
}

function LongxiaoduLedgerHeader({
    onRefresh,
    refreshing = false,
    refreshDisabled = false,
    hostControlled = isHostControlledPanel(),
}: Props) {
    const {formatMessage} = useIntl();
    const [isCoverExpanded, setIsCoverExpanded] = useState(false);
    const restoreWidthRef = useRef(RHS_MIN_MAX_WIDTH[SidebarSize.LARGE].default);

    const syncExpandedState = useCallback(() => {
        if (hostControlled) {
            return;
        }
        const rhs = document.getElementById('sidebar-right');
        if (!rhs) {
            setIsCoverExpanded(false);
            return;
        }
        // 以 ResizableRhs 的 cover 类为准，避免宽度尚未落地时把箭头状态冲掉
        setIsCoverExpanded(rhs.classList.contains('sidebar--right--cover-expanded'));
    }, [hostControlled]);

    useEffect(() => {
        if (hostControlled) {
            return undefined;
        }
        const rhs = document.getElementById('sidebar-right');
        if (rhs) {
            restoreWidthRef.current = getHalfChatSplitWidth(rhs, RHS_MIN_MAX_WIDTH[SidebarSize.LARGE].min);
        }
        syncExpandedState();
        window.addEventListener('resize', syncExpandedState);
        return () => window.removeEventListener('resize', syncExpandedState);
    }, [hostControlled, syncExpandedState]);

    useEffect(() => {
        if (hostControlled) {
            return undefined;
        }
        const rhs = document.getElementById('sidebar-right');
        if (!rhs || typeof MutationObserver === 'undefined') {
            return undefined;
        }
        const observer = new MutationObserver(syncExpandedState);
        observer.observe(rhs, {attributes: true, attributeFilter: ['class', 'style']});
        return () => observer.disconnect();
    }, [hostControlled, syncExpandedState]);

    useEffect(() => {
        if (!hostControlled) {
            return undefined;
        }
        const bridge = (window as typeof window & {
            __WILDFIRE_SUPERVISION__?: {
                onExpandedChanged: (callback: (expanded: boolean) => void) => () => void;
            };
        }).__WILDFIRE_SUPERVISION__;
        if (!bridge) {
            const handleHostMessage = (event: MessageEvent) => {
                if (event.source !== window.parent
                    || event.data?.source !== 'wildfire-supervision-host'
                    || event.data?.type !== 'expanded-changed') {
                    return;
                }
                setIsCoverExpanded(event.data.expanded === true);
            };
            window.addEventListener('message', handleHostMessage);
            return () => window.removeEventListener('message', handleHostMessage);
        }
        return bridge.onExpandedChanged(setIsCoverExpanded);
    }, [hostControlled]);

    const handleToggleCoverExpand = useCallback(() => {
        const rhs = document.getElementById('sidebar-right');
        if (hostControlled) {
            const nextExpanded = !isCoverExpanded;
            setIsCoverExpanded(nextExpanded);
            const bridge = (window as typeof window & {
                __WILDFIRE_SUPERVISION__?: {setExpanded: (expanded: boolean) => void};
            }).__WILDFIRE_SUPERVISION__;
            if (bridge) {
                bridge.setExpanded(nextExpanded);
            } else if (window.parent !== window) {
                window.parent.postMessage({
                    source: 'synapse-supervision',
                    type: 'set-expanded',
                    expanded: nextExpanded,
                }, '*');
            }
            return;
        }

        if (!rhs) {
            return;
        }

        const isExpanded = rhs.classList.contains('sidebar--right--cover-expanded');

        if (isExpanded) {
            setResizableSidebarWidth(RHS_RESIZE_HANDLE_NAME, restoreWidthRef.current, {coverChat: false});
            setIsCoverExpanded(false);
            return;
        }

        const currentWidth = Math.round(rhs.getBoundingClientRect().width);
        const maxWidth = getAvailableCenterRhsWidth(rhs);
        restoreWidthRef.current = currentWidth;
        setResizableSidebarWidth(RHS_RESIZE_HANDLE_NAME, maxWidth, {coverChat: true});
        setIsCoverExpanded(true);
    }, [hostControlled, isCoverExpanded]);

    const toggleTooltip = isCoverExpanded ?
        formatMessage({
            id: 'longxiaodu_ledger_rhs.header.collapse_width',
            defaultMessage: 'Restore panel width',
        }) :
        formatMessage({
            id: 'longxiaodu_ledger_rhs.header.expand_width',
            defaultMessage: 'Expand to chat edge',
        });

    const refreshTooltip = formatMessage({
        id: 'longxiaodu_ledger_rhs.header.refresh',
        defaultMessage: '刷新台账',
    });

    // 刚进入/半宽 → 箭头向左；点击全屏展开 → 箭头向右
    const panelIcon = isCoverExpanded ? panelArrowRightIcon : panelArrowLeftIcon;

    return (
        <div className='sidebar--right__header LongxiaoduLedgerRhs__header'>
            <span className='sidebar--right__title LongxiaoduLedgerRhs__title'>
                <h2>
                    <span id='rhsPanelTitle'>
                        {formatMessage({
                            id: 'longxiaodu_ledger_rhs.header.title',
                            defaultMessage: '督办事项台账',
                        })}
                    </span>
                </h2>
            </span>

            <div className='LongxiaoduLedgerRhs__headerActions'>
                {onRefresh && (
                    <>
                        <WithTooltip title={refreshTooltip}>
                            <button
                                id='longxiaoduLedgerRefreshButton'
                                type='button'
                                className='LongxiaoduLedgerRhs__closeBtn LongxiaoduLedgerRhs__closeBtn--noHover'
                                aria-label={refreshTooltip}
                                disabled={refreshDisabled || refreshing}
                                onClick={onRefresh}
                            >
                                <img
                                    className={classNames('LongxiaoduLedgerRhs__refreshIcon', {
                                        'LongxiaoduLedgerRhs__refreshIcon--spinning': refreshing,
                                    })}
                                    src={ledgerRefreshIcon}
                                    alt=''
                                    width={20}
                                    height={20}
                                    aria-hidden={true}
                                />
                            </button>
                        </WithTooltip>
                        <span
                            className='LongxiaoduLedgerRhs__headerDivider'
                            aria-hidden={true}
                        >
                            ｜
                        </span>
                    </>
                )}
                <WithTooltip title={toggleTooltip}>
                    <button
                        id='longxiaoduLedgerExpandWidthButton'
                        type='button'
                        className='LongxiaoduLedgerRhs__closeBtn'
                        aria-label={toggleTooltip}
                        aria-pressed={isCoverExpanded}
                        onClick={handleToggleCoverExpand}
                    >
                        <img
                            className='LongxiaoduLedgerRhs__closeIcon'
                            src={panelIcon}
                            alt=''
                            width={20}
                            height={20}
                            aria-hidden={true}
                        />
                    </button>
                </WithTooltip>
            </div>
        </div>
    );
}

export default React.memo(LongxiaoduLedgerHeader);
