// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * 判断后端/网络错误文案是否偏技术向，不应直接展示给用户。
 * 产品界面仅展示规范中文；英文 HTTP 短语、业务错误码、堆栈等一律视为技术文案。
 */
export function isTechnicalErrorMessage(message: string): boolean {
    const trimmed = message.trim();
    if (!trimmed) {
        return true;
    }

    if (/unexpected token|is not valid json|syntaxerror|failed to fetch|networkerror|<!doctype/i.test(trimmed)) {
        return true;
    }

    if (/^(request|network|fetch|failed|error|timeout)\b/i.test(trimmed)) {
        return true;
    }

    // 后端 Agent/网关包装：常把英文状态句拼进 message
    if (/^Agent\s*接口失败/i.test(trimmed)) {
        return true;
    }

    if (/\bAGENT_[A-Z0-9_]+\b/i.test(trimmed)) {
        return true;
    }

    if (/\bHTTP\s*[:=]?\s*\d{3}\b/i.test(trimmed)) {
        return true;
    }

    if (/\b(internal server error|bad gateway|service unavailable|gateway timeout|bad request|unauthorized|forbidden|not found|method not allowed|too many requests|connection reset|connection refused|econnreset|econnrefused)\b/i.test(trimmed)) {
        return true;
    }

    if (/\b(NullPointerException|StackOverflowError|SQLException|RuntimeException)\b/.test(trimmed)) {
        return true;
    }

    if (/\bat\s+[\w.$]+\(/.test(trimmed) || /\.java:\d+/.test(trimmed)) {
        return true;
    }

    const hasChinese = /[\u4e00-\u9fff]/.test(trimmed);
    const asciiLetters = trimmed.replace(/[^A-Za-z]/g, '');
    if (!hasChinese && asciiLetters.length >= 3) {
        return true;
    }

    // 中英混杂：夹带多词英文短语或较长英文词（如 Internal Server Error）
    if (hasChinese && /\b[A-Za-z]{4,}(?:\s+[A-Za-z]{3,})+\b/.test(trimmed)) {
        return true;
    }
    if (hasChinese && /\b[A-Za-z]{8,}\b/.test(trimmed)) {
        return true;
    }

    return false;
}

/** 优先使用可读中文 message，否则回退到业务兜底文案。 */
export function toAiplusUserMessage(fallback: string, message?: string | null): string {
    const trimmed = message?.trim();
    if (trimmed && !isTechnicalErrorMessage(trimmed)) {
        return trimmed;
    }
    return fallback;
}
