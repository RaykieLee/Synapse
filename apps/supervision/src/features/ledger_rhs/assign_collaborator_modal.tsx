// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {FormattedMessage, useIntl} from 'react-intl';

import {formatContactDepartmentLabel, searchContactMembers, toTeableFetchError} from 'client/supervision_teable_client';
import type {ContactMemberEntry} from 'client/supervision_teable_client';

import InfiniteVirtualList from 'components/common/infinite_virtual_list';

import checkboxCheckedIcon from 'images/aiplus/longxiaodu/checkbox-checked.svg';
import modalCloseIcon from 'images/aiplus/longxiaodu/modal-close.svg';
import searchIcon from 'images/aiplus/longxiaodu/search.svg';

import LedgerPersonAvatar from './ledger_person_avatar';
import type {AssignableCollaboratorRole, LedgerMemberCandidate} from './mock_data';

type Props = {
    open: boolean;
    role: AssignableCollaboratorRole;
    confirming?: boolean;
    taskTitle?: string;
    taskCode?: string;

    /** 已选成员姓名，用于回显选中态 */
    initialSelectedName?: string;
    onClose: () => void;
    onConfirm: (member: LedgerMemberCandidate) => void | Promise<void>;
};

const ROLE_TITLE: Record<AssignableCollaboratorRole, {id: string; defaultMessage: string}> = {
    transfer: {
        id: 'longxiaodu_ledger_rhs.assign_modal.title.transfer',
        defaultMessage: '设置转办人',
    },
    'sub-transfer': {
        id: 'longxiaodu_ledger_rhs.assign_modal.title.sub_transfer',
        defaultMessage: '设置次级转办人',
    },
};

const SEARCH_DEBOUNCE_MS = 300;
const PAGE_SIZE = 30;

/** Figma 行高：py8 + 双行文案 ≈ 56，行间距 4 */
const MEMBER_ROW_HEIGHT = 60;

function leafDepartment(entry: ContactMemberEntry): string {
    const path = (entry.deptPath || []).map((part) => String(part || '').trim()).filter(Boolean);
    if (path.length > 0) {
        return path[path.length - 1];
    }
    const fromText = String(entry.deptPathText || '').
        split(/\s*\/\s*/).
        map((part) => part.trim()).
        filter(Boolean);
    if (fromText.length > 0) {
        return fromText[fromText.length - 1];
    }
    return String(entry.deptName || entry.subtitle || '').trim();
}

function mapContactToCandidate(entry: ContactMemberEntry): LedgerMemberCandidate {
    const deptPath = (entry.deptPath || []).map((part) => String(part || '').trim()).filter(Boolean);
    const deptPathText = String(entry.deptPathText || '').trim();
    return {
        id: entry.id,
        name: entry.name,
        email: entry.email?.trim() || '',
        department: leafDepartment(entry) || formatContactDepartmentLabel(entry),
        deptPath: deptPath.length > 0 ? deptPath : undefined,
        deptPathText: deptPathText || undefined,
        avatar: entry.avatar ?? null,
        mattermostUserId: entry.mattermostUserId,
    };
}

/** 面包屑优先用接口 deptPathText；按 / 拆分以便末级加粗 */
function buildBreadcrumbParts(member?: LedgerMemberCandidate | null): string[] {
    const fromText = String(member?.deptPathText || '').
        split(/\s*\/\s*/).
        map((part) => part.trim()).
        filter(Boolean);
    if (fromText.length > 0) {
        return fromText;
    }
    const path = (member?.deptPath || []).filter(Boolean);
    if (path.length > 0) {
        return path;
    }
    if (member?.department) {
        return [member.department];
    }
    return [];
}

