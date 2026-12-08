// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useCallback, useEffect, useRef, useState} from 'react';

import {fetchFollowDraft, saveFollowDraft} from 'client/supervision_teable_client';
import type {FollowDraftContent, TeableAttachment} from 'client/supervision_teable_client';

import {mapProgressFromApi, mapProgressToApi} from './map_api_to_ledger';
import type {LedgerItemDetail} from './mock_data';

export function draftToForm(draft: FollowDraftContent): LedgerItemDetail {
    const progress = mapProgressFromApi(draft.progress);
    return {
        implementation: draft.implementation_status,
        difficulties: draft.difficulties,
        nextPlan: draft.next_plan,
        expectedDate: draft.estimated_completion_time,
        progress,
        lagReason: progress === 'delayed' ? (draft.lag_reason || '') : '',
    };
}

export function formToDraft(form: LedgerItemDetail): FollowDraftContent {
    return {
        implementation_status: form.implementation,
        difficulties: form.difficulties,
        next_plan: form.nextPlan,
        estimated_completion_time: form.expectedDate,
        progress: mapProgressToApi(form.progress),
        lag_reason: form.progress === 'delayed' ? form.lagReason.trim() : '',
    };
}

// Storage may be unavailable (private browsing / quota). Server saving still works.
function backup(key: string, value?: string): void {
    try {
        if (value === undefined) {
            localStorage.removeItem(key);
        } else {
            localStorage.setItem(key, value);
        }
    } catch {
        // The UI continues to report the server save result.
    }
}

