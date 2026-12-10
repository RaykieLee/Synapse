// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {
    TeableBatch,
    TeableBatchesData,
    TeableFollowFields,
    TeableFollowRecord,
    TeablePersonAccount,
} from 'client/supervision_teable_client';

import type {
    CollaboratorSubmitStatus,
    LedgerAttachmentItem,
    LedgerBatch,
    LedgerCollaborator,
    LedgerItem,
    LedgerItemDetail,
    LedgerItemStatus,
    LedgerProgress,
} from './mock_data';

function fieldText(fields: TeableFollowFields | undefined, key: keyof TeableFollowFields | string): string {
    const value = fields?.[key as string];
    if (value == null || typeof value === 'object') {
        return '';
    }
    return String(value).trim();
}

function formatIsoDate(value?: string | null): string {
    if (!value) {
        return '';
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return '';
    }

    // Already YYYY-MM-DD
    if ((/^\d{4}-\d{2}-\d{2}$/).test(trimmed)) {
        return trimmed;
    }

    const date = new Date(trimmed);
    if (Number.isNaN(date.getTime())) {
        return trimmed.slice(0, 10);
    }

    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

function guessSuperviseDate(batchNo: string): string {
    if ((/^\d{8}/).test(batchNo)) {
        return `${batchNo.slice(0, 4)}-${batchNo.slice(4, 6)}-${batchNo.slice(6, 8)}`;
    }
    return '—';
}

function personDisplayName(person: TeablePersonAccount | undefined): string {
    if (!person) {
        return '';
    }
    return (person.name || person.account || '').trim();
}

function personListNames(people: TeablePersonAccount[] | null | undefined): string {
    if (!Array.isArray(people) || people.length === 0) {
        return '';
    }
    return people.
        map((person) => personDisplayName(person)).
        filter(Boolean).
        join('、');
}

function firstPersonName(people: TeablePersonAccount[] | null | undefined): string {
    if (!Array.isArray(people) || people.length === 0) {
        return '';
    }
    return personDisplayName(people[0]);
}

function isFilledFlag(value?: string | null): boolean {
    const text = (value || '').trim();
    return text === '是' || text.toLowerCase() === 'yes' || text === 'true';
}

export function mapProgressToApi(progress: LedgerProgress): string {
    switch (progress) {
    case 'done':
        return '已落实';
    case 'delayed':
        return '已滞后';
    case 'in_progress':
        return '推进中';
    default: {
        const exhaustiveCheck: never = progress;
        return exhaustiveCheck;
    }
    }
}

export function mapProgressFromApi(value?: string | null): LedgerProgress {
    const text = (value || '').trim();
    if (text === '已落实') {
        return 'done';
    }
    if (text === '已滞后') {
        return 'delayed';
    }
    return 'in_progress';
}

function mapItemStatus(record: TeableFollowRecord, fields: TeableFollowFields | undefined): {
    status: LedgerItemStatus;
    statusLabel: string;
} {
    // 列表/详情右上角进度文案只取 follow_status；无值则不展示，不做兜底
    const statusLabel = (record.follow_status || fieldText(fields, 'follow_status')).trim();

    // 归档：灰色（不可再与「已填报」共用绿色）
    if (statusLabel === '已撤回') {
        return {status: 'withdrawn', statusLabel};
    }
    if (statusLabel.includes('归档')) {
        return {status: 'archived', statusLabel};
    }

    // 已填报 / 已落实：绿色
    // 已审核在列表上沿用已填报的完成态
    if (statusLabel.includes('已填报') || statusLabel === '已落实' || statusLabel === '已审核') {
        return {status: 'filled', statusLabel};
    }

    // 逾期未填报 / 待填报：红色
    if (statusLabel.includes('逾期') || statusLabel === '待填报') {
        return {status: 'pending', statusLabel};
    }

    // 推进中：蓝色
    if (statusLabel.includes('推进')) {
        return {status: 'in_progress', statusLabel};
    }
    return {status: 'pending', statusLabel};
}

function isFilledRecord(record: TeableFollowRecord): boolean {
    const fields = record.fields;
    const followStatus = (record.follow_status || fieldText(fields, 'follow_status')).trim();
    const progress = (record.progress || fieldText(fields, 'progress')).trim();
    return ['已填报', '归档', '已审核', '已归档'].includes(followStatus) || progress === '已落实';
}

function collaboratorSubmitStatus(
    roleId: string,
    fields: TeableFollowFields | undefined,
): CollaboratorSubmitStatus {
    switch (roleId) {
    case 'handler':
        return isFilledFlag(fieldText(fields, 'handler_filled')) ? 'submitted' : 'pending';
    case 'transfer':
        return isFilledFlag(fieldText(fields, 'transfer_filled')) ? 'submitted' : 'pending';
    case 'sub-transfer':
        return isFilledFlag(fieldText(fields, 'sub_transfer_filled')) ? 'submitted' : 'pending';
    case 'supervisor': {
        // 督办人是审核角色，只有审核或归档后才算完成提交。
        const nodeStatus = fieldText(fields, 'node_status').trim();
        const followStatus = fieldText(fields, 'follow_status').trim();
        const approved = ['督办人已审核'].includes(nodeStatus);
        const archived = ['已审核', '归档', '已归档'].includes(followStatus);
        return approved || archived ? 'submitted' : 'pending';
    }
    default:
        return 'pending';
    }
}

function personMatchKeys(people: TeablePersonAccount[] | null | undefined): string[] {
    const keys = new Set<string>();
    (people || []).forEach((person) => {
        [person.name, person.account, person.email, person.teable_user_id].forEach((value) => {
            const normalized = String(value || '').trim().toLowerCase();
            if (normalized) {
                keys.add(normalized);
            }
        });
    });
    return Array.from(keys);
}

function mapCollaboratorPeople(people: TeablePersonAccount[] | null | undefined): LedgerCollaborator['people'] {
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
                mattermostUserId: person.mattermost_user_id?.trim() || null,
                mattermostLastPictureUpdate: person.mattermost_last_picture_update ?? null,
                avatarSource: person.avatar_source ?? null,
            };
        }).
        filter((person): person is NonNullable<typeof person> => person != null);
}

