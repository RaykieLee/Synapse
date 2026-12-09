/**
 * 统一走 Synapse 同源代理，由后端解析当前登录人的 AI+ 身份。
 */
const BASE_URL = '/api/v1/integrations/supervision';

export function getAiplusBaseUrl(): string {
    return BASE_URL;
}

export function getAiplusUrl(path: string): string {
    return `${BASE_URL}/${path.replace(/^\/+/, '')}`.replace(/([^:]\/)\/+/g, '$1');
}
