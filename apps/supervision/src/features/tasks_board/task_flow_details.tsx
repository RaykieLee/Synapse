// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import moment from 'moment-timezone';
import React, {useEffect, useId, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';

import {Button} from '@mattermost/shared/components/button';

import flowDetailArrow from 'components/longxiaodu_ledger_rhs/assets/flow-detail-arrow.svg';
import {attachmentFileIcon, formatAttachmentBytes} from 'components/longxiaodu_ledger_rhs/ledger_attachments';

import {fetchLedgerAttachmentDownloadUrl} from 'client/supervision_teable_client';
import type {
    BoardTaskFlowDetailAction,
    BoardTaskFlowDetailGroup,
    TeableAttachment,
} from 'client/supervision_teable_client';

import 'components/longxiaodu_ledger_rhs/follow_history.scss';

type TaskFlowDetailsViewProps = {
    group: BoardTaskFlowDetailGroup | null;
    loading: boolean;
    error: string;
    hidden?: boolean;
};

const FLOW_ACTIONS: Record<string, {id: string; defaultMessage: string; tone: string}> = {
    记录创建: {id: 'tasks.flow.action.dispatch', defaultMessage: '下发', tone: 'brand'},
    转办: {id: 'tasks.flow.action.transfer', defaultMessage: '转办', tone: 'brand'},
    撤回: {id: 'tasks.flow.action.withdraw', defaultMessage: '撤回', tone: 'neutral'},
    驳回: {id: 'tasks.flow.action.reject', defaultMessage: '驳回', tone: 'warning'},
    超时转逾期: {id: 'tasks.flow.action.overdue', defaultMessage: '超时转逾期', tone: 'danger'},
    归档: {id: 'tasks.flow.action.archive', defaultMessage: '归档', tone: 'neutral'},
};

type SnapshotField = {
    id: string;
    label: string;
    value: string | null | undefined;
};

type FlowFilter = 'all' | 'submission';

const FLOW_FILTERS: Array<{value: FlowFilter; id: string; defaultMessage: string}> = [
    {value: 'all', id: 'tasks.flow.filter.all', defaultMessage: '全部'},
    {value: 'submission', id: 'tasks.flow.filter.submission', defaultMessage: '仅填报'},
];

function textOf(value: string | null | undefined): string {
    return value?.trim() || '';
}

function isSubmissionAction(action: BoardTaskFlowDetailAction): boolean {
    return action.action_type === '节点提交' || action.action_type === 'submit';
}

function hasSnapshotContent(action: BoardTaskFlowDetailAction): boolean {
    return [
        action.estimated_completion_time,
        action.overall_situation,
        action.problem_and_difficulty,
        action.next_step_work_plan,
        action.lag_reason,
    ].some((value) => textOf(value) !== '');
}

function businessTime(value: string | null | undefined, format: string) {
    const time = moment.tz(
        textOf(value),
        [moment.ISO_8601, 'YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DD HH:mm', 'YYYY-MM-DD'],
        true,
        'Asia/Shanghai',
    );
    return time.isValid() ? time.format(format) : textOf(value) || '—';
}

function flowKey(action: BoardTaskFlowDetailAction, index: number) {
    return action.flow_no || `${action.action_type}-${action.operated_at}-${index}`;
}

function matchesFlowFilter(action: BoardTaskFlowDetailAction, filter: FlowFilter): boolean {
    switch (filter) {
    case 'submission':
        return isSubmissionAction(action);
    default:
        return true;
    }
}

function actionName(
    action: BoardTaskFlowDetailAction,
    formatMessage: ReturnType<typeof useIntl>['formatMessage'],
): {label: string; tone: string} {
    if (isSubmissionAction(action)) {
        const isApproval = action.operator_role === '督办人';
        return isApproval ?
            {label: formatMessage({id: 'tasks.flow.action.approval', defaultMessage: '审核'}), tone: 'success'} :
            {label: formatMessage({id: 'tasks.flow.action.submit', defaultMessage: '填报'}), tone: 'success'};
    }

    const descriptor = FLOW_ACTIONS[textOf(action.action_type)];
    return descriptor ?
        {label: formatMessage(descriptor), tone: descriptor.tone} :
        {label: textOf(action.action_type) || formatMessage({id: 'tasks.flow.action.unknown', defaultMessage: '流程操作'}), tone: 'neutral'};
}

function FlowAttachmentList({recordId, attachments, collapsible = true}: {
    recordId: string;
    attachments: TeableAttachment[];
    collapsible?: boolean;
}) {
    const {formatMessage} = useIntl();
    const [downloadingFileId, setDownloadingFileId] = useState('');
    const [downloadError, setDownloadError] = useState(false);
    const [expanded, setExpanded] = useState(!collapsible);
    const attachmentDetailsId = useId();

    const download = async (attachment: TeableAttachment) => {
        if (!recordId || downloadingFileId) {
            return;
        }

        setDownloadingFileId(attachment.fileId);
        setDownloadError(false);
        try {
            const result = await fetchLedgerAttachmentDownloadUrl(recordId, attachment.fileId);
            if (!result.ok || !result.downloadUrl) {
                throw new Error('Download URL unavailable');
            }
            const link = document.createElement('a');
            link.href = result.downloadUrl;
            link.download = attachment.fileName;
            document.body.appendChild(link);
            link.click();
            link.remove();
        } catch {
            setDownloadError(true);
        } finally {
            setDownloadingFileId('');
        }
    };

    return (
        <section
            className='TasksPage__flowAttachments'
            aria-label={formatMessage({id: 'tasks.flow.attachments.aria', defaultMessage: '提交附件'})}
        >
            <div className='TasksPage__flowAttachmentsHeader'>
                <h5 className='TasksPage__flowAttachmentsTitle'>
                    <FormattedMessage
                        id='tasks.flow.attachments.count'
                        defaultMessage='附件 {count} 份'
                        values={{count: attachments.length}}
                    />
                </h5>
                {collapsible && (
                    <Button
                        type='button'
                        emphasis='tertiary'
                        size='sm'
                        className='TasksPage__flowAttachmentToggle'
                        aria-controls={attachmentDetailsId}
                        aria-expanded={expanded}
                        onClick={() => setExpanded((previous) => !previous)}
                    >
                        {expanded ? (
                            <FormattedMessage
                                id='tasks.flow.attachments.collapse_details'
                                defaultMessage='收起附件'
                            />
                        ) : (
                            <FormattedMessage
                                id='tasks.flow.attachments.expand_details'
                                defaultMessage='展开附件'
                            />
                        )}
                        <img
                            className={classNames('TasksPage__flowAttachmentArrow', {
                                'TasksPage__flowAttachmentArrow--expanded': expanded,
                            })}
                            src={flowDetailArrow}
                            alt=''
                        />
                    </Button>
                )}
            </div>
            <div
                id={attachmentDetailsId}
                className='TasksPage__flowAttachmentDetails'
                hidden={collapsible && !expanded}
            >
                <ul className='TasksPage__flowAttachmentList'>
                    {attachments.map((attachment) => {
                        const downloading = downloadingFileId === attachment.fileId;
                        return (
                            <li
                                key={attachment.fileId}
                                className='TasksPage__flowAttachment'
                            >
                                <img
                                    className='TasksPage__flowAttachmentIcon'
                                    src={attachmentFileIcon(attachment.fileName)}
                                    alt=''
                                    width={24}
                                    height={24}
                                />
                                <span
                                    className='TasksPage__flowAttachmentName'
                                    title={attachment.fileName}
                                >
                                    {attachment.fileName}
                                </span>
                                <span className='TasksPage__flowAttachmentSize'>
                                    {formatAttachmentBytes(attachment.sizeBytes)}
                                </span>
                                <Button
                                    type='button'
                                    emphasis='tertiary'
                                    size='sm'
                                    className='TasksPage__flowAttachmentDownload'
                                    aria-label={`${formatMessage({id: 'tasks.flow.attachments.download', defaultMessage: '下载'})} ${attachment.fileName}`}
                                    disabled={!recordId || Boolean(downloadingFileId)}
                                    onClick={() => download(attachment)}
                                >
                                    {downloading ? (
                                        <FormattedMessage
                                            id='tasks.flow.attachments.downloading'
                                            defaultMessage='下载中'
                                        />
                                    ) : (
                                        <FormattedMessage
                                            id='tasks.flow.attachments.download'
                                            defaultMessage='下载'
                                        />
                                    )}
                                </Button>
                            </li>
                        );
                    })}
                </ul>
                {downloadError && (
                    <p
                        className='TasksPage__flowAttachmentError'
                        role='alert'
                    >
                        <FormattedMessage
                            id='tasks.flow.attachments.download_error'
                            defaultMessage='附件下载失败，请重试。'
                        />
                    </p>
                )}
            </div>
        </section>
    );
}

function FlowAttachmentSnapshot({
    action,
    recordId,
    attachmentsVisible,
}: {
    action: BoardTaskFlowDetailAction;
    recordId: string;
    attachmentsVisible: boolean;
}) {
    const attachments = Array.isArray(action.attachments) ? action.attachments : [];
    const hasAttachmentSnapshot = action.attachment_snapshot_status === '有附件' ||
        action.attachment_snapshot_status === '附件列表为空' || attachments.length > 0;

    if (!isSubmissionAction(action) || !hasAttachmentSnapshot) {
        return null;
    }

    if (!attachmentsVisible && (action.attachment_snapshot_status === '有附件' || attachments.length > 0)) {
        return (
            <p className='TasksPage__flowAttachmentNotice'>
                <FormattedMessage
                    id='tasks.flow.attachments.restricted'
                    defaultMessage='附件仅事项协作者可查看'
                />
            </p>
        );
    }

    if (attachments.length > 0) {
        return (
            <FlowAttachmentList
                recordId={recordId}
                attachments={attachments}
                collapsible={false}
            />
        );
    }

    const isEmptySnapshot = action.attachment_snapshot_status === '附件列表为空';

    return (
        <p className='TasksPage__flowAttachmentNotice'>
            <FormattedMessage
                id={isEmptySnapshot ? 'tasks.flow.attachments.empty' : 'tasks.flow.attachments.unavailable'}
                defaultMessage={isEmptySnapshot ? '本次提交未附附件' : '附件列表暂不可用'}
            />
        </p>
    );
}

function FlowActionCard({action, group}: {
    action: BoardTaskFlowDetailAction;
    group: BoardTaskFlowDetailGroup;
}) {
    const {formatMessage} = useIntl();
    const detailsId = useId();
    const [expanded, setExpanded] = useState(true);
    const displayAction = actionName(action, formatMessage);
    const recipients = (action.recipient_names || []).map((name) => textOf(name)).filter(Boolean);
    const submission = isSubmissionAction(action);
    const hasSnapshot = submission || hasSnapshotContent(action);
    const attachmentsVisible = group.attachments_visible === true;
    const snapshotFields: SnapshotField[] = [
        {
            id: 'progress',
            label: formatMessage({id: 'tasks.flow.field.progress', defaultMessage: '进度评价'}),
            value: action.progress_evaluation,
        },
        ...(action.progress_evaluation === '已滞后' && textOf(action.lag_reason) ? [{
            id: 'lag_reason',
            label: formatMessage({id: 'tasks.flow.field.lag_reason', defaultMessage: '滞后原因'}),
            value: action.lag_reason,
        }] : []),
        {
            id: 'completion',
            label: formatMessage({id: 'ledger.history.design.estimated', defaultMessage: '预计完成'}),
            value: businessTime(action.estimated_completion_time, 'YYYY-MM-DD'),
        },
        {
            id: 'situation',
            label: formatMessage({id: 'tasks.flow.field.situation', defaultMessage: '落实情况'}),
            value: action.overall_situation,
        },
        {
            id: 'problem',
            label: formatMessage({id: 'tasks.flow.field.problem', defaultMessage: '困难问题'}),
            value: action.problem_and_difficulty,
        },
        {
            id: 'plan',
            label: formatMessage({id: 'tasks.flow.field.plan', defaultMessage: '下一步计划'}),
            value: action.next_step_work_plan,
        },
    ];

    return (
        <li className='TasksPage__flowItem'>
            <span
                className='TasksPage__flowMarker'
                aria-hidden='true'
            />
            <article className='TasksPage__flowCard'>
                <header className='TasksPage__flowCardHeader'>
                    <div className='FollowHistory__identity'>
                        <strong>
                            {textOf(action.operator_name) || textOf(action.operator_role) || '—'}
                        </strong>
                        {textOf(action.operator_name) && textOf(action.operator_role) && (
                            <span>{action.operator_role}</span>
                        )}
                        <h3 className={`FollowHistory__action FollowHistory__action--${displayAction.tone}`}>
                            {displayAction.label}
                        </h3>
                    </div>
                    <time
                        className='TasksPage__flowTime'
                        dateTime={textOf(action.operated_at) || undefined}
                    >
                        {businessTime(action.operated_at, 'MM月DD日 HH:mm')}
                    </time>
                </header>
                {!submission && recipients.length > 0 && (
                    <div className='TasksPage__flowEventMeta'>
                        <FormattedMessage
                            id='tasks.flow.transfer_to'
                            defaultMessage='转至{recipients}'
                            values={{recipients: recipients.join('、')}}
                        />
                    </div>
                )}
                <div className='FollowHistory__detailHead'>
                    <strong>
                        <FormattedMessage
                            id={submission ? 'ledger.history.snapshot' : 'ledger.history.note'}
                            defaultMessage={submission ? '填报内容' : '记录说明'}
                        />
                    </strong>
                    <Button
                        type='button'
                        emphasis='tertiary'
                        size='sm'
                        className='FollowHistory__detailToggle'
                        aria-expanded={expanded}
                        aria-controls={detailsId}
                        onClick={() => setExpanded((previous) => !previous)}
                    >
                        <FormattedMessage
                            id={expanded ? 'ledger.history.design.collapse_detail' : 'ledger.history.design.expand_detail'}
                            defaultMessage={expanded ? '收起' : '展开'}
                        />
                        <img
                            className={classNames('FollowHistory__detailArrow', {
                                'FollowHistory__detailArrow--expanded': expanded,
                            })}
                            src={flowDetailArrow}
                            alt=''
                        />
                    </Button>
                </div>
                <div
                    id={detailsId}
                    className='TasksPage__flowExpandedDetails'
                    hidden={!expanded}
                >
                    {expanded && (
                        <>
                            {hasSnapshot && (
                                <dl className='FollowHistory__snapshot'>
                                    {snapshotFields.map((field) => (
                                        <FlowSnapshotField
                                            key={field.id}
                                            field={field}
                                        />
                                    ))}
                                </dl>
                            )}
                            {action.action_type === '驳回' && action.rejection_reason && (
                                <div className='TasksPage__flowReason'>
                                    {action.rejection_round != null && action.rejection_round > 0 && (
                                        <strong>
                                            <FormattedMessage
                                                id='tasks.flow.rejection_round'
                                                defaultMessage='第 {round} 次驳回'
                                                values={{round: action.rejection_round}}
                                            />
                                        </strong>
                                    )}
                                    <p>
                                        <strong>
                                            <FormattedMessage
                                                id='tasks.flow.rejection_reason'
                                                defaultMessage='驳回原因：'
                                            />
                                        </strong>
                                        {action.rejection_reason}
                                    </p>
                                </div>
                            )}
                            {action.action_type === '撤回' && action.withdraw_reason && (
                                <p className='TasksPage__flowReason'>
                                    <strong>
                                        <FormattedMessage
                                            id='tasks.flow.withdraw_reason'
                                            defaultMessage='撤回原因：'
                                        />
                                    </strong>
                                    {action.withdraw_reason}
                                </p>
                            )}
                            <FlowTransitions action={action}/>
                            <FlowAttachmentSnapshot
                                action={action}
                                recordId={group.record_id}
                                attachmentsVisible={attachmentsVisible}
                            />
                        </>
                    )}
                </div>
            </article>
        </li>
    );
}

function FlowSnapshotField({field}: {field: SnapshotField}) {
    const value = textOf(field.value) || '—';

    return (
        <div className={field.id === 'progress' ? 'FollowHistory__progress' : undefined}>
            <dt>{field.label}</dt>
            <dd>{value}</dd>
        </div>
    );
}

function FlowTransitions({action}: {action: BoardTaskFlowDetailAction}) {
    const transitions = [
        {
            id: 'matter',
            label: (
                <FormattedMessage
                    id='tasks.flow.matter_status'
                    defaultMessage='事项状态'
                />
            ),
            before: action.before_matter_status,
            after: action.after_matter_status,
        },
        {
            id: 'node',
            label: (
                <FormattedMessage
                    id='tasks.flow.node_status'
                    defaultMessage='节点状态'
                />
            ),
            before: action.before_node_status,
            after: action.after_node_status,
        },
    ].filter(({before, after}) => textOf(before) || textOf(after));

    if (transitions.length === 0) {
        return null;
    }

    return (
        <dl className='FollowHistory__snapshot TasksPage__flowTransitions'>
            {transitions.map(({id, label, before, after}) => {
                const beforeStatus = textOf(before);
                const afterStatus = textOf(after);
                const unchanged = beforeStatus === afterStatus;
                return (
                    <div key={id}>
                        <dt>{label}</dt>
                        <dd>
                            {unchanged ? (
                                afterStatus || '—'
                            ) : (
                                <>
                                    <span>{beforeStatus || '—'}</span>
                                    <span aria-hidden='true'>{'→'}</span>
                                    <span>{afterStatus || '—'}</span>
                                </>
                            )}
                        </dd>
                    </div>
                );
            })}
        </dl>
    );
}

export default function TaskFlowDetailsView({group, loading, error, hidden}: TaskFlowDetailsViewProps) {
    const {formatMessage} = useIntl();
    const [filter, setFilter] = useState<FlowFilter>('all');
    const actions = group?.flow_details || [];
    const filteredActions = actions.map((action, index) => ({action, index})).
        filter(({action}) => matchesFlowFilter(action, filter));

    useEffect(() => {
        setFilter('all');
    }, [group?.record_id]);

    return (
        <section
            className='FollowHistory TasksPage__flowPanel'
            aria-label={formatMessage({id: 'tasks.flow.aria', defaultMessage: '协作记录详情'})}
            hidden={hidden}
        >
            {!loading && !error && group && actions.length > 0 && (
                <nav
                    className='TasksPage__flowFilters'
                    aria-label={formatMessage({id: 'tasks.flow.filters.aria', defaultMessage: '筛选协作记录'})}
                >
                    {FLOW_FILTERS.map(({value, id, defaultMessage}) => (
                        <Button
                            key={value}
                            type='button'
                            emphasis='tertiary'
                            size='sm'
                            className={classNames('TasksPage__flowFilter', {
                                'TasksPage__flowFilter--active': filter === value,
                            })}
                            aria-pressed={filter === value}
                            onClick={() => setFilter(value)}
                        >
                            <FormattedMessage
                                id={id}
                                defaultMessage={defaultMessage}
                            />
                        </Button>
                    ))}
                </nav>
            )}
            {loading && (
                <div
                    className='TasksPage__stateTip'
                    role='status'
                >
                    <FormattedMessage
                        id='tasks.flow.loading'
                        defaultMessage='协作记录加载中…'
                    />
                </div>
            )}
            {error && (
                <div
                    className='TasksPage__stateTip TasksPage__stateTip--error'
                    role='alert'
                >
                    {error}
                </div>
            )}
            {!loading && !error && group && filteredActions.length === 0 && (
                <div className='TasksPage__stateTip'>
                    {actions.length === 0 ? (
                        <FormattedMessage
                            id='tasks.flow.empty'
                            defaultMessage='该批次暂无协作记录'
                        />
                    ) : (
                        <FormattedMessage
                            id='tasks.flow.filter.empty'
                            defaultMessage='暂无符合条件的流转记录'
                        />
                    )}
                </div>
            )}
            {!loading && !error && group && filteredActions.length > 0 && (
                <ol className='TasksPage__flowList'>
                    {filteredActions.map(({action, index}) => {
                        const actionId = `${group.record_id}-${flowKey(action, index)}`;
                        return (
                            <FlowActionCard
                                key={actionId}
                                action={action}
                                group={group}
                            />
                        );
                    })}
                </ol>
            )}
        </section>
    );
}

export function FollowUpAttachmentList({recordId, attachments}: {recordId: string; attachments: TeableAttachment[]}) {
    if (attachments.length === 0) {
        return null;
    }
    return (
        <FlowAttachmentList
            recordId={recordId}
            attachments={attachments}
            collapsible={true}
        />
    );
}
