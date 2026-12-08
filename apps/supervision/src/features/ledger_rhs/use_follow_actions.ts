// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useCallback, useEffect, useRef, useState} from 'react';

import {fetchFollowActions, toTeableFetchError} from 'client/supervision_teable_client';
import type {FollowAction, FollowActions} from 'client/supervision_teable_client';

export function useFollowActions(recordId: string, taskCode: string, revision: unknown) {
    const generation = useRef(0);
    const [attempt, setAttempt] = useState(0);
    const [state, setState] = useState<{
        recordId: string;
        revision: unknown;
        data?: FollowActions;
        error?: string;
    }>({recordId, revision});
    const retry = useCallback(() => {
        generation.current++;
        setState({recordId, revision});
        setAttempt((value) => value + 1);
    }, [recordId, revision]);

    useEffect(() => {
        const request = ++generation.current;
        let cancelled = false;
        setState({recordId, revision});
        fetchFollowActions(recordId, taskCode).then((data) => {
            if (!cancelled && generation.current === request) {
                setState({recordId, revision, data});
            }
        }).catch((error) => {
            if (!cancelled && generation.current === request) {
                setState({recordId, revision, error: toTeableFetchError(error, '操作权限加载失败，请重试')});
            }
        });
        return () => {
            cancelled = true;
        };
    }, [attempt, recordId, revision, taskCode]);

    const data = state.recordId === recordId && state.revision === revision ? state.data : undefined;
    const allows = useCallback((action: FollowAction) => Boolean(data?.allowed_actions.includes(action)), [data]);
    return {data, allows, retry, error: state.error, loading: !data && !state.error};
}
