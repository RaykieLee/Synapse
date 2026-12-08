/**
 * `actions/views/rhs` 的独立应用替身：仅保留看板用到的 suppress / unsuppress 两个 plain action。
 */
export const SUPPRESS_RHS = 'SUPPRESS_RHS';
export const UNSUPPRESS_RHS = 'UNSUPPRESS_RHS';

export const suppressRHS = {
    type: SUPPRESS_RHS,
};

export const unsuppressRHS = {
    type: UNSUPPRESS_RHS,
};
