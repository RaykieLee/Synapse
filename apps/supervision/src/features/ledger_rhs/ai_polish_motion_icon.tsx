// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React, {useId} from 'react';

type Props = {
    className?: string;
    size?: number;
    title?: string;
};

/**
 * 润色双星动效：呼吸换位 × 高光扫过（参考设计 HTML）。
 * 多实例通过 useId 隔离 defs，避免 clipPath / gradient 冲突。
 */
function AiPolishMotionIcon({
    className,
    size = 20,
    title,
}: Props) {
    const rawId = useId();
    const uid = rawId.replace(/:/g, '');
    const mainShapeId = `ai-polish-main-${uid}`;
    const smallShapeId = `ai-polish-small-${uid}`;
    const clipAId = `ai-polish-clip-a-${uid}`;
    const clipBId = `ai-polish-clip-b-${uid}`;
    const shineGradId = `ai-polish-shine-${uid}`;

    return (
        <svg
            className={classNames('LongxiaoduLedgerRhs__aiPolishMotion', className)}
            width={size}
            height={size}
            viewBox='0 0 20 20'
            fill='none'
            xmlns='http://www.w3.org/2000/svg'
            role={title ? 'img' : 'presentation'}
            aria-hidden={title ? undefined : true}
            aria-label={title}
        >
            <defs>
                <path
                    id={mainShapeId}
                    d='M8.94989 5.80916C9.14319 5.2868 9.8816 5.28679 10.0749 5.80916L11.0915 8.55526C11.1523 8.71934 11.2819 8.84902 11.446 8.90975L14.1921 9.92537C14.714 10.1188 14.714 10.8579 14.1921 11.0514L11.446 12.067C11.2819 12.1277 11.1523 12.2574 11.0915 12.4215L10.0749 15.1676C9.8816 15.6899 9.1432 15.6899 8.94989 15.1676L7.93329 12.4215C7.87248 12.2573 7.74295 12.1277 7.5788 12.067L4.83271 11.0514C4.31056 10.858 4.31057 10.1187 4.83271 9.92537L7.5788 8.90975C7.74295 8.84901 7.87248 8.71937 7.93329 8.55526L8.94989 5.80916Z'
                />
                <path
                    id={smallShapeId}
                    d='M13.237 4.70174C13.366 4.35399 13.858 4.35396 13.987 4.70174L14.277 5.4869C14.3176 5.59624 14.404 5.68271 14.5134 5.72323L15.2985 6.01326C15.6463 6.14229 15.6463 6.63422 15.2985 6.76326L14.5134 7.0533C14.404 7.09381 14.3176 7.18031 14.277 7.28963L13.987 8.07479C13.858 8.42264 13.366 8.42262 13.237 8.07479L12.947 7.28963C12.9064 7.18033 12.8199 7.09383 12.7106 7.0533L11.9255 6.76326C11.5776 6.63427 11.5776 6.14225 11.9255 6.01326L12.7106 5.72323C12.8199 5.68269 12.9065 5.59622 12.947 5.4869L13.237 4.70174Z'
                />

                <clipPath id={clipAId}>
                    <use href={`#${mainShapeId}`}/>
                    <use href={`#${smallShapeId}`}/>
                </clipPath>

                <clipPath id={clipBId}>
                    <use
                        href={`#${mainShapeId}`}
                        transform='translate(4.09967 -4.100045) translate(9.51228 10.488345) scale(.3911) translate(-9.51228 -10.488345)'
                    />
                    <use
                        href={`#${smallShapeId}`}
                        transform='translate(-4.09967 4.100045) translate(13.61195 6.3883) scale(2.55689) translate(-13.61195 -6.3883)'
                    />
                </clipPath>

                <linearGradient
                    id={shineGradId}
                    x1='0'
                    y1='0'
                    x2='1'
                    y2='0'
                >
                    <stop
                        offset='0'
                        stopColor='#FFFFFF'
                        stopOpacity='0'
                    />
                    <stop
                        offset='.5'
                        stopColor='#FFFFFF'
                        stopOpacity='.96'
                    />
                    <stop
                        offset='1'
                        stopColor='#FFFFFF'
                        stopOpacity='0'
                    />
                </linearGradient>
            </defs>

            <g className='LongxiaoduLedgerRhs__aiPolishMotionMain'>
                <use
                    href={`#${mainShapeId}`}
                    fill='currentColor'
                />
            </g>

            <g className='LongxiaoduLedgerRhs__aiPolishMotionSmall'>
                <use
                    href={`#${smallShapeId}`}
                    fill='currentColor'
                />
            </g>

            <g
                clipPath={`url(#${clipBId})`}
                pointerEvents='none'
            >
                <g transform='rotate(-35 10 10)'>
                    <rect
                        className='LongxiaoduLedgerRhs__aiPolishMotionShineB'
                        x='7.8'
                        y='-5'
                        width='3.2'
                        height='30'
                        rx='1.6'
                        fill={`url(#${shineGradId})`}
                    />
                </g>
            </g>

            <g
                clipPath={`url(#${clipAId})`}
                pointerEvents='none'
            >
                <g transform='rotate(-35 10 10)'>
                    <rect
                        className='LongxiaoduLedgerRhs__aiPolishMotionShineA'
                        x='7.8'
                        y='-5'
                        width='3.2'
                        height='30'
                        rx='1.6'
                        fill={`url(#${shineGradId})`}
                    />
                </g>
            </g>
        </svg>
    );
}

export default React.memo(AiPolishMotionIcon);
