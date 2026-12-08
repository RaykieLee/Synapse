// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {FormattedMessage, useIntl} from 'react-intl';

import {polishFollowContent, toTeableFetchError} from 'client/supervision_teable_client';

import aiPolishActiveIcon from 'images/aiplus/longxiaodu/ai-polish-active.svg';
import modalCloseIcon from 'images/aiplus/longxiaodu/modal-close.svg';
import polishFloatBg from 'images/aiplus/longxiaodu/polish-float-bg.png';

import AiPolishMotionIcon from './ai_polish_motion_icon';

export type PolishFieldKey = 'implementation' | 'difficulties' | 'nextPlan';

export type PolishAnchorRect = {
    top: number;
    left: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
};

type Props = {
    open: boolean;
    recordId: string;
    fieldKey: PolishFieldKey;
    fieldLabel: string;
    originalText: string;

    /** 锚定的输入框容器；滚动 / 缩放时实时取 getBoundingClientRect */
    anchorEl: HTMLElement | null;
    onClose: () => void;
    onAdopt: (text: string) => void;
};

const FLOAT_VIEWPORT_PAD = 12;

/** Figma 润色浮框宽度；相对输入框右上角锚定（浮框底边贴合输入框顶边） */
const FLOAT_WIDTH = 360;

function pickPolishedField(fieldKey: PolishFieldKey, result: {
    implementation_status?: string;
    difficulties?: string;
    next_plan?: string;
}): string {
    switch (fieldKey) {
    case 'implementation':
        return result.implementation_status?.trim() || '';
    case 'difficulties':
        return result.difficulties?.trim() || '';
    case 'nextPlan':
        return result.next_plan?.trim() || '';
    default: {
        const _exhaustive: never = fieldKey;
        return _exhaustive;
    }
    }
}

function clamp(value: number, min: number, max: number) {
    return Math.min(Math.max(value, min), max);
}

function rectFromElement(el: HTMLElement): PolishAnchorRect {
    const rect = el.getBoundingClientRect();
    return {
        top: rect.top,
        left: rect.left,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
    };
}

function computeFloatStyle(anchorRect: PolishAnchorRect, floatHeight = 180) {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(FLOAT_WIDTH, viewportWidth - (FLOAT_VIEWPORT_PAD * 2));

    // 右缘对齐输入框右缘；浮框底边贴合输入框顶边（右上角锚定）
    let left = Math.round(anchorRect.right - width);
    let top = Math.round(anchorRect.top - floatHeight);

    left = clamp(left, FLOAT_VIEWPORT_PAD, viewportWidth - width - FLOAT_VIEWPORT_PAD);
    top = clamp(top, FLOAT_VIEWPORT_PAD, Math.max(FLOAT_VIEWPORT_PAD, viewportHeight - floatHeight - FLOAT_VIEWPORT_PAD));

    return {top, left, width};
}

