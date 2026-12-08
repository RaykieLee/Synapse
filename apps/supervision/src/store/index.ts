import {applyMiddleware, legacy_createStore as createStore} from 'redux';
import type {Middleware, UnknownAction} from 'redux';
import {thunk, type ThunkDispatch} from 'redux-thunk';
import {MODAL_CLOSE, MODAL_OPEN} from 'shims/actions_views_modals';
import {SELECT_LHS_ITEM} from 'shims/actions_views_lhs';
import {SUPPRESS_RHS, UNSUPPRESS_RHS} from 'shims/actions_views_rhs';

export type ModalEntry = {
    open: boolean;
    dialogProps?: Record<string, unknown>;
    dialogType: React.ComponentType;
};

export type ViewsState = {
    modalState: Record<string, ModalEntry>;
    lhsItemSelected?: boolean;
    rhsSuppressed?: boolean;
};

export type RootAction =
    | {type: typeof MODAL_OPEN; modalId: string; dialogProps?: Record<string, unknown>; dialogType: React.ComponentType}
    | {type: typeof MODAL_CLOSE; modalId: string}
    | {type: typeof SELECT_LHS_ITEM}
    | {type: typeof SUPPRESS_RHS}
    | {type: typeof UNSUPPRESS_RHS};

export type RootState = {
    views: ViewsState;
};

const initialViews: ViewsState = {modalState: {}};

function viewsReducer(state: ViewsState = initialViews, action: RootAction): ViewsState {
    switch (action.type) {
    case MODAL_OPEN:
        return {
            ...state,
            modalState: {
                ...state.modalState,
                [action.modalId]: {
                    open: true,
                    dialogProps: action.dialogProps,
                    dialogType: action.dialogType,
                },
            },
        };
    case MODAL_CLOSE: {
        const nextState = {...state.modalState};
        Reflect.deleteProperty(nextState, action.modalId);
        return {...state, modalState: nextState};
    }
    case SELECT_LHS_ITEM:
        return {...state, lhsItemSelected: true};
    case SUPPRESS_RHS:
        return {...state, rhsSuppressed: true};
    case UNSUPPRESS_RHS:
        return {...state, rhsSuppressed: false};
    default:
        return state;
    }
}

function rootReducer(state: RootState | undefined, action: RootAction): RootState {
    return {views: viewsReducer(state?.views, action)};
}

export type AppDispatch = ThunkDispatch<RootState, unknown, RootAction>;

const typedThunk = thunk as unknown as Middleware<{}, RootState, ThunkDispatch<RootState, unknown, UnknownAction>>;

export const store = createStore(rootReducer, applyMiddleware(typedThunk));
