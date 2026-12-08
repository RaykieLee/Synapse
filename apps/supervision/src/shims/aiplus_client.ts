/**
 * `client/aiplus_client` 的独立应用替身。
 *
 * 原实现把请求转发到 AI+ 网关并附加 Bearer Token、401 自动续期。
 * 独立应用没有后端，这里改为：按 path 路由到 `mock/` 中的内存数据，
 * 并返回与网关一致的 `{code, message, data}` 信封，保证 client 层零改动。
 */
import {getAiplusUrl} from 'shims/utils_aiplus';
import {routeMockRequest} from 'mock/server';

export const AIPLUS_AUTH_EXPIRED_MESSAGE = 'AI+ 登录已失效，请重新进入团队页面后重试';

function buildUrl(input: RequestInfo | URL): string {
    if (typeof input === 'string' || input instanceof URL) {
        return getAiplusUrl(String(input));
    }
    return String(input);
}

export async function aiplusFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const url = buildUrl(input);
    const method = (init.method || 'GET').toUpperCase();

    // 导出 Excel：网关返回二进制流 + Content-Disposition，这里生成一个最小可打开的 xlsx 占位文件。
    if (url.includes('/export-excel')) {
        const encoder = new TextEncoder();
        const blob = new Blob([encoder.encode('PK\u0003\u0004mock-excel-placeholder')], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        });
        return new Response(blob, {
            status: 200,
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': 'attachment; filename="督办事项导出.xlsx"',
            },
        });
    }

    let body: unknown;
    if (typeof init.body === 'string' && init.body) {
        try {
            body = JSON.parse(init.body);
        } catch {
            body = init.body;
        }
    }

    const payload = await routeMockRequest({url, method, body});

    return new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
        },
    });
}
