// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import moment from 'moment-timezone';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';
import type {IntlShape} from 'react-intl';

import {Button} from '@mattermost/shared/components/button';

import {fetchFollowHistory, fetchLedgerAttachmentDownloadUrl} from 'client/supervision_teable_client';
import type {TeableAttachment, TeableFollowHistoryRecord} from 'client/supervision_teable_client';

import flowConnectorActive from './assets/flow-connector-active.svg';
import flowConnector from './assets/flow-connector.svg';
import flowDetailArrow from './assets/flow-detail-arrow.svg';
import flowNavArrow from './assets/flow-nav-arrow.svg';
import {attachmentFileIcon, formatAttachmentBytes, shortenFileName} from './ledger_attachments';

import './follow_history.scss';

type Props = {
    recordId: string;
    userId: string;
    refreshVersion: number;
};

// Match the timeline's horizontal padding in follow_history.scss.
const TIMELINE_SCROLL_INSET = 2;
const EMPTY_VALUE = '—';

const ACTIONS = new Map<string, {id: string; defaultMessage: string; tone: string}>([
    ['记录创建', {id: 'ledger.history.action.create', defaultMessage: '创建', tone: 'brand'}],
    ['节点提交', {id: 'ledger.history.action.submit', defaultMessage: '提交', tone: 'success'}],
    ['转办', {id: 'ledger.history.action.transfer', defaultMessage: '转办', tone: 'brand'}],
    ['撤回', {id: 'ledger.history.action.withdraw', defaultMessage: '撤回', tone: 'neutral'}],
    ['驳回', {id: 'ledger.history.action.reject', defaultMessage: '驳回', tone: 'warning'}],
    ['超时转逾期', {id: 'ledger.history.action.overdue', defaultMessage: '逾期', tone: 'danger'}],
    ['归档', {id: 'ledger.history.action.archive', defaultMessage: '归档', tone: 'neutral'}],
]);

function rejectionRound(round: number) {
    const digits = '零一二三四五六七八九';
    if (round < 10) {
        return digits[round];
    }
    if (round < 100) {
        const tens = Math.floor(round / 10);
        const units = round % 10;
        return `${tens === 1 ? '' : digits[tens]}十${units ? digits[units] : ''}`;
    }
    return String(round);
}

function actionLabel(record: TeableFollowHistoryRecord, format: IntlShape['formatMessage']) {
    if (record.action_type === '节点提交' && record.operator_role === '督办人' &&
        record.after_matter_status === '已审核' && record.after_node_status === '督办人已审核') {
        return format({id: 'ledger.history.action.approved', defaultMessage: '审核通过'});
    }
    if (record.action_type === '驳回' && record.rejection_round !== null &&
        Number.isInteger(record.rejection_round) && record.rejection_round > 0) {
        return format(
            {id: 'ledger.history.action.reject_round', defaultMessage: '第{round}次驳回'},
            {round: rejectionRound(record.rejection_round)},
        );
    }
    const action = ACTIONS.get(record.action_type);
    return action ? format(action) : record.action_type;
}

function actionTone(record: TeableFollowHistoryRecord) {
    return ACTIONS.get(record.action_type)?.tone || 'neutral';
}

function businessTime(value: string, format: string) {
    const time = moment.tz(value, [moment.ISO_8601, 'YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DD HH:mm'], true, 'Asia/Shanghai');
    return time.isValid() ? time.format(format) : value || '—';
}

function operationTime(value: string) {
    return businessTime(value, 'YYYY-MM-DD HH:mm:ss');
}

function historyReason(
    record: TeableFollowHistoryRecord,
    format: (descriptor: {id: string; defaultMessage: string}) => string,
) {
    if (record.rejection_reason) {
        return {
            label: format({id: 'ledger.history.rejection', defaultMessage: '驳回原因'}),
            value: record.rejection_reason,
        };
    }
    if (record.withdraw_reason) {
        return {
            label: format({id: 'ledger.history.withdraw', defaultMessage: '撤回原因'}),
            value: record.withdraw_reason,
        };
    }
    return null;
}

