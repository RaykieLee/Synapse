import React from 'react';

type IconProps = {size?: number; className?: string};

function SvgIcon({size = 20, className, children}: IconProps & {children: React.ReactNode}) {
    return (
        <svg
            className={className}
            width={size}
            height={size}
            viewBox='0 0 24 24'
            fill='none'
            stroke='currentColor'
            strokeWidth={1.8}
            strokeLinecap='round'
            strokeLinejoin='round'
            aria-hidden='true'
        >
            {children}
        </svg>
    );
}

/** `@mattermost/compass-icons/components` 里业务实际用到的 5 个图标。 */
export function ArrowLeftIcon(props: IconProps) {
    return (
        <SvgIcon {...props}>
            <path d='M19 12H5'/>
            <path d='M12 19l-7-7 7-7'/>
        </SvgIcon>
    );
}

export function ChevronDownIcon(props: IconProps) {
    return (
        <SvgIcon {...props}>
            <path d='M6 9l6 6 6-6'/>
        </SvgIcon>
    );
}

export function ClockOutlineIcon(props: IconProps) {
    return (
        <SvgIcon {...props}>
            <circle cx='12' cy='12' r='9'/>
            <path d='M12 7v5l3 2'/>
        </SvgIcon>
    );
}

export function MagnifyIcon(props: IconProps) {
    return (
        <SvgIcon {...props}>
            <circle cx='11' cy='11' r='7'/>
            <path d='M16.5 16.5L21 21'/>
        </SvgIcon>
    );
}

export function CheckIcon(props: IconProps) {
    return (
        <SvgIcon {...props}>
            <path d='M20 6L9 17l-5-5'/>
        </SvgIcon>
    );
}