function mapCollaborators(fields: TeableFollowFields | undefined, isWithdrawn = false): LedgerCollaborator[] {
    const roles: Array<{
        id: string;
        role: string;
        people: TeablePersonAccount[] | null | undefined;
    }> = [
        {id: 'supervisor', role: '督办人', people: fields?.supervisor_accounts},
        {id: 'handler', role: '经办人', people: fields?.handler_accounts},
        {id: 'transfer', role: '转办人', people: fields?.transfer_handlers},
        {id: 'sub-transfer', role: '次级转办人', people: fields?.sub_transfer_handlers},
        {id: 'collector', role: '归集人(事项评估)', people: fields?.collectors},
    ];

    return roles.map((item) => {
        const people = mapCollaboratorPeople(item.people);
        const name = personListNames(item.people);
        return {
            id: item.id,
            role: item.role,
            name,
            submitStatus: isWithdrawn || !name ? 'pending' : collaboratorSubmitStatus(item.id, fields),
            matchKeys: personMatchKeys(item.people),
            people,
        };
    });
}

function mapDetail(record: TeableFollowRecord, fields: TeableFollowFields | undefined): LedgerItemDetail {
    const progress = mapProgressFromApi(record.progress || fieldText(fields, 'progress'));
    return {
        implementation: fieldText(fields, 'implementation_status'),
        difficulties: fieldText(fields, 'difficulties'),
        nextPlan: fieldText(fields, 'next_plan'),
        expectedDate: formatIsoDate(fieldText(fields, 'estimated_completion_time') || null),
        progress,
        lagReason: progress === 'delayed' ? (record.lag_reason || fieldText(fields, 'lag_reason')) : '',
    };
}

function mapAttachments(items: TeableFollowRecord['attachments']): LedgerAttachmentItem[] {
    if (!Array.isArray(items)) {
        return [];
    }
    return items.map((item) => ({
        fileId: String(item.fileId),
        fileName: String(item.fileName),
        mimeType: String(item.mimeType),
        sizeBytes: Number(item.sizeBytes) || 0,
        ...(item.sha256 ? {sha256: String(item.sha256)} : {}),
        sort: Number(item.sort) || 0,
    }));
}