function appendUnique(previous: TeableFollowHistoryRecord[], incoming: TeableFollowHistoryRecord[]) {
    const ids = new Set<string>();
    const flows = new Set<string>();
    return [...previous, ...incoming].filter((record) => {
        if ((record.record_id && ids.has(record.record_id)) || (record.flow_no && flows.has(record.flow_no))) {
            return false;
        }
        ids.add(record.record_id);
        flows.add(record.flow_no);
        return true;
    });
}

function HistorySession({recordId, refreshVersion}: Omit<Props, 'userId'>) {
    const {formatMessage} = useIntl();
    const [records, setRecords] = useState<TeableFollowHistoryRecord[]>([]);
    const [selectedId, setSelectedId] = useState('');
    const [expanded, setExpanded] = useState(false);
    const [nextSkip, setNextSkip] = useState(0);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(false);
    const generation = useRef(0);
    const pending = useRef(false);
    const timelineRef = useRef<HTMLOListElement>(null);

    const load = useCallback(async (skip: number, requestGeneration: number) => {
        pending.current = true;
        setLoading(true);
        setError(false);
        try {
            const data = await fetchFollowHistory(recordId, skip, 20);
            if (generation.current !== requestGeneration) {
                return;
            }
            setRecords((previous) => appendUnique(skip === 0 ? [] : previous, data.records));
            if (skip === 0) {
                setSelectedId(data.records[0]?.record_id || '');
            }

            // Advance by raw rows, since overlapping offset pages can contain duplicates.
            setNextSkip(data.skip + data.records.length);
            setTotal(data.records.length === 0 ? data.skip : data.total);
        } catch {
            if (generation.current === requestGeneration) {
                setError(true);
            }
        } finally {
            if (generation.current === requestGeneration) {
                pending.current = false;
                setLoading(false);
            }
        }
    }, [recordId]);

    useEffect(() => {
        const requestGeneration = ++generation.current;
        pending.current = false;
        setRecords([]);
        setSelectedId('');
        setExpanded(false);
        setNextSkip(0);
        setTotal(0);
        load(0, requestGeneration);
        return () => {
            generation.current = requestGeneration + 1;
        };
    }, [load, refreshVersion]);

    useEffect(() => {
        setExpanded(false);
    }, [selectedId]);

    const loadMore = useCallback(() => {
        if (!pending.current) {
            load(nextSkip, generation.current);
        }
    }, [load, nextSkip]);
    const selected = records.find((record) => record.record_id === selectedId);
    const selectedIndex = selected ? records.indexOf(selected) : -1;

    useEffect(() => {
        const timeline = timelineRef.current;
        const node = timeline?.querySelector<HTMLElement>('[aria-pressed="true"]');
        if (!timeline || !node) {
            return;
        }

        const viewport = timeline.getBoundingClientRect();
        const bounds = node.getBoundingClientRect();
        const safeLeft = viewport.left + TIMELINE_SCROLL_INSET;
        const safeRight = viewport.right - TIMELINE_SCROLL_INSET;

        // Round toward the scroll direction so fractional card edges stay inside the clip.
        if (bounds.left < safeLeft) {
            timeline.scrollLeft = Math.floor(timeline.scrollLeft + (bounds.left - safeLeft));
        } else if (bounds.right > safeRight) {
            timeline.scrollLeft = Math.ceil(timeline.scrollLeft + (bounds.right - safeRight));
        }
    }, [selectedId, records]);

    const selectRecord = useCallback((offset: number) => {
        setSelectedId((current) => {
            const index = records.findIndex((record) => record.record_id === current);
            const next = records[index + offset];
            return next?.record_id || current;
        });
    }, [records]);
    const toggleDetail = useCallback(() => {
        setExpanded((value) => !value);
    }, []);
    const title = formatMessage({id: 'ledger.history.title', defaultMessage: '流转记录'});
    const nodesLabel = formatMessage({id: 'ledger.history.nodes', defaultMessage: '流转节点'});

    return (
        <section
            className='FollowHistory'
            aria-label={title}
        >
            <div className='FollowHistory__header'>
                <div className='FollowHistory__heading'>
                    <h3>{title}</h3>
                    <span className='FollowHistory__hint'>
                        <FormattedMessage
                            id='ledger.history.order_hint'
                            defaultMessage='（从左到右，按最新到最旧排列）'
                        />
                    </span>
                </div>
                <span className='FollowHistory__srOnly'>
                    <FormattedMessage
                        id='ledger.history.count'
                        defaultMessage='{count}条'
                        values={{count: records.length}}
                    />
                </span>
                <div className='FollowHistory__nav'>
                    <Button
                        type='button'
                        emphasis='tertiary'
                        className='FollowHistory__navButton'
                        aria-label={formatMessage({id: 'ledger.history.prev', defaultMessage: '查看较新的流转记录'})}
                        disabled={selectedIndex <= 0}
                        onClick={() => selectRecord(-1)}
                    >
                        <img
                            className='FollowHistory__prevArrow'
                            src={flowNavArrow}
                            alt=''
                        />
                    </Button>
                    <span
                        className='FollowHistory__position'
                        aria-live='polite'
                        aria-atomic={true}
                    >
                        <span className='FollowHistory__srOnly'>
                            <FormattedMessage
                                id='ledger.history.position'
                                defaultMessage='当前记录 {current}/{total}'
                                values={{current: selectedIndex + 1, total: records.length}}
                            />
                        </span>
                        <span aria-hidden={true}>
                            <span className='FollowHistory__current'>{selectedIndex + 1}</span>
                            {'/'}{records.length}
                        </span>
                    </span>
                    <Button
                        type='button'
                        emphasis='tertiary'
                        className='FollowHistory__navButton'
                        aria-label={formatMessage({id: 'ledger.history.next', defaultMessage: '查看较早的流转记录'})}
                        disabled={selectedIndex < 0 || selectedIndex >= records.length - 1}
                        onClick={() => selectRecord(1)}
                    >
                        <img
                            className='FollowHistory__nextArrow'
                            src={flowNavArrow}
                            alt=''
                        />
                    </Button>
                </div>
            </div>
            <div className='FollowHistory__body'>
                {loading && (
                    <p role='status'>
                        <FormattedMessage
                            id='ledger.history.loading'
                            defaultMessage='正在加载流转记录…'
                        />
                    </p>
                )}
                {error && (
                    <div role='alert'>
                        <p>
                            <FormattedMessage
                                id='ledger.history.error'
                                defaultMessage='流转记录加载失败，请稍后重试'
                            />
                        </p>
                        <Button
                            type='button'
                            emphasis='tertiary'
                            onClick={loadMore}
                            disabled={loading}
                        >
                            <FormattedMessage
                                id='ledger.history.retry'
                                defaultMessage='重试'
                            />
                        </Button>
                    </div>
                )}
                {!loading && !error && records.length === 0 && (
                    <p>
                        <FormattedMessage
                            id='ledger.history.empty'
                            defaultMessage='暂无流转记录'
                        />
                    </p>
                )}
                {records.length > 0 && (
                    <ol
                        ref={timelineRef}
                        className='FollowHistory__timeline'
                        aria-label={nodesLabel}
                    >
                        {records.map((record, index) => (
                            <li key={record.record_id}>
                                <Button
                                    type='button'
                                    emphasis='tertiary'
                                    className={classNames('FollowHistory__node', {
                                        'FollowHistory__node--selected': record.record_id === selectedId,
                                        'FollowHistory__node--latest': index === 0,
                                    })}
                                    aria-pressed={record.record_id === selectedId}
                                    onClick={() => setSelectedId(record.record_id)}
                                >
                                    {index === 0 && (
                                        <span className='FollowHistory__latest'>
                                            <FormattedMessage
                                                id='ledger.history.latest'
                                                defaultMessage='最新'
                                            />
                                        </span>
                                    )}
                                    <span className='FollowHistory__identity'>
                                        <strong>{record.operator_name || record.operator_role || EMPTY_VALUE}</strong>
                                        {record.operator_name && (
                                            <span>{record.operator_role}</span>
                                        )}
                                        <em className={`FollowHistory__action FollowHistory__action--${actionTone(record)}`}>
                                            {actionLabel(record, formatMessage)}
                                        </em>
                                    </span>
                                    <time>{operationTime(record.operated_at)}</time>
                                </Button>
                                {index < records.length - 1 && (
                                    <span
                                        className='FollowHistory__connector'
                                        aria-hidden={true}
                                    >
                                        <img
                                            src={record.record_id === selectedId ? flowConnectorActive : flowConnector}
                                            alt=''
                                        />
                                    </span>
                                )}
                            </li>
                        ))}
                    </ol>
                )}
                {selected && (
                    <HistoryDetail
                        key={selected.record_id}
                        record={selected}
                        recordId={recordId}
                        expanded={expanded}
                        onToggle={toggleDetail}
                    />
                )}
                {!error && nextSkip < total && (
                    <Button
                        type='button'
                        emphasis='tertiary'
                        onClick={loadMore}
                        disabled={loading}
                    >
                        <FormattedMessage
                            id='ledger.history.more'
                            defaultMessage='加载更多'
                        />
                    </Button>
                )}
            </div>
        </section>
    );
}

