// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {LedgerBatch} from './mock_data';

export type LedgerLoadState = 'loading' | 'ready' | 'error';
export type LedgerViewMode = 'batch' | 'flat';
export type LedgerItemScope = 'mine' | 'all';

export type LedgerViewSnapshot = {
    batches: LedgerBatch[];
    selectedBatchIds: string[];
    viewMode: LedgerViewMode;
    itemScope: LedgerItemScope;
    selectedRecordId: string;
    itemCursor: number;
    loadState: LedgerLoadState;
    loadError: string;
};

type LedgerViewCache = LedgerViewSnapshot & {
    userId: string;
    // 旧版本快照只有单批次 batchId；读取时升级为 selectedBatchIds。
    batchId?: string;
    selectedBatchIds?: string[];
    viewMode?: LedgerViewMode;
    itemScope?: LedgerItemScope;
    selectedRecordId?: string;
};

let cache: LedgerViewCache | null = null;

/**
 * 台账 RHS 在关闭时会卸载；用模块级快照在重开时立刻还原列表/选中项，
 * 避免每次都闪「正在加载…」。按 userId 隔离，防止切换账号串数据。
 */
export function getLedgerViewCache(userId: string | undefined | null): LedgerViewSnapshot | null {
    if (!userId || !cache || cache.userId !== userId) {
        return null;
    }
    const selectedBatchIds = cache.selectedBatchIds ||
        (cache.batchId ? [cache.batchId] : []);
    return {
        batches: cache.batches,
        selectedBatchIds,
        viewMode: 'flat',
        itemScope: cache.itemScope || 'mine',
        selectedRecordId: cache.selectedRecordId || '',
        itemCursor: cache.itemCursor,
        loadState: cache.loadState,
        loadError: cache.loadError,
    };
}

export function setLedgerViewCache(userId: string | undefined | null, snapshot: LedgerViewSnapshot): void {
    if (!userId) {
        return;
    }
    cache = {
        userId,
        ...snapshot,
    };
}

export function clearLedgerViewCache(): void {
    cache = null;
}

export function hasReadyLedgerViewCache(userId: string | undefined | null): boolean {
    return getLedgerViewCache(userId)?.loadState === 'ready';
}
