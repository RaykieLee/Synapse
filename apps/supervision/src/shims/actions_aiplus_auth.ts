/**
 * Mattermost `actions/aiplus_auth` 的独立应用替身。
 * 原模块依赖 Mattermost 登录态（MM token / Cookie 会话 / 团队交换），
 * 独立应用没有这些概念，这里返回固定的演示身份，供 client 层拼装请求体。
 */
export const MOCK_MM_USER_ID = 'mock-mm-user-001';
export const MOCK_AIPLUS_USER_ID = 'mock-aiplus-user-001';
export const MOCK_AIPLUS_ACCESS_TOKEN = 'mock-aiplus-access-token';

export function getMmUserIdFromCookie(): string {
    return MOCK_MM_USER_ID;
}

export function getAiplusAccessToken(): string {
    return MOCK_AIPLUS_ACCESS_TOKEN;
}

export function getMmToken(): string {
    return 'mock-mm-token';
}

export function getBoundAiplusUserId(): string {
    return MOCK_AIPLUS_USER_ID;
}
