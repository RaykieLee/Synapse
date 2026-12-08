// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

export type LedgerItemStatus = 'filled' | 'in_progress' | 'pending' | 'archived' | 'withdrawn';

export type LedgerProgress = 'in_progress' | 'done' | 'delayed';

export type CollaboratorSubmitStatus = 'submitted' | 'pending';

export type AssignableCollaboratorRole = 'transfer' | 'sub-transfer';

/** 协作者卡片内单人头像信息（督办人可能多人） */
export type LedgerCollaboratorPerson = {
    name: string;

    /** Mattermost 头像相对路径，如 /api/v4/users/.../image?_=...；缺失则用字头兜底 */
    avatar?: string | null;
    mattermostUserId?: string | null;
    mattermostLastPictureUpdate?: number | null;
    avatarSource?: string | null;
};

export type LedgerCollaborator = {
    id: string;
    role: string;
    name: string;
    submitStatus: CollaboratorSubmitStatus;

    /** 用于匹配当前登录用户（姓名 / 账号 / 邮箱等归一化键） */
    matchKeys?: string[];

    /** 角色下人员列表（含头像）；多人督办人时用于叠放头像 */
    people?: LedgerCollaboratorPerson[];
};

/** 协作者链式顺序：督办人 → 经办人 → 转办人 → 次级转办人 */
export const COLLABORATOR_CHAIN_IDS = ['supervisor', 'handler', 'transfer', 'sub-transfer'] as const;

export type CollaboratorChainId = typeof COLLABORATOR_CHAIN_IDS[number];

export function isCollaboratorUnassigned(person: LedgerCollaborator): boolean {
    const name = person.name.trim();
    return !name || name === '--' || name === '-';
}

/**
 * 链式提交规则：
 * - 当前角色已提交 → 不可重复提交；
 * - 前面的人已提交 → 后面的人不能再提交；
 * - 后面的人已提交 → 不影响前面的人继续提交。
 */
export function canSubmitByCollaboratorChain(
    collaborators: LedgerCollaborator[],
    currentIndex: number,
): boolean {
    if (currentIndex < 0) {
        return true;
    }
    const current = collaborators[currentIndex];
    if (current && !isCollaboratorUnassigned(current) && current.submitStatus === 'submitted') {
        return false;
    }
    for (let i = 0; i < currentIndex; i++) {
        const person = collaborators[i];
        if (!person || isCollaboratorUnassigned(person)) {
            continue;
        }
        if (person.submitStatus === 'submitted') {
            return false;
        }
    }
    return true;
}

export function resolveCollaboratorChainIndexById(roleId: string): number {
    return COLLABORATOR_CHAIN_IDS.indexOf(roleId as CollaboratorChainId);
}

/** 从节点状态推断当前应处理的角色下标 */
export function resolveCollaboratorIndexFromNodeStatus(nodeStatus?: string): number {
    const status = (nodeStatus || '').trim();
    if (!status) {
        return -1;
    }
    if (status.includes('次级转办')) {
        return resolveCollaboratorChainIndexById('sub-transfer');
    }
    if (status.includes('转办人')) {
        return resolveCollaboratorChainIndexById('transfer');
    }
    if (status.includes('经办人')) {
        return resolveCollaboratorChainIndexById('handler');
    }
    if (status.includes('督办人')) {
        return resolveCollaboratorChainIndexById('supervisor');
    }
    return -1;
}

export function resolveCurrentCollaboratorIndex(
    collaborators: LedgerCollaborator[],
    identityKeys: string[],
    nodeStatus?: string,
): number {
    const keys = new Set(identityKeys.map((key) => key.trim().toLowerCase()).filter(Boolean));
    if (keys.size > 0) {
        for (let i = 0; i < collaborators.length; i++) {
            const matchKeys = collaborators[i]?.matchKeys || [];
            if (matchKeys.some((key) => keys.has(key))) {
                return i;
            }
        }
    }
    return resolveCollaboratorIndexFromNodeStatus(nodeStatus);
}

export type LedgerMemberCandidate = LedgerCollaboratorPerson & {
    id: string;
    email: string;

    /** 列表旁展示的部门短名（通常为路径末级） */
    department: string;

    /** 完整部门路径数组 */
    deptPath?: string[];

    /** 接口返回的部门路径文案，用于面包屑展示 */
    deptPathText?: string;
};

