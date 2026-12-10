// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';
import {useDispatch, useSelector} from 'react-redux';

import {CheckIcon} from '@mattermost/compass-icons/components';
import {Button} from '@mattermost/shared/components/button';
import {WithTooltip} from '@mattermost/shared/components/tooltip';

import {getCurrentUserId} from 'mattermost-redux/selectors/entities/users';

import {closeModal, openModal} from 'actions/views/modals';

import InfoToast from 'components/info_toast/info_toast';
import {RHS_MIN_MAX_WIDTH, SidebarSize} from 'components/resizable_sidebar/constants';
import {
    getHalfChatSplitWidth,
    RHS_RESIZE_HANDLE_NAME,
    setResizableSidebarWidth,
} from 'components/resizable_sidebar/utils';

import {
    extractSupervisionStats,
    setSupervisionStats,
} from 'client/supervision_stats_store';
import {
    downloadBlob,
    exportBatchExcel,
    fetchMyBatches,
    saveFollowRecord,
    toTeableFetchError,
} from 'client/supervision_teable_client';
import {ModalIdentifiers} from 'utils/constants';

import LongxiaoduBatchSelect from './batch_select';
import FollowHistory from './follow_history';
import LongxiaoduLedgerHeader, {isHostControlledPanel} from './header';
import LongxiaoduLedgerItemDetail from './item_detail';
import LedgerComposerFullbleed from './ledger_composer_fullbleed';
import {
    getLedgerViewCache,
    hasReadyLedgerViewCache,
    setLedgerViewCache,
} from './ledger_view_cache';
import type {LedgerItemScope, LedgerLoadState} from './ledger_view_cache';
import {
    canExportLedgerBatches,
    flattenLedgerBatches,
    getLedgerBatchExportItems,
    getLedgerFollowStatusKey,
    getLedgerSelectedSummary,
    mapBatchesResponseToLedger,
    mapProgressToApi,
} from './map_api_to_ledger';
import type {LedgerBatch, LedgerItem, LedgerSubmitPayload} from './mock_data';

import './ledger_composer_fullbleed.scss';
import './longxiaodu_ledger_rhs.scss';

type LoadState = LedgerLoadState;

function PagerChevron({className}: {className?: string}) {
    return (
        <svg
            className={className}
            width={16}
            height={16}
            viewBox='0 0 16 16'
            fill='none'
            xmlns='http://www.w3.org/2000/svg'
            aria-hidden={true}
        >
            <path
                d='M4 6L8 10L12 6'
                stroke='currentColor'
                strokeLinecap='round'
                strokeLinejoin='round'
            />
        </svg>
    );
}

function applyLedgerHalfWidth() {
    const rhs = document.getElementById('sidebar-right');
    if (!rhs) {
        return;
    }
    const minWidth = RHS_MIN_MAX_WIDTH[SidebarSize.LARGE].min;
    const halfWidth = getHalfChatSplitWidth(rhs, minWidth);
    setResizableSidebarWidth(RHS_RESIZE_HANDLE_NAME, halfWidth);
}

function getDefaultSelectedBatchIds(batches: LedgerBatch[]) {
    return batches.
        filter((batch) => !batch.isArchived).
        map((batch) => batch.id);
}

function getScopedFlatItems(batches: LedgerBatch[], scope: LedgerItemScope) {
    const items = flattenLedgerBatches(batches);
    if (scope === 'mine') {
        return items.filter((entry) => entry.item.isMyPending);
    }
    return items;
}

