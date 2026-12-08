/**
 * `utils/aiplus` 中与 URL 拼装相关的最小子集（独立应用无网关、无 MM 域名）。
 */
const BASE_URL = '/plugins/aiplus-api';

export function getAiplusBaseUrl(): string {
    return BASE_URL;
}

export function getAiplusUrl(path: string): string {
    return `${BASE_URL}/${path.replace(/^\/+/, '')}`.replace(/([^:]\/)\/+/g, '$1');
}
