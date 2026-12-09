import {getAiplusUrl} from 'shims/utils_aiplus';
import {getSynapseAccessToken} from 'shims/actions_aiplus_auth';

export const AIPLUS_AUTH_EXPIRED_MESSAGE = 'AI+ 登录已失效，请重新进入团队页面后重试';

function buildUrl(input: RequestInfo | URL): string {
    if (typeof input === 'string' || input instanceof URL) {
        return getAiplusUrl(String(input));
    }
    return String(input);
}

function notifyAuthExpired() {
    try {
        window.parent?.postMessage({type: 'synapse:auth-expired'}, window.location.origin);
    } catch {
        // Ignore cross-window messaging failures; the caller still gets the 401 response.
    }
}

export async function aiplusFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const url = buildUrl(input);
    const headers = new Headers(init.headers);
    const token = getSynapseAccessToken();
    if (token) {
        headers.set('Authorization', `Bearer ${token}`);
    }

    const response = await fetch(url, {
        ...init,
        headers,
        credentials: 'same-origin',
    });
    if (response.status === 401) {
        notifyAuthExpired();
    }
    return response;
}
