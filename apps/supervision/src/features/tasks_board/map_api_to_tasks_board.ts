// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {
    BoardBreakdownItem,
    BoardTaskDetailData,
    BoardTaskFollowUpApi,
    BoardTaskRowApi,
    BoardTaskStatsData,
    TeableAttachment,
    TeablePersonAccount,
} from 'client/supervision_teable_client';

export type BoardItemStatus = '正常' | '风险' | '逾期' | '';
export type BoardProgressStatus = '推进中' | '已落实' | '已滞后' | '';
export type BoardFollowStatus =
    | '跟进中'
    | '逾期未填报'
    | '已驳回'
    | '已填报'
    | '已审核'
    | '归档'
    | '已撤回'
    | '';

export type BoardTaskRow = {
    taskName: string;
    taskCode: string;
    itemStatus: BoardItemStatus;
    assignedDate: string;
    taskSource: string;
    topicName: string;
    assignment: string;
    assignmentContent: string;
    deadline: string;
    estimatedCompletionTime: string;
    responsibleUnit: string;
    cooperativeUnits: string;
    districtResponsible: string;
    departmentLeader: string;
    departmentResponsible: string;
    departmentManager: string;
    handlers: string;
    handlerPhone: string;
    implementationStatus: string;
    difficulties: string;
    nextPlan: string;
    progress: BoardProgressStatus;
    itemCategory: string;
    sectorCategory: string;
    supervisionFrequency: string;
    leaderInstruction: string;
};

export type BoardFollowPerson = {
    name: string;

    /** 接口头像 URL；缺失则字头像兜底 */
    avatar: string | null;
};

export type BoardFollowSubmitStatus = 'submitted' | 'pending';

export type BoardFollowRoleCard = {
    /** 与督办台账协作者链一致：supervisor / handler / transfer / sub-transfer */
    id: string;
    role: string;
    names: string;
    submitStatus: BoardFollowSubmitStatus;
    people: BoardFollowPerson[];
};

export type BoardFollowUp = {
    recordId: string;
    batchNo: string;
    startDate: string;
    followStatus: BoardFollowStatus;
    nodeStatus: string;
    roles: BoardFollowRoleCard[];
    progress: BoardProgressStatus;
    progressEvaluation: string;
    lagReason: string;
    estimatedCompletionTime: string;
    implementationStatus: string;
    difficulties: string;
    nextPlan: string;
    attachments: TeableAttachment[];
};

export type BoardStatKey =
    | 'total'
    | 'normal'
    | 'risk'
    | 'overdue'
    | 'in_progress'
    | 'done'
    | 'lagging';

export type BoardStatValues = Record<BoardStatKey, number>;

const SUPERVISION_FREQUENCY_LABEL: Record<string, string> = {
    weekly: '周督办',
    monthly: '月督办',
    quarterly: '季督办',
    周督办: '周督办',
    月督办: '月督办',
    季督办: '季督办',
};