function LongxiaoduLedgerRhs() {
    const {formatMessage} = useIntl();
    const dispatch = useDispatch();
    const currentUserId = useSelector(getCurrentUserId);
    const initialCache = getLedgerViewCache(currentUserId);
    const [batches, setBatches] = useState<LedgerBatch[]>(() => initialCache?.batches ?? []);
    const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>(
        () => getDefaultSelectedBatchIds(initialCache?.batches ?? []),
    );
    const [selectedRecordId, setSelectedRecordId] = useState(
        () => initialCache?.selectedRecordId ?? '',
    );
    const [itemScope, setItemScope] = useState<LedgerItemScope>(
        () => initialCache?.itemScope ?? 'mine',
    );
    const [itemCursor, setItemCursor] = useState(() => initialCache?.itemCursor ?? 0);
    const [footerContainer, setFooterContainer] = useState<HTMLDivElement | null>(null);
    const [loadState, setLoadState] = useState<LoadState>(() => initialCache?.loadState ?? 'loading');
    const [loadError, setLoadError] = useState(() => initialCache?.loadError ?? '');
    const [exporting, setExporting] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [mutationRefreshFailed, setMutationRefreshFailed] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [historyRefreshVersion, setHistoryRefreshVersion] = useState(0);

    const mountedRef = useRef(true);
    const batchRequestGenerationRef = useRef(0);
    const selectedBatchIdsRef = useRef(selectedBatchIds);
    const selectionRevisionRef = useRef(0);
    const defaultSelectionOnFirstLoadRef = useRef(true);
    const itemCursorRef = useRef(itemCursor);
    selectedBatchIdsRef.current = selectedBatchIds;
    itemCursorRef.current = itemCursor;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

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

    const persistViewCache = useCallback((snapshot: {
        batches: LedgerBatch[];
        selectedBatchIds: string[];
        viewMode: 'flat';
        itemScope: LedgerItemScope;
        selectedRecordId: string;
        itemCursor: number;
        loadState: LoadState;
        loadError: string;
    }) => {
        setLedgerViewCache(currentUserId, snapshot);
    }, [currentUserId]);

    const loadBatches = useCallback(async (
        preferBatchIds?: string[],
        preferRecordId?: string,
        options?: {silent?: boolean; throwOnError?: boolean; initial?: boolean; minDurationMs?: number},
    ) => {
        const startedAt = Date.now();
        const requestGeneration = ++batchRequestGenerationRef.current;
        const selectionRevision = selectionRevisionRef.current;
        const recordBeforeRequest = currentRecordIdRef.current;
        if (!options?.silent && mountedRef.current) {
            setLoadState('loading');
            setLoadError('');
        }
        try {
            const data = await fetchMyBatches({force: !options?.initial});
            if (!mountedRef.current || requestGeneration !== batchRequestGenerationRef.current) {
                return;
            }
            setSupervisionStats(extractSupervisionStats(data));
            const nextBatches = mapBatchesResponseToLedger(data);

            if (nextBatches.length === 0) {
                const emptySnapshot = {
                    batches: nextBatches,
                    selectedBatchIds: [],
                    viewMode: 'flat' as const,
                    itemScope,
                    selectedRecordId: '',
                    itemCursor: 0,
                    loadState: 'ready' as const,
                    loadError: '',
                };
                persistViewCache(emptySnapshot);
                if (!mountedRef.current) {
                    return;
                }
                setBatches(nextBatches);
                setSelectedBatchIds([]);
                setSelectedRecordId('');
                setItemCursor(0);
                setLoadState('ready');
                setLoadError('');
                return;
            }

            // Selection edits made during the request supersede its captured preferences.
            const selectionChanged = selectionRevisionRef.current !== selectionRevision;
            const preferIds = new Set(selectionChanged ? selectedBatchIdsRef.current : (preferBatchIds || []));
            const previousIds = new Set(selectedBatchIdsRef.current);
            const nextSelectedBatchIds = defaultSelectionOnFirstLoadRef.current && !selectionChanged ? getDefaultSelectedBatchIds(nextBatches) : nextBatches.
                filter((item) => (preferIds.size > 0 ? preferIds.has(item.id) : previousIds.has(item.id))).
                map((item) => item.id);
            defaultSelectionOnFirstLoadRef.current = false;

            const selectedBatchesById = new Map(nextBatches.map((item) => [item.id, item]));
            const selectedBatches = nextSelectedBatchIds.
                map((id) => selectedBatchesById.get(id)).
                filter((item): item is LedgerBatch => Boolean(item));
            const visibleItems = getScopedFlatItems(selectedBatches, itemScope).map((entry) => entry.item);
            const preferredRecord = recordBeforeRequest === currentRecordIdRef.current ? preferRecordId : currentRecordIdRef.current;
            const preferredIndex = preferredRecord ? visibleItems.findIndex((item) => item.recordId === preferredRecord || item.id === preferredRecord) : -1;
            const nextItemCursor = preferredIndex >= 0 ? preferredIndex : Math.max(0, Math.min(itemCursorRef.current, visibleItems.length - 1));
            const nextRecord = visibleItems[nextItemCursor]?.recordId || '';

            const readySnapshot = {
                batches: nextBatches,
                selectedBatchIds: nextSelectedBatchIds,
                viewMode: 'flat' as const,
                itemScope,
                selectedRecordId: nextRecord,
                itemCursor: nextItemCursor,
                loadState: 'ready' as const,
                loadError: '',
            };
            persistViewCache(readySnapshot);

            if (!mountedRef.current) {
                return;
            }
            setHistoryRefreshVersion((version) => version + 1);
            setBatches(nextBatches);
            setSelectedBatchIds(nextSelectedBatchIds);
            setSelectedRecordId(nextRecord);
            setItemCursor(nextItemCursor);
            setLoadState('ready');
            setLoadError('');
        } catch (error) {
            if (!mountedRef.current || requestGeneration !== batchRequestGenerationRef.current) {
                return;
            }
            if (options?.throwOnError) {
                throw error;
            }
            if (options?.silent) {
                if (mountedRef.current) {
                    showToast(toTeableFetchError(error));
                }
                return;
            }
            const errorMessage = toTeableFetchError(error);
            persistViewCache({
                batches: [],
                selectedBatchIds: [],
                viewMode: 'flat' as const,
                itemScope,
                selectedRecordId: '',
                itemCursor: 0,
                loadState: 'error',
                loadError: errorMessage,
            });
            if (!mountedRef.current) {
                return;
            }
            setBatches([]);
            setSelectedBatchIds([]);
            setSelectedRecordId('');
            setItemCursor(0);
            setLoadError(errorMessage);
            setLoadState('error');
        } finally {
            if (mountedRef.current && requestGeneration === batchRequestGenerationRef.current) {
                const remaining = Math.max(0, (options?.minDurationMs || 0) - (Date.now() - startedAt));
                if (remaining > 0) {
                    await new Promise((resolve) => setTimeout(resolve, remaining));
                }
                if (mountedRef.current && requestGeneration === batchRequestGenerationRef.current) {
                    setRefreshing(false);
                }
            }
        }
    }, [itemScope, persistViewCache, showToast]);

    useEffect(() => {
        // 有可用缓存时立刻展示上次内容，并静默刷新；首次进入才走全屏 loading
        const silent = hasReadyLedgerViewCache(currentUserId);
        loadBatches(undefined, undefined, {silent, initial: true});

        // 仅挂载时拉取一次；后续由提交/转办后主动刷新
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 关闭 RHS 会卸载组件：同步最新交互状态（选中批次/事项）到模块缓存
    useEffect(() => {
        persistViewCache({
            batches,
            selectedBatchIds,
            viewMode: 'flat',
            itemScope,
            selectedRecordId,
            itemCursor,
            loadState,
            loadError,
        });
    }, [
        batches,
        itemCursor,
        loadError,
        loadState,
        itemScope,
        persistViewCache,
        selectedBatchIds,
        selectedRecordId,
    ]);

    const selectedBatches = useMemo(
        () => selectedBatchIds.
            map((id) => batches.find((item) => item.id === id)).
            filter((item): item is LedgerBatch => Boolean(item)),
        [batches, selectedBatchIds],
    );
    const allFlatItems = useMemo(
        () => flattenLedgerBatches(selectedBatches),
        [selectedBatches],
    );
    const visibleFlatItems = useMemo(
        () => (itemScope === 'mine' ? allFlatItems.filter((entry) => entry.item.isMyPending) : allFlatItems),
        [allFlatItems, itemScope],
    );
    const visibleItems = useMemo(
        () => visibleFlatItems.map((entry) => entry.item),
        [visibleFlatItems],
    );
    const myPendingCount = useMemo(
        () => allFlatItems.filter((entry) => entry.item.isMyPending).length,
        [allFlatItems],
    );
    const currentItem = visibleItems[itemCursor];
    const currentRecordIdRef = useRef(currentItem?.recordId);
    currentRecordIdRef.current = currentItem?.recordId;
    const selectedDeadlines = useMemo(
        () => selectedBatches.
            map((batch) => batch.deadline).
            filter((deadline) => deadline && deadline !== '—').
            sort((left, right) => left.localeCompare(right, 'zh-CN', {numeric: true})),
        [selectedBatches],
    );
    const selectedSummary = useMemo(
        () => getLedgerSelectedSummary(allFlatItems.map((entry) => entry.item)),
        [allFlatItems],
    );

    useEffect(() => {
        setSelectedRecordId(currentItem?.recordId || '');
    }, [currentItem?.recordId]);

    // 与 Sherry 的审核节点及归档规则保持一致；前端统一校验所有所选批次，避免部分批次失败。
    const canExportExcel = canExportLedgerBatches(selectedBatches);

    // 默认：聊天内容区与台账面板对半分；离开台账时恢复常规 RHS 宽度，避免影响成员/详情等面板
    useEffect(() => {
        const defaultRhsWidth = RHS_MIN_MAX_WIDTH[SidebarSize.LARGE].default;
        const frame = window.requestAnimationFrame(() => {
            applyLedgerHalfWidth();
        });

        return () => {
            window.cancelAnimationFrame(frame);
            setResizableSidebarWidth(RHS_RESIZE_HANDLE_NAME, defaultRhsWidth, {coverChat: false});
        };
    }, []);

    const handleBatchChange = useCallback((nextBatchIds: string[]) => {
        selectionRevisionRef.current += 1;
        defaultSelectionOnFirstLoadRef.current = false;
        selectedBatchIdsRef.current = nextBatchIds;
        setSelectedBatchIds(nextBatchIds);
        setItemCursor(0);
        setSelectedRecordId('');
    }, []);

    const handleScopeChange = useCallback((scope: LedgerItemScope) => {
        setItemScope(scope);
        setItemCursor(0);
        setSelectedRecordId('');
    }, []);

    const handlePrevItem = useCallback(() => {
        setItemCursor((prev) => Math.max(0, prev - 1));
    }, []);

    const handleNextItem = useCallback(() => {
        setItemCursor((prev) => Math.min(Math.max(visibleItems.length - 1, 0), prev + 1));
    }, [visibleItems.length]);

    const handleExport = useCallback(async () => {
        if (selectedBatchIds.length === 0 || exporting || !canExportExcel) {
            return;
        }
        const itemCount = selectedBatches.reduce((total, batch) => total + getLedgerBatchExportItems(batch).length, 0);
        if (!window.confirm(formatMessage({
            id: 'longxiaodu_ledger_rhs.export.confirm',
            defaultMessage: '将导出 {batchCount} 个批次、{itemCount} 项事项为一个 Excel。已撤回事项不参与导出。仅支持已填报、已审核（审核节点为督办人已审核）、归档或已归档的事项；已填报和已审核事项将在导出时归档，已归档事项可再次导出。批次：{batches}。是否继续？',
        }, {
            batchCount: selectedBatches.length,
            itemCount,
            batches: selectedBatches.map((batch) => batch.code).join('、'),
        }))) {
            return;
        }
        setExporting(true);
        try {
            const {blob, filename} = await exportBatchExcel(selectedBatchIds);
            downloadBlob(blob, filename);
            showToast(formatMessage({
                id: 'longxiaodu_ledger_rhs.toast.export_success',
                defaultMessage: '导出成功',
            }));
            await loadBatches(selectedBatchIds, currentItem?.recordId, {silent: true});
        } catch (error) {
            showToast(toTeableFetchError(error, formatMessage({
                id: 'longxiaodu_ledger_rhs.toast.export_failed',
                defaultMessage: '导出失败，请稍后重试',
            })));
        } finally {
            setExporting(false);
        }
    }, [
        canExportExcel,
        selectedBatches,
        currentItem?.recordId,
        exporting,
        formatMessage,
        loadBatches,
        selectedBatchIds,
        showToast,
    ]);

    const handleSelectCard = useCallback((index: number) => {
        setItemCursor(index);
        setSelectedRecordId(visibleItems[index]?.recordId || '');
    }, [visibleItems]);

    const cardsRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const container = cardsRef.current;
        if (!container) {
            return;
        }
        const selected = container.querySelector<HTMLElement>(
            `[data-ledger-card-index="${itemCursor}"]`,
        );
        selected?.scrollIntoView({behavior: 'smooth', inline: 'nearest', block: 'nearest'});
    }, [itemCursor]);

    const handleSubmitDetail = useCallback(async (payload: LedgerSubmitPayload) => {
        if (!currentItem?.recordId || submitting) {
            return;
        }
        setSubmitting(true);
        try {
            const result = await saveFollowRecord({
                record_id: currentItem.recordId,
                expected_data_version: payload.expectedDataVersion,
                implementation_status: payload.detail.implementation,
                difficulties: payload.detail.difficulties,
                next_plan: payload.detail.nextPlan,
                progress: mapProgressToApi(payload.detail.progress),
                lag_reason: payload.detail.progress === 'delayed' ? payload.detail.lagReason.trim() : null,
                attachments: payload.attachments,
                ...(payload.detail.expectedDate ? {

                    // 接口只要年月日，勿传带时区的 ISO 时间
                    estimated_completion_time: payload.detail.expectedDate.slice(0, 10),
                } : {}),
            });
            if (result.ok !== true) {
                const messages: Record<string, string> = {
                    baseline_changed: '事项已变化，请刷新后重新确认操作',
                    version_required: '事项数据版本已失效，请刷新后重试',
                    lock_busy: '事项正在处理中，请稍后重试',
                    lag_reason_required: '进度为已滞后时必须填写滞后原因',
                };
                const message = messages[result.error_code || ''] || result.message || '提交未成功，请核对填报内容后重试';
                throw Object.assign(new Error(message), {code: result.error_code});
            }
            showToast(result.warnings?.length ? `提交成功；${result.warnings.join('；')}` : formatMessage({
                id: 'longxiaodu_ledger_rhs.toast.submit_success',
                defaultMessage: '提交成功',
            }));
            try {
                await loadBatches(selectedBatchIdsRef.current, currentRecordIdRef.current, {silent: true, throwOnError: true});
                setMutationRefreshFailed(false);
            } catch {
                setMutationRefreshFailed(true);
            }
            return true;
        } catch (error) {
            if ((error as {code?: string}).code === 'baseline_changed') {
                await loadBatches(selectedBatchIdsRef.current, currentRecordIdRef.current, {silent: true});
            }
            showToast(toTeableFetchError(error, formatMessage({
                id: 'longxiaodu_ledger_rhs.toast.submit_failed',
                defaultMessage: '提交失败，请稍后重试',
            })));
            return false;
        } finally {
            setSubmitting(false);
        }
    }, [currentItem?.recordId, formatMessage, loadBatches, selectedBatchIds, showToast, submitting]);

    const handleAssigned = useCallback(async () => {
        // 转办后当前事项会沉底/退出待办；按原索引定位下一条未转办事项，避免跟随跳到末尾。
        await loadBatches(selectedBatchIdsRef.current, undefined, {silent: true, throwOnError: true});
    }, [loadBatches]);

    const handleRefresh = useCallback(async () => {
        if (refreshing || loadState === 'loading') {
            return;
        }
        setRefreshing(true);

        // Loading completion is owned by the latest batch request.
        await loadBatches(selectedBatchIdsRef.current, undefined, {silent: true, minDurationMs: 450});
    }, [loadBatches, loadState, refreshing]);

    const visibleCards = useMemo(() => visibleFlatItems.map((entry, index) => ({
        item: entry.item,
        index,
    })), [visibleFlatItems]);

    const exportDisabled = exporting || !canExportExcel;
    const exportBlockedTip = !canExportExcel ? formatMessage({
        id: 'longxiaodu_ledger_rhs.export.disabled_tip',
        defaultMessage: '仅督办人可导出含有效事项的批次，已撤回事项不参与导出；其余事项须为已填报、已审核（审核节点为督办人已审核）、归档或已归档',
    }) : '';
    const exportBtn = (
        <Button
            type='button'
            emphasis='primary'
            size='sm'
            className='LongxiaoduLedgerRhs__exportBtn'
            onClick={handleExport}
            disabled={exportDisabled}
            aria-disabled={exportDisabled}
        >
            <span className='LongxiaoduLedgerRhs__exportBtnLabel'>
                <FormattedMessage
                    id='longxiaodu_ledger_rhs.export'
                    defaultMessage='导出 Excel'
                />
            </span>
        </Button>
    );

    return (
        <div
            id='rhsContainer'
            className='sidebar-right__body LongxiaoduLedgerRhs'
        >
            <LedgerComposerFullbleed/>
            <LongxiaoduLedgerHeader
                hostControlled={isHostControlledPanel()}
                onRefresh={handleRefresh}
                refreshing={refreshing}
                refreshDisabled={loadState === 'loading'}
            />

            {mutationRefreshFailed && (
                <div role='alert'>
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.submit.refresh_failed'
                        defaultMessage='提交已成功，台账刷新失败。'
                    />
                    <Button
                        onClick={async () => {
                            try {
                                await handleAssigned();
                                setMutationRefreshFailed(false);
                            } catch {
                                setMutationRefreshFailed(true);
                            }
                        }}
                    >
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.action.refresh_retry'
                            defaultMessage='重试刷新台账'
                        />
                    </Button>
                </div>
            )}
            <div className='LongxiaoduLedgerRhs__scroll'>
                {loadState === 'loading' && (
                    <div className='LongxiaoduLedgerRhs__stateTip'>
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.state.loading'
                            defaultMessage='正在加载督办批次…'
                        />
                    </div>
                )}

                {loadState === 'error' && (
                    <div className='LongxiaoduLedgerRhs__stateTip LongxiaoduLedgerRhs__stateTip--error'>
                        <p>{loadError}</p>
                        <button
                            type='button'
                            className='LongxiaoduLedgerRhs__retryBtn'
                            onClick={() => loadBatches()}
                        >
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.state.retry'
                                defaultMessage='重新加载'
                            />
                        </button>
                    </div>
                )}

                {loadState === 'ready' && batches.length === 0 && (
                    <div className='LongxiaoduLedgerRhs__stateTip'>
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.state.empty'
                            defaultMessage='暂无跟进批次'
                        />
                    </div>
                )}

                {loadState === 'ready' && batches.length > 0 && (
                    <>
                        <section className='LongxiaoduLedgerRhs__batchPanel'>
                            <div className='LongxiaoduLedgerRhs__batchRow'>
                                <span className='LongxiaoduLedgerRhs__batchLabel'>
                                    <FormattedMessage
                                        id='longxiaodu_ledger_rhs.batch.label'
                                        defaultMessage='跟进批次'
                                    />
                                </span>
                                <div className='LongxiaoduLedgerRhs__batchSelectWrap'>
                                    <LongxiaoduBatchSelect
                                        batches={batches}
                                        value={selectedBatchIds}
                                        onChange={handleBatchChange}
                                        onRenamed={handleAssigned}
                                    />
                                </div>
                                {exportBlockedTip ? (
                                    <WithTooltip title={exportBlockedTip}>
                                        <span className='LongxiaoduLedgerRhs__exportBtnWrap'>
                                            {exportBtn}
                                        </span>
                                    </WithTooltip>
                                ) : exportBtn}
                            </div>

                            <div className='LongxiaoduLedgerRhs__meta'>
                                <span className='LongxiaoduLedgerRhs__metaRange'>
                                    <FormattedMessage
                                        id='longxiaodu_ledger_rhs.meta.deadline_range'
                                        defaultMessage='截止范围：'
                                    />
                                    <strong>
                                        {selectedDeadlines.length ? `${selectedDeadlines[0]} 至 ${selectedDeadlines[selectedDeadlines.length - 1]}` : '—'}
                                    </strong>
                                </span>
                                <span
                                    className='LongxiaoduLedgerRhs__metaSummary'
                                    aria-label={formatMessage({id: 'longxiaodu_ledger_rhs.meta.summary', defaultMessage: '所选批次事项统计'})}
                                >
                                    {selectedSummary.map((metric) => (
                                        <span key={metric.key}>
                                            {metric.label}
                                            <strong>{metric.value}</strong>
                                            <FormattedMessage
                                                id='longxiaodu_ledger_rhs.meta.unit'
                                                defaultMessage='项'
                                            />
                                        </span>
                                    ))}
                                </span>
                            </div>

                            <div className='LongxiaoduLedgerRhs__itemsBlock'>
                                <div className='LongxiaoduLedgerRhs__itemsHeader'>
                                    <div className='LongxiaoduLedgerRhs__itemsHeaderLead'>
                                        <h3 className='LongxiaoduLedgerRhs__itemsTitle'>
                                            <FormattedMessage
                                                id='longxiaodu_ledger_rhs.items.all_title'
                                                defaultMessage='事项合集'
                                            />
                                        </h3>
                                        <div
                                            className='LongxiaoduLedgerRhs__scopeToggle'
                                            role='group'
                                            aria-label={formatMessage({
                                                id: 'longxiaodu_ledger_rhs.items.scope',
                                                defaultMessage: '事项范围',
                                            })}
                                        >
                                            <button
                                                type='button'
                                                className={classNames('LongxiaoduLedgerRhs__scopeButton', {
                                                    'LongxiaoduLedgerRhs__scopeButton--active': itemScope === 'mine',
                                                })}
                                                aria-pressed={itemScope === 'mine'}
                                                onClick={() => handleScopeChange('mine')}
                                            >
                                                <FormattedMessage
                                                    id='longxiaodu_ledger_rhs.items.scope.mine'
                                                    defaultMessage='我的待办 {count}'
                                                    values={{count: myPendingCount}}
                                                />
                                            </button>
                                            <button
                                                type='button'
                                                className={classNames('LongxiaoduLedgerRhs__scopeButton', {
                                                    'LongxiaoduLedgerRhs__scopeButton--active': itemScope === 'all',
                                                })}
                                                aria-pressed={itemScope === 'all'}
                                                onClick={() => handleScopeChange('all')}
                                            >
                                                <FormattedMessage
                                                    id='longxiaodu_ledger_rhs.items.scope.all'
                                                    defaultMessage='全部事项 {count}'
                                                    values={{count: allFlatItems.length}}
                                                />
                                            </button>
                                        </div>
                                    </div>
                                    <div className='LongxiaoduLedgerRhs__pager'>
                                        <button
                                            type='button'
                                            className='LongxiaoduLedgerRhs__pagerBtn LongxiaoduLedgerRhs__pagerBtn--prev'
                                            onClick={handlePrevItem}
                                            disabled={itemCursor <= 0}
                                            aria-label={formatMessage({
                                                id: 'longxiaodu_ledger_rhs.items.prev',
                                                defaultMessage: '上一项',
                                            })}
                                        >
                                            <PagerChevron className='LongxiaoduLedgerRhs__pagerChevron LongxiaoduLedgerRhs__pagerChevron--prev'/>
                                        </button>
                                        <span className='LongxiaoduLedgerRhs__pagerText'>
                                            <FormattedMessage
                                                id='longxiaodu_ledger_rhs.items.current'
                                                defaultMessage='当前事项 {current}/{total}'
                                                values={{
                                                    current: (
                                                        <em className='LongxiaoduLedgerRhs__pagerCurrent'>
                                                            {visibleItems.length ? itemCursor + 1 : 0}
                                                        </em>
                                                    ),
                                                    total: (
                                                        <em className='LongxiaoduLedgerRhs__pagerTotal'>
                                                            {visibleItems.length}
                                                        </em>
                                                    ),
                                                }}
                                            />
                                        </span>
                                        <button
                                            type='button'
                                            className='LongxiaoduLedgerRhs__pagerBtn LongxiaoduLedgerRhs__pagerBtn--next'
                                            onClick={handleNextItem}
                                            disabled={itemCursor >= visibleItems.length - 1}
                                            aria-label={formatMessage({
                                                id: 'longxiaodu_ledger_rhs.items.next',
                                                defaultMessage: '下一项',
                                            })}
                                        >
                                            <PagerChevron className='LongxiaoduLedgerRhs__pagerChevron LongxiaoduLedgerRhs__pagerChevron--next'/>
                                        </button>
                                    </div>
                                </div>

                                <div
                                    className='LongxiaoduLedgerRhs__cards'
                                    ref={cardsRef}
                                >
                                    {visibleCards.map(({item, index}) => (
                                        <LedgerItemCard
                                            key={item.recordId || item.id}
                                            item={item}
                                            index={index}
                                            selected={index === itemCursor}
                                            onSelect={() => handleSelectCard(index)}
                                        />
                                    ))}
                                    {visibleItems.length === 0 && (
                                        <div className='LongxiaoduLedgerRhs__stateTip'>
                                            {selectedBatches.length === 0 ? (
                                                <FormattedMessage
                                                    id='longxiaodu_ledger_rhs.items.no_selection'
                                                    defaultMessage='选择至少一个批次后查看事项合集'
                                                />
                                            ) : (
                                                <FormattedMessage
                                                    id={itemScope === 'mine' ? 'longxiaodu_ledger_rhs.items.mine_empty' : 'longxiaodu_ledger_rhs.items.all_empty'}
                                                    defaultMessage={itemScope === 'mine' ? '暂无我的待办，可切换到“全部事项”查看督办或协办记录' : '暂无事项'}
                                                />
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </section>

                        {currentItem ? (
                            <LongxiaoduLedgerItemDetail
                                key={`${currentUserId}:${currentItem.recordId}`}
                                item={currentItem}
                                onSubmit={handleSubmitDetail}
                                onAssigned={handleAssigned}
                                submitting={submitting}
                                refreshVersion={historyRefreshVersion}
                                footerContainer={footerContainer}
                                flowSlot={currentItem?.recordId ? (
                                    <FollowHistory
                                        recordId={currentItem.recordId}
                                        userId={currentUserId}
                                        refreshVersion={historyRefreshVersion}
                                    />
                                ) : null}
                            />
                        ) : (
                            <div className='LongxiaoduLedgerRhs__stateTip'>
                                {selectedBatches.length === 0 ? (
                                    <FormattedMessage
                                        id='longxiaodu_ledger_rhs.detail.no_selection'
                                        defaultMessage='暂未选择跟进批次'
                                    />
                                ) : (
                                    <FormattedMessage
                                        id='longxiaodu_ledger_rhs.detail.empty'
                                        defaultMessage='暂无可查看的事项详情'
                                    />
                                )}
                            </div>
                        )}
                    </>
                )}
            </div>

            <div
                className='LongxiaoduLedgerRhs__footerSlot'
                ref={setFooterContainer}
            />
        </div>
    );
}

function LedgerItemCard({
    item,
    index,
    selected,
    onSelect,
}: {
    item: LedgerItem;
    index: number;
    selected: boolean;
    onSelect: () => void;
}) {
    const statusKey = getLedgerFollowStatusKey(item);
    return (
        <button
            type='button'
            data-ledger-card-index={index}
            className={classNames('LongxiaoduLedgerRhs__card', {
                [`LongxiaoduLedgerRhs__card--${statusKey}`]: true,
                'LongxiaoduLedgerRhs__card--selected': selected,
            })}
            title={item.title}
            onClick={onSelect}
        >
            <div className='LongxiaoduLedgerRhs__cardTop'>
                <span className='LongxiaoduLedgerRhs__cardId'>{item.id}</span>
                {item.statusLabel ? (
                    <span
                        className={`LongxiaoduLedgerRhs__cardStatus LongxiaoduLedgerRhs__cardStatus--${statusKey}`}
                    >
                        <i aria-hidden={true}/>
                        {item.statusLabel}
                    </span>
                ) : null}
            </div>
            <WithTooltip title={item.summary}>
                <p className='LongxiaoduLedgerRhs__cardSummary'>{item.summary}</p>
            </WithTooltip>
            <div className='LongxiaoduLedgerRhs__cardTags'>
                {item.tags.map((tag) => (
                    <span
                        key={tag.label}
                        className={classNames('LongxiaoduLedgerRhs__tag', {
                            'LongxiaoduLedgerRhs__tag--danger': tag.tone === 'danger',
                            'LongxiaoduLedgerRhs__tag--warning': tag.tone === 'warning',
                            'LongxiaoduLedgerRhs__tag--info': tag.tone === 'info',
                            'LongxiaoduLedgerRhs__tag--success': tag.tone === 'success',
                            'LongxiaoduLedgerRhs__tag--neutral': tag.tone === 'neutral',
                        })}
                    >
                        {tag.label}
                    </span>
                ))}
            </div>
        </button>
    );
}

export default React.memo(LongxiaoduLedgerRhs);
