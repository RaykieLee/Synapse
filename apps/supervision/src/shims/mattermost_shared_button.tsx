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
 * 样式交给各组件自己的 className（业务代码始终传了 className）。
 */
export function Button({
    emphasis,
    size,
    variant,
    className,
    type = 'button',
    ...rest
}: ButtonProps) {
    const classes = [
        'a11y__button',
        emphasis ? `a11y__button--${emphasis}` : '',
        size ? `a11y__button--${size}` : '',
        variant ? `a11y__button--${variant}` : '',
        className ?? '',
    ].filter(Boolean).join(' ');

    return <button {...rest} type={type} className={classes}/>;
}
