/**
 * Runtime endpoints, kept in their own module on purpose.
 *
 * If `configurePython()` lived in pyodide.ts, then exporting it from the
 * package root would statically pull the Python runtime into the main chunk and
 * every page would download it — including pages that only run JavaScript.
 * This module holds nothing but a few strings.
 */
import { REACT_VERSION } from './react-version.generated.js';
/** Pinned so the CDN response is cacheable forever. */
export declare const PYODIDE_VERSION = "314.0.5";
/** Point Python at your own origin — strongly recommended in production, so you
 *  control `Cache-Control` on the ~11MB of assets. Call before the first run. */
export declare function configurePython(options: {
    indexURL: string;
}): void;
/** Load the TypeScript/JSX transform (Sucrase) from a URL of your own instead of
 *  the copy this package ships, which needs no configuration. The URL must be an
 *  absolute URL of a self-contained ES module exporting `transform`. Call it
 *  before the first JavaScript or TypeScript widget starts its runtime; it is
 *  read once, when the worker starts. */
export declare function configureTypeScript(options: {
    sucraseURL: string;
}): void;
export declare function getPyodideIndexURL(): string;
export declare function getSucraseURL(): string | null;
/** The files worth `<link rel="preload">`-ing in the document head, so the
 *  network fetch starts before app JS runs. Python only — JavaScript has
 *  nothing to preload, which is rather the point of it. */
export declare function pyodideAssetUrls(): {
    url: string;
    as: 'script' | 'fetch';
}[];
/** External immutable compiler assets, loaded on the first C/C++ Run only. */
/** Pinned, so the CDN response is immutable. Every file is still checked by SHA-256. */
export declare const CPP_TOOLCHAIN_URL = "https://cdn.jsdelivr.net/npm/@code-playpad/cpp-toolchain@1.0.0/dist/";
declare let cppConfig: {
    indexURL?: string;
    timeoutMs: number;
};
export declare function configureCpp(options: {
    indexURL?: string;
    timeoutMs?: number;
}): void;
export declare function getCppConfig(): Readonly<typeof cppConfig>;
/** External compiler assets, loaded on the first C# Run only. Pinned, and every
 *  file is still checked by SHA-256. */
export declare const CSHARP_TOOLCHAIN_URL = "https://cdn.jsdelivr.net/npm/@code-playpad/csharp-toolchain@0.1.0/dist/";
declare let csharpConfig: {
    indexURL?: string;
    timeoutMs: number;
};
export declare function configureCSharp(options: {
    indexURL?: string;
    timeoutMs?: number;
}): void;
export declare function getCSharpConfig(): Readonly<typeof csharpConfig>;
/** External immutable compiler assets, loaded on the first Go Run only. No default URL:
 *  the Go toolchain package is unpublished, and the Go release gate is blocked. Released builds
 *  don't register the Go runtime, so there this setting has no effect. */
/** The folder holding the Go toolchain package's files (compile.wasm.gz, link.wasm, stdlib.bin, stdlib.json, wasm_exec.js). */
export declare const GO_TOOLCHAIN_URL = "https://cdn.jsdelivr.net/npm/@code-playpad/toolchain-for-go@0.2.0/dist/";
declare let goConfig: {
    indexURL?: string;
    timeoutMs: number;
};
export declare function configureGo(options: {
    indexURL?: string;
    timeoutMs?: number;
}): void;
export declare function getGoConfig(): Readonly<typeof goConfig>;
export { REACT_VERSION };
/** React previews need no configuration. `runtimeURL` loads React in the frame
 *  from a URL of your own (`dist/react-runtime-<version>.js`) instead of sending
 *  it from the page. `nonce` is for host pages whose Content-Security-Policy
 *  forbids inline scripts or styles; by default it is read from the page's first
 *  `<script nonce>`. Call before a widget runs. */
export declare function configureReact(options: {
    runtimeURL?: string;
    nonce?: string;
}): void;
export declare function getReactConfig(): {
    runtimeURL: string | null;
    nonce: string | null;
};
