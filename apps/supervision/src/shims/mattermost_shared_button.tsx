import React from 'react';

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
    emphasis?: 'primary' | 'secondary' | 'tertiary' | 'danger' | 'link';
    size?: 'xs' | 'sm' | 'md' | 'lg';
    /** 危险操作配色，与 emphasis 叠加使用。 */
    variant?: 'destructive';
};

/**
 * `@mattermost/shared/components/button` 的最小替身。
 * 原组件基于 compassDesign tokens，这里只用业务里实际用到的 emphasis/size/variant 组合，
 * 样式交给各组件自己的 className。
 *
 * 业务样式仍大量依赖 Mattermost 旧版的 `btn` / `btn-*` 兼容类，替身必须同时输出这些类，
 * 否则流转节点、底部操作区和导出按钮的布局与状态样式会整体丢失。
 */
export function Button({
    emphasis,
    size,
    variant,
    className,
    type = 'button',
    ...rest
}: ButtonProps) {
    const effectiveEmphasis = emphasis ?? 'primary';
    const classes = [
        'a11y__button',
        `a11y__button--${effectiveEmphasis}`,
        size ? `a11y__button--${size}` : '',
        variant ? `a11y__button--${variant}` : '',
        'btn',
        `btn-${effectiveEmphasis}`,
        variant === 'destructive' ? 'btn-danger' : '',
        className ?? '',
    ].filter(Boolean).join(' ');

    return <button {...rest} type={type} className={classes}/>;
}
