/** 独立应用的 Node polyfill 类型声明（与原 webpack `fallback` 配置对齐）。 */
declare module 'crypto' {
    export function createHash(algorithm: string): {
        update(data: string | Uint8Array): {digest(encoding: string): string};
        digest(encoding: string): string;
    };
    export function randomBytes(size: number): Uint8Array;
    const crypto: {createHash: typeof createHash; randomBytes: typeof randomBytes};
    export default crypto;
}