export function useFollowDraft(userId: string, recordId: string, initial: LedgerItemDetail, enabled = true, contextVersion?: string) {
    const enabledRef = useRef(enabled);
    enabledRef.current = enabled;
    const [form, setForm] = useState(initial);
    const [ready, setReady] = useState(false);
    const [serverAttachments, setServerAttachments] = useState<TeableAttachment[] | undefined>(undefined);
    const [, setPolicyRevision] = useState(0);
    const [status, setStatus] = useState('正在加载暂存内容…');
    const [error, setError] = useState('');
    const key = `supervision-draft:${userId}:${recordId}`;
    const state = useRef({
        form: initial, version: '0', saved: JSON.stringify(initial),
        ready: false, editable: false, blocked: false, submitting: false,
        mounted: false, pending: Promise.resolve(true),
        policyVerified: enabled,
        contextVersion,
        contextToken: undefined as string | undefined,
    });
    const initialRef = useRef(initial);

    const report = useCallback((message: string, failed = false) => {
        if (state.current.mounted) {
            setStatus(message);
            setError(failed ? message : '');
        }
    }, []);

    const persist = useCallback(async (): Promise<boolean> => {
        const current = state.current;
        if (!enabledRef.current || !current.policyVerified || !current.ready || !current.editable || current.blocked || current.submitting) {
            return false;
        }
        // Serialize manual, debounce, and unmount saves to keep version ordering.
        const pending = current.pending.then(async () => {
            if (!enabledRef.current || !current.policyVerified || current.submitting || current.blocked) {
                return false;
            }
            const snapshot = current.form;
            const encoded = JSON.stringify(snapshot);
            if (encoded === current.saved) {
                return true;
            }
            report('保存中…');
            try {
                const result = current.contextToken === undefined ?
                    await saveFollowDraft(recordId, current.version, formToDraft(snapshot)) :
                    await saveFollowDraft(recordId, current.version, formToDraft(snapshot), current.contextToken);
                if (result.ok !== true || typeof result.version !== 'string') {
                    throw new Error('Invalid draft response');
                }
                current.version = result.version;
                current.contextToken = result.context_token ?? current.contextToken;
                current.saved = encoded;
                if (JSON.stringify(current.form) === encoded) {
                    backup(key);
                    report('已暂存');
                } else {
                    backup(key, JSON.stringify({version: current.version, context_token: current.contextToken, form: current.form}));
                }
                return true;
            } catch (error) {
                const code = String((error as {code?: string}).code || '');
                if (code.includes('409') || code.includes('403')) {
                    current.blocked = true;
                }
                report(current.blocked ? '事项或草稿已变化，请重新打开后编辑；本地输入已保留' : '暂存失败，输入已保留，将自动重试', true);
                return false;
            }
        });
        current.pending = pending;
        return pending;
    }, [key, recordId, report]);

    // Attachments share the draft version/lock; serialize with form autosaves.
    const saveAttachments = useCallback(async (attachments: string[]): Promise<boolean> => {
        const current = state.current;
        if (!enabledRef.current || !current.policyVerified || !current.ready || !current.editable || current.blocked || current.submitting) {
            return false;
        }
        const pending = current.pending.then(async () => {
            if (!enabledRef.current || !current.policyVerified || current.submitting || current.blocked) {
                return false;
            }
            report('保存中…');
            try {
                const snapshot = current.form;
                const encoded = JSON.stringify(snapshot);
                const result = current.contextToken === undefined ?
                    await saveFollowDraft(recordId, current.version, formToDraft(snapshot), undefined, attachments) :
                    await saveFollowDraft(recordId, current.version, formToDraft(snapshot), current.contextToken, attachments);
                if (typeof result.version === 'string') {
                    current.version = result.version;
                    current.contextToken = result.context_token ?? current.contextToken;
                    current.saved = encoded;
                    if (JSON.stringify(current.form) === encoded) {
                        backup(key);
                    } else {
                        backup(key, JSON.stringify({version: current.version, context_token: current.contextToken, form: current.form}));
                    }
                }
                if (result.ok !== true || typeof result.version !== 'string') {
                    throw new Error('Invalid draft response');
                }
                if (result.attachments !== undefined) {
                    setServerAttachments(result.attachments);
                }
                report('');
                return true;
            } catch (error) {
                const code = String((error as {code?: string}).code || '');
                if (code.includes('409') || code.includes('403')) {
                    current.blocked = true;
                }
                report(current.blocked ? '事项或草稿已变化，请重新打开后编辑；附件列表未暂存' : '附件暂存失败，将自动重试', true);
                return false;
            }
        });
        current.pending = pending;
        return pending;
    }, [key, recordId, report]);

    useEffect(() => {
        const current = state.current;
        current.mounted = true;
        let cancelled = false;
        let loadFailed = false;
        if (!userId) {
            return undefined;
        }
        const allowLocalEditing = () => {
            if (cancelled) {
                return;
            }
            loadFailed = true;
            current.editable = true;
            // Without a server version, keep remote saving disabled to protect existing drafts.
            setReady(true);
            report('暂存加载失败，可继续填写并提交；输入仅保存在本机，请稍后重新打开以恢复远程暂存', true);
        };
        const loadTimeout = window.setTimeout(allowLocalEditing, 8000);
        fetchFollowDraft(recordId).then((result) => {
            window.clearTimeout(loadTimeout);
            if (cancelled || loadFailed) {
                return;
            }
            if (result.ok !== true || typeof result.version !== 'string' || typeof result.editable !== 'boolean') {
                throw new Error('Invalid draft response');
            }
            let restored = result.draft ? draftToForm(result.draft) : initial;
            const serverValue = JSON.stringify(restored);
            try {
                const cached = JSON.parse(localStorage.getItem(key) || 'null');
                const sameContext = cached?.context_token === undefined ?
                    !result.invalidated : cached.context_token === result.context_token;
                if (cached && result.editable && sameContext && cached.version === result.version) {
                    restored = cached.form;
                } else if (cached && (result.editable || !sameContext)) {
                    backup(`${key}:conflict`, JSON.stringify(cached));
                    backup(key);
                }
            } catch {
                // Ignore malformed local backups.
            }
            current.version = result.version;
            current.contextToken = result.context_token;
            current.contextVersion = contextVersion;
            setServerAttachments(result.attachments ?? []);
            current.saved = serverValue;
            current.form = restored;
            current.ready = true;
            current.blocked = false;
            current.editable = result.editable === true;
            setForm(restored);
            setReady(true);
            report(result.editable && (result.draft || serverValue !== JSON.stringify(restored)) ? '已恢复暂存内容' : '');
        }).catch(() => {
            window.clearTimeout(loadTimeout);
            allowLocalEditing();
        });
        const retry = window.setInterval(() => void persist(), 10000);
        return () => {
            cancelled = true;
            current.mounted = false;
            window.clearTimeout(loadTimeout);
            window.clearInterval(retry);
            void persist();
        };
        // Each item is keyed by user + record; initialize exactly once per mount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);

    useEffect(() => {
        if (!ready) {
            return;
        }
        const previousInitial = JSON.stringify(initialRef.current);
        const nextInitial = JSON.stringify(initial);
        if (previousInitial === nextInitial) {
            return;
        }
        initialRef.current = initial;
        if (JSON.stringify(state.current.form) !== previousInitial) {
            return;
        }
        state.current.form = initial;
        state.current.saved = nextInitial;
        setForm(initial);
    }, [initial, ready]);

    useEffect(() => {
        const current = state.current;
        if (!ready || !current.ready) {
            return undefined;
        }
        if (!enabled) {
            current.policyVerified = false;
            if (current.contextVersion === contextVersion) {
                return undefined;
            }
            let cancelled = false;
            fetchFollowDraft(recordId).then((result) => {
                if (cancelled) {
                    return;
                }
                if (result.ok !== true || typeof result.editable !== 'boolean' || typeof result.version !== 'string') {
                    throw new Error('Invalid draft response');
                }
                current.version = result.version;
                current.contextToken = result.context_token;
                current.contextVersion = contextVersion;
                setServerAttachments(result.attachments ?? []);
            }).catch(() => {
                // Read-only refresh must not block the page when attachment state cannot be revalidated.
            });
            return () => {
                cancelled = true;
            };
        }
        if (current.policyVerified && current.contextVersion === contextVersion) {
            return undefined;
        }
        let cancelled = false;
        current.policyVerified = false;
        // Permission restoration must revalidate the draft version without replacing unsaved input.
        fetchFollowDraft(recordId).then((result) => {
            if (cancelled) {
                return;
            }
            if (result.ok !== true || typeof result.editable !== 'boolean' || typeof result.version !== 'string') {
                throw new Error('Invalid draft response');
            }
            const dirty = JSON.stringify(current.form) !== current.saved;
            if (dirty && (current.version !== result.version || current.contextToken !== result.context_token)) {
                current.blocked = true;
                backup(`${key}:conflict`, JSON.stringify({
                    version: current.version,
                    context_token: current.contextToken,
                    form: current.form,
                }));
                report('事项或草稿已变化，本地输入已保留，请重新打开后核对', true);
                setPolicyRevision((value) => value + 1);
                return;
            }
            if (!dirty) {
                const restored = result.draft ? draftToForm(result.draft) : initial;
                current.form = restored;
                current.saved = JSON.stringify(restored);
                setForm(restored);
            }
            current.version = result.version;
            current.contextToken = result.context_token;
            setServerAttachments(result.attachments ?? []);
            current.blocked = false;
            current.editable = result.editable;
            current.policyVerified = true;
            current.contextVersion = contextVersion;
            setPolicyRevision((value) => value + 1);
            report(result.editable && result.draft ? '已恢复暂存内容' : '');
        }).catch(() => {
            if (!cancelled) {
                report('暂存版本加载失败，请重新打开事项后编辑；本地输入已保留', true);
                setPolicyRevision((value) => value + 1);
            }
        });
        return () => {
            cancelled = true;
        };
        // Form changes must not restart policy revalidation or replace unsaved input.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [contextVersion, enabled, key, ready]);

    useEffect(() => {
        if (!ready) {
            return undefined;
        }
        state.current.form = form;
        if (JSON.stringify(form) !== state.current.saved) {
            backup(key, JSON.stringify({version: state.current.version, context_token: state.current.contextToken, form}));
        }
        const timer = window.setTimeout(() => void persist(), 3000);
        return () => window.clearTimeout(timer);
    }, [form, key, persist, ready]);

    const submit = useCallback(async (operation: () => Promise<boolean | void>) => {
        // Wait for an in-flight autosave before submission, then prevent new saves.
        await state.current.pending;
        state.current.submitting = true;
        try {
            const success = await operation();
            if (success === true) {
                state.current.saved = JSON.stringify(state.current.form);
                state.current.editable = false;
                backup(key);
                report('已提交');
            }
        } finally {
            state.current.submitting = false;
        }
    }, [key, report]);

    const policyReady = state.current.policyVerified && state.current.contextVersion === contextVersion;
    return {
        form, setForm,
        canPersist: enabled && policyReady && ready && state.current.ready && state.current.editable && !state.current.blocked,
        ready: enabled && (policyReady || !state.current.ready) && ready && state.current.editable && !state.current.blocked,
        canSave: ready && state.current.ready && state.current.editable && !state.current.blocked,
        status,
        error,
        save: persist,
        saveAttachments,
        serverAttachments,
        submit,
    };
}
