/**
 * `mattermost-redux/selectors/entities/users` 的独立应用替身。
 * 原库从 Mattermost 的 entities.users 状态切片读取；独立应用用固定演示用户代替。
 */
import {MOCK_MM_USER_ID} from 'shims/actions_aiplus_auth';

export function getCurrentUserId(): string {
    return MOCK_MM_USER_ID;
}
