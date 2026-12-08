// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {getAiplusAccessToken, getBoundAiplusUserId, getMmToken, getMmUserIdFromCookie} from 'actions/aiplus_auth';

import {aiplusFetch} from 'client/aiplus_client';
import {getAiplusUrl} from 'utils/aiplus';
import {toAiplusUserMessage} from 'utils/aiplus_user_message';

type ResultEnvelope<T> = {
    code?: string;
    message?: string;
    data?: T;
    ok?: boolean;
    error_code?: string | null;
};

const BASE_PATH = '/biz/agent/teable/my';

const LOAD_FAILED_MESSAGE = '督办台账加载失败，请稍后重试';
const SAVE_FAILED_MESSAGE = '保存失败，请稍后重试';
const EXPORT_FAILED_MESSAGE = '导出失败，请稍后重试';
const POLISH_FAILED_MESSAGE = '润色失败，请稍后重试';
const CONTACTS_FAILED_MESSAGE = '人员搜索失败，请稍后重试';
const AUTH_EXPIRED_MESSAGE = '登录已过期，请重新登录';
const UPLOAD_FAILED_MESSAGE = '上传失败，请重试';

async function parseJsonEnvelope<T>(response: Response, fallbackMessage: string): Promise<T> {
    if (response.status === 401) {
        throw new Error(AUTH_EXPIRED_MESSAGE);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('json')) {
        throw new Error(fallbackMessage);
    }

    let result: ResultEnvelope<T>;
    try {
        result = await response.json() as ResultEnvelope<T>;
    } catch (error) {
        console.error('[SupervisionTeable] JSON parse failed:', response.status, error);
        throw new Error(fallbackMessage);
    }

    if (!response.ok || result.code !== '0') {
        const code = result.error_code || result.code || ('HTTP_' + response.status);
        throw Object.assign(new Error(toAiplusUserMessage(fallbackMessage, result.message)), {code: String(code)});
    }

    return result.data as T;
}