function AssignCollaboratorModal({
    open,
    role,
    confirming = false,
    taskTitle,
    taskCode,
    initialSelectedName,
    onClose,
    onConfirm,
}: Props) {
    const {formatMessage} = useIntl();
    const [keyword, setKeyword] = useState('');
    const [debouncedKeyword, setDebouncedKeyword] = useState('');
    const [selectedId, setSelectedId] = useState('');
    const [members, setMembers] = useState<LedgerMemberCandidate[]>([]);
    const [total, setTotal] = useState(0);
    const [pageNo, setPageNo] = useState(0);
    const [loading, setLoading] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState('');
    const requestSeqRef = useRef(0);

    useEffect(() => {
        if (!open) {
            return;
        }
        setKeyword('');
        setDebouncedKeyword('');
        setSelectedId('');
        setMembers([]);
        setTotal(0);
        setPageNo(0);
        setError('');
        setLoading(false);
        setLoadingMore(false);
    }, [open, initialSelectedName]);

    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const timer = window.setTimeout(() => {
            setDebouncedKeyword(keyword.trim());
        }, SEARCH_DEBOUNCE_MS);
        return () => window.clearTimeout(timer);
    }, [keyword, open]);

    const fetchPage = useCallback(async (page: number, keywordValue: string, append: boolean) => {
        const seq = ++requestSeqRef.current;
        if (append) {
            setLoadingMore(true);
        } else {
            setLoading(true);
            setError('');
        }

        try {
            const result = await searchContactMembers({
                keyword: keywordValue,
                page,
                size: PAGE_SIZE,
            });
            if (seq !== requestSeqRef.current) {
                return;
            }
            const nextMembers = result.list.map(mapContactToCandidate);
            setTotal(result.total);
            setPageNo(result.pageNo || page);
            setMembers((prev) => {
                if (!append) {
                    return nextMembers;
                }
                const seen = new Set(prev.map((item) => item.id));
                const merged = [...prev];
                nextMembers.forEach((item) => {
                    if (!seen.has(item.id)) {
                        merged.push(item);
                    }
                });
                return merged;
            });
            if (!append && initialSelectedName) {
                const matched = nextMembers.find((m) => m.name === initialSelectedName);
                if (matched) {
                    setSelectedId(matched.id);
                }
            }
        } catch (err) {
            if (seq !== requestSeqRef.current) {
                return;
            }
            if (!append) {
                setMembers([]);
                setTotal(0);
                setPageNo(0);
                setError(toTeableFetchError(err, formatMessage({
                    id: 'longxiaodu_ledger_rhs.assign_modal.search_failed',
                    defaultMessage: '人员搜索失败，请稍后重试',
                })));
            }
        } finally {
            if (seq === requestSeqRef.current) {
                setLoading(false);
                setLoadingMore(false);
            }
        }
    }, [formatMessage, initialSelectedName]);

    useEffect(() => {
        if (!open) {
            return;
        }
        setMembers([]);
        setTotal(0);
        setPageNo(0);
        fetchPage(1, debouncedKeyword, false);
    }, [debouncedKeyword, fetchPage, open]);

    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !confirming) {
                onClose();
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [confirming, open, onClose]);

    const selectedMember = useMemo(
        () => members.find((member) => member.id === selectedId),
        [members, selectedId],
    );

    const breadcrumbParts = useMemo(() => {
        if (selectedMember) {
            return buildBreadcrumbParts(selectedMember);
        }
        // 未勾选：只展示公司（组织路径首段），不跟列表第一人整条路径
        const sample = members.find((member) => buildBreadcrumbParts(member).length > 0);
        const parts = buildBreadcrumbParts(sample || null);
        return parts.length > 0 ? [parts[0]] : [];
    }, [members, selectedMember]);

    const hasNextPage = members.length < total;

    const handleLoadNextPage = useCallback(() => {
        if (!hasNextPage || loading || loadingMore) {
            return;
        }
        fetchPage(pageNo + 1, debouncedKeyword, true);
    }, [debouncedKeyword, fetchPage, hasNextPage, loading, loadingMore, pageNo]);

    const handleConfirm = useCallback(() => {
        if (!selectedMember || confirming) {
            return;
        }
        onConfirm(selectedMember);
    }, [confirming, onConfirm, selectedMember]);

    const renderMemberRow = useCallback(({item, style}: {item: LedgerMemberCandidate; style: React.CSSProperties; index: number}) => {
        const selected = item.id === selectedId;
        return (
            <div
                style={style}
                className='LongxiaoduLedgerRhs__assignMemberRow'
            >
                <button
                    type='button'
                    role='option'
                    aria-selected={selected}
                    className={classNames('LongxiaoduLedgerRhs__assignMember', {
                        'LongxiaoduLedgerRhs__assignMember--selected': selected,
                    })}
                    onClick={() => setSelectedId((prev) => (prev === item.id ? '' : item.id))}
                >
                    <span
                        className={classNames(
                            'LongxiaoduLedgerRhs__assignCheck',
                            {'LongxiaoduLedgerRhs__assignCheck--checked': selected},
                        )}
                        aria-hidden={true}
                    >
                        {selected ? (
                            <img
                                src={checkboxCheckedIcon}
                                alt=''
                                width={18}
                                height={18}
                            />
                        ) : (
                            <span className='LongxiaoduLedgerRhs__assignCheckBox'/>
                        )}
                    </span>
                    <LedgerPersonAvatar
                        person={item}
                        className='LongxiaoduLedgerRhs__assignAvatar'
                    />
                    <span className='LongxiaoduLedgerRhs__assignMemberMeta'>
                        <span className='LongxiaoduLedgerRhs__assignMemberTop'>
                            <span className='LongxiaoduLedgerRhs__assignMemberName'>{item.name}</span>
                            {item.department && (
                                <span className='LongxiaoduLedgerRhs__assignMemberDept'>
                                    {item.department}
                                </span>
                            )}
                        </span>
                        <span className='LongxiaoduLedgerRhs__assignMemberEmail'>
                            {item.email || '—'}
                        </span>
                    </span>
                </button>
            </div>
        );
    }, [selectedId]);

    const renderLoadingRow = useCallback(({style}: {index: number; style: React.CSSProperties}) => (
        <div
            style={style}
            className='LongxiaoduLedgerRhs__assignMemberLoading'
        >
            <FormattedMessage
                id='longxiaodu_ledger_rhs.assign_modal.loading_more'
                defaultMessage='加载更多…'
            />
        </div>
    ), []);

    if (!open) {
        return null;
    }

    return createPortal(
        <div
            className='LongxiaoduLedgerRhs__assignOverlay'
            role='presentation'
            onClick={confirming ? undefined : onClose}
        >
            <div
                className='LongxiaoduLedgerRhs__assignModal'
                role='dialog'
                aria-modal={true}
                aria-labelledby='longxiaodu-ledger-assign-title'
                onClick={(event) => event.stopPropagation()}
            >
                <div className='LongxiaoduLedgerRhs__assignMain'>
                    <div className='LongxiaoduLedgerRhs__assignHeader'>
                        <h2
                            id='longxiaodu-ledger-assign-title'
                            className='LongxiaoduLedgerRhs__assignTitle'
                        >
                            <FormattedMessage {...ROLE_TITLE[role]}/>
                        </h2>
                        <button
                            type='button'
                            className='LongxiaoduLedgerRhs__assignClose'
                            onClick={onClose}
                            disabled={confirming}
                            aria-label={formatMessage({
                                id: 'longxiaodu_ledger_rhs.assign_modal.close',
                                defaultMessage: '关闭',
                            })}
                        >
                            <img
                                src={modalCloseIcon}
                                alt=''
                                width={24}
                                height={24}
                                aria-hidden={true}
                            />
                        </button>
                    </div>

                    {taskTitle && (
                        <p>
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.assign_modal.task'
                                defaultMessage='转办事项：{title}（{code}）'
                                values={{title: taskTitle, code: taskCode}}
                            />
                        </p>
                    )}
                    <label className='LongxiaoduLedgerRhs__assignSearch'>
                        <img
                            className='LongxiaoduLedgerRhs__assignSearchIcon'
                            src={searchIcon}
                            alt=''
                            width={16}
                            height={16}
                            aria-hidden={true}
                        />
                        <span className='sr-only'>
                            {formatMessage({
                                id: 'longxiaodu_ledger_rhs.assign_modal.search',
                                defaultMessage: '搜索部门、成员或邮箱',
                            })}
                        </span>
                        <input
                            type='search'
                            value={keyword}
                            onChange={(event) => setKeyword(event.target.value)}
                            placeholder={formatMessage({
                                id: 'longxiaodu_ledger_rhs.assign_modal.search',
                                defaultMessage: '搜索部门、成员或邮箱',
                            })}
                        />
                    </label>

                    <div className='LongxiaoduLedgerRhs__assignBody'>
                        <div className='LongxiaoduLedgerRhs__assignSelectHeader'>
                            <span className='LongxiaoduLedgerRhs__assignSelectLabel'>
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.assign_modal.select_members'
                                    defaultMessage='选择成员'
                                />
                            </span>
                            <p className='LongxiaoduLedgerRhs__assignBreadcrumb'>
                                {breadcrumbParts.map((part, index) => {
                                    const isLast = index === breadcrumbParts.length - 1;
                                    return (
                                        <React.Fragment key={`${part}-${index}`}>
                                            {index > 0 && (
                                                <span className='LongxiaoduLedgerRhs__assignBreadcrumbSep'>{' / '}</span>
                                            )}
                                            <span
                                                className={classNames('LongxiaoduLedgerRhs__assignBreadcrumbPart', {
                                                    'LongxiaoduLedgerRhs__assignBreadcrumbPart--current': isLast,
                                                })}
                                            >
                                                {part}
                                            </span>
                                        </React.Fragment>
                                    );
                                })}
                            </p>
                        </div>

                        {loading && members.length === 0 && (
                            <div className='LongxiaoduLedgerRhs__assignEmpty'>
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.assign_modal.loading'
                                    defaultMessage='正在搜索…'
                                />
                            </div>
                        )}

                        {!loading && error && (
                            <div className='LongxiaoduLedgerRhs__assignEmpty'>{error}</div>
                        )}

                        {!loading && !error && members.length === 0 && (
                            <div className='LongxiaoduLedgerRhs__assignEmpty'>
                                <FormattedMessage
                                    id='longxiaodu_ledger_rhs.assign_modal.empty'
                                    defaultMessage='未找到匹配成员'
                                />
                            </div>
                        )}

                        {members.length > 0 && (
                            <div className='LongxiaoduLedgerRhs__assignMemberList'>
                                <InfiniteVirtualList
                                    items={members}
                                    itemSize={MEMBER_ROW_HEIGHT}
                                    hasNextPage={hasNextPage}
                                    isNextPageLoading={loadingMore}
                                    loadNextPage={handleLoadNextPage}
                                    resetKey={debouncedKeyword}
                                    minimumBatchSize={PAGE_SIZE}
                                    renderRow={renderMemberRow}
                                    renderLoadingRow={renderLoadingRow}
                                    getItemKey={(item) => item.id}
                                    aria-label={formatMessage({
                                        id: 'longxiaodu_ledger_rhs.assign_modal.select_members',
                                        defaultMessage: '选择成员',
                                    })}
                                />
                            </div>
                        )}
                    </div>
                </div>

                <div className='LongxiaoduLedgerRhs__assignFooter'>
                    <button
                        type='button'
                        className='LongxiaoduLedgerRhs__assignCancel'
                        onClick={onClose}
                        disabled={confirming}
                    >
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.assign_modal.cancel'
                            defaultMessage='取消'
                        />
                    </button>
                    <button
                        type='button'
                        className='LongxiaoduLedgerRhs__assignConfirm'
                        disabled={!selectedMember || confirming}
                        onClick={handleConfirm}
                    >
                        <FormattedMessage
                            id={confirming ? 'longxiaodu_ledger_rhs.assign_modal.confirming' : 'longxiaodu_ledger_rhs.assign_modal.confirm'}
                            defaultMessage={confirming ? '设置中…' : '确认转办'}
                        />
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

export default React.memo(AssignCollaboratorModal);