function buildTags(
    nodeStatus: string,
    fields: TeableFollowFields | undefined,
    followStatus: string,
): LedgerItem['tags'] {
    if (['已审核', '已撤回', '归档', '已归档'].includes(followStatus)) {
        return [{label: `仅可查看 · ${followStatus}`, tone: 'neutral'}];
    }

    // 次级转办需先于转办人判断（文案含「转办人」）
    const waitingSubTransfer = nodeStatus.includes('次级转办');
    const waitingTransfer = !waitingSubTransfer && nodeStatus.includes('转办人');
    const waitingHandler = nodeStatus.includes('待经办人');
    const waitingSupervisor = nodeStatus.includes('待督办人');
    if (followStatus === '已驳回' || followStatus === '已退回') {
        if (!nodeStatus.includes('待')) {
            return [];
        }

        let people;
        if (waitingHandler) {
            people = fields?.handler_accounts;
        } else if (waitingSubTransfer) {
            people = fields?.sub_transfer_handlers;
        } else if (waitingTransfer) {
            people = fields?.transfer_handlers;
        } else if (waitingSupervisor) {
            people = fields?.supervisor_accounts;
        } else {
            return [];
        }
        const person = firstPersonName(people);
        const suffix = waitingSupervisor && person ? `督办人（${person}）` : person;
        return [{label: suffix ? `${nodeStatus} · ${suffix}` : nodeStatus, tone: 'warning'}];
    }

    if (!waitingHandler && !waitingSupervisor && !waitingTransfer && !waitingSubTransfer) {
        return [];
    }

    let person = '';
    let tone: LedgerItem['tags'][number]['tone'] = 'warning';

    if (waitingHandler) {
        person = firstPersonName(fields?.handler_accounts);
        tone = 'info';
    } else if (waitingSubTransfer) {
        person = firstPersonName(fields?.sub_transfer_handlers);
        tone = 'info';
    } else if (waitingTransfer) {
        person = firstPersonName(fields?.transfer_handlers);
        tone = 'info';
    } else if (waitingSupervisor) {
        person = firstPersonName(fields?.supervisor_accounts);
        tone = 'warning';
    }

    let action = '待经办人提交';
    if (waitingSupervisor) {
        action = '待督办人提交';
    } else if (waitingHandler) {
        action = '待经办人处理';
    } else if (waitingSubTransfer || waitingTransfer) {
        action = nodeStatus;
    }
    const suffix = waitingSupervisor && person ? `督办人（${person}）` : person;
    const label = suffix ? `${action} · ${suffix}` : action;
    return [{label, tone: followStatus.includes('逾期') ? 'danger' : tone}];
}

export function mapFollowRecordToItem(record: TeableFollowRecord): LedgerItem {
    const fields = record.fields;
    const taskCode = record.task_code || fieldText(fields, 'task_code') || record.record_id;
    const title = fieldText(fields, 'assignment') || taskCode;
    const assignmentContent = fieldText(fields, 'assignment_content');
    const nodeStatus = (record.node_status || fieldText(fields, 'node_status')).trim();
    const followStatus = (record.follow_status || fieldText(fields, 'follow_status')).trim();
    const {status, statusLabel} = mapItemStatus(record, fields);
    const fallbackPending = status === 'pending' || status === 'in_progress';

    return {
        id: taskCode,
        recordId: record.record_id,
        status,
        statusLabel,
        title,
        summary: title,
        assignmentContent,
        tags: buildTags(nodeStatus, fields, followStatus),
        collaborators: mapCollaborators(fields, followStatus === '已撤回'),
        attachments: mapAttachments(record.attachments),
        draftAttachments: mapAttachments(record.draft_attachments),
        detail: mapDetail(record, fields),
        followStatus,
        nodeStatus,
        deadline: formatIsoDate(record.deadline),
        reportingDeadline: formatIsoDateTimeToMinute(record.reporting_deadline),
        isMyPending: typeof record.is_my_pending === 'boolean' ? record.is_my_pending : fallbackPending,
        currentUserRoles: Array.isArray(record.current_user_roles) ? record.current_user_roles : [],
    };
}