function LongxiaoduPolishModal({
    open,
    recordId,
    fieldKey,
    fieldLabel,
    originalText,
    anchorEl,
    onClose,
    onAdopt,
}: Props) {
    const {formatMessage} = useIntl();
    const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
    const [suggestion, setSuggestion] = useState('');
    const [errorMessage, setErrorMessage] = useState('');
    const [position, setPosition] = useState<{top: number; left: number; width: number} | null>(null);
    const requestIdRef = useRef(0);
    const floatRef = useRef<HTMLDivElement>(null);
    const anchorElRef = useRef<HTMLElement | null>(anchorEl);
    anchorElRef.current = anchorEl;

    useEffect(() => {
        if (!open) {
            return undefined;
        }

        setPhase('loading');
        setSuggestion('');
        setErrorMessage('');
        const requestId = requestIdRef.current + 1;
        requestIdRef.current = requestId;

        const run = async () => {
            try {
                const payload: {
                    record_id?: string;
                    implementation_status?: string;
                    difficulties?: string;
                    next_plan?: string;
                    style: 'official';
                } = {
                    record_id: recordId || undefined,
                    style: 'official',
                };

                if (fieldKey === 'implementation') {
                    payload.implementation_status = originalText.trim();
                } else if (fieldKey === 'difficulties') {
                    payload.difficulties = originalText.trim();
                } else {
                    payload.next_plan = originalText.trim();
                }

                const result = await polishFollowContent(payload);

                if (requestIdRef.current !== requestId) {
                    return;
                }

                const polished = pickPolishedField(fieldKey, result) || originalText.trim();
                setSuggestion(polished);
                setPhase('ready');
            } catch (error) {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                setErrorMessage(toTeableFetchError(error, formatMessage({
                    id: 'longxiaodu_ledger_rhs.polish_modal.error',
                    defaultMessage: '润色失败，请稍后重试',
                })));
                setPhase('error');
            }
        };

        run();

        return () => {
            requestIdRef.current += 1;
        };
    }, [fieldKey, formatMessage, open, originalText, recordId]);

    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [open, onClose]);

    const updatePosition = useCallback(() => {
        const el = anchorElRef.current;
        if (!el || !el.isConnected) {
            setPosition(null);
            return;
        }
        const floatHeight = floatRef.current?.offsetHeight || 180;
        setPosition(computeFloatStyle(rectFromElement(el), floatHeight));
    }, []);

    useLayoutEffect(() => {
        if (!open || !anchorEl) {
            return undefined;
        }

        updatePosition();

        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);

        const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
            updatePosition();
        }) : null;
        resizeObserver?.observe(anchorEl);
        if (floatRef.current) {
            resizeObserver?.observe(floatRef.current);
        }

        return () => {
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', updatePosition, true);
            resizeObserver?.disconnect();
        };
    }, [open, anchorEl, updatePosition, phase]);

    const handleAdopt = useCallback(() => {
        if (phase !== 'ready' || !suggestion.trim()) {
            return;
        }
        onAdopt(suggestion);
    }, [onAdopt, phase, suggestion]);

    if (!open) {
        return null;
    }

    const canAdopt = phase === 'ready' && Boolean(suggestion.trim());
    const floatStyle = position || (anchorEl ? computeFloatStyle(rectFromElement(anchorEl)) : {visibility: 'hidden' as const});

    return createPortal(
        <div
            ref={floatRef}
            className='LongxiaoduLedgerRhs__polishFloat'
            role='dialog'
            aria-modal={false}
            aria-labelledby='longxiaodu-ledger-polish-title'
            style={floatStyle}
        >
            <div className='LongxiaoduLedgerRhs__polishFloatCard'>
                <div
                    className='LongxiaoduLedgerRhs__polishFloatBg'
                    aria-hidden={true}
                >
                    <img
                        className='LongxiaoduLedgerRhs__polishFloatBgImg'
                        src={polishFloatBg}
                        alt=''
                    />
                </div>

                <div className='LongxiaoduLedgerRhs__polishHeader'>
                    <h2 id='longxiaodu-ledger-polish-title'>
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.polish_modal.title'
                            defaultMessage='龙小督润色建议'
                        />
                    </h2>
                    <button
                        type='button'
                        className='LongxiaoduLedgerRhs__polishClose'
                        onClick={onClose}
                        aria-label={formatMessage({
                            id: 'longxiaodu_ledger_rhs.polish_modal.close',
                            defaultMessage: '关闭',
                        })}
                    >
                        <img
                            src={modalCloseIcon}
                            alt=''
                            width={24}
                            height={24}
                        />
                    </button>
                </div>

                <div className='LongxiaoduLedgerRhs__polishBody'>
                    {phase === 'loading' && (
                        <div className='LongxiaoduLedgerRhs__polishLoadingCard'>
                            <span
                                className='LongxiaoduLedgerRhs__polishStar'
                                aria-hidden={true}
                            >
                                <AiPolishMotionIcon size={20}/>
                            </span>
                            <p className='LongxiaoduLedgerRhs__polishLoadingText'>
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.polish_modal.loading_title'
                                    defaultMessage='文字润色中，请稍候'
                                />
                                <span
                                    className='LongxiaoduLedgerRhs__polishLoadingDots'
                                    aria-hidden={true}
                                >
                                    <span>.</span>
                                    <span>.</span>
                                    <span>.</span>
                                </span>
                            </p>
                        </div>
                    )}

                    {phase === 'error' && (
                        <div className='LongxiaoduLedgerRhs__polishCompareCard'>
                            <p className='LongxiaoduLedgerRhs__polishCompareText'>
                                {errorMessage}
                            </p>
                        </div>
                    )}

                    {phase === 'ready' && (
                        <>
                            <div className='LongxiaoduLedgerRhs__polishCompareCard'>
                                <div className='LongxiaoduLedgerRhs__polishCompareCol'>
                                    <p className='LongxiaoduLedgerRhs__polishCompareLabel'>
                                        <FormattedMessage
                                            id='longxiaodu_ledger_rhs.polish_modal.original'
                                            defaultMessage='原始填报 · {field}'
                                            values={{field: fieldLabel}}
                                        />
                                    </p>
                                    <p className='LongxiaoduLedgerRhs__polishCompareText'>
                                        {originalText.trim() || '—'}
                                    </p>
                                </div>
                            </div>
                            <div className='LongxiaoduLedgerRhs__polishCompareCard LongxiaoduLedgerRhs__polishCompareCard--suggest'>
                                <span
                                    className='LongxiaoduLedgerRhs__polishStar'
                                    aria-hidden={true}
                                >
                                    <img
                                        src={aiPolishActiveIcon}
                                        alt=''
                                        width={20}
                                        height={20}
                                    />
                                </span>
                                <div className='LongxiaoduLedgerRhs__polishCompareCol'>
                                    <p className='LongxiaoduLedgerRhs__polishCompareLabel'>
                                        <FormattedMessage
                                            id='longxiaodu_ledger_rhs.polish_modal.suggestion'
                                            defaultMessage='润色建议'
                                        />
                                    </p>
                                    <p className='LongxiaoduLedgerRhs__polishCompareText LongxiaoduLedgerRhs__polishCompareText--suggest'>
                                        {suggestion || '—'}
                                    </p>
                                </div>
                            </div>
                        </>
                    )}

                    <p className='LongxiaoduLedgerRhs__polishDisclaimer'>
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.polish_modal.disclaimer'
                            defaultMessage='* AI 生成的润色建议，仅供参考；请核对内容准确后再采用。'
                        />
                    </p>
                </div>

                <div className='LongxiaoduLedgerRhs__polishFooter'>
                    <button
                        type='button'
                        className='LongxiaoduLedgerRhs__polishCancel'
                        onClick={onClose}
                    >
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.polish_modal.cancel'
                            defaultMessage='取消'
                        />
                    </button>
                    <button
                        type='button'
                        className={classNames('LongxiaoduLedgerRhs__polishAdopt', {
                            'LongxiaoduLedgerRhs__polishAdopt--disabled': !canAdopt,
                        })}
                        disabled={!canAdopt}
                        onClick={handleAdopt}
                    >
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.polish_modal.adopt'
                            defaultMessage='采用建议'
                        />
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

export default React.memo(LongxiaoduPolishModal);