function HistoryDetail({recordId, record, expanded, onToggle}: {
    recordId: string;
    record: TeableFollowHistoryRecord;
    expanded: boolean;
    onToggle: () => void;
}) {
    const {formatMessage} = useIntl();
    const reason = historyReason(record, formatMessage);
    const snapshot: Array<[string, string]> = [
        [formatMessage({id: 'ledger.history.progress', defaultMessage: '进度评价'}), record.progress_evaluation],
        ...(record.progress_evaluation.trim() === '已滞后' ? [[formatMessage({id: 'ledger.history.lag_reason', defaultMessage: '滞后原因'}), record.lag_reason || ''] as [string, string]] : []),
        [formatMessage({id: 'ledger.history.design.estimated', defaultMessage: '预计完成'}), businessTime(record.estimated_completion_time, 'YYYY-MM-DD')],
        [formatMessage({id: 'ledger.history.design.overall', defaultMessage: '落实情况'}), record.overall_situation],
        [formatMessage({id: 'ledger.history.problem', defaultMessage: '困难问题'}), record.problem_and_difficulty],
        [formatMessage({id: 'ledger.history.plan', defaultMessage: '下一步计划'}), record.next_step_work_plan],
    ];
    const hasSnapshotContent = [
        record.estimated_completion_time,
        record.overall_situation,
        record.problem_and_difficulty,
        record.next_step_work_plan,
        record.lag_reason,
    ].some((value) => String(value || '').trim() !== '');
    const showSnapshot = record.action_type === '节点提交' || hasSnapshotContent;
    const showReason = record.action_type !== '节点提交' && Boolean(reason);

    return (
        <article aria-label={formatMessage({id: 'ledger.history.detail', defaultMessage: '节点详情'})}>
            <div className='FollowHistory__detailHead'>
                <strong>
                    {record.action_type === '节点提交' ? (
                        <FormattedMessage
                            id='ledger.history.snapshot'
                            defaultMessage='填报内容'
                        />
                    ) : (
                        <FormattedMessage
                            id='ledger.history.note'
                            defaultMessage='记录说明'
                        />
                    )}
                </strong>
                <Button
                    type='button'
                    emphasis='tertiary'
                    className='FollowHistory__detailToggle'
                    aria-expanded={expanded}
                    onClick={onToggle}
                >
                    {expanded ? (
                        <FormattedMessage
                            id='ledger.history.design.collapse_detail'
                            defaultMessage='收起'
                        />
                    ) : (
                        <FormattedMessage
                            id='ledger.history.design.expand_detail'
                            defaultMessage='展开'
                        />
                    )}
                    <img
                        className={classNames('FollowHistory__detailArrow', {
                            'FollowHistory__detailArrow--expanded': expanded,
                        })}
                        src={flowDetailArrow}
                        alt=''
                    />
                </Button>
            </div>
            {expanded && (
                <div className='FollowHistory__detailBody'>
                    {showSnapshot && (
                        <div className='FollowHistory__detailGrid'>
                            <dl className='FollowHistory__snapshot'>
                                {snapshot.map(([label, value], index) => (
                                    <div
                                        key={label}
                                        className={index === 0 ? 'FollowHistory__progress' : undefined}
                                    >
                                        <dt>{label}</dt>
                                        <dd><SnapshotText text={value}/></dd>
                                    </div>
                                ))}
                            </dl>
                            <AttachmentSnapshot
                                recordId={recordId}
                                attachments={record.attachments ?? []}
                            />
                        </div>
                    )}
                    {showReason && reason && (
                        <dl className='FollowHistory__snapshot'>
                            <div>
                                <dt>{reason.label}</dt>
                                <dd><SnapshotText text={reason.value}/></dd>
                            </div>
                        </dl>
                    )}
                    {!showSnapshot && !showReason && (
                        <p className='FollowHistory__emptyNote'>
                            <FormattedMessage
                                id='ledger.history.empty_note'
                                defaultMessage='该记录无填报内容。'
                            />
                        </p>
                    )}
                </div>
            )}
        </article>
    );
}