/** 填报截止日期：精确到分钟，格式 YYYY-MM-DD HH:mm；仅日期则原样返回 */
function formatIsoDateTimeToMinute(value?: string | null): string {
    if (!value) {
        return '';
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return '';
    }

    if ((/^\d{4}-\d{2}-\d{2}$/).test(trimmed)) {
        return trimmed;
    }

    // 已是「年月日 时:分」或带秒，直接截到分钟
    const spaceMatch = (/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/).exec(trimmed);
    if (spaceMatch) {
        return `${spaceMatch[1]} ${spaceMatch[2]}:${spaceMatch[3]}`;
    }

    const date = new Date(trimmed);
    if (Number.isNaN(date.getTime())) {
        return trimmed;
    }

    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const hh = String(date.getHours()).padStart(2, '0');
    const min = String(date.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function resolveBatchMeta(
    batch: TeableBatch,
    records: TeableFollowRecord[],
): {superviseDate: string; deadline: string} {
    const firstFields = records[0]?.fields;
    const startDate = formatIsoDate(fieldText(firstFields, 'start_date') || null);
    const deadlineFromDdl = formatIsoDateTimeToMinute(batch.ddl);

    return {
        superviseDate: startDate || guessSuperviseDate(batch.batch_no),
        deadline: deadlineFromDdl || '—',
    };
}

export function mapTeableBatchToLedger(batch: TeableBatch, index: number, total: number): LedgerBatch {
    const records = Array.isArray(batch.records) ? batch.records : [];
    const items = records.map(mapFollowRecordToItem);
    const filledCount = records.filter(isFilledRecord).length;

    // 「N项待办」取接口 my_pending_items，缺省时回退到本地推算
    const pendingCount = typeof batch.my_pending_items === 'number' ? Math.max(0, batch.my_pending_items) : Math.max(0, items.length - filledCount);
    const meta = resolveBatchMeta(batch, records);

    return {
        id: batch.batch_no,
        alias: batch.batch_alias,
        canRename: batch.can_rename === true,
        label: `第${index + 1}批`,
        code: batch.batch_no,
        itemCount: items.length,
        submittedCount: filledCount,
        filledCount,
        pendingCount,
        batchIndex: index + 1,
        batchTotal: total,
        superviseDate: meta.superviseDate,
        deadline: meta.deadline,
        currentUserRoles: Array.isArray(batch.current_user_roles) ? batch.current_user_roles : [],
        isArchived: batch.is_archived === true,
        followStatusCounts: batch.follow_status_counts || {},
        items,
    };
}

export function mapBatchesResponseToLedger(data: TeableBatchesData | null | undefined): LedgerBatch[] {
    const batches = Array.isArray(data?.batches) ? data.batches : [];
    const total = batches.length;
    return batches.map((batch, index) => mapTeableBatchToLedger(batch, index, total));
}

export type LedgerFlatItem = {
    item: LedgerItem;
    batchId: string;
    batchNo: string;
    deadline: string;
};

export type LedgerStatusMetricKey =
    'total' | 'needsAction' | 'late' | 'progress' | 'rejected' |
    'filled' | 'reviewed' | 'archived' | 'withdrawn';

export function getLedgerFollowStatusKey(item: LedgerItem): Exclude<LedgerStatusMetricKey, 'total' | 'needsAction'> {
    const status = (item.followStatus || item.statusLabel || '').trim();
    if (status === '已撤回') {
        return 'withdrawn';
    }
    if (status === '已驳回' || status === '已退回') {
        return 'rejected';
    }
    if (status === '已填报' || status === '已落实') {
        return 'filled';
    }
    if (status === '已审核') {
        return 'reviewed';
    }
    if (status === '归档' || status === '已归档') {
        return 'archived';
    }
    if (status.includes('逾期') || status === '待填报') {
        return 'late';
    }
    return 'progress';
}

export function getLedgerBatchMetrics(batch: LedgerBatch): Array<{
    key: LedgerStatusMetricKey;
    label: string;
    value: number;
    warning?: boolean;
    danger?: boolean;
}> {
    const counts = new Map<Exclude<LedgerStatusMetricKey, 'total' | 'needsAction'>, number>();
    batch.items.forEach((item) => {
        const key = getLedgerFollowStatusKey(item);
        counts.set(key, (counts.get(key) || 0) + 1);
    });

    return [
        {key: 'total', label: '共', value: batch.itemCount},
        {key: 'needsAction', label: '需处理', value: batch.pendingCount, warning: batch.pendingCount > 0},
        {key: 'late', label: '逾期未填报', value: counts.get('late') || 0, danger: (counts.get('late') || 0) > 0},
        {key: 'progress', label: '跟进中', value: counts.get('progress') || 0},
        {key: 'rejected', label: '已驳回', value: counts.get('rejected') || 0},
        {key: 'filled', label: '已填报', value: counts.get('filled') || 0},
        {key: 'reviewed', label: '已审核', value: counts.get('reviewed') || 0},
        {key: 'archived', label: '已归档', value: counts.get('archived') || 0},
        {key: 'withdrawn', label: '已撤回', value: counts.get('withdrawn') || 0},
    ];
}

export function getLedgerSelectedSummary(items: LedgerItem[]): Array<{
    key: 'total' | 'withdrawn' | 'rejected' | 'filled' | 'reviewed' | 'pending';
    label: string;
    value: number;
}> {
    const counts = new Map<Exclude<LedgerStatusMetricKey, 'total' | 'needsAction'>, number>();
    items.forEach((item) => {
        const key = getLedgerFollowStatusKey(item);
        counts.set(key, (counts.get(key) || 0) + 1);
    });
    const completed = (counts.get('withdrawn') || 0) + (counts.get('rejected') || 0) +
        (counts.get('filled') || 0) + (counts.get('reviewed') || 0);
    return [
        {key: 'total', label: '共', value: items.length},
        {key: 'withdrawn', label: '已撤回', value: counts.get('withdrawn') || 0},
        {key: 'rejected', label: '已退回', value: counts.get('rejected') || 0},
        {key: 'filled', label: '已填报', value: counts.get('filled') || 0},
        {key: 'reviewed', label: '已审核', value: counts.get('reviewed') || 0},
        {key: 'pending', label: '待处理', value: Math.max(0, items.length - completed)},
    ];
}

function deadlineSortValue(deadline: string): number {
    if (!deadline || deadline === '—') {
        return Number.MAX_SAFE_INTEGER;
    }
    const timestamp = new Date(deadline.replace(' ', 'T')).getTime();
    return Number.isNaN(timestamp) ? Number.MAX_SAFE_INTEGER : timestamp;
}

const ledgerFollowStatusPriority: Record<Exclude<LedgerStatusMetricKey, 'total' | 'needsAction'>, number> = {
    late: 0,
    progress: 1,
    rejected: 2,
    filled: 3,
    reviewed: 4,
    archived: 5,
    withdrawn: 6,
};

/** 展示所选批次的全部可见事项，优先按跟进状态排序，同状态按填报截止时间从近到远排序。 */
export function flattenLedgerBatches(batches: LedgerBatch[]): LedgerFlatItem[] {
    return batches.flatMap((batch) => {
        return batch.items.
            map((item) => ({
                item,
                batchId: batch.id,
                batchNo: batch.code,
                deadline: item.reportingDeadline || batch.deadline,
            }));
    }).sort((left, right) => {
        const pendingDiff = Number(Boolean(right.item.isMyPending)) - Number(Boolean(left.item.isMyPending));
        if (pendingDiff !== 0) {
            return pendingDiff;
        }
        const statusDiff = ledgerFollowStatusPriority[getLedgerFollowStatusKey(left.item)] -
            ledgerFollowStatusPriority[getLedgerFollowStatusKey(right.item)];
        if (statusDiff !== 0) {
            return statusDiff;
        }
        const deadlineDiff = deadlineSortValue(left.deadline) - deadlineSortValue(right.deadline);
        if (deadlineDiff !== 0) {
            return deadlineDiff;
        }
        const batchDiff = left.batchNo.localeCompare(right.batchNo);
        if (batchDiff !== 0) {
            return batchDiff;
        }
        return left.item.id.localeCompare(right.item.id);
    });
}

export function getLedgerBatchExportItems(batch: LedgerBatch): LedgerItem[] {
    return batch.items.filter((item) => (item.followStatus || '').trim() !== '已撤回');
}

export function getLedgerBatchExportStatus(batch: LedgerBatch): {
    canExport: boolean;
    isReexport: boolean;
    reason: 'role' | 'empty' | 'status' | null;
} {
    const items = getLedgerBatchExportItems(batch);
    let reason: 'role' | 'empty' | 'status' | null = null;
    if (items.length === 0) {
        reason = 'empty';
    } else if (!items.every((item) => {
        const followStatus = (item.followStatus || '').trim();
        return followStatus === '已填报' || followStatus === '归档' || followStatus === '已归档' ||
            (followStatus === '已审核' && (item.nodeStatus || '').trim() === '督办人已审核');
    })) {
        reason = 'status';
    }
    if (!(batch.currentUserRoles || []).includes('supervisor')) {
        reason = 'role';
    }
    return {
        canExport: reason === null,
        isReexport: reason === null && batch.isArchived === true,
        reason,
    };
}

/** 统一校验所选批次的导出条件，并避免非督办人在前端发起必失败请求。 */
export function canExportLedgerBatches(batches: LedgerBatch[]): boolean {
    return batches.length > 0 && batches.every((batch) => getLedgerBatchExportStatus(batch).canExport);
}
