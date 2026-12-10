// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import {format} from 'date-fns';
import type {ReactNode} from 'react';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {FormattedMessage, useIntl} from 'react-intl';
import {useDispatch, useSelector} from 'react-redux';

import {CheckIcon} from '@mattermost/compass-icons/components';
import {Button} from '@mattermost/shared/components/button';

import {getCurrentUser} from 'mattermost-redux/selectors/entities/common';

import {closeModal, openModal} from 'actions/views/modals';

import DatePicker from 'components/date_picker/date_picker';
import InfoToast from 'components/info_toast/info_toast';

import {
    rejectFollow,
    withdrawFollow,
    setSubTransferHandler,
    setTransferHandler,
    toTeableFetchError,
} from 'client/supervision_teable_client';
import aiPolishActiveIcon from 'images/aiplus/longxiaodu/ai-polish-active.svg';
import calendarIcon from 'images/aiplus/longxiaodu/calendar.svg';
import aiPolishIcon from 'images/aiplus/longxiaodu/figma142/ai-polish.svg';
import {ModalIdentifiers} from 'utils/constants';
import {dateToString, stringToDate} from 'utils/date_utils';

import ActionReasonModal from './action_reason_modal';
import AssignCollaboratorModal from './assign_collaborator_modal';
import {CollaboratorCard} from './collaborator_card';
import LedgerAttachmentPanel from './ledger_attachments';
import type {LedgerAttachmentWorkItem} from './ledger_attachments';
import type {
    AssignableCollaboratorRole,
    LedgerCollaborator,
    LedgerItem,
    LedgerItemDetail,
    LedgerMemberCandidate,
    LedgerProgress,
    LedgerSubmitPayload,
} from './mock_data';
import {
    isCollaboratorUnassigned,
} from './mock_data';
import LongxiaoduPolishModal from './polish_modal';
import type {PolishFieldKey} from './polish_modal';
import {useFollowActions} from './use_follow_actions';
import {useFollowDraft} from './use_follow_draft';

type Props = {
    item: LedgerItem;
    onSubmit: (payload: LedgerSubmitPayload) => Promise<boolean | void>;

    /** 转办成功后回调，用于刷新批次/事项状态 */
    onAssigned?: () => void | Promise<void>;
    submitting?: boolean;

    /** 固定底栏挂载点；传入后提交区不再随内容滚动 */
    footerContainer?: HTMLElement | null;
    refreshVersion?: number;

    /** 原型顺序：协作者之后、本次填报之前展示流转记录 */
    flowSlot?: ReactNode;
};

const PROGRESS_OPTIONS: Array<{value: LedgerProgress; labelId: string; defaultMessage: string}> = [
    {value: 'in_progress', labelId: 'longxiaodu_ledger_rhs.progress.in_progress', defaultMessage: '推进中'},
    {value: 'done', labelId: 'longxiaodu_ledger_rhs.progress.done', defaultMessage: '已落实'},
    {value: 'delayed', labelId: 'longxiaodu_ledger_rhs.progress.delayed', defaultMessage: '已滞后'},
];

/** Figma v1.4.0 表单输入框：默认 48、最大 136 后滚动 */
const TEXTAREA_MIN_HEIGHT = 22; // 单行；外层 inputWithAi 另有上下 padding 12
const TEXTAREA_MAX_HEIGHT = 110; // 136 - padding (24) - border (2)

function formatTaskDeadline(value?: string) {
    const match = (/^(\d{4})-(\d{2})-(\d{2})/).exec(value?.trim() || '');
    if (!match) {
        return value?.trim() || '—';
    }
    return `${match[1]}-${match[2]}-${match[3]}`;
}

function AiAssistIcon() {
    return (
        <>
            <img
                className='LongxiaoduLedgerRhs__aiIcon LongxiaoduLedgerRhs__aiIcon--default'
                src={aiPolishIcon}
                alt=''
                width={14}
                height={14}
                aria-hidden={true}
            />
            <img
                className='LongxiaoduLedgerRhs__aiIcon LongxiaoduLedgerRhs__aiIcon--active'
                src={aiPolishActiveIcon}
                alt=''
                width={20}
                height={20}
                aria-hidden={true}
            />
        </>
    );
}

function CalendarIcon() {
    return (
        <img
            src={calendarIcon}
            alt=''
            width={20}
            height={20}
            aria-hidden={true}
        />
    );
}

function AutoGrowTextarea({
    value,
    onChange,
    placeholder,
    readOnly = false,
}: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    readOnly?: boolean;
}) {
    const ref = useRef<HTMLTextAreaElement>(null);
    const [overflowing, setOverflowing] = useState(false);

    const syncHeight = useCallback(() => {
        const el = ref.current;
        if (!el) {
            return;
        }
        el.style.height = `${TEXTAREA_MIN_HEIGHT}px`;
        el.style.height = `${Math.min(Math.max(el.scrollHeight, TEXTAREA_MIN_HEIGHT), TEXTAREA_MAX_HEIGHT)}px`;

        // 滚动条占宽会挤大与润色按钮的间距：实测宽度后用负 margin 吐回
        const scrollbarWidth = Math.max(0, el.offsetWidth - el.clientWidth);
        el.style.setProperty('--ax-ledger-textarea-sb', `${scrollbarWidth}px`);
        setOverflowing(scrollbarWidth > 0);
    }, []);

    useLayoutEffect(() => {
        syncHeight();
    }, [syncHeight, value]);

    return (
        <textarea
            ref={ref}
            className={classNames('LongxiaoduLedgerRhs__textarea', {
                'LongxiaoduLedgerRhs__textarea--overflowing': overflowing,
                'LongxiaoduLedgerRhs__textarea--readonly': readOnly,
            })}
            rows={1}
            value={value}
            placeholder={placeholder}
            readOnly={readOnly}
            aria-readonly={readOnly}
            onChange={readOnly ? undefined : (e) => onChange(e.target.value)}
            onInput={syncHeight}
        />
    );
}

