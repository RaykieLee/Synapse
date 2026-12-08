// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import type {CSSProperties, ReactNode} from 'react';
import AutoSizer from 'react-virtualized-auto-sizer';
import {FixedSizeList} from 'react-window';
import type {ListChildComponentProps, ListOnItemsRenderedProps} from 'react-window';
import InfiniteLoader from 'react-window-infinite-loader';

import './infinite_virtual_list.scss';

export type InfiniteVirtualListRowArgs<T> = {
    index: number;
    style: CSSProperties;
    item: T;
};

export type InfiniteVirtualListProps<T> = {
    items: T[];
    itemSize: number;
    hasNextPage: boolean;
    isNextPageLoading: boolean;
    loadNextPage: () => void | Promise<void>;
    renderRow: (args: InfiniteVirtualListRowArgs<T>) => ReactNode;
    renderLoadingRow?: (args: {index: number; style: CSSProperties}) => ReactNode;
    className?: string;

    /** 变更时重置无限加载缓存（如搜索关键词变化） */
    resetKey?: string | number;

    /** InfiniteLoader：提前多少项触发加载，默认 5 */
    threshold?: number;

    /** InfiniteLoader：单次期望加载量，默认 20 */
    minimumBatchSize?: number;
    overscanCount?: number;
    getItemKey?: (item: T, index: number) => string | number;
    'aria-label'?: string;
};

type RowData<T> = {
    items: T[];
    renderRow: (args: InfiniteVirtualListRowArgs<T>) => ReactNode;
    renderLoadingRow?: (args: {index: number; style: CSSProperties}) => ReactNode;
};

function defaultLoadingRow({style}: {index: number; style: CSSProperties}) {
    return (
        <div
            style={style}
            className='InfiniteVirtualList__loadingRow'
        >
            …
        </div>
    );
}

function InfiniteVirtualListRow<T>({
    index,
    style,
    data,
}: ListChildComponentProps<RowData<T>>) {
    const item = data.items[index];
    if (!item) {
        return (
            <>
                {(data.renderLoadingRow || defaultLoadingRow)({index, style})}
            </>
        );
    }

    return <>{data.renderRow({index, style, item})}</>;
}

function InfiniteVirtualList<T>({
    items,
    itemSize,
    hasNextPage,
    isNextPageLoading,
    loadNextPage,
    renderRow,
    renderLoadingRow,
    className,
    resetKey,
    threshold = 5,
    minimumBatchSize = 20,
    overscanCount = 4,
    getItemKey,
    'aria-label': ariaLabel,
}: InfiniteVirtualListProps<T>) {
    const infiniteLoaderRef = useRef<InfiniteLoader | null>(null);
    const listRef = useRef<FixedSizeList | null>(null);
    const hasMountedRef = useRef(false);

    useEffect(() => {
        if (!hasMountedRef.current) {
            hasMountedRef.current = true;
            return;
        }
        infiniteLoaderRef.current?.resetloadMoreItemsCache();
        listRef.current?.scrollTo(0);
    }, [resetKey]);

    const itemCount = hasNextPage ? items.length + 1 : items.length;

    const isItemLoaded = useCallback((index: number) => {
        return !hasNextPage || index < items.length;
    }, [hasNextPage, items.length]);

    const loadMoreItems = useCallback(() => {
        if (isNextPageLoading) {
            return Promise.resolve();
        }
        return Promise.resolve(loadNextPage());
    }, [isNextPageLoading, loadNextPage]);

    const itemData = useMemo<RowData<T>>(() => ({
        items,
        renderRow,
        renderLoadingRow,
    }), [items, renderRow, renderLoadingRow]);

    const itemKey = useCallback((index: number, data: RowData<T>) => {
        const item = data.items[index];
        if (item && getItemKey) {
            return getItemKey(item, index);
        }
        if (item && typeof item === 'object' && item !== null && 'id' in item) {
            return String((item as {id: string | number}).id);
        }
        return index;
    }, [getItemKey]);

    if (itemCount === 0) {
        return null;
    }

    return (
        <div
            className={classNames('InfiniteVirtualList', className)}
            role='listbox'
            aria-label={ariaLabel}
        >
            <AutoSizer>
                {({height, width}) => (
                    <InfiniteLoader
                        ref={infiniteLoaderRef}
                        isItemLoaded={isItemLoaded}
                        itemCount={itemCount}
                        loadMoreItems={loadMoreItems}
                        threshold={threshold}
                        minimumBatchSize={minimumBatchSize}
                    >
                        {({onItemsRendered, ref}) => (
                            <FixedSizeList
                                className='InfiniteVirtualList__window'
                                height={height}
                                width={width}
                                itemCount={itemCount}
                                itemSize={itemSize}
                                itemData={itemData}
                                itemKey={itemKey}
                                overscanCount={overscanCount}
                                onItemsRendered={onItemsRendered as (props: ListOnItemsRenderedProps) => void}
                                ref={(list) => {
                                    ref(list);
                                    listRef.current = list;
                                }}
                            >
                                {InfiniteVirtualListRow}
                            </FixedSizeList>
                        )}
                    </InfiniteLoader>
                )}
            </AutoSizer>
        </div>
    );
}

export default InfiniteVirtualList;
