/**
 * `mattermost-redux/selectors/entities/common` 的独立应用替身。
 * 面板 `item_detail` 通过 `useSelector(getCurrentUser)` 取当前用户 id 判断经办身份。
 */
import {MOCK_MM_USER_ID} from 'shims/actions_aiplus_auth';

export type MockCurrentUser = {
    id: string;
    username: string;
    nickname: string;
    firstName: string;
    lastName: string;
    roles: string;
};

const MOCK_CURRENT_USER: MockCurrentUser = {
    id: MOCK_MM_USER_ID,
    username: 'longxiaodu.demo',
    nickname: '演示用户',
    firstName: '演示',
    lastName: '用户',
    roles: 'system_user',
};

export function getCurrentUser(): MockCurrentUser {
    return MOCK_CURRENT_USER;
}