function LongxiaoduLedgerItemDetail({
    item,
    onSubmit,
    onAssigned,
    submitting = false,
    footerContainer,
    refreshVersion = 0,
    flowSlot,
}: Props) {
    const {formatMessage, locale} = useIntl();
    const dispatch = useDispatch();
    const currentUser = useSelector(getCurrentUser);
    const capabilities = useFollowActions(item.recordId, item.id, refreshVersion);
    const [reasonAction, setReasonAction] = useState<'reject' | 'withdraw' | null>(null);
    const [actionBusy, setActionBusy] = useState(false);
    const [savingDraft, setSavingDraft] = useState(false);
    const [actionFeedback, setActionFeedback] = useState('');
    const [refreshFailed, setRefreshFailed] = useState(false);
    const refreshAfterAction = useCallback(async () => {
        capabilities.retry();
        try {
            await onAssigned?.();
            setRefreshFailed(false);
        } catch {
            setRefreshFailed(true);
        }
    }, [capabilities.retry, onAssigned]);
    let attachmentWorksetVersion = '';
    if (capabilities.data) {
        attachmentWorksetVersion = `${capabilities.data.data_version}:${capabilities.data.node_status}:${capabilities.data.operator_role}`;
    }
    const draftContextVersion = attachmentWorksetVersion ? `${attachmentWorksetVersion}:${refreshVersion}` : undefined;
    const draft = useFollowDraft(
        currentUser?.id || '', item.recordId, item.detail, capabilities.allows('edit_draft') && !actionBusy,
        draftContextVersion,
    );
    const {form, setForm} = draft;
    const [collaborators, setCollaborators] = useState<LedgerCollaborator[]>(item.collaborators);
    const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
    const [assignRole, setAssignRole] = useState<AssignableCollaboratorRole | null>(null);
    const [assignConfirming, setAssignConfirming] = useState(false);
    const [polishField, setPolishField] = useState<PolishFieldKey | null>(null);
    const [polishAnchorEl, setPolishAnchorEl] = useState<HTMLElement | null>(null);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [attachmentState, setAttachmentState] = useState<{ids: string[]; ready: boolean}>({ids: [], ready: false});
    const saveAttachmentWorksetRef = useRef<(() => Promise<boolean>) | undefined>(undefined);
    const handleSaveWorksetReady = useCallback((save: (() => Promise<boolean>) | undefined) => {
        saveAttachmentWorksetRef.current = save;
    }, []);
    const assignmentContentText = item.assignmentContent?.trim() || '—';
    const taskDeadlineText = formatTaskDeadline(item.deadline);

    useEffect(() => {
        setCollaborators(item.collaborators);
        setIsDatePickerOpen(false);
        setAssignRole(null);
        setAssignConfirming(false);
        setPolishField(null);
        setPolishAnchorEl(null);
        setConfirmOpen(false);
    }, [item.recordId, item.collaborators]);

    const requiredReady = Boolean(
        form.implementation.trim() &&
        form.difficulties.trim() &&
        form.nextPlan.trim() &&
        form.expectedDate &&
        form.progress &&
        (form.progress !== 'delayed' || form.lagReason.trim()),
    );

    const missingRequiredCount = [
        form.implementation.trim(),
        form.difficulties.trim(),
        form.nextPlan.trim(),
        form.expectedDate,
        form.progress,
        form.progress !== 'delayed' || form.lagReason.trim(),
    ].filter((value) => !value).length;

    const isCurrentUserHandler = capabilities.data?.operator_role === 'handler';
    const isCurrentUserTransfer = capabilities.data?.operator_role === 'transfer_handler';
    const isSupervisor = capabilities.data?.operator_role === 'supervisor';
    const isReadOnly = !capabilities.allows('edit_draft');
    const hasRejectTargets = Boolean(capabilities.data?.reject_target_names?.length);
    const rejectWithoutTarget = capabilities.allows('reject') && !isSupervisor && !hasRejectTargets;
    const canSubmitForm = requiredReady && capabilities.allows('submit') && draft.ready && attachmentState.ready;

    useEffect(() => {
        if (isReadOnly) {
            setIsDatePickerOpen(false);
            setPolishField(null);
            setPolishAnchorEl(null);
        }
        setConfirmOpen(false);
        setAssignRole(null);
        setReasonAction(null);
    }, [isReadOnly, item.recordId, refreshVersion]);

    const expectedDateValue = useMemo(() => stringToDate(form.expectedDate || null), [form.expectedDate]);

    const expectedDateDisplay = useMemo(() => {
        if (!expectedDateValue) {
            return '';
        }
        return format(expectedDateValue, 'yyyy/MM/dd');
    }, [expectedDateValue]);

    const dateYearRange = useMemo(() => {
        const currentYear = new Date().getFullYear();
        return {
            fromYear: currentYear - 5,
            toYear: currentYear + 10,
        };
    }, []);

    const updateField = useCallback(<K extends keyof LedgerItemDetail>(key: K, value: LedgerItemDetail[K]) => {
        if (!draft.ready || isReadOnly || actionBusy) {
            return;
        }
        setForm((prev) => ({...prev, [key]: value}));
    }, [actionBusy, draft.ready, isReadOnly, setForm]);

    const handleProgressChange = useCallback((progress: LedgerProgress) => {
        if (!draft.ready || isReadOnly || actionBusy) {
            return;
        }
        setForm((prev) => ({
            ...prev,
            progress,
            lagReason: progress === 'delayed' ? prev.lagReason : '',
        }));
    }, [actionBusy, draft.ready, isReadOnly, setForm]);

    const handleDateSelect = useCallback((date: Date | undefined) => {
        if (!date) {
            return;
        }
        const next = dateToString(date);
        if (next) {
            updateField('expectedDate', next);
        }
        setIsDatePickerOpen(false);
    }, [updateField]);

    const handleSubmitClick = useCallback(() => {
        if (!canSubmitForm || submitting) {
            return;
        }
        setConfirmOpen(true);
    }, [canSubmitForm, submitting]);

    const handleCloseConfirm = useCallback(() => {
        if (submitting) {
            return;
        }
        setConfirmOpen(false);
    }, [submitting]);

    const handleConfirmSubmit = useCallback(() => {
        if (!canSubmitForm || submitting) {
            return;
        }
        const expectedDataVersion = capabilities.data?.data_version;
        if (expectedDataVersion === undefined || expectedDataVersion === null) {
            return;
        }
        setConfirmOpen(false);
        void draft.submit(async () => {
            const success = await onSubmit({
                detail: form,
                attachments: attachmentState.ids,
                expectedDataVersion,
            });
            capabilities.retry();
            return success;
        });
    }, [
        attachmentState.ids,
        canSubmitForm,
        capabilities.data?.data_version,
        capabilities.retry,
        draft.submit,
        form,
        onSubmit,
        submitting,
    ]);

    const handleAttachmentsChange = useCallback((items: LedgerAttachmentWorkItem[]) => {
        setAttachmentState({
            ids: items.filter((item) => item.status === 'success' && item.fileId).map((item) => item.fileId as string),
            ready: items.every((item) => item.status === 'success'),
        });
    }, []);

    useEffect(() => {
        if (!confirmOpen) {
            return undefined;
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !submitting) {
                setConfirmOpen(false);
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [confirmOpen, submitting]);

    // Use the engine's resolved role, including when one person holds multiple roles.
    const nextAssignRole: AssignableCollaboratorRole | null = (() => {
        if (isCurrentUserHandler) {
            return 'transfer';
        }
        if (isCurrentUserTransfer) {
            return 'sub-transfer';
        }
        return null;
    })();
    const canTransfer = capabilities.allows('transfer') && Boolean(nextAssignRole);

    const handleOpenAssign = useCallback(() => {
        if (!canTransfer || actionBusy || !nextAssignRole) {
            return;
        }
        setAssignRole(nextAssignRole);
    }, [actionBusy, canTransfer, nextAssignRole]);

    const handleCloseAssign = useCallback(() => {
        if (assignConfirming) {
            return;
        }
        setAssignRole(null);
    }, [assignConfirming]);

    const handleOpenPolish = useCallback((field: PolishFieldKey, event: React.MouseEvent<HTMLButtonElement>) => {
        if (isReadOnly || !draft.ready || actionBusy || !form[field].trim()) {
            return;
        }
        const wrap = event.currentTarget.closest('.LongxiaoduLedgerRhs__inputWithAi');
        setPolishAnchorEl(wrap instanceof HTMLElement ? wrap : event.currentTarget);
        setPolishField(field);
    }, [actionBusy, draft.ready, form, isReadOnly]);

    const handleClosePolish = useCallback(() => {
        setPolishField(null);
        setPolishAnchorEl(null);
    }, []);

    const handleAdoptPolish = useCallback((text: string) => {
        if (!polishField) {
            return;
        }
        updateField(polishField, text);
        setPolishField(null);
        setPolishAnchorEl(null);
    }, [polishField, updateField]);

    const polishFieldLabel = useMemo(() => {
        if (!polishField) {
            return '';
        }
        const labels: Record<PolishFieldKey, {id: string; defaultMessage: string}> = {
            implementation: {
                id: 'longxiaodu_ledger_rhs.field.implementation',
                defaultMessage: '部门反馈工作落实情况',
            },
            difficulties: {
                id: 'longxiaodu_ledger_rhs.field.difficulties',
                defaultMessage: '部门反馈存在困难问题',
            },
            nextPlan: {
                id: 'longxiaodu_ledger_rhs.field.next_plan',
                defaultMessage: '部门反馈下一步工作计划',
            },
        };
        return formatMessage(labels[polishField]);
    }, [formatMessage, polishField]);

    const showToast = useCallback((message: string) => {
        dispatch(openModal({
            modalId: ModalIdentifiers.INFO_TOAST,
            dialogType: InfoToast,
            dialogProps: {
                content: {
                    icon: <CheckIcon size={18}/>,
                    message,
                },
                position: 'top-center',
                onExited: () => {
                    dispatch(closeModal(ModalIdentifiers.INFO_TOAST));
                },
            },
        }));
    }, [dispatch]);

    const handleSaveDraft = useCallback(async () => {
        if (savingDraft) {
            return;
        }
        setSavingDraft(true);
        try {
            const saved = await draft.save();
            if (saved === true && attachmentState.ready && saveAttachmentWorksetRef.current && await saveAttachmentWorksetRef.current()) {
                showToast(formatMessage({
                    id: 'longxiaodu_ledger_rhs.draft.save_success',
                    defaultMessage: '保存成功',
                }));
            }
        } finally {
            setSavingDraft(false);
        }
    }, [attachmentState.ready, draft.save, formatMessage, savingDraft, showToast]);

    const formatWarnings = useCallback((warnings: string[]) => warnings.map((warning) => {
        if (warning === 'notification_failed') {
            return formatMessage({
                id: 'longxiaodu_ledger_rhs.action.notification_failed',
                defaultMessage: '操作已完成，但通知发送失败，请联系相关处理人',
            });
        }
        return (/^[a-z][a-z0-9_]*$/i).test(warning) ? formatMessage({
            id: 'longxiaodu_ledger_rhs.action.warning',
            defaultMessage: '操作已完成，但部分后续处理失败，请刷新台账核对',
        }) : warning;
    }).join('；'), [formatMessage]);

    const handleConfirmAssign = useCallback(async (member: LedgerMemberCandidate) => {
        if (!canTransfer || !assignRole || assignConfirming) {
            return;
        }

        const taskCode = item.id?.trim();
        if (!taskCode) {
            showToast(formatMessage({
                id: 'longxiaodu_ledger_rhs.toast.assign_missing_task',
                defaultMessage: '缺少任务编号，无法设置转办人',
            }));
            return;
        }

        const memberId = member.id?.trim();
        if (!memberId) {
            showToast(formatMessage({
                id: 'longxiaodu_ledger_rhs.toast.assign_missing_member',
                defaultMessage: '请选择有效成员后再确认转办',
            }));
            return;
        }

        setAssignConfirming(true);
        try {
            const role = assignRole;
            let warnings: string[] = [];
            await draft.submit(async () => {
                const result = role === 'transfer' ? await setTransferHandler({
                    task_code: taskCode,
                    record_id: item.recordId,
                    transfer_uid: memberId,
                }) : await setSubTransferHandler({
                    task_code: taskCode,
                    record_id: item.recordId,
                    sub_transfer_uid: memberId,
                });
                warnings = result.warnings || [];
                return true;
            });
            setCollaborators((prev) => prev.map((person) => (
                person.id === role ? {
                    ...person,
                    name: member.name,
                    people: [{name: member.name, avatar: member.avatar ?? null}],
                } : person
            )));
            setAssignRole(null);

            const roleLabel = formatMessage({
                id: role === 'transfer' ? 'longxiaodu_ledger_rhs.role.transfer' : 'longxiaodu_ledger_rhs.role.sub_transfer',
                defaultMessage: role === 'transfer' ? '转办人' : '次级转办人',
            });
            const successMessage = formatMessage(
                {
                    id: 'longxiaodu_ledger_rhs.assign_toast.success',
                    defaultMessage: '已将{role}设置为 {name}',
                },
                {name: member.name, role: roleLabel},
            );
            showToast(warnings.length ? `${successMessage}；${formatWarnings(warnings)}` : successMessage);

            await refreshAfterAction();
        } catch (error) {
            if ((error as {code?: string}).code === 'baseline_changed') {
                await refreshAfterAction();
            }
            showToast(toTeableFetchError(error, formatMessage({
                id: 'longxiaodu_ledger_rhs.toast.assign_failed',
                defaultMessage: '设置转办人失败，请稍后重试',
            })));
        } finally {
            setAssignConfirming(false);
        }
    }, [assignConfirming, assignRole, canTransfer, draft.submit, formatMessage, formatWarnings, item.id, item.recordId, refreshAfterAction, showToast]);

    const assigningPerson = useMemo(
        () => (assignRole ? collaborators.find((person) => person.id === assignRole) : undefined),
        [assignRole, collaborators],
    );

    const handleReasonConfirm = useCallback(async (reason: string) => {
        if (!reasonAction || !capabilities.allows(reasonAction) || actionBusy) {
            return;
        }
        setActionBusy(true);
        setActionFeedback('');
        let succeeded = false;
        try {
            await draft.submit(async () => {
                const result = await (reasonAction === 'reject' ? rejectFollow : withdrawFollow)(item.recordId, item.id, reason);
                const message = formatMessage({
                    id: reasonAction === 'reject' ? 'longxiaodu_ledger_rhs.reject.success' : 'longxiaodu_ledger_rhs.withdraw.success',
                    defaultMessage: reasonAction === 'reject' ? '已驳回' : '事项已撤回',
                });
                showToast(result.warnings?.length ? `${message}；${formatWarnings(result.warnings)}` : message);
                succeeded = true;
                return true;
            });
            setReasonAction(null);
        } catch (error) {
            setActionFeedback(toTeableFetchError(error, '操作失败，请稍后重试'));
            succeeded = (error as {code?: string}).code === 'baseline_changed';
        } finally {
            setActionBusy(false);
            if (succeeded) {
                await refreshAfterAction();
            }
        }
    }, [actionBusy, capabilities.allows, draft.submit, formatMessage, formatWarnings, item.id, item.recordId, refreshAfterAction, reasonAction, showToast]);

    const busy = submitting || assignConfirming || actionBusy;
    const showFormHint = !isReadOnly && draft.ready && !busy;
    const hideFooter = capabilities.data && !capabilities.data.allowed_actions.some((action) => (
        action !== 'reject' || !rejectWithoutTarget
    ));
    const supervisorOnlyWithdraw = Boolean(
        capabilities.data &&
        capabilities.data.allowed_actions.length === 1 &&
        capabilities.data.allowed_actions[0] === 'withdraw',
    );
    const footer = hideFooter ? null : (
        <div className='LongxiaoduLedgerRhs__footer'>
            <span
                className='LongxiaoduLedgerRhs__footerHint'
                role='status'
                aria-live='polite'
            >
                {supervisorOnlyWithdraw && (
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.footer.supervisor_only'
                        defaultMessage='当前节点待其他协作者处理，您在该事项中仅有督办人权限，可查看或撤回。'
                    />
                )}
                {showFormHint && canSubmitForm && (
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.footer.complete'
                        defaultMessage='已完成必填项，可提交'
                    />
                )}
                {showFormHint && !requiredReady && (
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.footer.incomplete'
                        defaultMessage='还有 {count} 项未填'
                        values={{count: missingRequiredCount}}
                    />
                )}
            </span>
            <div className='LongxiaoduLedgerRhs__footerActions'>
                <div className='LongxiaoduLedgerRhs__footerGroup'>
                    {capabilities.allows('withdraw') && (
                        <Button
                            emphasis='secondary'
                            variant='destructive'
                            className='LongxiaoduLedgerRhs__footerButton LongxiaoduLedgerRhs__footerButton--danger'
                            disabled={busy}
                            onClick={() => setReasonAction('withdraw')}
                        >
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.withdraw.title'
                                defaultMessage='撤回事项'
                            />
                        </Button>
                    )}
                    {capabilities.allows('reject') && !rejectWithoutTarget && (
                        <Button
                            emphasis='secondary'
                            variant='destructive'
                            className='LongxiaoduLedgerRhs__footerButton LongxiaoduLedgerRhs__footerButton--danger'
                            disabled={busy}
                            onClick={() => setReasonAction('reject')}
                        >
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.reject'
                                defaultMessage='驳回'
                            />
                        </Button>
                    )}
                </div>
                <div className='LongxiaoduLedgerRhs__footerGroup LongxiaoduLedgerRhs__footerGroup--primary'>
                    {capabilities.allows('transfer') && (
                        <Button
                            emphasis='secondary'
                            className='LongxiaoduLedgerRhs__footerButton LongxiaoduLedgerRhs__footerButton--neutral'
                            disabled={!canTransfer || busy}
                            onClick={handleOpenAssign}
                        >
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.transfer'
                                defaultMessage='转办'
                            />
                        </Button>
                    )}
                    {capabilities.allows('edit_draft') && (
                        <Button
                            emphasis='secondary'
                            className='LongxiaoduLedgerRhs__footerButton LongxiaoduLedgerRhs__footerButton--neutral'
                            disabled={!draft.canPersist || busy || savingDraft}
                            onClick={handleSaveDraft}
                        >
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.draft.save'
                                defaultMessage='保存'
                            />
                        </Button>
                    )}
                    {capabilities.allows('submit') && (
                        <Button
                            className='LongxiaoduLedgerRhs__footerButton'
                            disabled={!canSubmitForm || busy}
                            onClick={handleSubmitClick}
                        >
                            {submitting && (
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.submitting'
                                    defaultMessage='提交中…'
                                />
                            )}
                            {!submitting && isSupervisor && (
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.approve'
                                    defaultMessage='审核通过'
                                />
                            )}
                            {!submitting && !isSupervisor && (
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.submit'
                                    defaultMessage='提交'
                                />
                            )}
                        </Button>
                    )}
                </div>
            </div>
        </div>
    );

    return (
        <section className='LongxiaoduLedgerRhs__detail'>
            {/* Figma Frame 1171279441：交办内容 + 完成时限 + 协作者 */}
            <div className='LongxiaoduLedgerRhs__detailSummary'>
                <div className='LongxiaoduLedgerRhs__detailHeading'>
                    <div className='LongxiaoduLedgerRhs__detailTitleRow'>
                        <h3 className='LongxiaoduLedgerRhs__detailTitle'>
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.assignment_content'
                                defaultMessage='交办内容：{content}'
                                values={{content: assignmentContentText}}
                            />
                        </h3>
                    </div>
                    <div className='LongxiaoduLedgerRhs__detailTitleRow LongxiaoduLedgerRhs__detailTitleRow--deadline'>
                        <h3 className='LongxiaoduLedgerRhs__detailDeadline'>
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.reporting_deadline'
                                defaultMessage='完成时限：{date}'
                                values={{date: taskDeadlineText}}
                            />
                        </h3>
                    </div>
                </div>

                <div className='LongxiaoduLedgerRhs__collaborators'>
                    <div className='LongxiaoduLedgerRhs__collaboratorsLabel'>
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.collaborators'
                            defaultMessage='协作者'
                        />
                    </div>
                    <div className='LongxiaoduLedgerRhs__collaboratorList'>
                        {collaborators.map((person) => (
                            <CollaboratorCard
                                key={person.id}
                                person={person}
                            />
                        ))}
                    </div>
                </div>

                {flowSlot}
            </div>

            <section
                className={classNames('LongxiaoduLedgerRhs__fillSection', {
                    'LongxiaoduLedgerRhs__fillSection--readonly': isReadOnly,
                })}
                aria-labelledby='longxiaodu-ledger-fill-heading'
            >
                <div className='LongxiaoduLedgerRhs__fillHeader'>
                    <h3
                        id='longxiaodu-ledger-fill-heading'
                        className='LongxiaoduLedgerRhs__fillTitle'
                    >
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.fill.title'
                            defaultMessage='本次填报'
                        />
                    </h3>
                    <p className='LongxiaoduLedgerRhs__fieldsHint'>
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.field.hint'
                            defaultMessage='请结合最新进展更新以下填报内容'
                        />
                    </p>
                </div>
                <div
                    className={classNames('LongxiaoduLedgerRhs__fields', {
                        'LongxiaoduLedgerRhs__fields--readonly': isReadOnly,
                    })}
                >
                    <LedgerAttachmentPanel
                        key={`${item.recordId}:${attachmentWorksetVersion || 'pending'}`}
                        worksetVersion={attachmentWorksetVersion || 'pending'}
                        userId={currentUser?.id || ''}
                        recordId={item.recordId}
                        editable={!isReadOnly && draft.ready && !actionBusy && !submitting && !savingDraft}
                        initialAttachments={item.attachments ?? []}
                        initialDraftAttachments={item.draftAttachments ?? []}
                        serverAttachments={draft.serverAttachments}
                        saveDraftAttachments={draft.saveAttachments}
                        onWorksetChange={handleAttachmentsChange}
                        onSaveWorksetReady={handleSaveWorksetReady}
                    />

                    <FieldBlock
                        label={formatMessage({
                            id: 'longxiaodu_ledger_rhs.field.progress',
                            defaultMessage: '进度评价',
                        })}
                        required={true}
                        readOnly={isReadOnly || !draft.ready || busy}
                    >
                        <div
                            className={classNames('LongxiaoduLedgerRhs__progressGroup', {
                                'LongxiaoduLedgerRhs__progressGroup--readonly': isReadOnly,
                            })}
                            role='radiogroup'
                            aria-label={formatMessage({
                                id: 'longxiaodu_ledger_rhs.field.progress',
                                defaultMessage: '进度评价',
                            })}
                            aria-readonly={isReadOnly}
                        >
                            {PROGRESS_OPTIONS.map((option) => {
                                const active = form.progress === option.value;

                                // 归档预览：只展示当前进度评价，不再提供可点选项
                                if (isReadOnly && !active) {
                                    return null;
                                }
                                return (
                                    <button
                                        key={option.value}
                                        type='button'
                                        role='radio'
                                        aria-checked={active}
                                        disabled={isReadOnly || !draft.ready || busy}
                                        className={classNames('LongxiaoduLedgerRhs__progressBtn', {
                                            'LongxiaoduLedgerRhs__progressBtn--active': active,
                                            'LongxiaoduLedgerRhs__progressBtn--readonly': isReadOnly,
                                        })}
                                        onClick={isReadOnly || !draft.ready || busy ? undefined : () => handleProgressChange(option.value)}
                                    >
                                        <FormattedMessage
                                            id={option.labelId}
                                            defaultMessage={option.defaultMessage}
                                        />
                                    </button>
                                );
                            })}
                        </div>
                    </FieldBlock>

                    {form.progress === 'delayed' && (
                        <FieldBlock
                            label={formatMessage({
                                id: 'longxiaodu_ledger_rhs.field.lag_reason',
                                defaultMessage: '滞后原因',
                            })}
                            required={true}
                            readOnly={isReadOnly || !draft.ready || busy}
                        >
                            <AutoGrowTextarea
                                value={form.lagReason}
                                placeholder={formatMessage({
                                    id: 'longxiaodu_ledger_rhs.field.lag_reason.placeholder',
                                    defaultMessage: '请填写滞后原因',
                                })}
                                readOnly={isReadOnly || !draft.ready || busy}
                                onChange={(value) => updateField('lagReason', value)}
                            />
                        </FieldBlock>
                    )}

                    <FieldBlock
                        label={formatMessage({
                            id: 'longxiaodu_ledger_rhs.field.implementation',
                            defaultMessage: '部门反馈工作落实情况',
                        })}
                        required={true}
                        hint={form.progress === 'done' ? formatMessage({
                            id: 'longxiaodu_ledger_rhs.progress.done.hint',
                            defaultMessage: '请在“部门反馈工作落实情况”字段中填写充分的说明，从而证明该事项确被落实。',
                        }) : undefined}
                        showAi={!isReadOnly}
                        readOnly={isReadOnly || !draft.ready || busy}
                        aiDisabled={!form.implementation.trim()}
                        onAiClick={(event) => handleOpenPolish('implementation', event)}
                    >
                        <AutoGrowTextarea
                            value={form.implementation}
                            placeholder={formatMessage({
                                id: 'longxiaodu_ledger_rhs.field.implementation.placeholder',
                                defaultMessage: '填写本阶段已完成的工作',
                            })}
                            readOnly={isReadOnly || !draft.ready || busy}
                            onChange={(value) => updateField('implementation', value)}
                        />
                    </FieldBlock>

                    <FieldBlock
                        label={formatMessage({
                            id: 'longxiaodu_ledger_rhs.field.difficulties',
                            defaultMessage: '部门反馈存在困难问题',
                        })}
                        required={true}
                        showAi={!isReadOnly}
                        readOnly={isReadOnly || !draft.ready || busy}
                        aiDisabled={!form.difficulties.trim()}
                        onAiClick={(event) => handleOpenPolish('difficulties', event)}
                    >
                        <AutoGrowTextarea
                            value={form.difficulties}
                            placeholder={formatMessage({
                                id: 'longxiaodu_ledger_rhs.field.difficulties.placeholder',
                                defaultMessage: '没有困难可填写“无”',
                            })}
                            readOnly={isReadOnly || !draft.ready || busy}
                            onChange={(value) => updateField('difficulties', value)}
                        />
                    </FieldBlock>

                    <FieldBlock
                        label={formatMessage({
                            id: 'longxiaodu_ledger_rhs.field.next_plan',
                            defaultMessage: '部门反馈下一步工作计划',
                        })}
                        required={true}
                        showAi={!isReadOnly}
                        readOnly={isReadOnly || !draft.ready || busy}
                        aiDisabled={!form.nextPlan.trim()}
                        onAiClick={(event) => handleOpenPolish('nextPlan', event)}
                    >
                        <AutoGrowTextarea
                            value={form.nextPlan}
                            placeholder={formatMessage({
                                id: 'longxiaodu_ledger_rhs.field.next_plan.placeholder',
                                defaultMessage: '填写下一步计划与预计动作',
                            })}
                            readOnly={isReadOnly || !draft.ready || busy}
                            onChange={(value) => updateField('nextPlan', value)}
                        />
                    </FieldBlock>

                    <FieldBlock
                        label={formatMessage({
                            id: 'longxiaodu_ledger_rhs.field.expected_date',
                            defaultMessage: '预计完成时间',
                        })}
                        required={true}
                    >
                        {isReadOnly || !draft.ready || busy ? (
                            <div className='LongxiaoduLedgerRhs__datePicker LongxiaoduLedgerRhs__datePicker--readonly'>
                                <div
                                    className='date-time-input'
                                    role='text'
                                    aria-readonly={true}
                                >
                                    {expectedDateDisplay ? (
                                        <span className='date-time-input__value'>{expectedDateDisplay}</span>
                                    ) : (
                                        <span className='LongxiaoduLedgerRhs__datePlaceholder'>
                                            {formatMessage({
                                                id: 'longxiaodu_ledger_rhs.field.expected_date.empty',
                                                defaultMessage: '未填写',
                                            })}
                                        </span>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <div className='LongxiaoduLedgerRhs__datePicker'>
                                <DatePicker
                                    isPopperOpen={isDatePickerOpen}
                                    handlePopperOpenState={setIsDatePickerOpen}
                                    locale={locale}
                                    icon={<CalendarIcon/>}
                                    value={expectedDateDisplay || undefined}
                                    datePickerProps={{
                                        mode: 'single',
                                        selected: expectedDateValue || undefined,
                                        defaultMonth: expectedDateValue || undefined,
                                        onSelect: handleDateSelect,
                                        captionLayout: 'dropdown',
                                        fromYear: dateYearRange.fromYear,
                                        toYear: dateYearRange.toYear,
                                    }}
                                >
                                    <span className='LongxiaoduLedgerRhs__datePlaceholder'>
                                        {formatMessage({
                                            id: 'longxiaodu_ledger_rhs.field.expected_date.placeholder',
                                            defaultMessage: '预计时间',
                                        })}
                                    </span>
                                </DatePicker>
                            </div>
                        )}
                    </FieldBlock>

                </div>
            </section>

            {capabilities.error && <p role='alert'>{capabilities.error}</p>}
            {draft.error && <p role='alert'>{draft.error}</p>}
            {actionFeedback && !reasonAction && <p role='alert'>{actionFeedback}</p>}
            {refreshFailed && (
                <div role='alert'>
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.action.refresh_failed'
                        defaultMessage='操作已完成，台账刷新失败。'
                    />
                    <Button onClick={refreshAfterAction}>
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.action.refresh_retry'
                            defaultMessage='重试刷新台账'
                        />
                    </Button>
                </div>
            )}
            {footerContainer ? createPortal(footer, footerContainer) : footer}
            {reasonAction && (
                <ActionReasonModal
                    action={reasonAction}
                    targets={capabilities.data?.reject_target_names || []}
                    busy={actionBusy}
                    feedback={actionFeedback}
                    onClose={() => setReasonAction(null)}
                    onConfirm={handleReasonConfirm}
                />
            )}

            {assignRole && (
                <AssignCollaboratorModal
                    open={true}
                    role={assignRole}
                    taskTitle={item.title}
                    taskCode={item.id}
                    confirming={assignConfirming}
                    initialSelectedName={
                        assigningPerson && !isCollaboratorUnassigned(assigningPerson) ? assigningPerson.name : undefined
                    }
                    onClose={handleCloseAssign}
                    onConfirm={handleConfirmAssign}
                />
            )}

            {polishField && (
                <LongxiaoduPolishModal
                    open={true}
                    recordId={item.recordId}
                    fieldKey={polishField}
                    fieldLabel={polishFieldLabel}
                    originalText={form[polishField]}
                    anchorEl={polishAnchorEl}
                    onClose={handleClosePolish}
                    onAdopt={handleAdoptPolish}
                />
            )}

            {confirmOpen && createPortal(
                <div
                    className='LongxiaoduLedgerRhs__confirmOverlay'
                    role='presentation'
                    onClick={handleCloseConfirm}
                >
                    <div
                        className='LongxiaoduLedgerRhs__confirmModal'
                        role='dialog'
                        aria-modal={true}
                        aria-labelledby='longxiaodu-ledger-confirm-title'
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className='LongxiaoduLedgerRhs__confirmHeader'>
                            <h2
                                id='longxiaodu-ledger-confirm-title'
                                className='LongxiaoduLedgerRhs__confirmTitle'
                            >
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.confirm.title'
                                    defaultMessage={isSupervisor ? '确认审核通过' : '确认提交'}
                                />
                            </h2>
                            <button
                                type='button'
                                className='LongxiaoduLedgerRhs__confirmClose'
                                onClick={handleCloseConfirm}
                                disabled={submitting}
                                aria-label={formatMessage({
                                    id: 'longxiaodu_ledger_rhs.confirm.close',
                                    defaultMessage: '关闭',
                                })}
                            >
                                <i className='icon icon-close'/>
                            </button>
                        </div>
                        <div className='LongxiaoduLedgerRhs__confirmBody'>
                            <p className='LongxiaoduLedgerRhs__confirmMessage'>
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.confirm.message'
                                    defaultMessage='确认提交当前跟进填报内容吗？提交后将保存至督办台账。'
                                />
                            </p>
                        </div>
                        <div className='LongxiaoduLedgerRhs__confirmFooter'>
                            <button
                                type='button'
                                className='LongxiaoduLedgerRhs__confirmCancel'
                                onClick={handleCloseConfirm}
                                disabled={submitting}
                            >
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.confirm.cancel'
                                    defaultMessage='取消'
                                />
                            </button>
                            <button
                                type='button'
                                className='LongxiaoduLedgerRhs__confirmOk'
                                onClick={handleConfirmSubmit}
                                disabled={submitting}
                            >
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.confirm.ok'
                                    defaultMessage={isSupervisor ? '确认审核通过' : '确认提交'}
                                />
                            </button>
                        </div>
                    </div>
                </div>,
                document.body,
            )}
        </section>
    );
}

function FieldBlock({
    label,
    hint,
    required,
    showAi,
    readOnly,
    aiDisabled,
    onAiClick,
    children,
}: {
    label: string;
    hint?: string;
    required?: boolean;
    showAi?: boolean;
    readOnly?: boolean;
    aiDisabled?: boolean;
    onAiClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
    children: React.ReactNode;
}) {
    const {formatMessage} = useIntl();

    return (
        <div
            className={classNames('LongxiaoduLedgerRhs__field', {
                'LongxiaoduLedgerRhs__field--readonly': readOnly,
            })}
        >
            <div className='LongxiaoduLedgerRhs__fieldHeader'>
                <span className='LongxiaoduLedgerRhs__fieldLabel'>
                    {label}
                    {required && <em className='LongxiaoduLedgerRhs__required'>{'*'}</em>}
                </span>
                {hint && <p className='LongxiaoduLedgerRhs__fieldsHint LongxiaoduLedgerRhs__fieldHeaderHint'>{hint}</p>}
            </div>
            {showAi ? (
                <div className='LongxiaoduLedgerRhs__inputWithAi'>
                    {children}
                    <button
                        type='button'
                        className={classNames('LongxiaoduLedgerRhs__aiBtn', {
                            'LongxiaoduLedgerRhs__aiBtn--disabled': aiDisabled,
                        })}
                        aria-label={formatMessage({
                            id: 'longxiaodu_ledger_rhs.polish_modal.trigger',
                            defaultMessage: '润色',
                        })}
                        disabled={aiDisabled}
                        onClick={onAiClick}
                    >
                        <AiAssistIcon/>
                    </button>
                </div>
            ) : readOnly ? (
                <div className='LongxiaoduLedgerRhs__inputWithAi LongxiaoduLedgerRhs__inputWithAi--readonly'>
                    {children}
                </div>
            ) : children}
        </div>
    );
}

export default React.memo(LongxiaoduLedgerItemDetail);