function textOf(value: unknown): string {
    if (value == null) {
        return '';
    }
    if (typeof value === 'string') {
        return value.trim();
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    if (Array.isArray(value)) {
        return value.
            map((item) => textOf(item)).
            filter(Boolean).
            join(' / ');
    }
    return '';
}

/**
 * 日期展示：东八区 YYYY-MM-DD。
 * @see docs/事项看板-原型字段映射.md §6
 */
export function formatBoardDate(value: string | null | undefined): string {
    const trimmed = textOf(value);
    if (!trimmed) {
        return '';
    }

    if (!trimmed.includes('T')) {
        const matched = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
        return matched ? matched[1] : trimmed;
    }

    const date = new Date(trimmed);
    if (Number.isNaN(date.getTime())) {
        const matched = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
        return matched ? matched[1] : trimmed;
    }

    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(date);
}

export function mapSupervisionFrequency(value: string | null | undefined): string {
    const trimmed = textOf(value);
    if (!trimmed) {
        return '';
    }
    const lower = trimmed.toLowerCase();
    return SUPERVISION_FREQUENCY_LABEL[lower] || SUPERVISION_FREQUENCY_LABEL[trimmed] || trimmed;
}

export function normalizeItemStatus(value: string | null | undefined): BoardItemStatus {
    const trimmed = textOf(value);
    if (trimmed === '正常' || trimmed === '风险' || trimmed === '逾期') {
        return trimmed;
    }
    return '';
}

export function normalizeProgress(value: unknown): BoardProgressStatus {
    const trimmed = textOf(value);

    // 多值时取首个可识别进度评价（如 ["推进中"]）
    if (trimmed.includes(' / ')) {
        const first = trimmed.split(' / ').map((part) => part.trim()).find(Boolean) || '';
        if (first === '推进中' || first === '已落实' || first === '已滞后') {
            return first;
        }
        return '';
    }

    if (trimmed === '推进中' || trimmed === '已落实' || trimmed === '已滞后') {
        return trimmed;
    }
    return '';
}

export function normalizeFollowStatus(value: string | null | undefined): BoardFollowStatus {
    const trimmed = textOf(value);
    if (trimmed === '推进中') {
        return '跟进中';
    }
    if (trimmed === '已归档') {
        return '归档';
    }
    if (
        trimmed === '跟进中' ||
        trimmed === '逾期未填报' ||
        trimmed === '已驳回' ||
        trimmed === '已填报' ||
        trimmed === '已审核' ||
        trimmed === '归档' ||
        trimmed === '已撤回'
    ) {
        return trimmed;
    }
    return '';
}

function personDisplayName(person: TeablePersonAccount | undefined): string {
    if (!person) {
        return '';
    }
    return textOf(person.name) || textOf(person.account);
}

function personListNames(people: TeablePersonAccount[] | null | undefined): string {
    if (!Array.isArray(people) || people.length === 0) {
        return '';
    }
    return people.map((person) => personDisplayName(person)).filter(Boolean).join('、');
}

function mapFollowPeople(people: TeablePersonAccount[] | null | undefined): BoardFollowPerson[] {
    if (!Array.isArray(people) || people.length === 0) {
        return [];
    }

    return people.
        map((person) => {
            const name = personDisplayName(person);
            if (!name) {
                return null;
            }
            const avatar = typeof person.avatar === 'string' ? person.avatar.trim() : '';
            return {
                name,
                avatar: avatar || null,
            };
        }).
        filter((person): person is BoardFollowPerson => person != null);
}

function isFilledFlag(value?: string | null): boolean {
    const text = textOf(value);
    return text === '是' || text.toLowerCase() === 'yes' || text === 'true';
}

function isArchivedFollowStatus(followStatus: string): boolean {
    return followStatus === '归档' || followStatus === '已归档';
}

/** 与督办台账协作者填报角标口径一致；归档表示流程已办结，已分配角色一律已处理 */
function followRoleSubmitStatus(
    roleId: string,
    followUp: BoardTaskFollowUpApi,
): BoardFollowSubmitStatus {
    const followStatus = textOf(followUp.follow_status);
    const nodeStatus = textOf(followUp.node_status);
    if (isArchivedFollowStatus(followStatus)) {
        return 'submitted';
    }
    switch (roleId) {
    case 'handler':
        return isFilledFlag(followUp.handler_filled) ? 'submitted' : 'pending';
    case 'transfer':
        return isFilledFlag(followUp.transfer_filled) ? 'submitted' : 'pending';
    case 'sub-transfer':
        return isFilledFlag(followUp.sub_transfer_filled) ? 'submitted' : 'pending';
    case 'supervisor':
        return followStatus === '已审核' || nodeStatus === '督办人已审核' ? 'submitted' : 'pending';
    default:
        return 'pending';
    }
}

export function mapBoardTaskRow(row: BoardTaskRowApi | null | undefined): BoardTaskRow {
    const source = row || {};
    return {
        taskName: textOf(source.task_name),
        taskCode: textOf(source.task_code),
        itemStatus: normalizeItemStatus(source.item_status),
        assignedDate: formatBoardDate(source.assigned_date),
        taskSource: textOf(source.task_source),
        topicName: textOf(source.topic_name),
        assignment: textOf(source.assignment),
        assignmentContent: textOf(source.assignment_content),
        deadline: formatBoardDate(source.deadline),
        estimatedCompletionTime: formatBoardDate(source.estimated_completion_time),
        responsibleUnit: textOf(source.responsible_unit),
        cooperativeUnits: textOf(source.cooperative_units),
        districtResponsible: textOf(source.district_responsible),
        departmentLeader: textOf(source.department_leader),
        departmentResponsible: textOf(source.department_responsible),
        departmentManager: textOf(source.department_manager),
        handlers: textOf(source.handlers),
        handlerPhone: textOf(source.handler_phone),
        implementationStatus: textOf(source.implementation_status),
        difficulties: textOf(source.difficulties),
        nextPlan: textOf(source.next_plan),
        progress: normalizeProgress(source.progress),
        itemCategory: textOf(source.item_category),
        sectorCategory: textOf(source.sector_category),
        supervisionFrequency: mapSupervisionFrequency(source.supervision_frequency),
        leaderInstruction: textOf(source.leader_instruction),
    };
}

function breakdownCount(items: BoardBreakdownItem[] | undefined, value: string): number {
    if (!Array.isArray(items)) {
        return 0;
    }
    const matched = items.find((item) => textOf(item.value) === value);
    return matched?.count ?? 0;
}

export function mapBoardStatValues(data: BoardTaskStatsData | null | undefined): BoardStatValues {
    const breakdowns = data?.breakdowns;
    return {
        total: data?.total_tasks ?? 0,
        normal: breakdownCount(breakdowns?.item_status, '正常'),
        risk: breakdownCount(breakdowns?.item_status, '风险'),
        overdue: breakdownCount(breakdowns?.item_status, '逾期'),
        in_progress: breakdownCount(breakdowns?.progress, '推进中'),
        done: breakdownCount(breakdowns?.progress, '已落实'),
        lagging: breakdownCount(breakdowns?.progress, '已滞后'),
    };
}

function mapFollowRoles(followUp: BoardTaskFollowUpApi): BoardFollowRoleCard[] {
    const roles: Array<{
        id: string;
        role: string;
        people: TeablePersonAccount[] | null | undefined;
    }> = [
        {id: 'supervisor', role: '督办人', people: followUp.supervisor_accounts},
        {id: 'handler', role: '经办人', people: followUp.handler_accounts},
        {id: 'transfer', role: '转办人', people: followUp.transfer_handlers},
        {id: 'sub-transfer', role: '次级转办人', people: followUp.sub_transfer_handlers},
    ];

    return roles.map((item) => {
        const names = personListNames(item.people);
        return {
            id: item.id,
            role: item.role,
            names,
            submitStatus: names ? followRoleSubmitStatus(item.id, followUp) : 'pending',
            people: mapFollowPeople(item.people),
        };
    });
}

export function mapBoardFollowUp(followUp: BoardTaskFollowUpApi): BoardFollowUp {
    return {
        recordId: textOf(followUp.record_id),
        batchNo: textOf(followUp.batch_no),

        // 跟进记录时间取 created_time，仅保留年月日
        startDate: formatBoardDate(followUp.created_time || followUp.start_date),
        followStatus: normalizeFollowStatus(followUp.follow_status),
        nodeStatus: textOf(followUp.node_status),
        roles: mapFollowRoles(followUp),
        progress: normalizeProgress(followUp.progress_evaluation || followUp.progress),
        progressEvaluation: textOf(followUp.progress_evaluation || followUp.progress),
        lagReason: textOf(followUp.lag_reason),
        estimatedCompletionTime: formatBoardDate(followUp.estimated_completion_time),
        implementationStatus: textOf(followUp.implementation_status),
        difficulties: textOf(followUp.difficulties),
        nextPlan: textOf(followUp.next_plan),
        attachments: Array.isArray(followUp.attachments) ? followUp.attachments : [],
    };
}

export function mapBoardTaskDetail(data: BoardTaskDetailData | null | undefined): {
    task: BoardTaskRow | null;
    followUps: BoardFollowUp[];
    totalFollowUps: number;
} {
    const followUps = (data?.follow_ups || []).map(mapBoardFollowUp);
    return {
        task: data?.task ? mapBoardTaskRow(data.task) : null,
        followUps,
        totalFollowUps: data?.total_follow_ups ?? followUps.length,
    };
}

/** 从已加载行去重生成筛选项 */
export function collectFilterOptions(rows: BoardTaskRow[]): {
    responsibleUnit: string[];
    districtOwner: string[];
    deptOwner: string[];
    deptManager: string[];
    supervisor: string[];
    handler: string[];
} {
    const collect = (picker: (row: BoardTaskRow) => string) => {
        const values = new Set<string>();
        rows.forEach((row) => {
            const value = picker(row).trim();
            if (value) {
                values.add(value);
            }
        });
        return Array.from(values).sort((a, b) => a.localeCompare(b, 'zh-CN'));
    };

    return {
        responsibleUnit: collect((row) => row.responsibleUnit),
        districtOwner: collect((row) => row.districtResponsible),
        deptOwner: collect((row) => row.departmentResponsible),
        deptManager: collect((row) => row.departmentManager),
        supervisor: [],
        handler: collect((row) => row.handlers),
    };
}

export function mergeUniqueOptions(current: string[], incoming: string[]): string[] {
    const values = new Set(current);
    incoming.forEach((item) => {
        const trimmed = item.trim();
        if (trimmed) {
            values.add(trimmed);
        }
    });
    return Array.from(values).sort((a, b) => a.localeCompare(b, 'zh-CN'));
}