async function postJson<T>(path: string, body: unknown = {}, fallbackMessage = LOAD_FAILED_MESSAGE): Promise<T> {
    let response: Response;
    const requestBody = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};

    try {
        response = await aiplusFetch(`${BASE_PATH}${path}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({...requestBody, user_id: getBoundAiplusUserId()}),
        });
    } catch (error) {
        console.error('[SupervisionTeable] request failed:', path, error);
        throw new Error(fallbackMessage);
    }

    return parseJsonEnvelope<T>(response, fallbackMessage);
}

export type TeablePersonAccount = {
    teable_user_id?: string;
    account?: string | null;
    name?: string | null;
    email?: string | null;
    avatar?: string | null;
    mattermost_user_id?: string | null;
    mattermost_last_picture_update?: number | null;
    avatar_source?: string | null;
};

export type TeableFollowFieldValue =
    | string
    | number
    | boolean
    | null
    | undefined
    | TeablePersonAccount[]
    | Record<string, unknown>;

export type TeableFollowFields = {
    task_code?: string | null;
    assignment?: string | null;
    assignment_content?: string | null;
    node_status?: string | null;
    follow_status?: string | null;
    batch_no?: string | null;
    progress?: string | null;
    implementation_status?: string | null;
    difficulties?: string | null;
    next_plan?: string | null;
    lag_reason?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    estimated_completion_time?: string | null;
    handler_filled?: string | null;
    transfer_filled?: string | null;
    sub_transfer_filled?: string | null;
    handler_accounts?: TeablePersonAccount[] | null;
    supervisor_accounts?: TeablePersonAccount[] | null;
    transfer_handlers?: TeablePersonAccount[] | null;
    sub_transfer_handlers?: TeablePersonAccount[] | null;
    collectors?: TeablePersonAccount[] | null;
    related_task?: {id?: string; title?: string} | null;
    [key: string]: TeableFollowFieldValue;
};

export type TeableFollowRecord = {
    record_id: string;
    task_code: string;
    node_status?: string | null;
    follow_status?: string | null;
    progress?: string | null;
    lag_reason?: string | null;
    deadline?: string | null;
    reporting_deadline?: string | null;
    is_my_pending?: boolean;
    current_user_roles?: string[];
    attachments?: TeableAttachment[] | null;
    draft_attachments?: TeableAttachment[] | null;
    fields?: TeableFollowFields;
};

export type TeableAttachment = {
    fileId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256?: string;
    sort: number;
};

export type TeableBatch = {
    batch_no: string;
    batch_alias?: string;
    can_rename?: boolean;
    count?: number;

    /** 当前用户在该批次下的待办数 */
    my_pending_items?: number;

    /** 填报截止日期 YYYY-MM-DD */
    ddl?: string | null;
    current_user_roles?: string[];
    is_archived?: boolean;
    follow_status_counts?: Record<string, number>;
    records: TeableFollowRecord[];
};

export type TeableBatchesData = {
    ok?: boolean;
    total_batches?: number;
    total_records?: number;

    /** 当前节点在当前用户名下的待办数 */
    my_pending_items?: number;
    batches: TeableBatch[];
};

/** POST /biz/agent/teable/my/stats 内层 data */
export type TeableMyStatsPayload = {
    total_follow_records?: number;
    my_pending_items?: number;
    pending_task_count?: number;
    node_status_breakdown?: Array<{status?: string; count?: number}>;
};

/** POST /biz/agent/teable/my/stats 外层 data（含嵌套 data） */
export type TeableMyStatsData = {
    ok?: boolean;
    data?: TeableMyStatsPayload | null;
};

export type SaveFollowRecordParams = {
    record_id: string;
    expected_data_version: number | string;
    implementation_status?: string;
    difficulties?: string;
    next_plan?: string;
    progress?: string;
    lag_reason?: string | null;
    estimated_completion_time?: string;
    handler_uids?: string | string[];
    supervisor_uids?: string | string[];
    attachments?: string[];
};

export type SaveFollowRecordResult = {
    ok?: boolean;
    error_code?: string | null;
    message?: string | null;
    warnings?: string[];
    matter_status?: string;
    operator_role?: string;
    record_id: string;
    task_code?: string;
    saved_fields?: string[];
    saved_user_fields?: string[];
    progress?: string | null;
    node_status?: string | null;
};

export type PolishFollowParams = {
    record_id?: string;
    implementation_status?: string;
    difficulties?: string;
    next_plan?: string;
    style?: 'official' | 'concise';
};

export type PolishFollowResult = {
    ok?: boolean;
    record_id?: string;
    implementation_status?: string;
    difficulties?: string;
    next_plan?: string;
};

export type ContactMemberEntry = {
    type: string;
    id: string;
    name: string;
    email?: string | null;
    avatar?: string | null;
    subtitle?: string | null;
    badge?: string | null;
    deptName?: string | null;
    deptPath?: string[] | null;
    deptPathText?: string | null;
    mattermostUserId?: string | null;
};

export type ContactEntriesPage = {
    list: ContactMemberEntry[];
    total: number;
    pageNo: number;
    pageSize: number;
};

/** 列表展示：部门 · 组（取路径末两级；不足则回退 deptName / subtitle） */
export function formatContactDepartmentLabel(entry: {
    deptPath?: string[] | null;
    deptName?: string | null;
    deptPathText?: string | null;
    subtitle?: string | null;
}): string {
    const path = (entry.deptPath || []).map((part) => String(part || '').trim()).filter(Boolean);
    if (path.length >= 2) {
        return `${path[path.length - 2]} · ${path[path.length - 1]}`;
    }
    if (path.length === 1) {
        return path[0];
    }

    const fromText = String(entry.deptPathText || '').
        split(/\s*\/\s*/).
        map((part) => part.trim()).
        filter(Boolean);
    if (fromText.length >= 2) {
        return `${fromText[fromText.length - 2]} · ${fromText[fromText.length - 1]}`;
    }
    if (fromText.length === 1) {
        return fromText[0];
    }

    return entry.deptName?.trim() || entry.subtitle?.trim() || '—';
}

type BatchesCacheEntry = {
    identity: string;
    inflight?: Promise<TeableBatchesData>;
    data?: TeableBatchesData;
    expiresAt: number;
};

let batchesCache: BatchesCacheEntry | undefined;
const BATCHES_CACHE_TTL = 5000;

function getBatchesPrincipalIdentity() {
    const mmToken = getMmToken();
    const userId = getBoundAiplusUserId();
    return JSON.stringify([
        mmToken,
        getMmUserIdFromCookie(),
        userId,
        sessionStorage.getItem('aiplus_tenant_id'),
        sessionStorage.getItem('aiplus_exchanged_team_id'),
        getAiplusUrl(BASE_PATH),
    ]);
}

function getBatchesIdentity() {
    return JSON.stringify([getBatchesPrincipalIdentity(), getAiplusAccessToken()]);
}

export async function fetchMyBatches(options?: {force?: boolean}): Promise<TeableBatchesData> {
    const identity = getBatchesIdentity();
    const principalIdentity = getBatchesPrincipalIdentity();
    const canCache = Boolean(getBoundAiplusUserId() && getAiplusAccessToken());
    if (!canCache || batchesCache?.identity !== identity || options?.force) {
        batchesCache = undefined;
    }
    if (batchesCache?.inflight) {
        return batchesCache.inflight;
    }
    if (batchesCache?.data && Date.now() < batchesCache.expiresAt) {
        return batchesCache.data;
    }

    const entry: BatchesCacheEntry = {identity, expiresAt: 0};
    batchesCache = entry;
    entry.inflight = (async () => {
        try {
            const data = await postJson<TeableBatchesData>('/batches', {}, LOAD_FAILED_MESSAGE);
            if (getBatchesPrincipalIdentity() !== principalIdentity) {
                throw new Error(AUTH_EXPIRED_MESSAGE);
            }
            if (canCache && batchesCache === entry) {
                entry.identity = getBatchesIdentity();
                entry.data = data;
                entry.expiresAt = Date.now() + BATCHES_CACHE_TTL;
            }
            return data;
        } finally {
            entry.inflight = undefined;
        }
    })();
    return entry.inflight;
}

export async function fetchMyStats(): Promise<TeableMyStatsData> {
    return postJson<TeableMyStatsData>('/stats', {}, LOAD_FAILED_MESSAGE);
}

export type TeableFollowHistoryRecord = {
    record_id: string;
    flow_no: string;
    task_code: string;
    follow_up_uuid: string;
    supervision_batch_no: string;
    action_type: string;
    source: string;
    operated_at: string;
    operator_name: string;
    operator_role: string;
    recipient_names: string[];
    before_matter_status: string;
    after_matter_status: string;
    before_node_status: string;
    after_node_status: string;
    overall_situation: string;
    problem_and_difficulty: string;
    next_step_work_plan: string;
    progress_evaluation: string;
    lag_reason?: string | null;
    estimated_completion_time: string;
    submission_version: number | null;
    rejection_reason: string;
    rejection_round: number | null;
    withdraw_reason: string;
    repaired: string;
    repaired_at: string;
    attachments?: TeableAttachment[] | null;
};

export type TeableFollowHistoryData = {
    record_id: string;
    records: TeableFollowHistoryRecord[];
    total: number;
    skip: number;
    take: number;
};

export async function fetchFollowHistory(recordId: string, skip = 0, take = 20): Promise<TeableFollowHistoryData> {
    const message = '流转记录加载失败，请稍后重试';
    const response = await postJson<{ok: boolean; data: TeableFollowHistoryData}>(
        '/follow-history',
        {record_id: recordId, skip, take},
        message,
    );
    if (!response.ok || !response.data || response.data.record_id !== recordId || !Array.isArray(response.data.records)) {
        throw new Error(message);
    }
    return response.data;
}

export async function saveFollowRecord(params: SaveFollowRecordParams): Promise<SaveFollowRecordResult> {
    return postJson<SaveFollowRecordResult>('/follow-save', params, SAVE_FAILED_MESSAGE);
}

export type LedgerFileUploadResult = {
    fileId: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
};

export async function uploadLedgerAttachment(
    file: File,
    onProgress?: (percent: number) => void,
    signal?: AbortSignal,
): Promise<LedgerFileUploadResult> {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const form = new FormData();
        form.append('file', file);
        form.append('bizType', 'SUPERVISION_LEDGER_ATTACHMENT');

        xhr.open('POST', getAiplusUrl('/file/upload'));
        xhr.setRequestHeader('Authorization', `Bearer ${getAiplusAccessToken()}`);
        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && onProgress) {
                onProgress(Math.round((event.loaded / event.total) * 100));
            }
        };
        xhr.onload = () => {
            if (xhr.status === 401) {
                reject(new Error(AUTH_EXPIRED_MESSAGE));
                return;
            }
            if (xhr.status === 413) {
                reject(Object.assign(new Error('文件大小超限'), {code: '20002'}));
                return;
            }

            let result: ResultEnvelope<LedgerFileUploadResult>;
            try {
                result = JSON.parse(xhr.responseText) as ResultEnvelope<LedgerFileUploadResult>;
            } catch {
                reject(new Error(UPLOAD_FAILED_MESSAGE));
                return;
            }
            if (xhr.status < 200 || xhr.status >= 300 || String(result.code) !== '0' || !result.data?.fileId) {
                const code = result.error_code || result.code || `HTTP_${xhr.status}`;
                reject(Object.assign(
                    new Error(toAiplusUserMessage(UPLOAD_FAILED_MESSAGE, result.message)),
                    {code: String(code)},
                ));
                return;
            }
            resolve(result.data);
        };
        xhr.onerror = () => reject(new Error(UPLOAD_FAILED_MESSAGE));
        xhr.onabort = () => reject(Object.assign(new Error('已取消'), {name: 'AbortError'}));
        if (signal) {
            signal.addEventListener('abort', () => xhr.abort(), {once: true});
        }
        xhr.send(form);
    });
}

export type LedgerAttachmentDownloadResult = {
    ok: boolean;
    fileId: string;
    downloadUrl: string;
    downloadUrlExpiresAt?: number;
};

export async function fetchLedgerAttachmentDownloadUrl(
    recordId: string,
    fileId: string,
): Promise<LedgerAttachmentDownloadResult> {
    return postJson<LedgerAttachmentDownloadResult>(
        '/attachment/download-url',
        {record_id: recordId, file_id: fileId},
        '下载链接获取失败，请重试',
    );
}

export async function polishFollowContent(params: PolishFollowParams): Promise<PolishFollowResult> {
    return postJson<PolishFollowResult>('/follow-polish', params, POLISH_FAILED_MESSAGE);
}

function parseFilenameFromContentDisposition(header: string | null): string | null {
    if (!header) {
        return null;
    }

    const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header);
    if (utf8Match?.[1]) {
        try {
            return decodeURIComponent(utf8Match[1].replace(/"/g, '').trim());
        } catch {
            return utf8Match[1].replace(/"/g, '').trim();
        }
    }

    const plainMatch = /filename="?([^";]+)"?/i.exec(header);
    return plainMatch?.[1]?.trim() || null;
}

export async function exportBatchExcel(
    batchNos: string | string[],
): Promise<{blob: Blob; filename: string}> {
    const normalizedBatchNos = (Array.isArray(batchNos) ? batchNos : [batchNos]).
        map((batchNo) => batchNo.trim()).
        filter(Boolean).
        filter((batchNo, index, list) => list.indexOf(batchNo) === index);
    if (normalizedBatchNos.length === 0) {
        throw new Error('请至少选择一个督办批次');
    }

    let response: Response;

    try {
        response = await aiplusFetch(`${BASE_PATH}/export-excel`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({batch_nos: normalizedBatchNos, user_id: getBoundAiplusUserId()}),
        });
    } catch (error) {
        console.error('[SupervisionTeable] export failed:', error);
        throw new Error(EXPORT_FAILED_MESSAGE);
    }

    if (response.status === 401) {
        throw new Error(AUTH_EXPIRED_MESSAGE);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok || contentType.includes('json')) {
        try {
            const result = await response.json() as ResultEnvelope<unknown>;
            throw new Error(toAiplusUserMessage(EXPORT_FAILED_MESSAGE, result.message));
        } catch (error) {
            if (error instanceof Error && error.message !== EXPORT_FAILED_MESSAGE) {
                throw error;
            }
            throw new Error(EXPORT_FAILED_MESSAGE);
        }
    }

    const blob = await response.blob();
    const filename =
        parseFilenameFromContentDisposition(response.headers.get('content-disposition')) ||
        (
            normalizedBatchNos.length === 1 ?
                `督办事项_${normalizedBatchNos[0]}.xlsx` :
                `督办事项_多批次_${normalizedBatchNos.length}个批次.xlsx`
        );

    return {blob, filename};
}

export function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}

export type SearchContactMembersParams = {
    keyword?: string;
    page?: number;
    size?: number;
};

export async function searchContactMembers(params: SearchContactMembersParams = {}): Promise<ContactEntriesPage> {
    const query = new URLSearchParams({
        type: 'MEMBER',
        page: String(params.page ?? 1),
        size: String(params.size ?? 20),
    });

    const keyword = params.keyword?.trim();
    if (keyword) {
        query.set('keyword', keyword);
    }

    let response: Response;
    try {
        response = await aiplusFetch(`/user/contacts/entries?${query.toString()}`);
    } catch (error) {
        console.error('[SupervisionTeable] contacts search failed:', error);
        throw new Error(CONTACTS_FAILED_MESSAGE);
    }

    const data = await parseJsonEnvelope<{
        list?: Array<Record<string, unknown>>;
        total?: number;
        pageNo?: number;
        pageSize?: number;
    }>(response, CONTACTS_FAILED_MESSAGE);

    const list = (data.list || []).
        filter((entry) => String(entry.type || '').toUpperCase() === 'MEMBER').
        map((entry): ContactMemberEntry => {
            const rawPath = entry.deptPath;
            const deptPath = Array.isArray(rawPath) ?
                rawPath.map((part) => String(part ?? '').trim()).filter(Boolean) :
                null;

            return {
                type: 'MEMBER',
                id: String(entry.id ?? ''),
                name: String(entry.name ?? ''),
                email: entry.email == null ? null : String(entry.email),
                avatar: (entry.avatar as string | null | undefined) ?? null,
                subtitle: (entry.subtitle as string | null | undefined) ?? null,
                badge: (entry.badge as string | null | undefined) ?? null,
                deptName: entry.deptName == null ? null : String(entry.deptName),
                deptPath,
                deptPathText: entry.deptPathText == null ? null : String(entry.deptPathText),
                mattermostUserId: (entry.mattermostUserId as string | null | undefined) ?? null,
            };
        }).
        filter((entry) => Boolean(entry.id && entry.name));

    return {
        list,
        total: data.total ?? list.length,
        pageNo: data.pageNo ?? 1,
        pageSize: data.pageSize ?? 20,
    };
}

export function toTeableFetchError(error: unknown, fallback = LOAD_FAILED_MESSAGE): string {
    const code = (error as {code?: string} | undefined)?.code;
    const messages: Record<string, string> = {
        lag_reason_required: '进度为已滞后时必须填写滞后原因',
    };
    if (code && messages[code]) {
        return messages[code];
    }
    if (error instanceof Error && error.message) {
        return toAiplusUserMessage(fallback, error.message);
    }
    return fallback;
}

const PERSON_SET_FAILED_MESSAGE = '设置人员失败，请稍后重试';

export type SetHandlerParams = {
    task_code: string;
    handler_uids: string | string[];
};

export type SetTransferHandlerParams = {
    task_code: string;
    record_id: string;

    /** 转办人 AI+ 用户 ID（人员搜索 list[].id），只能 1 人 */
    transfer_uid: string;
};

export type SetSubTransferHandlerParams = {
    task_code: string;
    record_id: string;

    /** 次级转办人 AI+ 用户 ID（人员搜索 list[].id），只能 1 人 */
    sub_transfer_uid: string;
};

export type PersonFieldSetUser = {
    teable_user_id?: string;
    name?: string | null;
    email?: string | null;
};

export type PersonFieldSetResult = {
    ok: boolean;
    error_code?: string | null;
    message?: string | null;
    task_code?: string;
    record_id?: string;
    field?: string;
    display_field?: string;
    users?: PersonFieldSetUser[];
    synced_follow_up_ids?: string[];
    warnings?: string[];
};

function assertPersonFieldSetOk(data: PersonFieldSetResult, fallback: string): PersonFieldSetResult {
    assertOperationOk({...data, message: data?.message || fallback});
    return data;
}

/** 设置经办人（一般已有默认值，UI 通常不调用） */
export async function setHandlerAccounts(params: SetHandlerParams): Promise<PersonFieldSetResult> {
    const taskCode = params.task_code?.trim();
    const uids = (Array.isArray(params.handler_uids) ? params.handler_uids : [params.handler_uids]).
        map((id) => String(id || '').trim()).
        filter(Boolean);
    if (!taskCode || uids.length === 0) {
        throw new Error('缺少经办人参数');
    }

    const data = await postJson<PersonFieldSetResult>(
        '/handler-set',
        {task_code: taskCode, handler_uids: uids},
        PERSON_SET_FAILED_MESSAGE,
    );
    return assertPersonFieldSetOk(data, PERSON_SET_FAILED_MESSAGE);
}

/** 通过统一动作引擎转办给一级接收人。 */
export async function setTransferHandler(params: SetTransferHandlerParams): Promise<PersonFieldSetResult> {
    const taskCode = params.task_code?.trim();
    const transferUid = params.transfer_uid?.trim();
    if (!taskCode || !params.record_id?.trim() || !transferUid) {
        throw new Error('缺少转办人参数');
    }

    const data = await postJson<PersonFieldSetResult>(
        '/transfer-handler-set',
        {task_code: taskCode, record_id: params.record_id.trim(), transfer_uid: transferUid},
        PERSON_SET_FAILED_MESSAGE,
    );
    return assertPersonFieldSetOk(data, PERSON_SET_FAILED_MESSAGE);
}

/** 通过统一动作引擎转办给二级接收人。 */
export async function setSubTransferHandler(params: SetSubTransferHandlerParams): Promise<PersonFieldSetResult> {
    const taskCode = params.task_code?.trim();
    const subTransferUid = params.sub_transfer_uid?.trim();
    if (!taskCode || !params.record_id?.trim() || !subTransferUid) {
        throw new Error('缺少次级转办人参数');
    }

    const data = await postJson<PersonFieldSetResult>(
        '/sub-transfer-handler-set',
        {task_code: taskCode, record_id: params.record_id.trim(), sub_transfer_uid: subTransferUid},
        PERSON_SET_FAILED_MESSAGE,
    );
    return assertPersonFieldSetOk(data, PERSON_SET_FAILED_MESSAGE);
}

// ---------------------------------------------------------------------------
// 事项看板：POST /tasks · /task-stats · /task-detail
// @see docs/事项看板-原型字段映射.md
// ---------------------------------------------------------------------------

const BOARD_LOAD_FAILED_MESSAGE = '事项看板加载失败，请稍后重试';
const BOARD_DETAIL_FAILED_MESSAGE = '事项详情加载失败，请稍后重试';

/** 看板筛选 + 分页排序（/tasks 与 /task-stats 共用筛选字段） */
export type BoardTasksQuery = {
    take?: number;
    skip?: number;
    sort_by?: string;
    sort_order?: 'asc' | 'desc';

    /** 任务名称/编号搜索（搜索框） */
    keyword?: string;

    /** 任务编号模糊多选 */
    task_codes?: string[];

    /** 任务名称模糊多选 */
    task_names?: string[];

    /**
     * 以下人员/单位筛选项均为多选（推荐 string[]；空数组 = 不过滤）。
     * handler / supervisor 传 Teable 用户 ID（usr...），勿传中文姓名；
     * responsible_unit 等机构字段传选项 value（当前可等于 label）。
     */
    responsible_unit?: string[];
    handler?: string[];
    department_responsible?: string[];
    department_manager?: string[];
    district_responsible?: string[];
    supervisor?: string[];

    progress_statuses?: string[];
    completion_statuses?: string[];
    item_statuses?: string[];
};

/** POST /filter-options 的 field，与筛选请求字段同名 */
export type BoardFilterOptionField =
    | 'responsible_unit'
    | 'handler'
    | 'department_responsible'
    | 'department_manager'
    | 'district_responsible'
    | 'supervisor';

export type BoardFilterOptionsQuery = {
    field: BoardFilterOptionField;
    keyword?: string;
};

/**
 * filter-options 结构化选项。
 * 下拉展示 label，筛选请求提交 value（人员为 Teable 用户 ID，如 usr...；机构字段 value 可等于 label）。
 */
export type BoardFilterOptionItem = {
    label: string;
    value: string;
};

export type BoardFilterOptionsData = {
    ok?: boolean;
    field?: string;

    /** 新结构为 {label,value}[]；仍兼容历史 string[] */
    options?: Array<BoardFilterOptionItem | string>;
    total?: number;
};

/**
 * 将 filter-options 响应归一为 {label,value}[]。
 * - 对象项：取 label/value，缺一则用另一侧兜底
 * - 历史 string：label = value = 字符串本身
 */
export function normalizeBoardFilterOptions(options: unknown): BoardFilterOptionItem[] {
    if (!Array.isArray(options)) {
        return [];
    }

    const seen = new Set<string>();
    const result: BoardFilterOptionItem[] = [];

    options.forEach((item) => {
        let label = '';
        let value = '';

        if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
            label = String(item).trim();
            value = label;
        } else if (item && typeof item === 'object') {
            const record = item as Record<string, unknown>;
            const rawLabel = record.label ?? record.name ?? record.text;
            const rawValue = record.value ?? record.id ?? record.uid;
            label = rawLabel == null ? '' : String(rawLabel).trim();
            value = rawValue == null ? '' : String(rawValue).trim();
            if (!label && value) {
                label = value;
            }
            if (!value && label) {
                value = label;
            }
        }

        if (!value || seen.has(value)) {
            return;
        }
        seen.add(value);
        result.push({label, value});
    });

    return result;
}

export type BoardTaskRowApi = {
    task_code?: string | null;
    task_name?: string | null;
    item_status?: string | null;
    assigned_date?: string | null;
    task_source?: string | null;
    topic_name?: string | null;
    assignment?: string | null;
    assignment_content?: string | null;
    deadline?: string | null;
    estimated_completion_time?: string | null;
    responsible_unit?: string | null;
    cooperative_units?: string | null;
    district_responsible?: string | null;
    department_leader?: string | null;
    department_responsible?: string | null;
    department_manager?: string | null;
    handlers?: string | null;
    handler_phone?: string | null;
    implementation_status?: string | null;
    difficulties?: string | null;
    next_plan?: string | null;
    /** 主表多值单选可能返回 string[]，渲染前需归一 */
    progress?: string | string[] | null;
    item_category?: string | null;
    sector_category?: string | null;
    supervision_frequency?: string | null;
    leader_instruction?: string | null;
    completion_status?: string | null;
    is_completed?: boolean | string | null;
    handler_accounts?: TeablePersonAccount[] | null;
    supervisor_accounts?: TeablePersonAccount[] | null;
    transfer_handlers?: TeablePersonAccount[] | null;
    sub_transfer_handlers?: TeablePersonAccount[] | null;
    [key: string]: unknown;
};

export type BoardTasksData = {
    ok?: boolean;
    total?: number;
    take?: number;
    skip?: number;
    rows?: BoardTaskRowApi[];
};

export type BoardBreakdownItem = {
    value?: string;
    count?: number;
};

export type BoardTaskStatsData = {
    ok?: boolean;
    total_tasks?: number;
    unfinished_count?: number;
    breakdowns?: {
        completion_status?: BoardBreakdownItem[];
        item_status?: BoardBreakdownItem[];
        progress?: BoardBreakdownItem[];
    };
};

export type BoardTaskFollowUpApi = {
    record_id?: string | null;
    batch_no?: string | null;
    start_date?: string | null;
    created_time?: string | null;
    follow_status?: string | null;
    node_status?: string | null;
    progress?: string | string[] | null;
    progress_evaluation?: string | null;
    lag_reason?: string | null;
    estimated_completion_time?: string | null;
    implementation_status?: string | null;
    difficulties?: string | null;
    next_plan?: string | null;
    handler_filled?: string | null;
    transfer_filled?: string | null;
    sub_transfer_filled?: string | null;
    handler_accounts?: TeablePersonAccount[] | null;
    supervisor_accounts?: TeablePersonAccount[] | null;
    transfer_handlers?: TeablePersonAccount[] | null;
    sub_transfer_handlers?: TeablePersonAccount[] | null;
    attachments?: TeableAttachment[] | null;
    [key: string]: unknown;
};

export type BoardTaskDetailData = {
    ok?: boolean;
    task?: BoardTaskRowApi | null;
    follow_ups?: BoardTaskFollowUpApi[];
    total_follow_ups?: number;
};

export type BoardTaskFlowDetailAction = {
    record_id?: string | null;
    flow_no?: string | null;
    task_code?: string | null;
    follow_up_uuid?: string | null;
    supervision_batch_no?: string | null;
    action_type?: string | null;
    source?: string | null;
    operated_at?: string | null;
    operator_name?: string | null;
    operator_role?: string | null;
    recipient_names?: string[] | null;
    before_matter_status?: string | null;
    after_matter_status?: string | null;
    before_node_status?: string | null;
    after_node_status?: string | null;
    progress_evaluation?: string | null;
    lag_reason?: string | null;
    estimated_completion_time?: string | null;
    overall_situation?: string | null;
    problem_and_difficulty?: string | null;
    next_step_work_plan?: string | null;
    rejection_reason?: string | null;
    rejection_round?: number | null;
    withdraw_reason?: string | null;
    attachment_snapshot_status?: string | null;
    attachments?: TeableAttachment[] | null;
};

export type BoardTaskFlowDetailGroup = {
    record_id: string;
    follow_up_uuid: string;
    supervision_batch_no: string;
    created_time?: string | null;
    matter_status?: string | null;
    node_status?: string | null;
    total_flow_details?: number;
    attachments_visible?: boolean;
    flow_details?: BoardTaskFlowDetailAction[];
};

export type BoardTaskFlowDetailsData = {
    ok?: boolean;
    error_code?: string | null;
    message?: string | null;
    task_code?: string;
    supervision_batch_no?: string | null;
    page?: number;
    page_size?: number;
    total_follow_ups?: number;
    total_flow_details?: number;
    follow_ups?: BoardTaskFlowDetailGroup[];
};

function compactBoardQuery(query: BoardTasksQuery = {}): Record<string, unknown> {
    const body: Record<string, unknown> = {};

    if (query.take != null) {
        body.take = query.take;
    }
    if (query.skip != null) {
        body.skip = query.skip;
    }
    if (query.sort_by) {
        body.sort_by = query.sort_by;
    }
    if (query.sort_order) {
        body.sort_order = query.sort_order;
    }

    const assignStringArray = (key: keyof BoardTasksQuery, value: string[] | undefined) => {
        if (!value || value.length === 0) {
            return;
        }
        body[key] = value;
    };

    const keyword = query.keyword?.trim();
    if (keyword) {
        body.keyword = keyword;
    }

    assignStringArray('task_codes', query.task_codes);
    assignStringArray('task_names', query.task_names);
    assignStringArray('responsible_unit', query.responsible_unit);
    assignStringArray('handler', query.handler);
    assignStringArray('department_responsible', query.department_responsible);
    assignStringArray('department_manager', query.department_manager);
    assignStringArray('district_responsible', query.district_responsible);
    assignStringArray('supervisor', query.supervisor);
    assignStringArray('progress_statuses', query.progress_statuses);
    assignStringArray('completion_statuses', query.completion_statuses);
    assignStringArray('item_statuses', query.item_statuses);

    return body;
}

/** 看板筛选条件（不含分页/排序），供 /task-stats 与 /tasks 共用 */
export function pickBoardFilterQuery(query: BoardTasksQuery = {}): BoardTasksQuery {
    return {
        keyword: query.keyword,
        task_codes: query.task_codes,
        task_names: query.task_names,
        responsible_unit: query.responsible_unit,
        handler: query.handler,
        progress_statuses: query.progress_statuses,
        department_responsible: query.department_responsible,
        department_manager: query.department_manager,
        district_responsible: query.district_responsible,
        supervisor: query.supervisor,
        completion_statuses: query.completion_statuses,
        item_statuses: query.item_statuses,
    };
}

/** POST /biz/agent/teable/my/tasks */
export async function fetchBoardTasks(query: BoardTasksQuery = {}): Promise<BoardTasksData> {
    return postJson<BoardTasksData>('/tasks', compactBoardQuery(query), BOARD_LOAD_FAILED_MESSAGE);
}

/** POST /biz/agent/teable/my/task-stats */
export async function fetchBoardTaskStats(query: BoardTasksQuery = {}): Promise<BoardTaskStatsData> {
    return postJson<BoardTaskStatsData>(
        '/task-stats',
        compactBoardQuery(pickBoardFilterQuery(query)),
        BOARD_LOAD_FAILED_MESSAGE,
    );
}

/** POST /biz/agent/teable/my/task-detail */
export async function fetchBoardTaskDetail(taskCode: string): Promise<BoardTaskDetailData> {
    const code = taskCode?.trim();
    if (!code) {
        throw new Error('缺少任务编号');
    }
    return postJson<BoardTaskDetailData>(
        '/task-detail',
        {task_code: code},
        BOARD_DETAIL_FAILED_MESSAGE,
    );
}

const BOARD_FLOW_DETAILS_FAILED_MESSAGE = '协作记录加载失败，请稍后重试';

/** POST /biz/agent/teable/my/task-flow-details */
export async function fetchBoardTaskFlowDetails(
    taskCode: string,
    recordId: string,
    supervisionBatchNo?: string,
    page = 1,
    pageSize = 20,
): Promise<BoardTaskFlowDetailsData> {
    const code = taskCode?.trim();
    if (!code) {
        throw new Error('缺少任务编号');
    }
    const selectedRecordId = recordId?.trim();
    if (!selectedRecordId) {
        throw new Error('缺少跟进记录标识');
    }

    const normalizedPage = Number.isInteger(page) && page > 0 ? page : 1;
    const normalizedPageSize = Number.isInteger(pageSize) && pageSize > 0 ? Math.min(pageSize, 50) : 20;
    const batchNo = supervisionBatchNo?.trim();
    let response: BoardTaskFlowDetailsData;
    try {
        response = await postJson<BoardTaskFlowDetailsData>(
            '/task-flow-details',
            {
                task_code: code,
                record_id: selectedRecordId,
                ...(batchNo ? {supervision_batch_no: batchNo} : {}),
                page: normalizedPage,
                page_size: normalizedPageSize,
            },
            BOARD_FLOW_DETAILS_FAILED_MESSAGE,
        );
    } catch (error) {
        const errorCode = (error as {code?: string} | undefined)?.code;
        if (errorCode === 'AGENT_HTTP_404' || errorCode === 'HTTP_404') {
            throw Object.assign(new Error('所选跟进记录不存在，或当前账号无权查看其协作内容'), {code: errorCode});
        }
        throw error;
    }

    if (!response.ok) {
        let message = toAiplusUserMessage(BOARD_FLOW_DETAILS_FAILED_MESSAGE, response.message);
        if (response.error_code === 'task_not_found') {
            message = '未找到该事项';
        } else if (response.error_code === 'no_visible_records') {
            message = '该事项暂无可查看的协作记录';
        }
        throw Object.assign(new Error(message), {code: response.error_code || 'FLOW_DETAILS_FAILED'});
    }

    if (response.task_code !== code || !Array.isArray(response.follow_ups)) {
        throw new Error(BOARD_FLOW_DETAILS_FAILED_MESSAGE);
    }

    return response;
}

const FILTER_OPTIONS_FAILED_MESSAGE = '筛选选项加载失败，请稍后重试';

/** POST /biz/agent/teable/my/filter-options */
export async function fetchBoardFilterOptions(
    query: BoardFilterOptionsQuery,
): Promise<BoardFilterOptionsData> {
    const field = query.field?.trim() as BoardFilterOptionField;
    if (!field) {
        throw new Error('缺少筛选字段');
    }

    const body: Record<string, unknown> = {field};
    const keyword = query.keyword?.trim();
    if (keyword) {
        body.keyword = keyword;
    }

    return postJson<BoardFilterOptionsData>('/filter-options', body, FILTER_OPTIONS_FAILED_MESSAGE);
}


export type FollowDraftContent = {
    implementation_status: string;
    difficulties: string;
    next_plan: string;
    progress: string;
    estimated_completion_time: string;
    lag_reason: string;
};

export type FollowDraftResult = {
    ok: boolean;
    version: string;
    draft: FollowDraftContent | null;
    attachments?: TeableAttachment[];
    editable?: boolean;
    updated_at?: string;
    context_token?: string;
    invalidated?: boolean;
};

export async function fetchFollowDraft(recordId: string): Promise<FollowDraftResult> {
    return postJson<FollowDraftResult>('/follow-draft/get', {record_id: recordId}, '暂存内容加载失败，请重新打开事项');
}

export async function saveFollowDraft(
    recordId: string, version: string, draft: FollowDraftContent, expectedContextToken?: string, attachments?: string[],
): Promise<FollowDraftResult> {
    return postJson<FollowDraftResult>('/follow-draft/save', {
        record_id: recordId, expected_version: version, draft,
        ...(expectedContextToken === undefined ? {} : {expected_context_token: expectedContextToken}),
        ...(attachments === undefined ? {} : {attachments}),
    }, '暂存失败，请稍后重试');
}

export type FollowAction = 'submit' | 'transfer' | 'reject' | 'withdraw' | 'edit_draft';

export type FollowActions = {
    record_id: string;
    task_code: string;
    matter_status: string;
    node_status: string;
    operator_role: string;
    data_version: string | number;
    allowed_actions: FollowAction[];
    disabled_reasons: Record<string, string>;
    reject_target_names: string[];
};

export type OperationResult<T = Record<string, unknown>> = {
    ok: boolean;
    error_code?: string | null;
    message?: string | null;
    data?: T;
    warnings?: string[];
};

export function assertOperationOk<T>(result: OperationResult<T>): OperationResult<T> {
    if (result.ok !== true) {
        const messages: Record<string, string> = {
            baseline_changed: '事项已变化，请刷新后重新确认操作',
            lock_busy: '事项正在处理中，请稍后重试',
        };
        const message = messages[result.error_code || ''] || result.message || '操作未成功，请稍后重试';
        throw Object.assign(new Error(message), {code: result.error_code});
    }
    return result;
}

export async function fetchFollowActions(recordId: string, taskCode?: string): Promise<FollowActions> {
    const result = assertOperationOk(await postJson<OperationResult<FollowActions>>(
        '/follow-actions', {record_id: recordId, ...(taskCode ? {task_code: taskCode} : {})}, '操作权限加载失败，请重试',
    ));
    if (!result.data || result.data.record_id !== recordId || !Array.isArray(result.data.allowed_actions)) {
        throw new Error('操作权限加载失败，请重试');
    }
    return result.data;
}

export async function rejectFollow(recordId: string, taskCode: string, reason: string): Promise<OperationResult> {
    return assertOperationOk(await postJson<OperationResult>(
        '/follow-reject', {record_id: recordId, task_code: taskCode, reject_reason: reason.trim()}, '驳回失败，请稍后重试',
    ));
}

export async function withdrawFollow(recordId: string, taskCode: string, reason: string): Promise<OperationResult> {
    return assertOperationOk(await postJson<OperationResult>(
        '/follow-withdraw', {record_id: recordId, task_code: taskCode, withdraw_reason: reason.trim()}, '撤回失败，请稍后重试',
    ));
}

export type BatchAliasResult = {
    success_count: number;
    failed_count: number;
    failed_record_ids: string[];
};

export async function renameBatch(batchNo: string, alias: string): Promise<OperationResult<BatchAliasResult> & {data: BatchAliasResult}> {
    const result = assertOperationOk(await postJson<OperationResult<BatchAliasResult>>(
        '/batch-alias', {batch_no: batchNo, alias: alias.trim()}, '批次别名修改失败，请稍后重试',
    ));
    const data = result.data;
    if (!data || !Number.isInteger(data.success_count) || data.success_count < 0 ||
        !Number.isInteger(data.failed_count) || data.failed_count < 0 ||
        !Array.isArray(data.failed_record_ids) || data.failed_record_ids.length !== data.failed_count ||
        !data.failed_record_ids.every((id) => typeof id === 'string' && Boolean(id.trim()))) {
        throw Object.assign(new Error('批次别名更新结果无法确认，请刷新批次后核对'), {code: 'invalid_operation_result'});
    }
    return {...result, data};
}