function AttachmentSnapshot({recordId, attachments}: {recordId: string; attachments: TeableAttachment[]}) {
    const {formatMessage} = useIntl();
    const [downloadingId, setDownloadingId] = useState('');

    const download = useCallback(async (attachment: TeableAttachment) => {
        if (downloadingId) {
            return;
        }
        setDownloadingId(attachment.fileId);
        try {
            const result = await fetchLedgerAttachmentDownloadUrl(recordId, attachment.fileId);
            const link = document.createElement('a');
            link.href = result.downloadUrl;
            link.download = attachment.fileName;
            document.body.appendChild(link);
            link.click();
            link.remove();
        } catch {
            // A later click can retry the short-lived URL request.
        } finally {
            setDownloadingId('');
        }
    }, [downloadingId, recordId]);

    return (
        <section
            className='FollowHistory__attachmentSnapshot'
            aria-label={formatMessage({id: 'ledger.history.attachments.title', defaultMessage: '本次提交附件'})}
        >
            <strong className='FollowHistory__attachmentTitle'>
                <FormattedMessage
                    id='ledger.history.attachments.title_count'
                    defaultMessage='本次提交附件（{count}）'
                    values={{count: attachments.length}}
                />
            </strong>
            {attachments.length === 0 ? (
                <p className='FollowHistory__attachmentEmpty'>
                    <FormattedMessage
                        id='ledger.history.attachments.empty'
                        defaultMessage='未提交附件'
                    />
                </p>
            ) : (
                <ul className='FollowHistory__attachmentList'>
                    {attachments.map((attachment) => {
                        const downloading = downloadingId === attachment.fileId;
                        return (
                            <li
                                key={attachment.fileId}
                                className='FollowHistory__attachment'
                            >
                                <img
                                    className='FollowHistory__attachmentIcon'
                                    src={attachmentFileIcon(attachment.fileName)}
                                    alt=''
                                    width={24}
                                    height={24}
                                />
                                <span
                                    className='FollowHistory__attachmentName'
                                    title={attachment.fileName}
                                >
                                    {shortenFileName(attachment.fileName)}
                                </span>
                                <span className='FollowHistory__attachmentSize'>
                                    {formatAttachmentBytes(attachment.sizeBytes)}
                                </span>
                                <button
                                    type='button'
                                    className='FollowHistory__attachmentDownload'
                                    aria-label={`${formatMessage({id: 'ledger.history.attachments.download', defaultMessage: '下载'})} ${attachment.fileName}`}
                                    disabled={downloading}
                                    onClick={() => download(attachment)}
                                >
                                    {downloading ? (
                                        <FormattedMessage
                                            id='ledger.history.attachments.downloading'
                                            defaultMessage='下载中'
                                        />
                                    ) : (
                                        <FormattedMessage
                                            id='ledger.history.attachments.download'
                                            defaultMessage='下载'
                                        />
                                    )}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}

function SnapshotText({text}: {text: string}) {
    return (
        <span className='FollowHistory__snapshotText'>
            {text || '—'}
        </span>
    );
}

export default function FollowHistory({recordId, userId, refreshVersion}: Props) {
    return recordId ? (
        <HistorySession
            key={`${userId}:${recordId}`}
            recordId={recordId}
            refreshVersion={refreshVersion}
        />
    ) : null;
}