export const MOCK_LEDGER_ORG_NAME = '深圳启创数智股份有限公司';

/** 设置转办人弹框演示成员 */
export const MOCK_LEDGER_MEMBERS: LedgerMemberCandidate[] = [
    {
        id: 'm-linzhixia',
        name: '林知夏',
        email: 'linzhixia@eaic.ai',
        department: '产品中心 · 设计体验组',
    },
    {
        id: 'm-zhaochen',
        name: '赵晨',
        email: 'zhaochen@eaic.ai',
        department: '产品中心 · 产品规划组',
    },
    {
        id: 'm-qiaoan',
        name: '乔安',
        email: 'qiaoan@eaic.ai',
        department: '研发中心 · 前端工程组',
    },
    {
        id: 'm-wangwu',
        name: '王五',
        email: 'wangwu@eaic.ai',
        department: '研发中心 · 平台架构组',
    },
    {
        id: 'm-qinlang',
        name: '秦朗',
        email: 'qinlang@eaic.ai',
        department: '交付中心 · 客户成功组',
    },
];

export function isAssignableCollaboratorId(id: string): id is AssignableCollaboratorRole {
    return id === 'transfer' || id === 'sub-transfer';
}

export type LedgerItemDetail = {
    implementation: string;
    difficulties: string;
    nextPlan: string;
    expectedDate: string;
    progress: LedgerProgress;
    lagReason: string;
};

export type LedgerAttachmentItem = {
    fileId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256?: string;
    sort: number;
};

/** Fill submission never includes assignment changes; transfers use their own engine route. */
export type LedgerSubmitPayload = {
    detail: LedgerItemDetail;
    attachments: string[];
    expectedDataVersion: number | string;
};

export type LedgerItem = {

    /** 督办任务编号 task_code，人员字段设置接口必填 */
    id: string;

    /** Teable 跟进记录 ID，保存 / 润色必填 */
    recordId: string;
    status: LedgerItemStatus;
    statusLabel: string;
    title: string;
    summary: string;

    /** 交办内容（预览只读，来自 batches.fields.assignment_content） */
    assignmentContent: string;
    tags: Array<{
        label: string;
        tone: 'warning' | 'info' | 'success' | 'neutral' | 'danger';
    }>;
    collaborators: LedgerCollaborator[];
    attachments?: LedgerAttachmentItem[];
    draftAttachments?: LedgerAttachmentItem[];
    detail: LedgerItemDetail;

    /** 事项跟进状态原文（如：已填报 / 归档） */
    followStatus?: string;

    /** 事项节点状态原文，用于转办后局部刷新 */
    nodeStatus?: string;

    /** 督办任务主表截止时间，用于明细完成时限 */
    deadline?: string;

    /** 跟进表督办截止通知时间，仅用于现有排序 */
    reportingDeadline?: string;
    isMyPending?: boolean;

    /** 当前用户在该记录中的角色，由后端按 Teable 账号计算 */
    currentUserRoles?: string[];
};

export type LedgerBatch = {
    alias?: string;
    canRename?: boolean;
    id: string;
    label: string;
    code: string;
    itemCount: number;
    submittedCount: number;
    filledCount: number;
    pendingCount: number;
    batchIndex: number;
    batchTotal: number;
    superviseDate: string;
    deadline: string;
    currentUserRoles?: string[];
    isArchived?: boolean;
    followStatusCounts?: Record<string, number>;
    items: LedgerItem[];
};

const defaultCollaborators = (
    supervisor: string,
    handler: string,
): LedgerCollaborator[] => [
    {
        id: 'supervisor',
        role: '督办人',
        name: supervisor,
        submitStatus: 'submitted',
    },
    {
        id: 'handler',
        role: '经办人',
        name: handler,
        submitStatus: 'pending',
    },
    {
        id: 'transfer',
        role: '转办人',
        name: '',
        submitStatus: 'pending',
    },
    {
        id: 'sub-transfer',
        role: '次级转办人',
        name: '',
        submitStatus: 'pending',
    },
];

const emptyDetail = (overrides?: Partial<LedgerItemDetail>): LedgerItemDetail => ({
    implementation: '',
    difficulties: '',
    nextPlan: '',
    expectedDate: '',
    progress: 'in_progress',
    lagReason: '',
    ...overrides,
});

