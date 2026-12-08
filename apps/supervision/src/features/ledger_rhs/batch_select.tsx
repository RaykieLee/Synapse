// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {autoUpdate, FloatingPortal, offset, size, useFloating, useMergeRefs} from '@floating-ui/react';
import classNames from 'classnames';
import React, {useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';

import {Button} from '@mattermost/shared/components/button';

import introEditIcon from 'images/aiplus/longxiaodu/figma142/edit.svg';
import {RootHtmlPortalId} from 'utils/constants';

import BatchAliasModal from './batch_alias_modal';
import {getLedgerBatchExportStatus, getLedgerBatchMetrics} from './map_api_to_ledger';
import type {LedgerBatch} from './mock_data';

import './batch_select.scss';

type Props = {
    batches: LedgerBatch[];
    value: string[];
    onChange: (batchIds: string[]) => void;
    onRenamed?: () => Promise<void>;
};

type EmptyShortcutId = 'unarchived' | 'exportable';

const EXPORT_STATUS_MESSAGES = {
    reexport: {id: 'longxiaodu_ledger_rhs.batch.reexport', defaultMessage: '可再次导出'},
    exportable: {id: 'longxiaodu_ledger_rhs.batch.exportable', defaultMessage: '可导出'},
    blocked: {id: 'longxiaodu_ledger_rhs.batch.not_exportable', defaultMessage: '暂不可导出'},
} as const;

const EXPORT_REASON_MESSAGES = {
    role: {id: 'longxiaodu_ledger_rhs.batch.export_role', defaultMessage: '仅督办人可导出'},
    empty: {id: 'longxiaodu_ledger_rhs.batch.export_empty', defaultMessage: '批次无可导出的事项'},
    status: {id: 'longxiaodu_ledger_rhs.batch.export_status', defaultMessage: '除已撤回事项外，其余事项须全部为已填报、已审核（审核节点为督办人已审核）、归档或已归档'},
} as const;

function batchTitle(batch: LedgerBatch) {
    const timestamp = (/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})\d{5}$/).exec(batch.code);
    return timestamp ? `${timestamp[1]}-${timestamp[2]}-${timestamp[3]} ${timestamp[4]}:${timestamp[5]}` : batch.code;
}

function batchDisplayName(batch: LedgerBatch) {
    return batch.alias ? `${batchTitle(batch)} | ${batch.alias}` : batchTitle(batch);
}

function BatchOptionLabel({batch}: {batch: LedgerBatch}) {
    return (
        <span className='LongxiaoduLedgerRhs__batchOptionLabel'>
            <span
                className='LongxiaoduLedgerRhs__batchOptionCode'
                title={batch.code}
            >
                {batchTitle(batch)}
            </span>
            {batch.alias && (
                <span
                    className='LongxiaoduLedgerRhs__batchOptionAlias'
                    title={batch.alias}
                >
                    {batch.alias}
                </span>
            )}
        </span>
    );
}

function BatchOptionMetrics({batch}: {batch: LedgerBatch}) {
    const metrics = getLedgerBatchMetrics(batch);

    return (
        <span
            className='LongxiaoduLedgerRhs__batchDetails'
            role='group'
            tabIndex={0}
            aria-label={metrics.map((metric) => `${metric.label}${metric.value}项`).join('，')}
        >
            {metrics.map((metric) => (
                <span
                    key={metric.key}
                    className={classNames('LongxiaoduLedgerRhs__batchMetric', {
                        'LongxiaoduLedgerRhs__batchMetric--warning': metric.warning,
                        'LongxiaoduLedgerRhs__batchMetric--danger': metric.danger,
                    })}
                >
                    <span>{metric.label}</span>
                    <strong>{metric.value}</strong>
                    <span>{'项'}</span>
                </span>
            ))}
        </span>
    );
}

