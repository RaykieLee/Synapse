// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useId, useRef, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';

import {GenericModal} from '@mattermost/components';
import {Button} from '@mattermost/shared/components/button';

import {renameBatch, toTeableFetchError} from 'client/supervision_teable_client';

import type {LedgerBatch} from './mock_data';

type Props = {
    batch: LedgerBatch;
    onClose: () => void;
    onChanged: () => Promise<void>;
    inline?: boolean;
    batchLabel?: string;
    onBusyChange?: (busy: boolean) => void;
};

export default function BatchAliasModal({batch, onClose, onChanged, inline = false, batchLabel, onBusyChange}: Props) {
    const id = useId();
    const {formatMessage} = useIntl();
    const inputRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (inline) {
            inputRef.current?.focus();
        }
    }, [inline]);
    const [alias, setAlias] = useState(batch.alias || '');
    const [busy, setBusyState] = useState(false);
    const setBusy = (next: boolean) => {
        setBusyState(next);
        onBusyChange?.(next);
    };
    const [feedback, setFeedback] = useState('');
    const [refreshFailed, setRefreshFailed] = useState(false);
    const refresh = async () => {
        try {
            await onChanged();
            setRefreshFailed(false);
            return true;
        } catch {
            setRefreshFailed(true);
            return false;
        }
    };
    const save = async () => {
        if (!alias.trim() || busy || refreshFailed || batch.canRename !== true) {
            return;
        }
        setBusy(true);
        try {
            const result = await renameBatch(batch.code, alias);
            const failed = result.data.failed_count;
            const failures = result.data.failed_record_ids;
            setFeedback(failed > 0 ? formatMessage({
                id: 'longxiaodu_ledger_rhs.batch.alias_partial',
                defaultMessage: '部分更新成功，{failed} 条失败：{ids}。请检查后重试。',
            }, {failed, ids: failures.join('、')}) : (result.warnings?.join('；') || formatMessage({id: 'longxiaodu_ledger_rhs.batch.alias_saved', defaultMessage: '批次别名已更新'})));
            const refreshed = await refresh();
            if (refreshed && !failed && !result.warnings?.length) {
                onClose();
            }
        } catch (error) {
            setFeedback(toTeableFetchError(error, '批次别名修改失败，请稍后重试'));
            if ((error as {code?: string}).code === 'invalid_operation_result') {
                setRefreshFailed(true);
            }
        } finally {
            setBusy(false);
        }
    };
    const content = (
        <>
            {!inline && <p>{batch.code}</p>}
            <label
                htmlFor={`${id}-alias`}
                className={inline ? 'sr-only' : undefined}
            >
                <FormattedMessage
                    id='longxiaodu_ledger_rhs.batch.alias'
                    defaultMessage='批次别名'
                />
            </label>
            <span className={inline ? 'LongxiaoduLedgerRhs__batchAliasField' : undefined}>
                {inline && (
                    <span
                        className='LongxiaoduLedgerRhs__batchAliasPrefix'
                        title={batch.code}
                    >
                        {batchLabel || batch.code}
                        <span aria-hidden={true}>{'｜'}</span>
                    </span>
                )}
                <input
                    ref={inputRef}
                    id={`${id}-alias`}
                    className={inline ? 'LongxiaoduLedgerRhs__batchAliasInput' : 'form-control'}
                    value={alias}
                    placeholder={formatMessage({id: 'longxiaodu_ledger_rhs.batch.alias_placeholder', defaultMessage: '输入批次别名'})}
                    onChange={(event) => setAlias(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) {
                            return;
                        }
                        if (event.key === 'Enter') {
                            event.preventDefault();
                            event.stopPropagation();
                            save();
                        } else if (event.key === 'Escape' && !busy) {
                            event.preventDefault();
                            event.stopPropagation();
                            onClose();
                        }
                    }}
                    disabled={busy}
                />
            </span>
            <span
                role='status'
                className={inline ? 'LongxiaoduLedgerRhs__batchAliasFeedback' : undefined}
            >{feedback}</span>
            {refreshFailed && (
                <span
                    role='alert'
                    className={inline ? 'LongxiaoduLedgerRhs__batchAliasFeedback' : undefined}
                >
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.batch.refresh_failed'
                        defaultMessage='台账刷新失败，请重试刷新后核对更新结果。'
                    />
                    <Button
                        disabled={busy}
                        onClick={async () => {
                            setBusy(true);
                            await refresh();
                            setBusy(false);
                        }}
                    >
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.action.refresh_retry'
                            defaultMessage='重试刷新台账'
                        />
                    </Button>
                </span>
            )}
            <span className={inline ? 'LongxiaoduLedgerRhs__batchAliasActions' : undefined}>
                <Button
                    size={inline ? 'xs' : undefined}
                    emphasis={inline ? 'secondary' : undefined}
                    className={inline ? 'LongxiaoduLedgerRhs__batchAliasCancel' : undefined}
                    onClick={onClose}
                    disabled={busy}
                >
                    {inline ? (
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.action.cancel'
                            defaultMessage='取消'
                        />
                    ) : (
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.action.close'
                            defaultMessage='关闭'
                        />
                    )}
                </Button>
                <Button
                    size={inline ? 'xs' : undefined}
                    className={inline ? 'LongxiaoduLedgerRhs__batchAliasSave' : undefined}
                    onClick={save}
                    disabled={!alias.trim() || busy || refreshFailed || batch.canRename !== true}
                >
                    {inline ? (
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.action.save'
                            defaultMessage='保存'
                        />
                    ) : (
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.batch.alias_save'
                            defaultMessage='保存别名'
                        />
                    )}
                </Button>
            </span>
        </>
    );
    if (inline) {
        return (
            <span className='LongxiaoduLedgerRhs__batchAliasInline'>
                {content}
            </span>
        );
    }
    return (
        <GenericModal
            id={id}
            show={true}
            onHide={busy ? undefined : onClose}
            preventClose={busy}
            modalHeaderText={formatMessage({id: 'longxiaodu_ledger_rhs.batch.rename', defaultMessage: '修改批次别名'})}
            modalHeaderTextId={`${id}-title`}
            ariaLabelledby={`${id}-title`}
            compassDesign={true}
        >
            {content}
        </GenericModal>
    );
}