/** 静态演示数据，对齐设计稿「督办事项台账」 */
export const MOCK_LEDGER_BATCHES: LedgerBatch[] = [
    {
        id: 'batch-1',
        label: '第1批',
        code: 'SUP-20260910-01',
        itemCount: 5,
        submittedCount: 3,
        filledCount: 3,
        pendingCount: 2,
        batchIndex: 1,
        batchTotal: 3,
        superviseDate: '2026-09-10',
        deadline: '2026-09-12 10:00',
        items: [
            {
                id: 'SJ2608311909',
                recordId: 'mock-rec-1909',
                status: 'filled',
                statusLabel: '已填报',
                title: '2026-08-31 龙岗区数据局关于推进政务云算力资源统筹调度方案的阶段性进展汇报',
                summary: '2026-08-31 龙岗区数据局关于推进政务云算力资源统筹调度方案的阶段性进展汇报，涉及跨部门协同与资源复用评估…',
                assignmentContent: '',
                tags: [
                    {label: '待督办人提交', tone: 'warning'},
                    {label: '督办人 (苏尚)', tone: 'warning'},
                ],
                collaborators: defaultCollaborators('苏尚', '李倩'),
                detail: emptyDetail({
                    implementation: '已完成资源摸底与调度策略初稿。',
                    difficulties: '跨部门数据口径尚未完全对齐。',
                    nextPlan: '本周内完成联席评审。',
                    expectedDate: '2026-09-20',
                    progress: 'done',
                }),
            },
            {
                id: 'SJ2608311922',
                recordId: 'mock-rec-1922',
                status: 'in_progress',
                statusLabel: '推进中',
                title: '请区数据公司探索建设100P规模的LG2 Matrix算力集群，并在LG2集群中...',
                summary: '100P 规模 LG2 Matrix 算力集群建设进度跟踪：机房配套、网络联调与首批节点上线验收安排，当前待经办人反馈风险清单。',
                assignmentContent: '',
                tags: [
                    {label: '待经办人处理 • 张明明', tone: 'info'},
                ],
                collaborators: defaultCollaborators('苏尚', '张明明'),
                detail: emptyDetail({
                    implementation: '已完成主干道管网摸排。',
                    difficulties: '部分路段需封路作业，审批中。',
                    nextPlan: '获批后 3 日内完成排查。',
                    expectedDate: '2026-09-18',
                    progress: 'delayed',
                }),
            },
            {
                id: 'SJ2608311930',
                recordId: 'mock-rec-1930',
                status: 'pending',
                statusLabel: '待填报',
                title: '智慧城市感知平台二期验收材料补齐',
                summary: '智慧城市感知平台二期验收材料补齐：数据质量报告、安全测评与运维交接清单。',
                assignmentContent: '',
                tags: [
                    {label: '待填报人处理 • 李倩', tone: 'warning'},
                ],
                collaborators: defaultCollaborators('苏尚', '李倩').map((c) => (
                    c.id === 'supervisor' ? {...c, submitStatus: 'pending' as const} : c
                )),
                detail: emptyDetail(),
            },
            {
                id: 'SJ2609010101',
                recordId: 'mock-rec-0101',
                status: 'filled',
                statusLabel: '已填报',
                title: '龙岗区公共数据授权运营试点周报',
                summary: '龙岗区公共数据授权运营试点周报：授权协议签署进度、场景落地与风险复核纪要。',
                assignmentContent: '',
                tags: [
                    {label: '待督办人确认', tone: 'warning'},
                    {label: '督办人 (苏尚)', tone: 'warning'},
                ],
                collaborators: defaultCollaborators('苏尚', '王磊'),
                detail: emptyDetail({
                    implementation: '授权协议已完成会签。',
                    difficulties: '场景落地仍需补充合规评估。',
                    nextPlan: '下周组织风险复核。',
                    expectedDate: '2026-09-22',
                    progress: 'in_progress',
                }),
            },
            {
                id: 'SJ2609010118',
                recordId: 'mock-rec-0118',
                status: 'in_progress',
                statusLabel: '推进中',
                title: '区级一体化政务服务大厅窗口效能监测指标修订',
                summary: '区级一体化政务服务大厅窗口效能监测指标修订：口径对齐、系统埋点与周报模板。',
                assignmentContent: '',
                tags: [
                    {label: '待经办人处理 • 王磊', tone: 'info'},
                ],
                collaborators: defaultCollaborators('苏尚', '王磊'),
                detail: emptyDetail({
                    implementation: '指标口径草案已输出。',
                    difficulties: '埋点方案待研发排期。',
                    nextPlan: '与研发确认排期后联调。',
                    expectedDate: '2026-09-25',
                    progress: 'in_progress',
                }),
            },
        ],
    },
    {
        id: 'batch-2',
        label: '第2批',
        code: 'SUP-20260911-02',
        itemCount: 3,
        submittedCount: 1,
        filledCount: 1,
        pendingCount: 2,
        batchIndex: 2,
        batchTotal: 3,
        superviseDate: '2026-09-11',
        deadline: '2026-09-13 18:00',
        items: [
            {
                id: 'SJ2609111001',
                recordId: 'mock-rec-1001',
                status: 'filled',
                statusLabel: '已填报',
                title: '数据共享目录更新与接口联调进度',
                summary: '第二批督办事项示例：数据共享目录更新与接口联调进度。',
                assignmentContent: '',
                tags: [
                    {label: '待督办人确认', tone: 'warning'},
                ],
                collaborators: defaultCollaborators('苏尚', '陈晨'),
                detail: emptyDetail({
                    implementation: '目录更新已发布。',
                    difficulties: '',
                    nextPlan: '持续跟踪联调结果。',
                    expectedDate: '2026-09-15',
                    progress: 'done',
                }),
            },
            {
                id: 'SJ2609111002',
                recordId: 'mock-rec-1002',
                status: 'pending',
                statusLabel: '待填报',
                title: '安全等保测评整改闭环',
                summary: '第二批督办事项示例：安全等保测评整改闭环。',
                assignmentContent: '',
                tags: [
                    {label: '待填报人处理', tone: 'warning'},
                ],
                collaborators: defaultCollaborators('苏尚', '陈晨').map((c) => (
                    c.id === 'supervisor' ? {...c, submitStatus: 'pending' as const} : c
                )),
                detail: emptyDetail(),
            },
            {
                id: 'SJ2609111003',
                recordId: 'mock-rec-1003',
                status: 'pending',
                statusLabel: '待填报',
                title: '运维值班排班与应急演练计划',
                summary: '第二批督办事项示例：运维值班排班与应急演练计划。',
                assignmentContent: '',
                tags: [
                    {label: '待填报人处理', tone: 'warning'},
                ],
                collaborators: defaultCollaborators('苏尚', '陈晨').map((c) => (
                    c.id === 'supervisor' ? {...c, submitStatus: 'pending' as const} : c
                )),
                detail: emptyDetail(),
            },
        ],
    },
    {
        id: 'batch-3',
        label: '第3批',
        code: 'SUP-20260912-03',
        itemCount: 2,
        submittedCount: 0,
        filledCount: 0,
        pendingCount: 2,
        batchIndex: 3,
        batchTotal: 3,
        superviseDate: '2026-09-12',
        deadline: '2026-09-14 12:00',
        items: [
            {
                id: 'SJ2609122001',
                recordId: 'mock-rec-2001',
                status: 'pending',
                statusLabel: '待填报',
                title: '季度考核指标报送',
                summary: '第三批督办事项示例：季度考核指标报送。',
                assignmentContent: '',
                tags: [
                    {label: '待填报人处理', tone: 'warning'},
                ],
                collaborators: defaultCollaborators('苏尚', '赵敏').map((c) => (
                    c.id === 'supervisor' ? {...c, submitStatus: 'pending' as const} : c
                )),
                detail: emptyDetail(),
            },
            {
                id: 'SJ2609122002',
                recordId: 'mock-rec-2002',
                status: 'pending',
                statusLabel: '待填报',
                title: '项目验收会议纪要归档',
                summary: '第三批督办事项示例：项目验收会议纪要归档。',
                assignmentContent: '',
                tags: [
                    {label: '待填报人处理', tone: 'warning'},
                ],
                collaborators: defaultCollaborators('苏尚', '赵敏').map((c) => (
                    c.id === 'supervisor' ? {...c, submitStatus: 'pending' as const} : c
                )),
                detail: emptyDetail(),
            },
        ],
    },
];
