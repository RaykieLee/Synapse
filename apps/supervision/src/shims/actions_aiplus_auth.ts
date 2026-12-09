/**
 * 独立应用与 Synapse 同源，直接读取宿主写入的访问令牌。
 * AI+ 用户 ID 由 Synapse 后端根据当前登录人解析，前端不再伪造。
 */
const ACCESS_TOKEN_KEY = 'synapse:access-token';
const SESSION_PRINCIPAL = 'synapse-session';

export function getSynapseAccessToken(): string {
    try {
        return window.localStorage.getItem(ACCESS_TOKEN_KEY) ?? '';
    } catch {
        return '';
    }
}

function decodeJwtSubject(token: string): string {
    const payload = token.split('.')[1];
    if (!payload) {
        return '';
    }
    try {
        const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
        const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
        const parsed = JSON.parse(window.atob(padded)) as {sub?: unknown};
        return typeof parsed.sub === 'string' ? parsed.sub : '';
    } catch {
        return '';
    }
}

export const CURRENT_USER_ID = decodeJwtSubject(getSynapseAccessToken()) || SESSION_PRINCIPAL;

export function getMmUserIdFromCookie(): string {
    return CURRENT_USER_ID;
}

export function getAiplusAccessToken(): string {
    return getSynapseAccessToken();
}

export function getMmToken(): string {
    return CURRENT_USER_ID;
}

export function getBoundAiplusUserId(): string {
    return SESSION_PRINCIPAL;
}
