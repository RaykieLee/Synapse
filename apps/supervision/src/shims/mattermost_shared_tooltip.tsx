import React from 'react';

type WithTooltipProps = {
    title: React.ReactNode;
    children: React.ReactElement;
};

/**
 * `@mattermost/shared/components/tooltip` 的最小替身。
 * 原组件是 floating-ui 悬浮气泡；这里退化为原生 `title`，无额外依赖、不改变布局。
 */
export function WithTooltip({title, children}: WithTooltipProps) {
    return React.cloneElement(children, {title});
}
