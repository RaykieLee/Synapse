import React from 'react';
import {createPortal} from 'react-dom';
import {useDispatch, useSelector} from 'react-redux';

import ModalController from 'components/modal_controller/modal_controller';
import {closeModal} from 'shims/actions_views_modals';
import {RootHtmlPortalId} from 'shims/utils_constants';
import type {RootState} from 'store';

/** 与 Mattermost `components/root` 一致：ModalController 读取 views.modals，渲染到 `#root-portal`。 */
export default function ModalRoot() {
    const dispatch = useDispatch();
    const modals = useSelector((state: RootState) => state.views);
    const portal = document.getElementById(RootHtmlPortalId);

    if (!portal) {
        return null;
    }

    return createPortal(
        <ModalController
            modals={modals}
            actions={{closeModal: (modalId: string) => dispatch(closeModal(modalId))}}
        />,
        portal,
    );
}
