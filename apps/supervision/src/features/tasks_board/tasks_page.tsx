// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';
import {useDispatch} from 'react-redux';

import {ArrowLeftIcon, ChevronDownIcon, ClockOutlineIcon, MagnifyIcon} from '@mattermost/compass-icons/components';
import {Button} from '@mattermost/shared/components/button';

import {selectLhsItem} from 'actions/views/lhs';
import {suppressRHS, unsuppressRHS} from 'actions/views/rhs';

import {CollaboratorCard} from 'components/longxiaodu_ledger_rhs/collaborator_card';
import type {LedgerCollaborator} from 'components/longxiaodu_ledger_rhs/mock_data';

import {LhsItemType, LhsPage} from 'types/store/lhs';

import {
    mapBoardStatValues,
    mapBoardTaskDetail,
    mapBoardTaskRow,
    type BoardFollowRoleCard,
    type BoardFollowStatus,
    type BoardFollowUp,
    type BoardItemStatus,
    type BoardProgressStatus,
    type BoardStatKey,
    type BoardStatValues,
    type BoardTaskRow,
} from './map_api_to_tasks_board';

import TaskFlowDetailsView, {FollowUpAttachmentList} from './task_flow_details';

import {
    fetchBoardFilterOptions,
    fetchBoardTaskDetail,
    fetchBoardTaskFlowDetails,
    fetchBoardTasks,
    fetchBoardTaskStats,
    normalizeBoardFilterOptions,
    toTeableFetchError,
    type BoardFilterOptionField,
    type BoardFilterOptionItem,
    type BoardTaskFlowDetailGroup,
    type BoardTasksQuery,
} from 'client/supervision_teable_client';

import './tasks_page.scss';

type BoardStatCard = {
    key: BoardStatKey;
    label: string;
    valueTone?: 'warning' | 'danger' | 'brand' | 'success';
    /** 数值旁辅助说明（Figma：风险/逾期） */
    hint?: string;
};

/**
 * Figma 6560:9061 指标卡顺序与配色：
 * 事项总数、正常 · 风险（橙）· 逾期（红）· 推进中（蓝）· 已落实（绿）· 已滞后（红）
 */
const BOARD_STAT_CARDS: BoardStatCard[] = [
    {key: 'total', label: '事项总数'},
    {key: 'normal', label: '正常'},
    {key: 'risk', label: '风险', valueTone: 'warning', hint: '(截止前 7 天）'},
    {key: 'overdue', label: '逾期', valueTone: 'danger', hint: '(过截止时间）'},
    {key: 'in_progress', label: '推进中', valueTone: 'brand'},
    {key: 'done', label: '已落实', valueTone: 'success'},
    {key: 'lagging', label: '已滞后', valueTone: 'danger'},
];

function DetailLongText({text}: {text: string}) {
    const [expanded, setExpanded] = useState(false);
    const [overflowing, setOverflowing] = useState(false);
    const valueRef = useRef<HTMLSpanElement>(null);
    const value = displayText(text);

    useLayoutEffect(() => {
        const element = valueRef.current;
        if (!element || expanded) {
            return;
        }
        setOverflowing(element.scrollHeight > element.clientHeight + 1);
    }, [expanded, value]);

    return (
        <span className='TasksPage__detailLongText'>
            <span
                ref={valueRef}
                className={expanded ? 'TasksPage__detailLongTextValue' : 'TasksPage__detailLongTextValue TasksPage__detailLongTextValue--collapsed'}
            >
                {value}
            </span>
            {overflowing && (
                <Button
                    type='button'
                    emphasis='tertiary'
                    size='sm'
                    className='TasksPage__detailLongTextToggle'
                    aria-expanded={expanded}
                    onClick={() => setExpanded((previous) => !previous)}
                >
                    {expanded ? '收起' : '展开'}
                </Button>
            )}
        </span>
    );
}

const EMPTY_STAT_VALUES: BoardStatValues = {
    total: 0,
    normal: 0,
    risk: 0,
    overdue: 0,
    in_progress: 0,
    done: 0,
    lagging: 0,
};

type SelectFilterKey =
    | 'responsibleUnit'
    | 'districtOwner'
    | 'deptOwner'
    | 'deptManager'
    | 'supervisor'
    | 'handler';

type CheckFilterKey = 'itemStatus' | 'completion' | 'evaluation';

type SelectFilterConfig = {
    key: SelectFilterKey;
    label: string;
    apiField: BoardFilterOptionField;
};

type CheckFilterConfig = {
    key: CheckFilterKey;
    label: string;
    allLabel: string;
    options: string[];
};

/** Figma：搜索框右侧 6 个下拉同一行，占位文案即字段名 */
const SELECT_FILTERS: SelectFilterConfig[] = [
    {key: 'responsibleUnit', label: '责任单位', apiField: 'responsible_unit'},
    {key: 'districtOwner', label: '区级责任人', apiField: 'district_responsible'},
    {key: 'deptOwner', label: '部门责任人', apiField: 'department_responsible'},
    {key: 'deptManager', label: '部门主管', apiField: 'department_manager'},
    {key: 'supervisor', label: '督办人', apiField: 'supervisor'},
    {key: 'handler', label: '经办人', apiField: 'handler'},
];

const ALL_FILTER_OPTION_FIELDS: BoardFilterOptionField[] = [
    'responsible_unit',
    'district_responsible',
    'department_responsible',
    'department_manager',
    'supervisor',
    'handler',
];

type PreloadedOptionsMap = Partial<Record<BoardFilterOptionField, BoardFilterOptionItem[]>>;

/** 事项状态默认不传（空=全量）；用户勾选后再传 item_statuses。选项顺序对齐 Figma 6560:9126 */
const CHECK_FILTERS: CheckFilterConfig[] = [
    {key: 'itemStatus', label: '事项状态', allLabel: '全部', options: ['正常', '逾期', '风险']},
    {key: 'completion', label: '办结状态', allLabel: '全部', options: ['未办结', '已办结']},
    {key: 'evaluation', label: '进度评价', allLabel: '全部', options: ['推进中', '已落实', '已滞后']},
];

/** 勾选/输入后自动查询的防抖间隔 */
const FILTER_QUERY_DEBOUNCE_MS = 400;

/** 已选 value → 展示用 label；选项未命中时回退 value 本身 */
function resolveFilterOptionLabel(
    selectedValue: string,
    options: BoardFilterOptionItem[],
): string {
    const matched = options.find((option) => option.value === selectedValue);
    return matched?.label || selectedValue;
}

const EMPTY_CELL = '—';

const ITEM_CATEGORY_TIP: Record<string, string> = {
    A: 'A—上级重点工作',
    B: 'B—区级重点工作',
    C: 'C—其他重点工作',
};

/** 分页 take，对齐 docs/事项看板-原型字段映射.md §1 */
const PAGE_SIZE_OPTIONS = [10, 20, 30, 50] as const;
type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];
const DEFAULT_PAGE_SIZE: PageSize = 20;

const DEFAULT_SORT_BY = 'assigned_date';
const DEFAULT_SORT_ORDER = 'desc' as const;

function displayText(value: string | null | undefined): string {
    if (value == null || value === '') {
        return EMPTY_CELL;
    }
    return value;
}

/** 跟进记录日期：仅保留年月日（2026-10-13 16:33:32 → 2026-10-13） */
function formatFollowDate(value: string | null | undefined): string {
    if (value == null || value === '') {
        return EMPTY_CELL;
    }
    const matched = value.match(/(\d{4}-\d{2}-\d{2})/);
    if (!matched) {
        return value;
    }
    return matched[1];
}

/** 跟进角色卡 → 督办台账协作者卡（复用头像 / 勾选角标） */
function toFollowCollaborator(roleCard: BoardFollowRoleCard): LedgerCollaborator {
    return {
        id: roleCard.id,
        role: roleCard.role,
        name: roleCard.names,
        submitStatus: roleCard.submitStatus,
        people: roleCard.people,
    };
}

function followStatusClass(status: BoardFollowStatus): string {
    switch (status) {
    case '跟进中':
        return 'TasksPage__followStatus TasksPage__followStatus--brand';
    case '逾期未填报':
        return 'TasksPage__followStatus TasksPage__followStatus--danger';
    case '已驳回':
        return 'TasksPage__followStatus TasksPage__followStatus--warning';
    case '已填报':
    case '已审核':
        return 'TasksPage__followStatus TasksPage__followStatus--success';
    case '归档':
    case '已撤回':
        return 'TasksPage__followStatus TasksPage__followStatus--muted';
    case '':
        return 'TasksPage__followStatus';
    default: {
        const exhaustive: never = status;
        return exhaustive;
    }
    }
}

