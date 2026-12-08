// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useId, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';

import {GenericModal} from '@mattermost/components';
import {Button} from '@mattermost/shared/components/button';

import './action_reason_modal.scss';

type Props = {
    action: 'reject' | 'withdraw';
    targets: string[];
    busy: boolean;
    feedback?: string;
    onClose: () => void;
    onConfirm: (reason: string) => void;
};

export default function ActionReasonModal({action, targets, busy, feedback, onClose, onConfirm}: Props) {
    const {formatMessage} = useIntl();
    const [reason, setReason] = useState('');
    const id = useId();
    const withdrawing = action === 'withdraw';
    return (
        <GenericModal
            className='LedgerActionReasonModal'
            id={id}
            show={true}
            onHide={busy ? undefined : onClose}
            modalHeaderText={formatMessage({id: withdrawing ? 'longxiaodu_ledger_rhs.withdraw.title' : 'longxiaodu_ledger_rhs.reject.title', defaultMessage: withdrawing ? '撤回事项' : '驳回事项'})}
            preventClose={busy}
            compassDesign={true}
            ariaLabelledby={`${id}-title`}
            modalHeaderTextId={`${id}-title`}
        >
            <p className='LedgerActionReasonModal__description'>
                {withdrawing ? (
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.withdraw.confirm'
                        defaultMessage='撤回后锁定记录、移除下游待办，并解除本记录的72小时限制。'
                    />
                ) : (
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.reject.confirm'
                        defaultMessage='将退回给 {names} 补充填报。'
                        values={{names: targets.join('、') || '直接下游处理人'}}
                    />
                )}
            </p>
            <label
                className='sr-only'
                htmlFor={`${id}-reason`}
            >
                <FormattedMessage
                    id='longxiaodu_ledger_rhs.action.reason'
                    defaultMessage='操作原因（必填）'
                />
            </label>
            <textarea
                id={`${id}-reason`}
                className='form-control'
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                disabled={busy}
                required={true}
                rows={4}
                placeholder={formatMessage({
                    id: 'longxiaodu_ledger_rhs.action.reason.placeholder',
                    defaultMessage: '请填写操作原因（必填）',
                })}
            />
            <p role='alert'>{feedback}</p>
            <div className='LedgerActionReasonModal__actions'>
                <Button
                    emphasis='secondary'
                    onClick={onClose}
                    disabled={busy}
                >
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.action.cancel'
                        defaultMessage='取消'
                    />
                </Button>
                <Button
                    variant='destructive'
                    onClick={() => onConfirm(reason.trim())}
                    disabled={busy || !reason.trim()}
                >
                    <FormattedMessage
                        id={withdrawing ? 'longxiaodu_ledger_rhs.withdraw.ok' : 'longxiaodu_ledger_rhs.reject.ok'}
                        defaultMessage={withdrawing ? '确认撤回事项' : '确认驳回'}
                    />
                </Button>
            </div>
        </GenericModal>
    );
}
