// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/** UI 规定：无自定义头像时仅使用这 5 色 */
export const DEFAULT_AVATAR_COLORS = ['#0066FF', '#22B91C', '#FF7305', '#FEBB2C', '#5F56F9'] as const;

export function getDefaultAvatarColor(seed: string): string {
    const source = seed.trim() || '?';
    let hash = 0;
    for (let i = 0; i < source.length; i++) {
        hash = ((hash << 5) - hash) + source.charCodeAt(i);
        hash |= 0;
    }
    const index = Math.abs(hash) % DEFAULT_AVATAR_COLORS.length;
    return DEFAULT_AVATAR_COLORS[index];
}

export function getDefaultAvatarInitial(name?: string | null, username?: string | null): string {
    const source = (name || username || '?').trim();
    return source.charAt(0) || '?';
}

function hasCjkCharacters(text: string): boolean {
    return /[\u4e00-\u9fff]/.test(text);
}

/**
 * 默认头像所用名字必须与用户可见展示名一致。
 * 中文姓名（first_name）优先于 nickname，避免资料卡标题是「马永锋」、头像却吃到脏/过期 nickname「谢…」。
 */
export function getAvatarDisplayName(user?: {
    nickname?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    username?: string | null;
} | null): string {
    if (!user) {
        return '';
    }

    const fullName = [user.first_name, user.last_name].
        filter((part): part is string => Boolean(part && String(part).trim())).
        map((part) => String(part).trim()).
        join(' ').
        trim();

    if (fullName && hasCjkCharacters(fullName)) {
        return fullName;
    }

    const nickname = user.nickname?.trim();
    if (nickname) {
        return nickname;
    }

    if (fullName) {
        return fullName;
    }

    return user.username?.trim() || '';
}

export function getUserIdFromProfileImageUrl(url?: string): string | undefined {
    if (!url) {
        return undefined;
    }

    const match = url.match(/\/users\/([^/]+)\/image(?:\?|$|\/)/);
    return match?.[1];
}

/**
 * Mattermost 未上传自定义头像时 last_picture_update 为 0，接口仍返回服务端生成的旧调色板图。
 */
export function isGeneratedProfileImage(url?: string, lastPictureUpdate?: number): boolean {
    if (!getUserIdFromProfileImageUrl(url)) {
        return false;
    }

    if (lastPictureUpdate) {
        return false;
    }

    const cacheBust = new URLSearchParams(url?.split('?')[1] || '').get('_');
    if (cacheBust && cacheBust !== '0') {
        return false;
    }

    return true;
}

export type DefaultTextAvatarProps = {
    text: string;
    colorSeed: string;
};

/**
 * 无自定义头像时，与聊天列表一致：用展示名首字 + 用户 id 着色，替代 MM 服务端生成图。
 */
export function getDefaultTextAvatarProps(options: {
    url?: string;
    lastPictureUpdate?: number;
    displayName?: string | null;
    username?: string | null;
    userId?: string | null;
}): DefaultTextAvatarProps | undefined {
    if (!isGeneratedProfileImage(options.url, options.lastPictureUpdate)) {
        return undefined;
    }

    const colorSeed = (options.userId || options.username || options.displayName || '').trim();
    if (!colorSeed) {
        return undefined;
    }

    return {
        text: getDefaultAvatarInitial(options.displayName, options.username),
        colorSeed,
    };
}
