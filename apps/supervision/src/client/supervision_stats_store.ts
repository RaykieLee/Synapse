// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fetchMyBatches} from 'client/supervision_teable_client';
import type {TeableBatchesData} from 'client/supervision_teable_client';

export type SupervisionStats = {
    /** 当前节点在当前用户名下的待办数（my_pending_items） */
    myPendingItems: number;

    /** 跟进记录总数，仅作辅助展示 */
    totalFollowRecords: number;
};

type Listener = () => void;

let stats: SupervisionStats | null = null;
let loadError = false;
let inflight: Promise<SupervisionStats | null> | null = null;
const listeners = new Set<Listener>();

export function extractSupervisionStats(data: TeableBatchesData | null | undefined): SupervisionStats {
    const myPendingItems = typeof data?.my_pending_items === 'number' ? data.my_pending_items : 0;
    const totalFollowRecords = typeof data?.total_records === 'number' ? data.total_records : 0;

    return {
        myPendingItems: Math.max(0, myPendingItems),
        totalFollowRecords: Math.max(0, totalFollowRecords),
    };
}

function emit() {
    listeners.forEach((listener) => listener());
}

export function getSupervisionStats(): SupervisionStats | null {
    return stats;
}

export function getSupervisionStatsLoadError(): boolean {
    return loadError;
}

export function subscribeSupervisionStats(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function setSupervisionStats(next: SupervisionStats | null) {
    stats = next;
    loadError = false;
    emit();
}

export async function ensureSupervisionStatsLoaded(options?: {force?: boolean}): Promise<SupervisionStats | null> {
    if (!options?.force && stats) {
        return stats;
    }

    if (!options?.force && inflight) {
        return inflight;
    }

    inflight = (async () => {
        try {
            const data = await fetchMyBatches(options?.force ? {force: true} : undefined);
            const next = extractSupervisionStats(data);
            stats = next;
            loadError = false;
            emit();
            return next;
        } catch {
            loadError = true;
            emit();
            return stats;
        } finally {
            inflight = null;
        }
    })();

    return inflight;
}