/** 终态不展示节点胶囊（与跟进状态重复）；其余保留 node_status 标签 */
function shouldShowFollowNodeTag(followStatus: BoardFollowStatus, nodeStatus: string): boolean {
    if (!nodeStatus) {
        return false;
    }
    if (followStatus === '归档' || followStatus === '已撤回') {
        return false;
    }
    return !(/归档|已办结|已撤回/).test(nodeStatus);
}

function followProgressTone(progress: BoardProgressStatus): string {
    switch (progress) {
    case '推进中':
        return 'TasksPage__followProgressValue TasksPage__followProgressValue--brand';
    case '已落实':
        return 'TasksPage__followProgressValue TasksPage__followProgressValue--success';
    case '已滞后':
        return 'TasksPage__followProgressValue TasksPage__followProgressValue--danger';
    case '':
        return 'TasksPage__followProgressValue';
    default: {
        const _exhaustive: never = progress;
        return _exhaustive;
    }
    }
}

function itemStatusClass(status: BoardItemStatus): string {
    switch (status) {
    case '正常':
        return 'TasksPage__itemStatus TasksPage__itemStatus--normal';
    case '风险':
        return 'TasksPage__itemStatus TasksPage__itemStatus--risk';
    case '逾期':
        return 'TasksPage__itemStatus TasksPage__itemStatus--overdue';
    case '':
        return 'TasksPage__itemStatus';
    default: {
        const _exhaustive: never = status;
        return _exhaustive;
    }
    }
}

function progressClass(progress: BoardProgressStatus): string {
    switch (progress) {
    case '推进中':
        return 'TasksPage__progress TasksPage__progress--brand';
    case '已落实':
        return 'TasksPage__progress TasksPage__progress--success';
    case '已滞后':
        return 'TasksPage__progress TasksPage__progress--danger';
    case '':
        return 'TasksPage__progress';
    default: {
        const _exhaustive: never = progress;
        return _exhaustive;
    }
    }
}

/** 多选全选/未选均视为不过滤（空数组） */
function selectedOrEmpty(selected: string[], allOptions: string[]): string[] {
    if (selected.length === 0 || selected.length === allOptions.length) {
        return [];
    }
    return selected;
}

function buildBoardQuery(params: {
    page: number;
    pageSize: PageSize;
    keyword: string;
    selectValues: Record<SelectFilterKey, string[]>;
    checkValues: Record<CheckFilterKey, string[]>;
}): BoardTasksQuery {
    const itemStatuses = selectedOrEmpty(params.checkValues.itemStatus, CHECK_FILTERS[0].options);
    const completionStatuses = selectedOrEmpty(params.checkValues.completion, CHECK_FILTERS[1].options);
    const progressStatuses = selectedOrEmpty(params.checkValues.evaluation, CHECK_FILTERS[2].options);
    const keyword = params.keyword.trim();

    return {
        take: params.pageSize,
        skip: (params.page - 1) * params.pageSize,
        sort_by: DEFAULT_SORT_BY,
        sort_order: DEFAULT_SORT_ORDER,
        keyword: keyword || undefined,
        responsible_unit: params.selectValues.responsibleUnit,
        district_responsible: params.selectValues.districtOwner,
        department_responsible: params.selectValues.deptOwner,
        department_manager: params.selectValues.deptManager,
        supervisor: params.selectValues.supervisor,
        handler: params.selectValues.handler,
        item_statuses: itemStatuses,
        completion_statuses: completionStatuses,
        progress_statuses: progressStatuses,
    };
}

function buildPageItems(current: number, total: number): Array<number | 'ellipsis'> {
    if (total <= 7) {
        return Array.from({length: total}, (_, index) => index + 1);
    }

    const pages = new Set<number>([1, total, current, current - 1, current + 1, current - 2, current + 2]);
    const sorted = Array.from(pages).filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
    const items: Array<number | 'ellipsis'> = [];

    sorted.forEach((page, index) => {
        if (index > 0 && page - sorted[index - 1] > 1) {
            items.push('ellipsis');
        }
        items.push(page);
    });

    return items;
}

function emptySelectValues(): Record<SelectFilterKey, string[]> {
    return {
        responsibleUnit: [],
        districtOwner: [],
        deptOwner: [],
        deptManager: [],
        supervisor: [],
        handler: [],
    };
}

function emptyCheckValues(): Record<CheckFilterKey, string[]> {
    return {
        itemStatus: [],
        completion: [],
        evaluation: [],
    };
}

type FilterSelectProps = {
    label: string;

    /** 已选 option.value 列表（人员为 usr...；机构可为名称） */
    value: string[];
    apiField: BoardFilterOptionField;

    /** 进页预加载的全量候选；有值时打开下拉不再请求 */
    preloadedOptions: BoardFilterOptionItem[];
    preloadReady: boolean;
    open: boolean;
    menuId: string;

    /** 事项看板下拉筛选默认多选 */
    multiple?: boolean;
    onOpen: () => void;
    onClose: () => void;

    /** 提交选中的 option.value[] */
    onChange: (value: string[]) => void;

    /** 清空已选并按新条件重新请求 */
    onClear: () => void;
};

const DROPDOWN_CHIP_GAP = 4;

