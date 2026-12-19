export declare const RUST_TOOLCHAIN_URL = "https://cdn.jsdelivr.net/npm/@code-playpad/toolchain-for-rust@0.1.0/dist/";
type RustConfig = {
    indexURL?: string;
    linkerURL: string;
    timeoutMs: number;
};
/** `indexURL`: the folder holding rustc.wasm.gz and sysroot.tar.gz (by default,
 *  @code-playpad/toolchain-for-rust 0.1.0's). `linkerURL`: the folder
 *  holding lld.js and lld.wasm (by default, @code-playpad/cpp-toolchain 1.0.0's). `timeoutMs`:
 *  the wall-clock limit of a Run, 120 s by default. It starts once loading is done: downloading
 *  the compiler doesn't count (decision D6). */
export declare function configureRust(options: {
    indexURL?: string;
    linkerURL?: string;
    timeoutMs?: number;
}): void;
export declare function getRustConfig(): Readonly<RustConfig>;
export {};