function BatchOptionExportStatus({batch}: {batch: LedgerBatch}) {
    const {formatMessage} = useIntl();
    const exportStatus = getLedgerBatchExportStatus(batch);
    let statusKey: keyof typeof EXPORT_STATUS_MESSAGES;
    if (exportStatus.isReexport) {
        statusKey = 'reexport';
    } else if (exportStatus.canExport) {
        statusKey = 'exportable';
    } else {
        statusKey = 'blocked';
    }

    return (
        <span
            className={classNames('LongxiaoduLedgerRhs__batchExportStatus', {
                'LongxiaoduLedgerRhs__batchExportStatus--exportable': exportStatus.canExport && !exportStatus.isReexport,
                'LongxiaoduLedgerRhs__batchExportStatus--blocked': !exportStatus.canExport,
                'LongxiaoduLedgerRhs__batchExportStatus--archived': exportStatus.isReexport,
            })}
            title={exportStatus.reason ? formatMessage(EXPORT_REASON_MESSAGES[exportStatus.reason]) : undefined}
        >
            <FormattedMessage {...EXPORT_STATUS_MESSAGES[statusKey]}/>
        </span>
    );
}

function LongxiaoduBatchSelect({batches, value, onChange, onRenamed}: Props) {
    const {formatMessage} = useIntl();
    const listId = useId();
    const rootRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const batchGroupsRef = useRef<HTMLUListElement>(null);
    const pendingLocateRef = useRef<{shortcut: EmptyShortcutId; ids: string[]} | null>(null);
    const [open, setOpen] = useState(false);
    const [activeEmptyShortcut, setActiveEmptyShortcut] = useState<EmptyShortcutId | null>(null);
    const [editingBatch, setEditingBatch] = useState<LedgerBatch | null>(null);
    const editingBusyRef = useRef(false);
    const [editingBusy, setEditingBusy] = useState(false);
    const handleEditingBusyChange = useCallback((busy: boolean) => {
        // Update the guard synchronously before a close can unmount the editor.
        editingBusyRef.current = busy;
        setEditingBusy(busy);
    }, []);
    const {refs, floatingStyles} = useFloating({
        open,
        onOpenChange: setOpen,
        placement: 'bottom-start',
        strategy: 'fixed',
        whileElementsMounted: autoUpdate,
        middleware: [
            offset(6),
            size({
                padding: 16,
                apply({availableWidth, availableHeight, elements}) {
                    const panel = elements.reference instanceof HTMLElement ? elements.reference.closest('.LongxiaoduLedgerRhs__batchPanel')?.getBoundingClientRect() : undefined;
                    const referenceLeft = elements.reference.getBoundingClientRect().left;
                    const rightBoundary = Math.min(panel?.right ?? window.innerWidth, window.innerWidth - 16);
                    Object.assign(elements.floating.style, {
                        width: `${Math.max(1, Math.min(900, availableWidth, rightBoundary - referenceLeft - 1))}px`,
                        maxHeight: `${Math.max(1, Math.min(620, window.innerHeight * 0.7, availableHeight))}px`,
                    });
                },
            }),
        ],
    });
    const triggerRefs = useMergeRefs([triggerRef, refs.setReference]);

    const selectedIds = useMemo(() => new Set(value), [value]);
    const selectedCount = selectedIds.size;
    const unarchivedIds = useMemo(
        () => batches.filter((batch) => !batch.isArchived).map((batch) => batch.id),
        [batches],
    );
    const exportableIds = useMemo(
        () => batches.filter((batch) => getLedgerBatchExportStatus(batch).canExport).map((batch) => batch.id),
        [batches],
    );
    const sameIds = useCallback((left: string[], right: string[]) => {
        if (left.length !== right.length) {
            return false;
        }
        const sortedLeft = [...left].sort();
        const sortedRight = [...right].sort();
        return sortedLeft.every((id, index) => id === sortedRight[index]);
    }, []);
    const allUnarchivedSelected = (
        (value.length > 0 && sameIds(value, unarchivedIds)) ||
        (unarchivedIds.length === 0 && activeEmptyShortcut === 'unarchived')
    );
    const onlyExportableSelected = (
        (value.length > 0 && sameIds(value, exportableIds)) ||
        (exportableIds.length === 0 && activeEmptyShortcut === 'exportable')
    );
    const pendingItemCount = useMemo(
        () => batches.
            filter((batch) => selectedIds.has(batch.id)).
            flatMap((batch) => batch.items).
            filter((item) => !['已填报', '归档', '已审核', '已归档', '已撤回'].includes((item.followStatus || '').trim())).
            length,
        [batches, selectedIds],
    );
    const groups = [
        {
            id: `${listId}-unarchived`,
            label: formatMessage({id: 'longxiaodu_ledger_rhs.batch.unarchived', defaultMessage: '未归档'}),
            batches: batches.filter((batch) => !batch.isArchived),
        },
        {
            id: `${listId}-archived`,
            label: formatMessage({id: 'longxiaodu_ledger_rhs.batch.archived', defaultMessage: '已归档'}),
            batches: batches.filter((batch) => batch.isArchived),
        },
    ];

    useLayoutEffect(() => {
        if (!open) {
            pendingLocateRef.current = null;
            return;
        }
        const pending = pendingLocateRef.current;
        if (!pending || !sameIds(value, pending.ids)) {
            return;
        }

        // Wait for the controlled selection to reach the DOM, then locate only once.
        pendingLocateRef.current = null;
        const list = batchGroupsRef.current;
        if (!list || list.clientHeight <= 0) {
            return;
        }
        const top = list.getBoundingClientRect().top + list.clientTop;
        const bottom = top + list.clientHeight;
        const selectedRows = Array.from(list.querySelectorAll<HTMLElement>('[role="option"][aria-selected="true"]')).
            map((row) => row.getBoundingClientRect());
        if (selectedRows.some((row) => row.bottom > top && row.top < bottom)) {
            return;
        }
        const first = selectedRows[0];
        if (first) {
            const gap = Math.min(8, Math.max(0, list.clientHeight - first.height));
            list.scrollTop = Math.max(0, list.scrollTop + (first.top - top - gap));
        }
    }, [open, sameIds, value]);

    useEffect(() => {
        if (!open) {
            setActiveEmptyShortcut(null);
            return undefined;
        }
        const onPointerDown = (event: MouseEvent) => {
            if (editingBusyRef.current) {
                return;
            }
            if (!rootRef.current?.contains(event.target as Node) && !refs.floating.current?.contains(event.target as Node)) {
                setOpen(false);
            }
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !editingBusyRef.current) {
                setOpen(false);
                triggerRef.current?.focus();
            }
        };
        document.addEventListener('mousedown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [open, refs.floating]);

    const handleToggle = useCallback(() => {
        if (!editingBusyRef.current) {
            setOpen((prev) => !prev);
        }
    }, []);

    const handleSelect = useCallback((batchId: string) => {
        pendingLocateRef.current = null;
        setActiveEmptyShortcut(null);
        const next = selectedIds.has(batchId) ? value.filter((item) => item !== batchId) : [...value, batchId];
        onChange(next);
    }, [onChange, selectedIds, value]);

    const handleSelectUnarchived = useCallback(() => {
        const wasPending = pendingLocateRef.current?.shortcut === 'unarchived';
        pendingLocateRef.current = null;
        if (allUnarchivedSelected || wasPending) {
            setActiveEmptyShortcut(null);
            onChange([]);
            return;
        }
        if (unarchivedIds.length > 0) {
            pendingLocateRef.current = {shortcut: 'unarchived', ids: unarchivedIds};
        }
        setActiveEmptyShortcut(unarchivedIds.length === 0 ? 'unarchived' : null);
        onChange(unarchivedIds);
    }, [allUnarchivedSelected, onChange, unarchivedIds]);

    const handleSelectExportable = useCallback(() => {
        const wasPending = pendingLocateRef.current?.shortcut === 'exportable';
        pendingLocateRef.current = null;
        if (onlyExportableSelected || wasPending) {
            setActiveEmptyShortcut(null);
            onChange([]);
            return;
        }
        if (exportableIds.length > 0) {
            pendingLocateRef.current = {shortcut: 'exportable', ids: exportableIds};
        }
        setActiveEmptyShortcut(exportableIds.length === 0 ? 'exportable' : null);
        onChange(exportableIds);
    }, [exportableIds, onChange, onlyExportableSelected]);

    const handleClear = useCallback(() => {
        pendingLocateRef.current = null;
        setActiveEmptyShortcut(null);
        onChange([]);
    }, [onChange]);

    if (batches.length === 0) {
        return null;
    }

    return (
        <div
            ref={rootRef}
            className={classNames('LongxiaoduLedgerRhs__batchSelectRoot', {
                'LongxiaoduLedgerRhs__batchSelectRoot--open': open,
            })}
        >
            <button
                ref={triggerRefs}
                type='button'
                className='LongxiaoduLedgerRhs__batchSelectTrigger'
                aria-haspopup='dialog'
                aria-expanded={open}
                aria-controls={`${listId}-menu`}
                aria-label={formatMessage({
                    id: 'longxiaodu_ledger_rhs.batch.label',
                    defaultMessage: '跟进批次',
                })}
                onClick={handleToggle}
            >
                {selectedCount === 1 ? (
                    <BatchOptionLabel
                        batch={batches.find((item) => item.id === value[0]) || batches[0]}
                    />
                ) : (
                    <span className='LongxiaoduLedgerRhs__batchOptionLabel'>
                        {selectedCount > 1 ? formatMessage({
                            id: 'longxiaodu_ledger_rhs.batch.selected',
                            defaultMessage: '已选 {count} 个批次',
                        }, {count: selectedCount}) : formatMessage({
                            id: 'longxiaodu_ledger_rhs.batch.empty',
                            defaultMessage: '请选择跟进批次',
                        })}
                    </span>
                )}
                <span
                    className='LongxiaoduLedgerRhs__batchSelectChevron'
                    aria-hidden={true}
                />
            </button>

            {open && (
                <FloatingPortal id={RootHtmlPortalId}>
                    <div className='LongxiaoduLedgerRhs__batchSelectRoot LongxiaoduLedgerRhs__batchSelectRoot--portal'>
                        <div
                            ref={refs.setFloating}
                            style={floatingStyles}
                            id={`${listId}-menu`}
                            className='LongxiaoduLedgerRhs__batchSelectMenu'
                            role='dialog'
                            aria-label={formatMessage({id: 'longxiaodu_ledger_rhs.batch.choose', defaultMessage: '选择跟进批次'})}
                        >
                            <div className='LongxiaoduLedgerRhs__batchShortcuts'>
                                <Button
                                    type='button'
                                    size='sm'
                                    emphasis='tertiary'
                                    className={classNames('LongxiaoduLedgerRhs__batchShortcut', {
                                        'LongxiaoduLedgerRhs__batchShortcut--selected': allUnarchivedSelected,
                                    })}
                                    aria-pressed={allUnarchivedSelected}
                                    onClick={handleSelectUnarchived}
                                >
                                    <FormattedMessage
                                        id='longxiaodu_ledger_rhs.batch.select_unarchived'
                                        defaultMessage='全部未归档'
                                    />
                                </Button>
                                <Button
                                    type='button'
                                    size='sm'
                                    emphasis='tertiary'
                                    className={classNames('LongxiaoduLedgerRhs__batchShortcut', {
                                        'LongxiaoduLedgerRhs__batchShortcut--selected': onlyExportableSelected,
                                    })}
                                    aria-pressed={onlyExportableSelected}
                                    onClick={handleSelectExportable}
                                >
                                    <FormattedMessage
                                        id='longxiaodu_ledger_rhs.batch.select_exportable'
                                        defaultMessage='仅选可导出'
                                    />
                                </Button>
                                <Button
                                    type='button'
                                    size='sm'
                                    emphasis='tertiary'
                                    className='LongxiaoduLedgerRhs__batchShortcut LongxiaoduLedgerRhs__batchShortcut--clear'
                                    onClick={handleClear}
                                >
                                    <FormattedMessage
                                        id='longxiaodu_ledger_rhs.batch.clear'
                                        defaultMessage='清空选择'
                                    />
                                </Button>
                            </div>
                            {activeEmptyShortcut === 'exportable' && exportableIds.length === 0 && (
                                <div
                                    className='LongxiaoduLedgerRhs__batchNotice'
                                    role='status'
                                >
                                    <FormattedMessage
                                        id='longxiaodu_ledger_rhs.batch.no_exportable'
                                        defaultMessage='当前没有可导出的批次'
                                    />
                                </div>
                            )}
                            {pendingItemCount > 0 && (
                                <div
                                    className='LongxiaoduLedgerRhs__batchNotice'
                                    role='status'
                                >
                                    <FormattedMessage
                                        id='longxiaodu_ledger_rhs.batch.pending_notice_highlighted'
                                        defaultMessage='所选批次还有 <pending>{count}</pending> 项事项待完成，完成后可导出。'
                                        values={{
                                            count: pendingItemCount,
                                            pending: (chunks) => <span className='LongxiaoduLedgerRhs__batchNoticeCount'>{chunks}</span>,
                                        }}
                                    />
                                </div>
                            )}
                            <ul
                                ref={batchGroupsRef}
                                id={listId}
                                className='LongxiaoduLedgerRhs__batchGroups'
                                role='listbox'
                                aria-multiselectable={true}
                                aria-label={formatMessage({
                                    id: 'longxiaodu_ledger_rhs.batch.label',
                                    defaultMessage: '跟进批次',
                                })}
                            >
                                {groups.map((group) => (
                                    <li
                                        key={group.id}
                                        role='presentation'
                                    >
                                        <span
                                            id={group.id}
                                            className='LongxiaoduLedgerRhs__batchGroupTitle'
                                        >
                                            {group.label}
                                            <span>
                                                <FormattedMessage
                                                    id='longxiaodu_ledger_rhs.batch.group_count'
                                                    defaultMessage='{count} 个批次'
                                                    values={{count: group.batches.length}}
                                                />
                                            </span>
                                        </span>
                                        <ul
                                            role='group'
                                            aria-labelledby={group.id}
                                        >
                                            {group.batches.map((option) => {
                                                const active = selectedIds.has(option.id);
                                                return (
                                                    <li
                                                        key={option.id}
                                                        role='option'
                                                        aria-selected={active}
                                                        className={classNames('LongxiaoduLedgerRhs__batchSelectOption', {
                                                            'LongxiaoduLedgerRhs__batchSelectOption--active': active,
                                                            'LongxiaoduLedgerRhs__batchSelectOption--editing': editingBatch?.id === option.id,
                                                        })}
                                                    >
                                                        <input
                                                            type='checkbox'
                                                            className='LongxiaoduLedgerRhs__batchSelectCheckbox'
                                                            checked={active}
                                                            aria-label={`选择批次 ${batchDisplayName(option)}`}
                                                            onChange={() => handleSelect(option.id)}
                                                        />
                                                        <span className='LongxiaoduLedgerRhs__batchOptionContent'>
                                                            <span className='LongxiaoduLedgerRhs__batchOptionTitleRow'>
                                                                {editingBatch?.id === option.id && onRenamed ? (
                                                                    <BatchAliasModal
                                                                        key={option.id}
                                                                        batch={editingBatch}
                                                                        batchLabel={batchTitle(option)}
                                                                        inline={true}
                                                                        onClose={() => setEditingBatch(null)}
                                                                        onChanged={onRenamed}
                                                                        onBusyChange={handleEditingBusyChange}
                                                                    />
                                                                ) : (
                                                                    <>
                                                                        <BatchOptionLabel batch={option}/>
                                                                        {option.canRename === true && onRenamed && (
                                                                            <Button
                                                                                size='sm'
                                                                                emphasis='tertiary'
                                                                                className='LongxiaoduLedgerRhs__batchAliasEdit'
                                                                                aria-label={`${option.alias ? '编辑' : '添加'}批次别名 ${batchDisplayName(option)}`}
                                                                                title={option.alias ? '修改批次别名' : '添加批次别名'}
                                                                                disabled={editingBusy}
                                                                                onClick={() => {
                                                                                    if (!editingBusyRef.current) {
                                                                                        setEditingBatch(option);
                                                                                    }
                                                                                }}
                                                                            >
                                                                                <img
                                                                                    src={introEditIcon}
                                                                                    alt=''
                                                                                    width={20}
                                                                                    height={20}
                                                                                />
                                                                            </Button>
                                                                        )}
                                                                    </>
                                                                )}
                                                            </span>
                                                        </span>
                                                        <BatchOptionMetrics batch={option}/>
                                                        <BatchOptionExportStatus batch={option}/>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                </FloatingPortal>
            )}
        </div>
    );
}

export default React.memo(LongxiaoduBatchSelect);
