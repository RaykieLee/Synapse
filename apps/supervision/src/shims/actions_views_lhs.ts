/**
 * `actions/views/lhs` 的独立应用替身。
 * 原实现是 thunk，切换左侧栏选中项；独立应用无侧栏，返回 no-op thunk 保持调用签名。
 */
export const SELECT_LHS_ITEM = 'SELECT_LHS_ITEM';

export const selectLhsItem = (_type: string, _id?: string) => {
    return (dispatch: (action: {type: string}) => void) => {
        dispatch({type: SELECT_LHS_ITEM});
    };
};
