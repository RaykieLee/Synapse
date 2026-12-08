/**
 * 内存版 Mock 网关：按 AI+ 后端 path 路由，返回 `{code, message, data}` 信封。
 * 与真实网关一致：`code === '0'` 为成功；`data` 为业务载荷。
 */
import type {FollowActions} from 'client/supervision_teable_client';
import {
    BOARD_FILTER_OPTIONS,
    BOARD_FLOW_DETAILS,
    BOARD_FOLLOW_UPS_BY_TASK,
    BOARD_ROWS,
    BOARD_STATS,
    CONTACT_MEMBERS,
    FOLLOW_HISTORY_BY_RECORD,
    LEDGER_BATCHES,
    LEDGER_BATCHES_DATA,
    LEDGER_RECORDS,
    LEDGER_STATS,
    boardTasksData,
} from 'mock/data';

type MockRequest = {
    url: string;
    method: string;
    body: unknown;
};

type Envelope<T> = {
    code: string;
    message: string;
    data?: T;
    ok?: boolean;
    error_code?: string | null;
};

const MY_PATH_PREFIX = '/biz/agent/teable/my/';

const FOLLOW_ACTIONS_BY_RECORD: Record<string, FollowActions> = Object.fromEntries(
    LEDGER_RECORDS.map((record) => {
        const isHandler = (record.current_user_roles || []).includes('handler');
        const isSupervisor = (record.current_user_roles || []).includes('supervisor');
        const isFilled = ['已填报', '已审核', '已归档', '归档'].includes(record.follow_status || '');
        const isWithdrawn = record.follow_status === '已撤回';
        const isRejected = record.follow_status === '已驳回';
        const allowed: FollowActions['allowed_actions'] = [];
        if (isWithdrawn) {
            // 仅可查看
        } else if (isSupervisor && isFilled) {
            allowed.push('reject', 'withdraw');
        } else if (isHandler && !isFilled) {
            allowed.push('edit_draft', 'submit', 'transfer');
        } else if (isSupervisor && isRejected) {
            allowed.push('edit_draft');
        }
        return [record.record_id, {
            record_id: record.record_id,
            task_code: record.task_code,
            matter_status: record.follow_status || '跟进中',
            node_status: record.node_status || '待经办人处理',
            operator_role: isSupervisor ? 'supervisor' : 'handler',
            data_version: 'v1',
            allowed_actions: allowed,
            disabled_reasons: {},
            reject_target_names: isSupervisor ? ['经办人'] : [],
        }];
    }),
);

function ok<T>(data: T, message = 'success'): Envelope<T> {
    return {code: '0', message, data};
}

// 操作类接口：`assertOperationOk` 校验外层 ok，调用方再读取内层 data（与真实网关一致）。
function opOk<T extends Record<string, unknown>>(data: T): Envelope<Record<string, unknown>> {
    return ok({ok: true, error_code: null, message: 'success', data});
}

function pathOf(url: string): string {
    const withoutQuery = url.split('?')[0];
    const marker = '/plugins/aiplus-api';
    const index = withoutQuery.indexOf(marker);
    return index >= 0 ? withoutQuery.slice(index + marker.length) : withoutQuery;
}

function queryOf(url: string): URLSearchParams {
    const index = url.indexOf('?');
    return new URLSearchParams(index >= 0 ? url.slice(index + 1) : '');
}

