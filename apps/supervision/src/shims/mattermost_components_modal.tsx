import React from 'react';

type GenericModalProps = {
    id?: string;
    show?: boolean;
    onHide?: () => void;
    preventClose?: boolean;
    modalHeaderText?: React.ReactNode;
    modalHeaderTextId?: string;
    ariaLabelledby?: string;
    className?: string;
    /** 原组件的 compass 设计标记；替身始终使用 compass 布局，接受此 prop 只为契约兼容。 */
    compassDesign?: boolean;
    children?: React.ReactNode;
};

/**
 * `@mattermost/components` 的 `GenericModal` 最小替身。
 * 保留业务用到的 props 契约与 `compassDesign` 下的遮罩 + 居中卡片布局。
 */
export function GenericModal({
    id,
    show = true,
    onHide,
    preventClose = false,
    modalHeaderText,
    modalHeaderTextId,
    ariaLabelledby,
    className,
    compassDesign: _compassDesign,
    children,
}: GenericModalProps) {
    if (!show) {
        return null;
    }

    const headerId = modalHeaderTextId ?? (id ? `${id}-title` : undefined);
    const labelledBy = ariaLabelledby ?? headerId;

    return (
        <div
            className='GenericModal__backdrop'
            role='presentation'
            onClick={() => {
                if (!preventClose) {
                    onHide?.();
                }
            }}
        >
            <div
                id={id}
                className={['GenericModal', className ?? ''].filter(Boolean).join(' ')}
                role='dialog'
                aria-modal='true'
                aria-labelledby={labelledBy}
                onClick={(event) => event.stopPropagation()}
            >
                {modalHeaderText ? (
                    <h2 id={headerId} className='GenericModal__header'>
                        {modalHeaderText}
                    </h2>
                ) : null}
                <div className='GenericModal__body'>{children}</div>
            </div>
        </div>
    );
}
