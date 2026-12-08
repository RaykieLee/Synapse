import 'react-redux';
import type {Action, UnknownAction} from 'redux';
import type {ThunkDispatch} from 'redux-thunk';

// 与 Mattermost `packages/mattermost-redux/src/types/extend_react_redux.d.ts` 一致：
// Allows useDispatch to take Thunk actions
declare module 'react-redux' {
    function useDispatch<A extends Action = UnknownAction, State = any>(): ThunkDispatch<State, unknown, A>;
}
