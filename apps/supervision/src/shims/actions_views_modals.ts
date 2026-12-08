/**
 * `actions/views/modals` 的独立应用替身。
 * 与 Mattermost 一致：返回 plain action，由根 store 的 modals reducer 处理，
 * 并由 `components/modal_controller` 渲染到 `#root-portal`。
 */
export const MODAL_OPEN = 'MODAL_OPEN';
export const MODAL_CLOSE = 'MODAL_CLOSE';

export type ModalData<P> = {
    modalId: string;
    dialogType: React.ComponentType<any>;
    dialogProps?: P;
};

export function openModal<P>(modalData: ModalData<P>) {
    return {
        type: MODAL_OPEN,
        modalId: modalData.modalId,
        dialogProps: modalData.dialogProps,
        dialogType: modalData.dialogType,
    };
}

export function closeModal(modalId: string) {
    return {
        type: MODAL_CLOSE,
        modalId,
    };
}