function FilterSelect({
    label,
    value,
    apiField,
    preloadedOptions,
    preloadReady,
    open,
    menuId,
    multiple = true,
    onOpen,
    onClose,
    onChange,
    onClear,
}: FilterSelectProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const controlRef = useRef<HTMLDivElement>(null);
    const measureRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const [query, setQuery] = useState('');
    const [fallbackOptions, setFallbackOptions] = useState<BoardFilterOptionItem[]>([]);
    const [fallbackLoading, setFallbackLoading] = useState(false);
    const [optionsError, setOptionsError] = useState('');
    const [visibleCount, setVisibleCount] = useState(value.length);

    const updateVisibleCount = useCallback(() => {
        const control = controlRef.current;
        const measure = measureRef.current;
        if (!control || !measure || value.length === 0) {
            setVisibleCount(value.length);
            return;
        }

        const chipNodes = Array.from(measure.querySelectorAll<HTMLElement>('[data-measure-chip]'));
        const countNode = measure.querySelector<HTMLElement>('[data-measure-count]');
        // 搜索区 / 箭头在 control 外，可用宽度即 chip 容器宽度
        const available = Math.max(0, control.clientWidth);
        let used = 0;
        let nextVisible = 0;

        for (let index = 0; index < chipNodes.length; index++) {
            const chipWidth = chipNodes[index].offsetWidth + DROPDOWN_CHIP_GAP;
            const rest = value.length - (index + 1);
            if (countNode) {
                countNode.textContent = `+${Math.max(rest, 1)}`;
            }
            const countWidth = rest > 0 && countNode
                ? countNode.offsetWidth + DROPDOWN_CHIP_GAP
                : 0;

            if (used + chipWidth + countWidth > available) {
                break;
            }

            used += chipWidth;
            nextVisible = index + 1;
        }

        // 至少展示 1 个已选项，避免只剩 +N
        setVisibleCount(value.length === 0 ? 0 : Math.max(1, nextVisible));
    }, [value]);

    useLayoutEffect(() => {
        updateVisibleCount();
    }, [updateVisibleCount, query, open]);

    useEffect(() => {
        const control = controlRef.current;
        if (!control || typeof ResizeObserver === 'undefined') {
            return undefined;
        }

        const observer = new ResizeObserver(() => {
            updateVisibleCount();
        });
        observer.observe(control);
        return () => observer.disconnect();
    }, [updateVisibleCount]);

    useEffect(() => {
        if (!open) {
            setQuery('');
            setOptionsError('');
            return undefined;
        }

        const onPointerDown = (event: MouseEvent) => {
            if (event.target instanceof Node && rootRef.current?.contains(event.target)) {
                return;
            }
            onClose();
        };

        document.addEventListener('mousedown', onPointerDown);
        return () => {
            document.removeEventListener('mousedown', onPointerDown);
        };
    }, [open, onClose]);

    // 预加载未命中时再回退请求一次全量候选
    useEffect(() => {
        if (!open || !preloadReady || preloadedOptions.length > 0) {
            return undefined;
        }

        let cancelled = false;
        setFallbackLoading(true);
        setOptionsError('');

        fetchBoardFilterOptions({field: apiField}).
            then((data) => {
                if (cancelled) {
                    return;
                }
                setFallbackOptions(normalizeBoardFilterOptions(data.options));
                setFallbackLoading(false);
            }).
            catch((error: unknown) => {
                if (cancelled) {
                    return;
                }
                setFallbackOptions([]);
                setOptionsError(toTeableFetchError(error, '筛选选项加载失败，请稍后重试'));
                setFallbackLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [apiField, open, preloadReady, preloadedOptions.length]);

    const keyword = query.trim();
    const sourceOptions = preloadedOptions.length > 0 ? preloadedOptions : fallbackOptions;
    const optionsLoading = (!preloadReady && preloadedOptions.length === 0) || fallbackLoading;

    // 关键字按 label 本地过滤；搜索中不强制置顶已选项（无匹配时仅「全部」+ 空态）
    const filteredOptions = useMemo(() => {
        const lowered = keyword.toLowerCase();
        if (!lowered) {
            return sourceOptions;
        }
        return sourceOptions.filter((option) => option.label.toLowerCase().includes(lowered));
    }, [keyword, sourceOptions]);

    const shownValues = value.slice(0, visibleCount);
    const shownLabels = shownValues.map((item) => resolveFilterOptionLabel(item, sourceOptions));
    const extraCount = Math.max(0, value.length - shownValues.length);
    const extraLabels = value.slice(visibleCount).map((item) => resolveFilterOptionLabel(item, sourceOptions));
    const hasValue = value.length > 0;
    const showClear = open && hasValue;
    const showChevron = !showClear;

    // 选项 label 到位后 chip 宽度会变，需重新测量可见数量
    useLayoutEffect(() => {
        updateVisibleCount();
    }, [sourceOptions, updateVisibleCount]);

    const triggerClassName = [
        'TasksPage__dropdownTrigger',
        open ? 'TasksPage__dropdownTrigger--open' : '',
        hasValue ? 'TasksPage__dropdownTrigger--filled' : '',
    ].filter(Boolean).join(' ');

    const openMenu = () => {
        if (!open) {
            onOpen();
        }
        window.requestAnimationFrame(() => {
            inputRef.current?.focus();
        });
    };

    const toggleAll = () => {
        // 「全部」= 不过滤：清空已选
        onChange([]);
    };

    const toggleOne = (optionValue: string) => {
        if (!multiple) {
            onChange(value.includes(optionValue) ? [] : [optionValue]);
            return;
        }
        if (value.includes(optionValue)) {
            onChange(value.filter((item) => item !== optionValue));
            return;
        }
        onChange([...value, optionValue]);
    };

    return (
        <div
            ref={rootRef}
            className='TasksPage__filterField TasksPage__filterField--select'
        >
            <div className='TasksPage__dropdown'>
                <div
                    className={triggerClassName}
                    role='combobox'
                    aria-expanded={open}
                    aria-haspopup='listbox'
                    aria-controls={menuId}
                    aria-label={label}
                    onClick={openMenu}
                >
                    <div
                        ref={controlRef}
                        className={
                            hasValue || !open
                                ? 'TasksPage__dropdownControl'
                                : 'TasksPage__dropdownControl TasksPage__dropdownControl--collapsed'
                        }
                    >
                        {shownValues.map((item, index) => {
                            const chipLabel = shownLabels[index] || item;
                            return (
                                <span
                                    key={item}
                                    className='TasksPage__dropdownChip'
                                    title={chipLabel}
                                >
                                    {chipLabel}
                                </span>
                            );
                        })}
                        {extraCount > 0 && (
                            <span
                                className='TasksPage__dropdownChip TasksPage__dropdownChip--count'
                                title={extraLabels.join('、')}
                            >
                                {`+${extraCount}`}
                            </span>
                        )}
                        {!open && !hasValue && (
                            <span className='TasksPage__dropdownPlaceholder'>{label}</span>
                        )}
                    </div>
                    {/* 隐藏测量层：按真实宽度决定能展示几个名称 */}
                    <div
                        ref={measureRef}
                        className='TasksPage__dropdownMeasure'
                        aria-hidden='true'
                    >
                        {value.map((item) => {
                            const chipLabel = resolveFilterOptionLabel(item, sourceOptions);
                            return (
                                <span
                                    key={item}
                                    className='TasksPage__dropdownChip'
                                    data-measure-chip='true'
                                >
                                    {chipLabel}
                                </span>
                            );
                        })}
                        <span
                            className='TasksPage__dropdownChip TasksPage__dropdownChip--count'
                            data-measure-count='true'
                        >
                            {`+${Math.max(value.length - 1, 1)}`}
                        </span>
                    </div>
                    {open ? (
                        <div className={hasValue ? 'TasksPage__dropdownSearch TasksPage__dropdownSearch--active' : 'TasksPage__dropdownSearch'}>
                            <input
                                ref={inputRef}
                                className='TasksPage__dropdownInput'
                                type='text'
                                value={query}
                                placeholder={hasValue ? '' : label}
                                aria-label={`${label}关键字过滤`}
                                autoComplete='off'
                                onChange={(event) => {
                                    setQuery(event.target.value);
                                    openMenu();
                                }}
                                onFocus={openMenu}
                                onClick={(event) => event.stopPropagation()}
                            />
                            {showClear && (
                                <button
                                    type='button'
                                    className='TasksPage__dropdownClear'
                                    aria-label={`清除${label}`}
                                    tabIndex={-1}
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        setQuery('');
                                        onClose();
                                        onClear();
                                    }}
                                >
                                    <i className='icon icon-close'/>
                                </button>
                            )}
                            {showChevron && (
                                <button
                                    type='button'
                                    className='TasksPage__dropdownChevron TasksPage__dropdownChevron--open'
                                    aria-label={`收起${label}`}
                                    tabIndex={-1}
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        onClose();
                                    }}
                                >
                                    <ChevronDownIcon size={16}/>
                                </button>
                            )}
                        </div>
                    ) : (
                        <button
                            type='button'
                            className='TasksPage__dropdownChevron'
                            aria-label={`展开${label}`}
                            tabIndex={-1}
                            onClick={(event) => {
                                event.stopPropagation();
                                openMenu();
                            }}
                        >
                            <ChevronDownIcon size={16}/>
                        </button>
                    )}
                </div>
                {open && (
                    <div
                        id={menuId}
                        className='TasksPage__dropdownMenu'
                        role='listbox'
                        aria-label={label}
                        aria-multiselectable={multiple}
                    >
                        <label className='TasksPage__dropdownOption'>
                            <input
                                type='checkbox'
                                checked={value.length === 0}
                                onChange={toggleAll}
                            />
                            <span>{'全部'}</span>
                        </label>
                        {optionsError ? (
                            <div className='TasksPage__dropdownEmpty'>{optionsError}</div>
                        ) : null}
                        {optionsLoading && filteredOptions.length === 0 && !optionsError ? (
                            <div className='TasksPage__dropdownEmpty'>{'加载中…'}</div>
                        ) : null}
                        {!optionsError && filteredOptions.map((option) => (
                            <label
                                key={option.value}
                                className={
                                    value.includes(option.value)
                                        ? 'TasksPage__dropdownOption TasksPage__dropdownOption--active'
                                        : 'TasksPage__dropdownOption'
                                }
                            >
                                <input
                                    type={multiple ? 'checkbox' : 'radio'}
                                    name={multiple ? undefined : menuId}
                                    checked={value.includes(option.value)}
                                    onChange={() => toggleOne(option.value)}
                                />
                                <span>{option.label}</span>
                            </label>
                        ))}
                        {!optionsLoading && !optionsError && filteredOptions.length === 0 && (
                            <div className='TasksPage__dropdownEmpty'>{'无匹配选项'}</div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

type CheckGroupProps = {
    label: string;
    allLabel: string;
    options: string[];
    value: string[];
    onChange: (value: string[]) => void;
};

type TaskDetailDrawerProps = {
    row: BoardTaskRow | null;
    open: boolean;
    onClose: () => void;
};

export function TaskDetailDrawer({row, open, onClose}: TaskDetailDrawerProps) {
    const {formatMessage} = useIntl();
    const [detailTask, setDetailTask] = useState<BoardTaskRow | null>(null);
    const [followUps, setFollowUps] = useState<BoardFollowUp[]>([]);
    const [totalFollowUps, setTotalFollowUps] = useState(0);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState('');
    const [drawerMode, setDrawerMode] = useState<'detail' | 'flow'>('detail');
    const [flowGroup, setFlowGroup] = useState<BoardTaskFlowDetailGroup | null>(null);
    const [flowLoading, setFlowLoading] = useState(false);
    const [flowError, setFlowError] = useState('');
    const requestIdRef = useRef(0);
    const flowRequestIdRef = useRef(0);
    const drawerPanelRef = useRef<HTMLElement | null>(null);
    const flowHeadingRef = useRef<HTMLHeadingElement | null>(null);
    const flowTriggerIdentityRef = useRef<{recordId: string; index: number} | null>(null);
    const restoreFlowTriggerFocusRef = useRef(false);

    useEffect(() => {
        if (!open || !row?.taskCode) {
            flowRequestIdRef.current += 1;
            setDetailTask(null);
            setFollowUps([]);
            setTotalFollowUps(0);
            setDetailLoading(false);
            setDetailError('');
            setDrawerMode('detail');
            setFlowGroup(null);
            setFlowLoading(false);
            setFlowError('');
            return undefined;
        }

        const requestId = ++requestIdRef.current;
        flowRequestIdRef.current += 1;
        setDetailTask(row);
        setFollowUps([]);
        setTotalFollowUps(0);
        setDetailLoading(true);
        setDetailError('');
        setDrawerMode('detail');
        setFlowGroup(null);
        setFlowLoading(false);
        setFlowError('');

        fetchBoardTaskDetail(row.taskCode).
            then((data) => {
                if (requestId !== requestIdRef.current) {
                    return;
                }
                const mapped = mapBoardTaskDetail(data);
                setDetailTask(mapped.task || row);
                setFollowUps(mapped.followUps);
                setTotalFollowUps(mapped.totalFollowUps);
                setDetailLoading(false);
            }).
            catch((error: unknown) => {
                if (requestId !== requestIdRef.current) {
                    return;
                }
                setDetailError(toTeableFetchError(error, '事项详情加载失败，请稍后重试'));
                setDetailLoading(false);
            });

        return () => {
            requestIdRef.current += 1;
            flowRequestIdRef.current += 1;
        };
    }, [open, row]);

    const openFlowDetails = async (followUp: BoardFollowUp, index: number) => {
        const requestId = ++flowRequestIdRef.current;
        flowTriggerIdentityRef.current = {recordId: followUp.recordId, index};
        restoreFlowTriggerFocusRef.current = false;
        setDrawerMode('flow');
        setFlowGroup(null);
        setFlowLoading(true);
        setFlowError('');

        if (!row?.taskCode || !followUp.recordId) {
            setFlowError(formatMessage({
                id: 'tasks.flow.record_missing',
                defaultMessage: '跟进记录标识缺失，请刷新后重试。',
            }));
            setFlowLoading(false);
            return;
        }

        try {
            const data = await fetchBoardTaskFlowDetails(row.taskCode, followUp.recordId, followUp.batchNo);
            if (flowRequestIdRef.current !== requestId) {
                return;
            }
            const matchedGroup = data.follow_ups?.find((group) => group.record_id === followUp.recordId);
            if (!matchedGroup) {
                setFlowError(formatMessage({
                    id: 'tasks.flow.record_mismatch',
                    defaultMessage: '未找到所选跟进记录的协作内容，请刷新后重试。',
                }));
                return;
            }
            setFlowGroup(matchedGroup);
        } catch (error) {
            if (flowRequestIdRef.current === requestId) {
                setFlowError(toTeableFetchError(error, formatMessage({
                    id: 'tasks.flow.load_error',
                    defaultMessage: '协作记录加载失败，请稍后重试。',
                })));
            }
        } finally {
            if (flowRequestIdRef.current === requestId) {
                setFlowLoading(false);
            }
        }
    };

    const returnToFollowUps = () => {
        flowRequestIdRef.current += 1;
        restoreFlowTriggerFocusRef.current = true;
        setDrawerMode('detail');
        setFlowGroup(null);
        setFlowLoading(false);
        setFlowError('');
    };

    const closeDrawer = () => {
        flowRequestIdRef.current += 1;
        restoreFlowTriggerFocusRef.current = false;
        setDrawerMode('detail');
        setFlowGroup(null);
        setFlowLoading(false);
        setFlowError('');
        onClose();
    };

    const displayRow = detailTask || row;
    const showingFlow = drawerMode === 'flow';
    useLayoutEffect(() => {
        if (!open) {
            return;
        }
        if (showingFlow) {
            flowHeadingRef.current?.focus();
            return;
        }
        if (restoreFlowTriggerFocusRef.current) {
            restoreFlowTriggerFocusRef.current = false;
            const triggerIdentity = flowTriggerIdentityRef.current;
            const triggerButtons = Array.from(
                drawerPanelRef.current?.querySelectorAll<HTMLButtonElement>('[data-follow-up-record-id]') || [],
            );
            const triggerButton = triggerIdentity?.recordId ?
                triggerButtons.find((button) => button.dataset.followUpRecordId === triggerIdentity.recordId) :
                triggerButtons.find((button) => button.dataset.followUpIndex === String(triggerIdentity?.index));
            triggerButton?.focus();
        }
    }, [open, showingFlow]);

    const handlerContact = displayRow ?
        [displayRow.handlers, displayRow.handlerPhone].filter(Boolean).join(' ') :
        '';
    let drawerAriaLabel = formatMessage({id: 'tasks.detail.title', defaultMessage: '事项详情'});
    if (displayRow) {
        drawerAriaLabel = `${displayRow.taskCode} ${displayRow.taskName}`;
    }
    if (showingFlow) {
        drawerAriaLabel = formatMessage({id: 'tasks.flow.title', defaultMessage: '协作记录'});
    }
    let drawerTitleCode: React.ReactNode = null;
    if (showingFlow) {
        drawerTitleCode = (
            <FormattedMessage
                id='tasks.flow.overview'
                defaultMessage='协作流转记录'
            />
        );
    } else if (displayRow?.taskCode) {
        drawerTitleCode = <span className='TasksPage__drawerTitleCode'>{displayRow.taskCode}</span>;
    }

    return (
        <div
            className={open ? 'TasksPage__drawerRoot TasksPage__drawerRoot--open' : 'TasksPage__drawerRoot'}
            aria-hidden={!open}
        >
            <button
                type='button'
                className='TasksPage__drawerBackdrop'
                aria-label={formatMessage({id: 'tasks.drawer.close', defaultMessage: '关闭详情面板'})}
                tabIndex={open ? 0 : -1}
                onClick={closeDrawer}
            />
            <aside
                ref={drawerPanelRef}
                className='TasksPage__drawerPanel'
                role='dialog'
                aria-modal='true'
                aria-label={drawerAriaLabel}
            >
                {displayRow && (
                    <>
                        <div className={showingFlow ? 'TasksPage__drawerHeader TasksPage__drawerHeader--flow' : 'TasksPage__drawerHeader'}>
                            {showingFlow && (
                                <Button
                                    type='button'
                                    emphasis='tertiary'
                                    size='sm'
                                    className='TasksPage__flowBack'
                                    aria-label={formatMessage({id: 'tasks.flow.back', defaultMessage: '返回跟进记录'})}
                                    onClick={returnToFollowUps}
                                >
                                    <ArrowLeftIcon
                                        size={16}
                                        aria-hidden={true}
                                    />
                                </Button>
                            )}
                            <div className='TasksPage__drawerHeaderMain'>
                                <h2
                                    ref={flowHeadingRef}
                                    className='TasksPage__drawerTitle'
                                    tabIndex={showingFlow ? -1 : undefined}
                                >
                                    {drawerTitleCode}
                                    {!showingFlow && (
                                        <span className='TasksPage__drawerTitleName'>
                                            {displayRow.taskName || EMPTY_CELL}
                                        </span>
                                    )}
                                </h2>
                                {!showingFlow && (
                                    <div className='TasksPage__drawerMeta'>
                                        <span className='TasksPage__drawerMetaText'>
                                            {displayText(displayRow.responsibleUnit)}
                                        </span>
                                        <span className='TasksPage__drawerMetaText'>
                                            {`完成时限：${displayText(displayRow.deadline)}`}
                                        </span>
                                        {displayRow.itemStatus ? (
                                            <span className={itemStatusClass(displayRow.itemStatus)}>
                                                {displayRow.itemStatus}
                                            </span>
                                        ) : null}
                                    </div>
                                )}
                            </div>
                            {showingFlow && (
                                <span className='TasksPage__flowCount'>
                                    <FormattedMessage
                                        id='tasks.flow.record_count'
                                        defaultMessage='{count} 条记录'
                                        values={{count: Math.max(flowGroup?.total_flow_details ?? 0, flowGroup?.flow_details?.length ?? 0)}}
                                    />
                                </span>
                            )}
                            <button
                                type='button'
                                className='TasksPage__drawerClose'
                                aria-label={formatMessage({id: 'tasks.drawer.close_button', defaultMessage: '关闭'})}
                                onClick={closeDrawer}
                            >
                                <i className='icon icon-close'/>
                            </button>
                        </div>
                        <div className={showingFlow ? 'TasksPage__drawerBody TasksPage__drawerBody--flow' : 'TasksPage__drawerBody'}>
                            {detailError ? (
                                <div
                                    hidden={showingFlow}
                                    className='TasksPage__stateTip TasksPage__stateTip--error'
                                >
                                    {detailError}
                                </div>
                            ) : null}
                            <TaskFlowDetailsView
                                group={flowGroup}
                                loading={flowLoading}
                                error={flowError}
                                hidden={!showingFlow}
                            />
                            <section
                                hidden={showingFlow}
                                className='TasksPage__detailPanel'
                            >
                                <h3 className='TasksPage__detailPanelTitle'>{'事项详情'}</h3>
                                <div className='TasksPage__detailMain'>
                                    <div className='TasksPage__detailRow'>
                                        <span className='TasksPage__detailLabel'>{'任务编号'}</span>
                                        <span className='TasksPage__detailValue'>{displayText(displayRow.taskCode)}</span>
                                    </div>
                                    <div className='TasksPage__detailRow'>
                                        <span className='TasksPage__detailLabel'>{'责任单位'}</span>
                                        <span className='TasksPage__detailValue'>{displayText(displayRow.responsibleUnit)}</span>
                                    </div>
                                    <div className='TasksPage__detailRow'>
                                        <span className='TasksPage__detailLabel'>{'经办人'}</span>
                                        <span className='TasksPage__detailValue'>{displayText(handlerContact)}</span>
                                    </div>
                                    <div className='TasksPage__detailRow'>
                                        <span className='TasksPage__detailLabel'>{'交办时间'}</span>
                                        <span className='TasksPage__detailValue'>{displayText(displayRow.assignedDate)}</span>
                                    </div>
                                    <div className='TasksPage__detailRow'>
                                        <span className='TasksPage__detailLabel'>{'完成时限'}</span>
                                        <span className='TasksPage__detailValue'>{displayText(displayRow.deadline)}</span>
                                    </div>
                                    <div className='TasksPage__detailRow'>
                                        <span className='TasksPage__detailLabel'>{'督办频率'}</span>
                                        <span className='TasksPage__detailValue'>{displayText(displayRow.supervisionFrequency)}</span>
                                    </div>
                                    <div className='TasksPage__detailRow'>
                                        <span className='TasksPage__detailLabel'>{'事项类别'}</span>
                                        <span
                                            className='TasksPage__detailValue'
                                            title={ITEM_CATEGORY_TIP[displayRow.itemCategory] || displayRow.itemCategory}
                                        >
                                            {displayText(displayRow.itemCategory)}
                                        </span>
                                    </div>
                                    <div className='TasksPage__detailRow'>
                                        <span className='TasksPage__detailLabel'>{'领导批示'}</span>
                                        <span className='TasksPage__detailValue'>
                                            {displayText(displayRow.leaderInstruction)}
                                        </span>
                                    </div>
                                    <div className='TasksPage__detailRow'>
                                        <span className='TasksPage__detailLabel'>{'交办内容'}</span>
                                        <span className='TasksPage__detailValue'>
                                            <DetailLongText text={displayRow.assignmentContent}/>
                                        </span>
                                    </div>
                                </div>
                            </section>

                            <section
                                hidden={showingFlow}
                                className='TasksPage__followPanel'
                            >
                                <h3 className='TasksPage__detailPanelTitle'>
                                    {totalFollowUps > 0 ? `跟进记录（${totalFollowUps}）` : '跟进记录'}
                                </h3>
                                {detailLoading ? (
                                    <div className='TasksPage__stateTip'>{'跟进记录加载中…'}</div>
                                ) : null}
                                {!detailLoading && !detailError && followUps.length === 0 ? (
                                    <div className='TasksPage__stateTip'>{'暂无跟进记录'}</div>
                                ) : null}
                                {/* Figma 6622:13112 / 6622:13114 — 左侧共用 6px 轨道 + 右侧条目列 */}
                                <div className='TasksPage__followTimeline'>
                                    {followUps.length > 0 ? (
                                        <div
                                            className='TasksPage__followRail'
                                            aria-hidden='true'
                                        />
                                    ) : null}
                                    <div className='TasksPage__followItems'>
                                        {followUps.map((item, index) => (
                                            <article
                                                key={`${item.recordId}-${item.startDate}-${index}`}
                                                className='TasksPage__followItem'
                                            >
                                                <span className='TasksPage__followDot'/>
                                                <div className='TasksPage__followContent'>
                                                    <div className='TasksPage__followHeader'>
                                                        <span className='TasksPage__followDate'>
                                                            {formatFollowDate(item.startDate)}
                                                        </span>
                                                        <span className='TasksPage__followHeaderStatus'>
                                                            <span className='TasksPage__followHeaderLabel'>{'跟进状态：'}</span>
                                                            {item.followStatus ? (
                                                                <span className={followStatusClass(item.followStatus)}>
                                                                    {item.followStatus}
                                                                </span>
                                                            ) : (
                                                                <span className='TasksPage__followStatus'>{EMPTY_CELL}</span>
                                                            )}
                                                        </span>
                                                        {shouldShowFollowNodeTag(item.followStatus, item.nodeStatus) ? (
                                                            <span className='TasksPage__followNodeTag'>
                                                                {item.nodeStatus}
                                                            </span>
                                                        ) : null}
                                                        <Button
                                                            type='button'
                                                            emphasis='tertiary'
                                                            size='sm'
                                                            className='TasksPage__followHistoryButton'
                                                            data-follow-up-record-id={item.recordId}
                                                            data-follow-up-index={index}
                                                            onClick={() => openFlowDetails(item, index)}
                                                        >
                                                            <ClockOutlineIcon
                                                                size={15}
                                                                aria-hidden={true}
                                                            />
                                                            <FormattedMessage
                                                                id='tasks.flow.open'
                                                                defaultMessage='协作记录'
                                                            />
                                                        </Button>
                                                    </div>

                                                    <div className='TasksPage__followShell'>
                                                        <div className='TasksPage__followRoles'>
                                                            {item.roles.map((roleCard) => (
                                                                <CollaboratorCard
                                                                    key={roleCard.id}
                                                                    person={toFollowCollaborator(roleCard)}
                                                                />
                                                            ))}
                                                        </div>

                                                        <div className='TasksPage__followCard'>
                                                            <div className='TasksPage__followCardTop'>
                                                                <span className='TasksPage__followCardMeta'>
                                                                    <span className='TasksPage__followCardLabel'>{'进度评价：'}</span>
                                                                    <span className={followProgressTone(item.progress)}>
                                                                        {displayText(item.progress)}
                                                                    </span>
                                                                </span>
                                                                <span className='TasksPage__followCardMeta'>
                                                                    <span className='TasksPage__followCardLabel'>{'预计完成：'}</span>
                                                                    <span className='TasksPage__followCardDate'>
                                                                        {formatFollowDate(item.estimatedCompletionTime)}
                                                                    </span>
                                                                </span>
                                                            </div>
                                                            <div className='TasksPage__followCardBody'>
                                                                <div className='TasksPage__followField'>
                                                                    <span className='TasksPage__followFieldLabel'>{'落实情况：'}</span>
                                                                    <span className='TasksPage__followFieldValue'>
                                                                        {displayText(item.implementationStatus)}
                                                                    </span>
                                                                </div>
                                                                {item.progressEvaluation === '已滞后' && item.lagReason ? (
                                                                    <div className='TasksPage__followField'>
                                                                        <span className='TasksPage__followFieldLabel'>
                                                                            <FormattedMessage
                                                                                id='tasks.follow.lag_reason'
                                                                                defaultMessage='滞后原因：'
                                                                            />
                                                                        </span>
                                                                        <span className='TasksPage__followFieldValue'>
                                                                            {item.lagReason}
                                                                        </span>
                                                                    </div>
                                                                ) : null}
                                                                <div className='TasksPage__followField'>
                                                                    <span className='TasksPage__followFieldLabel'>{'困难问题：'}</span>
                                                                    <span className='TasksPage__followFieldValue'>
                                                                        {displayText(item.difficulties)}
                                                                    </span>
                                                                </div>
                                                                <div className='TasksPage__followField'>
                                                                    <span className='TasksPage__followFieldLabel'>{'下一步计划：'}</span>
                                                                    <span className='TasksPage__followFieldValue'>
                                                                        {displayText(item.nextPlan)}
                                                                    </span>
                                                                </div>
                                                                {item.attachments.length > 0 && (
                                                                    <FollowUpAttachmentList
                                                                        recordId={item.recordId}
                                                                        attachments={item.attachments}
                                                                    />
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            </article>
                                        ))}
                                    </div>
                                </div>
                            </section>
                        </div>
                    </>
                )}
            </aside>
        </div>
    );
}

function CheckGroup({label, allLabel, options, value, onChange}: CheckGroupProps) {
    // 「全部」与具体选项互斥：未勾选任何具体项即视为全部（不过滤）
    const allChecked = value.length === 0;

    const toggleAll = () => {
        onChange([]);
    };

    const toggleOne = (option: string) => {
        if (value.includes(option)) {
            onChange(value.filter((item) => item !== option));
            return;
        }
        onChange([...value, option]);
    };

    return (
        <div className='TasksPage__filterField TasksPage__filterField--checks'>
            <span className='TasksPage__filterLabel'>{label}</span>
            <div
                className='TasksPage__checkGroup'
                role='group'
                aria-label={label}
            >
                <label className='TasksPage__checkOption'>
                    <input
                        type='checkbox'
                        checked={allChecked}
                        onChange={toggleAll}
                    />
                    <span>{allLabel}</span>
                </label>
                {options.map((option) => (
                    <label
                        key={option}
                        className='TasksPage__checkOption'
                    >
                        <input
                            type='checkbox'
                            checked={value.includes(option)}
                            onChange={() => toggleOne(option)}
                        />
                        <span>{option}</span>
                    </label>
                ))}
            </div>
        </div>
    );
}

type AppliedFilters = {
    keyword: string;
    selectValues: Record<SelectFilterKey, string[]>;
    checkValues: Record<CheckFilterKey, string[]>;
};

function emptyAppliedFilters(): AppliedFilters {
    return {
        keyword: '',
        selectValues: emptySelectValues(),
        checkValues: emptyCheckValues(),
    };
}

function serializeFilters(filters: AppliedFilters): string {
    return JSON.stringify({
        keyword: filters.keyword.trim(),
        selectValues: filters.selectValues,
        checkValues: filters.checkValues,
    });
}

function cloneFilters(filters: AppliedFilters): AppliedFilters {
    return {
        keyword: filters.keyword,
        selectValues: {
            responsibleUnit: [...filters.selectValues.responsibleUnit],
            districtOwner: [...filters.selectValues.districtOwner],
            deptOwner: [...filters.selectValues.deptOwner],
            deptManager: [...filters.selectValues.deptManager],
            supervisor: [...filters.selectValues.supervisor],
            handler: [...filters.selectValues.handler],
        },
        checkValues: {
            itemStatus: [...filters.checkValues.itemStatus],
            completion: [...filters.checkValues.completion],
            evaluation: [...filters.checkValues.evaluation],
        },
    };
}

function TasksPage() {
    const dispatch = useDispatch();
    const filtersRef = useRef<HTMLFormElement>(null);
    const [keyword, setKeyword] = useState('');
    const [selectValues, setSelectValues] = useState(emptySelectValues);
    const [checkValues, setCheckValues] = useState(emptyCheckValues);
    const [appliedFilters, setAppliedFilters] = useState<AppliedFilters>(emptyAppliedFilters);

    const [openSelect, setOpenSelect] = useState<SelectFilterKey | null>(null);
    const [selectedTask, setSelectedTask] = useState<BoardTaskRow | null>(null);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);

    const [rows, setRows] = useState<BoardTaskRow[]>([]);
    const [total, setTotal] = useState(0);
    const [statValues, setStatValues] = useState<BoardStatValues>(EMPTY_STAT_VALUES);
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState('');
    const [preloadedOptions, setPreloadedOptions] = useState<PreloadedOptionsMap>({});
    const [preloadReady, setPreloadReady] = useState(false);
    const [tableScrolled, setTableScrolled] = useState(false);
    const tableHeadRef = useRef<HTMLDivElement>(null);
    const tableBodyRef = useRef<HTMLDivElement>(null);

    /**
     * 浏览器同域并发有限（约 6 路）。进页时若先打 6 个 filter-options，
     * 会占满连接池拖慢列表 / task-stats。等首屏优先接口都结束后再预加载筛选项。
     */
    const initialPriorityPendingRef = useRef({list: true, stats: true});
    const [allowFilterPreload, setAllowFilterPreload] = useState(false);

    const markInitialPrioritySettled = useCallback((key: 'list' | 'stats') => {
        if (!initialPriorityPendingRef.current[key]) {
            return;
        }
        initialPriorityPendingRef.current[key] = false;
        if (!initialPriorityPendingRef.current.list && !initialPriorityPendingRef.current.stats) {
            setAllowFilterPreload(true);
        }
    }, []);

    const drawerOpen = selectedTask != null;
    const totalPages = Math.max(1, Math.ceil(total / pageSize) || 1);
    const safePage = Math.min(page, totalPages);
    const skip = (safePage - 1) * pageSize;
    const pageItems = useMemo(() => buildPageItems(safePage, totalPages), [safePage, totalPages]);

    useEffect(() => {
        dispatch(selectLhsItem(LhsItemType.Page, LhsPage.Tasks));
        dispatch(suppressRHS);

        return () => {
            dispatch(unsuppressRHS);
        };
    }, [dispatch]);

    useEffect(() => {
        if (page !== safePage) {
            setPage(safePage);
        }
    }, [page, safePage]);

    // 指标卡：全量口径，不受下方筛选/分页影响；仅展示、无交互
    useEffect(() => {
        let cancelled = false;

        fetchBoardTaskStats({}).
            then((statsData) => {
                if (cancelled) {
                    return;
                }
                setStatValues(mapBoardStatValues(statsData));
            }).
            catch((error: unknown) => {
                if (cancelled) {
                    return;
                }
                console.error('[TasksPage] task-stats failed:', error);
                setStatValues(EMPTY_STAT_VALUES);
            }).
            finally(() => {
                if (!cancelled) {
                    markInitialPrioritySettled('stats');
                }
            });

        return () => {
            cancelled = true;
        };
    }, [markInitialPrioritySettled]);

    useEffect(() => {
        let cancelled = false;
        const query = buildBoardQuery({
            page: safePage,
            pageSize,
            keyword: appliedFilters.keyword,
            selectValues: appliedFilters.selectValues,
            checkValues: appliedFilters.checkValues,
        });

        setLoading(true);
        setErrorMessage('');

        fetchBoardTasks(query).
            then((tasksData) => {
                if (cancelled) {
                    return;
                }

                const apiRows = tasksData.rows || [];
                const nextRows = apiRows.map((row) => mapBoardTaskRow(row));
                const nextTotal = tasksData.total ?? nextRows.length;
                setRows(nextRows);
                setTotal(nextTotal);
                setLoading(false);
            }).
            catch((error: unknown) => {
                if (cancelled) {
                    return;
                }
                setRows([]);
                setTotal(0);
                setErrorMessage(toTeableFetchError(error, '事项看板加载失败，请稍后重试'));
                setLoading(false);
            }).
            finally(() => {
                if (!cancelled) {
                    markInitialPrioritySettled('list');
                }
            });

        return () => {
            cancelled = true;
        };
    }, [appliedFilters, markInitialPrioritySettled, pageSize, safePage]);

    // 列表 + 顶部统计结束后再预加载 6 个下拉候选，避免抢占首屏带宽
    useEffect(() => {
        if (!allowFilterPreload) {
            return undefined;
        }

        let cancelled = false;

        Promise.all(
            ALL_FILTER_OPTION_FIELDS.map(async (field) => {
                try {
                    const data = await fetchBoardFilterOptions({field});
                    return [field, normalizeBoardFilterOptions(data.options)] as const;
                } catch (error) {
                    console.error('[TasksPage] filter-options preload failed:', field, error);
                    return [field, [] as BoardFilterOptionItem[]] as const;
                }
            }),
        ).then((entries) => {
            if (cancelled) {
                return;
            }
            const next: PreloadedOptionsMap = {};
            entries.forEach(([field, options]) => {
                next[field] = options;
            });
            setPreloadedOptions(next);
            setPreloadReady(true);
        });

        return () => {
            cancelled = true;
        };
    }, [allowFilterPreload]);

    useEffect(() => {
        if (!drawerOpen && !openSelect) {
            return undefined;
        }

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') {
                return;
            }
            if (drawerOpen) {
                setSelectedTask(null);
                return;
            }
            setOpenSelect(null);
        };

        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [drawerOpen, openSelect]);

    useEffect(() => {
        if (!drawerOpen) {
            return undefined;
        }
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.body.style.overflow = previousOverflow;
        };
    }, [drawerOpen]);

    const applyFilters = useCallback((next: AppliedFilters, options?: {closeSelect?: boolean}) => {
        setAppliedFilters(cloneFilters(next));
        setPage(1);
        if (options?.closeSelect !== false) {
            setOpenSelect(null);
        }
    }, []);

    const draftFilters = useMemo((): AppliedFilters => ({
        keyword,
        selectValues,
        checkValues,
    }), [keyword, selectValues, checkValues]);

    // 勾选 / 输入后自动查询（防抖）；与已生效条件相同时跳过
    useEffect(() => {
        if (serializeFilters(draftFilters) === serializeFilters(appliedFilters)) {
            return undefined;
        }

        const timer = window.setTimeout(() => {
            applyFilters(draftFilters, {closeSelect: false});
        }, FILTER_QUERY_DEBOUNCE_MS);

        return () => {
            window.clearTimeout(timer);
        };
    }, [appliedFilters, applyFilters, draftFilters]);

    const resetFilters = () => {
        const empty = emptyAppliedFilters();
        setKeyword('');
        setSelectValues(empty.selectValues);
        setCheckValues(empty.checkValues);
        applyFilters(empty);
    };

    const submitFilters = () => {
        applyFilters(draftFilters);
    };

    // 表体横向滚动：同步表头，并在固定列遮挡内容时显示分隔阴影（Figma 6564:10744）
    const handleTableBodyScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
        const {scrollLeft} = event.currentTarget;
        setTableScrolled(scrollLeft > 0);
        if (tableHeadRef.current && tableHeadRef.current.scrollLeft !== scrollLeft) {
            tableHeadRef.current.scrollLeft = scrollLeft;
        }
    }, []);

    const renderSelect = (config: SelectFilterConfig) => (
        <FilterSelect
            key={config.key}
            label={config.label}
            value={selectValues[config.key]}
            apiField={config.apiField}
            preloadedOptions={preloadedOptions[config.apiField] || []}
            preloadReady={preloadReady}
            multiple={true}
            open={openSelect === config.key}
            menuId={`tasks-filter-${config.key}`}
            onOpen={() => setOpenSelect(config.key)}
            onClose={() => {
                setOpenSelect((current) => (current === config.key ? null : current));
            }}
            onChange={(next) => {
                setSelectValues((current) => ({...current, [config.key]: next}));
            }}
            onClear={() => {
                setSelectValues((current) => ({
                    ...current,
                    [config.key]: [],
                }));
            }}
        />
    );

    return (
        <div className='TasksPage app__content'>
            <div className='TasksPage__container'>
                <h1 className='TasksPage__title'>{'事项看板'}</h1>

                <div
                    className='TasksPage__stats'
                    aria-label='事项指标'
                >
                    {BOARD_STAT_CARDS.map((card) => (
                        <div
                            key={card.key}
                            className='TasksPage__statCard'
                        >
                            <div
                                className={
                                    card.valueTone
                                        ? `TasksPage__statValue TasksPage__statValue--${card.valueTone}`
                                        : 'TasksPage__statValue'
                                }
                            >
                                <span className='TasksPage__statNumber'>{statValues[card.key]}</span>
                                {card.hint ? (
                                    <span className='TasksPage__statHint'>{card.hint}</span>
                                ) : null}
                            </div>
                            <div className='TasksPage__statLabel'>{card.label}</div>
                        </div>
                    ))}
                </div>

                <div className='TasksPage__filterCard'>
                    <form
                        ref={filtersRef}
                        className='TasksPage__filters'
                        onSubmit={(event) => {
                            event.preventDefault();
                            submitFilters();
                        }}
                    >
                        <div className='TasksPage__filterRow TasksPage__filterRow--primary'>
                            <div className='TasksPage__filterField TasksPage__filterField--search'>
                                <label className='TasksPage__textInput'>
                                    <MagnifyIcon
                                        size={18}
                                        className='TasksPage__searchIcon'
                                        aria-hidden={true}
                                    />
                                    <input
                                        type='text'
                                        value={keyword}
                                        placeholder='输入任务名称或编号搜索'
                                        aria-label='输入任务名称或编号搜索'
                                        autoComplete='off'
                                        onChange={(event) => setKeyword(event.target.value)}
                                    />
                                    {keyword ? (
                                        <button
                                            type='button'
                                            className='TasksPage__textInputClear'
                                            aria-label='清除搜索关键字'
                                            onClick={() => setKeyword('')}
                                        >
                                            <i className='icon icon-close'/>
                                        </button>
                                    ) : null}
                                </label>
                            </div>
                            <div className='TasksPage__filterSelects'>
                                {SELECT_FILTERS.map(renderSelect)}
                            </div>
                        </div>
                        <div className='TasksPage__filterRow TasksPage__filterRow--checks'>
                            {CHECK_FILTERS.map((config) => (
                                <CheckGroup
                                    key={config.key}
                                    label={config.label}
                                    allLabel={config.allLabel}
                                    options={config.options}
                                    value={checkValues[config.key]}
                                    onChange={(next) => {
                                        setCheckValues((current) => ({...current, [config.key]: next}));
                                    }}
                                />
                            ))}
                            <div className='TasksPage__filterActions'>
                                <button
                                    type='button'
                                    className='TasksPage__actionButton'
                                    onClick={resetFilters}
                                >
                                    {'重置'}
                                </button>
                                <button
                                    type='submit'
                                    className='TasksPage__actionButton TasksPage__actionButton--primary'
                                >
                                    {'查询'}
                                </button>
                            </div>
                        </div>
                    </form>
                </div>

                <div className='TasksPage__tableCard'>
                    {errorMessage ? (
                        <div className='TasksPage__stateTip TasksPage__stateTip--error'>{errorMessage}</div>
                    ) : null}
                    {/* 表头/表体拆分：表头在滚动区外固定，避免 table sticky 在双轴滚动下失效 */}
                    <div className={tableScrolled ? 'TasksPage__tableWrap TasksPage__tableWrap--scrolled' : 'TasksPage__tableWrap'}>
                        {loading && rows.length === 0 ? (
                            <div className='TasksPage__stateTip'>{'加载中…'}</div>
                        ) : null}
                        {!loading && !errorMessage && rows.length === 0 ? (
                            <div className='TasksPage__stateTip'>{'暂无事项数据'}</div>
                        ) : null}
                        {rows.length > 0 ? (
                            <>
                                <div
                                    ref={tableHeadRef}
                                    className='TasksPage__tableHead'
                                >
                                    <table className={loading ? 'TasksPage__table TasksPage__table--loading' : 'TasksPage__table'}>
                                        <thead>
                                            <tr>
                                                <th className='TasksPage__indexCell'>{'序号'}</th>
                                                <th className='TasksPage__col TasksPage__col--task'>{'任务名称/编号/事项状态'}</th>
                                                <th className='TasksPage__col TasksPage__col--date'>{'交办时间'}</th>
                                                <th className='TasksPage__col TasksPage__col--source'>{'任务来源'}</th>
                                                <th className='TasksPage__col TasksPage__col--topic'>{'议题名称'}</th>
                                                <th className='TasksPage__col TasksPage__col--assign'>{'交办事项'}</th>
                                                <th className='TasksPage__col TasksPage__col--content'>{'交办内容'}</th>
                                                <th className='TasksPage__col TasksPage__col--date'>{'完成时限'}</th>
                                                <th className='TasksPage__col TasksPage__col--date'>{'预计完成时间'}</th>
                                                <th className='TasksPage__col TasksPage__col--unit'>{'责任单位'}</th>
                                                <th className='TasksPage__col TasksPage__col--unit'>{'协办单位'}</th>
                                                <th className='TasksPage__col TasksPage__col--person'>{'区级责任人'}</th>
                                                <th className='TasksPage__col TasksPage__col--person'>{'部门主要领导'}</th>
                                                <th className='TasksPage__col TasksPage__col--person'>{'部门负责人'}</th>
                                                <th className='TasksPage__col TasksPage__col--person'>{'科室负责人'}</th>
                                                <th className='TasksPage__col TasksPage__col--contact'>{'经办人及联系方式'}</th>
                                                <th className='TasksPage__col TasksPage__col--feedback'>{'部门反馈工作落实情况'}</th>
                                                <th className='TasksPage__col TasksPage__col--feedback'>{'部门反馈存在困难问题'}</th>
                                                <th className='TasksPage__col TasksPage__col--feedback'>{'部门反馈下一步工作计划'}</th>
                                                <th className='TasksPage__col TasksPage__col--progress'>{'进度评价'}</th>
                                                <th className='TasksPage__col TasksPage__col--category'>{'事项类别'}</th>
                                                <th className='TasksPage__col TasksPage__col--sector'>{'板块分类'}</th>
                                                <th className='TasksPage__col TasksPage__col--freq'>{'督办频率'}</th>
                                                <th className='TasksPage__col TasksPage__col--instruction'>{'领导批示'}</th>
                                            </tr>
                                        </thead>
                                    </table>
                                </div>
                                <div
                                    ref={tableBodyRef}
                                    className='TasksPage__tableBody'
                                    onScroll={handleTableBodyScroll}
                                >
                                    <table className={loading ? 'TasksPage__table TasksPage__table--loading' : 'TasksPage__table'}>
                                        <tbody>
                                    {rows.map((row, index) => {
                                        const handlerContact = [row.handlers, row.handlerPhone].filter(Boolean).join(' ');
                                        const categoryTip = ITEM_CATEGORY_TIP[row.itemCategory] || row.itemCategory;
                                        const rowKey = row.taskCode || `row-${skip + index}`;

                                        return (
                                            <tr
                                                key={rowKey}
                                                className={[
                                                    selectedTask?.taskCode === row.taskCode && row.taskCode
                                                        ? 'TasksPage__tableRow--active'
                                                        : '',
                                                    row.itemStatus === '逾期' ? 'TasksPage__tableRow--overdue' : '',
                                                    row.itemStatus === '风险' ? 'TasksPage__tableRow--risk' : '',
                                                ].filter(Boolean).join(' ') || undefined}
                                                onClick={() => {
                                                    if (!row.taskCode) {
                                                        return;
                                                    }
                                                    setSelectedTask(row);
                                                    setOpenSelect(null);
                                                }}
                                            >
                                                <td className='TasksPage__indexCell'>{skip + index + 1}</td>
                                                <td className='TasksPage__col TasksPage__col--task'>
                                                    <div className='TasksPage__taskCell'>
                                                        <div
                                                            className='TasksPage__taskName'
                                                            title={row.taskName || undefined}
                                                        >
                                                            {displayText(row.taskName)}
                                                        </div>
                                                        <div className='TasksPage__taskMeta'>
                                                            <span className='TasksPage__taskCode'>
                                                                {displayText(row.taskCode)}
                                                            </span>
                                                            {row.itemStatus ? (
                                                                <span className={itemStatusClass(row.itemStatus)}>
                                                                    {row.itemStatus}
                                                                </span>
                                                            ) : null}
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className='TasksPage__col TasksPage__col--date'>{displayText(row.assignedDate)}</td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--source'
                                                    title={row.taskSource || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.taskSource)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--topic'
                                                    title={row.topicName || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.topicName)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--assign'
                                                    title={row.assignment || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.assignment)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--content'
                                                    title={row.assignmentContent || undefined}
                                                >
                                                    <span className='TasksPage__contentText'>
                                                        {displayText(row.assignmentContent)}
                                                    </span>
                                                </td>
                                                <td className='TasksPage__col TasksPage__col--date'>{displayText(row.deadline)}</td>
                                                <td className='TasksPage__col TasksPage__col--date'>{displayText(row.estimatedCompletionTime)}</td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--unit'
                                                    title={row.responsibleUnit || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.responsibleUnit)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--unit'
                                                    title={row.cooperativeUnits || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.cooperativeUnits)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--person'
                                                    title={row.districtResponsible || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.districtResponsible)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--person'
                                                    title={row.departmentLeader || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.departmentLeader)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--person'
                                                    title={row.departmentResponsible || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.departmentResponsible)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--person'
                                                    title={row.departmentManager || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.departmentManager)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--contact'
                                                    title={handlerContact || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(handlerContact)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--feedback'
                                                    title={row.implementationStatus || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.implementationStatus)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--feedback'
                                                    title={row.difficulties || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.difficulties)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--feedback'
                                                    title={row.nextPlan || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.nextPlan)}</span>
                                                </td>
                                                <td className='TasksPage__col TasksPage__col--progress'>
                                                    {row.progress ? (
                                                        <span className={progressClass(row.progress)}>
                                                            <span className='TasksPage__progressDot'/>
                                                            <span className='TasksPage__progressLabel'>{row.progress}</span>
                                                        </span>
                                                    ) : EMPTY_CELL}
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--category'
                                                    title={categoryTip}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.itemCategory)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--sector'
                                                    title={row.sectorCategory || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.sectorCategory)}</span>
                                                </td>
                                                <td className='TasksPage__col TasksPage__col--freq'>
                                                    <span className='TasksPage__cellText'>{displayText(row.supervisionFrequency)}</span>
                                                </td>
                                                <td
                                                    className='TasksPage__col TasksPage__col--instruction'
                                                    title={row.leaderInstruction || undefined}
                                                >
                                                    <span className='TasksPage__cellText'>{displayText(row.leaderInstruction)}</span>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                        </tbody>
                                    </table>
                                </div>
                            </>
                        ) : null}
                    </div>
                    <div className='TasksPage__pagination'>
                        <div className='TasksPage__paginationLeft'>
                            <span className='TasksPage__paginationInfo'>{`共 ${total} 条`}</span>
                            <label className='TasksPage__pageSize'>
                                <select
                                    value={pageSize}
                                    aria-label='每页条数'
                                    disabled={loading}
                                    onChange={(event) => {
                                        const next = Number(event.target.value) as PageSize;
                                        setPageSize(next);
                                        setPage(1);
                                    }}
                                >
                                    {PAGE_SIZE_OPTIONS.map((size) => (
                                        <option
                                            key={size}
                                            value={size}
                                        >
                                            {`${size} 条/页`}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        </div>
                        <div className='TasksPage__pageNav'>
                            <button
                                type='button'
                                className='TasksPage__pageArrow'
                                disabled={loading || safePage <= 1}
                                aria-label='上一页'
                                onClick={() => setPage((current) => Math.max(1, current - 1))}
                            >
                                {'‹'}
                            </button>
                            {pageItems.map((item, index) => {
                                if (item === 'ellipsis') {
                                    return (
                                        <span
                                            key={`ellipsis-${index}`}
                                            className='TasksPage__pageEllipsis'
                                        >
                                            {'…'}
                                        </span>
                                    );
                                }
                                return (
                                    <button
                                        key={item}
                                        type='button'
                                        className={
                                            item === safePage
                                                ? 'TasksPage__pageNumber TasksPage__pageNumber--active'
                                                : 'TasksPage__pageNumber'
                                        }
                                        disabled={loading || totalPages <= 1}
                                        aria-label={`第 ${item} 页`}
                                        aria-current={item === safePage ? 'page' : undefined}
                                        onClick={() => setPage(item)}
                                    >
                                        {item}
                                    </button>
                                );
                            })}
                            <button
                                type='button'
                                className='TasksPage__pageArrow'
                                disabled={loading || safePage >= totalPages}
                                aria-label='下一页'
                                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                            >
                                {'›'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
            <TaskDetailDrawer
                row={selectedTask}
                open={drawerOpen}
                onClose={() => setSelectedTask(null)}
            />
        </div>
    );
}

export default React.memo(TasksPage);