function delay(ms = 120): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function routeMockRequest({url, body}: MockRequest): Promise<Envelope<unknown>> {
    await delay();

    const path = pathOf(url);
    const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

    // ---- 面板：督办事项台账 ----
    if (path === `${MY_PATH_PREFIX}batches`) {
        return ok(LEDGER_BATCHES_DATA);
    }
    if (path === `${MY_PATH_PREFIX}stats`) {
        return ok(LEDGER_STATS);
    }
    if (path === `${MY_PATH_PREFIX}follow-history`) {
        const recordId = String(payload.record_id || '');
        const data = FOLLOW_HISTORY_BY_RECORD[recordId];
        if (!data) {
            return {code: '404', message: '记录不存在', data: undefined};
        }
        return ok({ok: true, data});
    }
    if (path === `${MY_PATH_PREFIX}follow-actions`) {
        const recordId = String(payload.record_id || '');
        const data = FOLLOW_ACTIONS_BY_RECORD[recordId];
        if (!data) {
            return {code: '500', message: '操作权限加载失败，请重试', data: undefined};
        }
        // 操作结果信封：`assertOperationOk` 校验外层 ok，`fetchFollowActions` 读取内层 data
        return ok({ok: true, error_code: null, message: 'success', data});
    }
    if (path === `${MY_PATH_PREFIX}follow-draft/get`) {
        const recordId = String(payload.record_id || '');
        const record = LEDGER_RECORDS.find((item) => item.record_id === recordId);
        return ok({
            ok: true,
            version: 'v1',
            draft: null,
            attachments: record?.draft_attachments || [],
            editable: true,
            updated_at: null,
        });
    }
    if (path === `${MY_PATH_PREFIX}follow-draft/save`) {
        return ok({ok: true, version: String(payload.expected_version || 'v2'), draft: payload.draft || null, attachments: payload.attachments || [], editable: true, updated_at: new Date().toISOString()});
    }
    if (path === `${MY_PATH_PREFIX}follow-save`) {
        return ok({ok: true, warnings: []});
    }
    if (path === `${MY_PATH_PREFIX}follow-polish`) {
        const content = String(payload.content || '');
        return ok({ok: true, polished: `${content}（已润色）`.trim()});
    }
    if (path === `${MY_PATH_PREFIX}attachment/download-url`) {
        return ok({ok: true, fileId: String(payload.file_id || ''), downloadUrl: 'about:blank', downloadUrlExpiresAt: Date.now() + 5 * 60 * 1000});
    }
    if (path === `${MY_PATH_PREFIX}batch-alias`) {
        return opOk({success_count: 1, failed_count: 0, failed_record_ids: []});
    }
    if (path === `${MY_PATH_PREFIX}follow-reject` || path === `${MY_PATH_PREFIX}follow-withdraw`) {
        return opOk({});
    }
    if (path === `${MY_PATH_PREFIX}handler-set` || path === `${MY_PATH_PREFIX}transfer-handler-set` || path === `${MY_PATH_PREFIX}sub-transfer-handler-set`) {
        // 人员字段设置：`assertPersonFieldSetOk` 校验扁平结果上的 ok 字段
        return ok({
            ok: true,
            error_code: null,
            message: 'success',
            task_code: String(payload.task_code || ''),
            record_id: String(payload.record_id || ''),
            field: '',
            display_field: '',
            users: [],
            synced_follow_up_ids: [],
            warnings: [],
        });
    }
    if (path === '/user/contacts/entries') {
        const query = queryOf(url);
        const keyword = (query.get('keyword') || '').trim();
        const list = keyword ?
            CONTACT_MEMBERS.filter((entry) => entry.name.includes(keyword) || entry.email?.includes(keyword)) :
            CONTACT_MEMBERS;
        return ok({list, total: list.length, pageNo: 1, pageSize: 20});
    }

    // ---- 看板：事项看板 ----
    if (path === `${MY_PATH_PREFIX}tasks`) {
        return ok(boardTasksData({
            take: payload.take as number | undefined,
            skip: payload.skip as number | undefined,
            keyword: payload.keyword as string | undefined,
            item_statuses: payload.item_statuses as string[] | undefined,
            progress_statuses: payload.progress_statuses as string[] | undefined,
            completion_statuses: payload.completion_statuses as string[] | undefined,
        }));
    }
    if (path === `${MY_PATH_PREFIX}task-stats`) {
        return ok(BOARD_STATS);
    }
    if (path === `${MY_PATH_PREFIX}task-detail`) {
        const taskCode = String(payload.task_code || '');
        const task = BOARD_ROWS.find((row) => row.task_code === taskCode);
        if (!task) {
            return {code: '404', message: '未找到该事项', data: undefined};
        }
        const followUps = BOARD_FOLLOW_UPS_BY_TASK[taskCode] || [];
        return ok({ok: true, task, follow_ups: followUps, total_follow_ups: followUps.length});
    }
    if (path === `${MY_PATH_PREFIX}task-flow-details`) {
        const recordId = String(payload.record_id || '');
        const groups = BOARD_FLOW_DETAILS[recordId];
        if (!groups) {
            return {code: '404', message: '所选跟进记录不存在', data: undefined};
        }
        return ok({
            ok: true,
            error_code: null,
            message: null,
            task_code: String(payload.task_code || ''),
            supervision_batch_no: String(payload.supervision_batch_no || ''),
            page: 1,
            page_size: 20,
            total_follow_ups: 1,
            total_flow_details: groups[0].flow_details?.length || 0,
            follow_ups: groups,
        });
    }
    if (path === `${MY_PATH_PREFIX}filter-options`) {
        const field = String(payload.field || '');
        const options = (BOARD_FILTER_OPTIONS[field] || []).map((label) => ({label, value: label}));
        return ok({ok: true, field, options, total: options.length});
    }

    // ---- 未匹配：与网关一致返回失败信封 ----
    console.warn('[mock/server] Unhandled request path:', path);
    return {code: '404', message: `未实现的接口：${path}`, data: undefined};
}

export {LEDGER_BATCHES};
