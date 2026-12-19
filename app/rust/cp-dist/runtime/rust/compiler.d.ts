import { Directory, File } from '@bjorn3/browser_wasi_shim';
type Inode = File | Directory;
export type Entries = Map<string, Inode>;
/** A directory tree as untar() gives it: nested Maps of files' bytes. */
export type Tree = Map<string, Tree | Uint8Array>;
export type Observe = ((sample: {
    ms: number;
    memoryBytes: number | null;
}) => void) | null;
/** Reads a ustar archive (the sysroot archive) into the nested Map form directory() takes. */
export declare function untar(bytes: Uint8Array): Tree;
/** The browser_wasi_shim version sharedReadonlyFile() was checked against (compile.mjs's). */
export declare const SHIM_VERSION = "0.4.2";
/** A read-only shim File that holds `bytes` itself rather than a copy, and whose `data` cannot be
 *  replaced (compile.mjs's sharedReadonlyFile, provenance row 50). */
export declare function sharedReadonlyFile(bytes: Uint8Array): File;
/** Turns nested Maps (directories) of Uint8Arrays (files) into shim inodes. With `readonly`, the
 *  files keep the caller's bytes; otherwise the shim copies them. */
export declare function directory(tree: Tree, { readonly }?: {
    readonly?: boolean | undefined;
}): Entries;
/** The bytes the files under shim entries hold. */
export declare function treeBytes(entries: Entries): number;
/** The longest prefix of `bytes` of at most `limit` bytes that does not end inside a UTF-8
 *  character, so that cutting output never adds a replacement character (Codex's §12 finding 1). */
export declare function utf8Prefix(bytes: Uint8Array, limit: number): Uint8Array;
/** Spec §1.3: the browser compiler builds `bin` programs and `rlib`s only (compile.mjs's). */
export declare function unsupportedCrateType(args: string[]): string | null;
export type Outcome = 'ok' | 'source-error' | 'compiler-failure';
export interface LinkManifest {
    version: number;
    run?: string;
    libraryProvider?: string;
    argv: string[];
    inputs: string[];
    libraryInputs: string[];
    cwd: string;
    output: string;
}
export interface Compiled {
    status: number | null;
    outcome: Outcome;
    stdout: string;
    stderr: string;
    /** More output was written than `outputLimit` kept. */
    truncated: boolean;
    trap: string | null;
    memoryBytes: number | null;
    ms: number;
    instantiateMs: number | null;
    sourceBytes: number;
    tmpBytes: number;
    manifest: LinkManifest | null;
    tmp: Entries;
}
/** Runs rustc.wasm once, from a compiled module, on a new instance (spec §7). `outcome` is one of
 *  spec §7's three cases: 'ok' (exit 0), 'source-error' (exit 1) or 'compiler-failure' (a trap, an
 *  exception, or any other status). Arguments without a supported crate type give status 1 and
 *  an error in rustc's format, without running rustc. */
export declare function compile({ rustc, sysroot, sources, args, env, runId, observe, outputLimit }: {
    rustc: WebAssembly.Module;
    sysroot: Entries;
    sources: Record<string, string | Uint8Array>;
    args: string[];
    env?: Record<string, string>;
    runId?: string | null;
    observe?: Observe;
    outputLimit?: number;
}): Promise<Compiled>;
type LldFS = {
    mkdirTree(path: string): void;
    writeFile(path: string, data: Uint8Array, options?: {
        canOwn?: boolean;
    }): void;
    chdir(path: string): void;
    analyzePath(path: string): {
        exists: boolean;
    };
    lookupPath(path: string): {
        node: {
            contents?: {
                length: number;
            };
        };
    };
    readFile(path: string): Uint8Array;
};
export type Lld = {
    FS: LldFS;
    callMain(args: string[]): number;
    memory?: WebAssembly.Memory;
    HEAPU8?: Uint8Array;
};
export type LldFactory = (options: Record<string, unknown>) => Promise<Lld>;
export interface Linked {
    status: number | null;
    outcome: 'ok' | 'link-error' | 'compiler-failure';
    stderr: string;
    stdout: string;
    wasm: Uint8Array | null;
    trap: string | null;
    memoryBytes: number | null;
    ms: number;
    instantiateMs: number | null;
    inputBytes: number;
    memfsOutputBytes: number;
}
/** Links from rustc's manifest (spec §6.1) with LLD 20.1.2, as compile.mjs's link() does: the
 *  manifest is checked in full, and every input found, before LLD starts; 'link-error' is only
 *  LLD's own non-zero exit; anything else that goes wrong is 'compiler-failure', returned, never
 *  thrown. LLD's output lines past `outputLimit` bytes are dropped. */
/** Why link() would refuse a manifest before starting LLD, or null. The retry on the page checks
 *  the same before sending one to the worker (runtime discussion §8.5). */
export declare function manifestProblem(manifest: LinkManifest | null, expect?: {
    runId?: string | null;
    libraryProvider?: string;
}): string | null;
/** One generated file of a compile on the page, as it crosses to the worker. */
export interface InputRecord {
    path: string;
    bytes: Uint8Array;
}
/** The manifest's /tmp inputs out of a compile's file system, each in its own buffer of exactly its
 *  size, so the buffers can be transferred without taking anything else along. */
export declare function packInputs(manifest: LinkManifest, tmp: Entries): InputRecord[] | string;
/** The worker's side of packInputs(): exactly the manifest's inputs, each once, as a /tmp tree for
 *  link(). Anything else is refused. */
export declare function unpackInputs(manifest: LinkManifest, records: unknown): Entries | string;
/** The engine's stack overflow, as compile() describes it: Chromium's and WebKit's RangeError,
 *  Firefox's InternalError. Only this failure is retried on the page (spec §7). */
export declare function isStackOverflow(trap: string | null): boolean;
export declare function link({ lldFactory, lldModule, lldLocate, manifest, tmp, sysroot, expect, observe, outputLimit }: {
    lldFactory: LldFactory;
    lldModule?: WebAssembly.Module | null;
    lldLocate?: (path: string) => string;
    manifest: LinkManifest | null;
    tmp: Entries;
    sysroot: Entries;
    expect?: {
        runId?: string | null;
        libraryProvider?: string;
    };
    observe?: Observe;
    outputLimit?: number;
}): Promise<Linked>;
/** Thrown from a program's output stream when its output passes the limit; ends the program. */
export declare class OutputLimitExceeded extends Error {
    name: string;
}
export interface Ran {
    exitCode: number | null;
    trap: string | null;
    /** The engine's error class for a trap: 'RuntimeError' for a WebAssembly trap (Rust's abort
     *  after a panic is `unreachable`), else, for example, 'RangeError' for a stack overflow. */
    trapKind: string | null;
    outputLimitExceeded: boolean;
    stdout: Uint8Array;
    stderr: Uint8Array;
    memoryBytes: number | null;
    ms: number;
    compileMs: number | null;
}
/** Runs a linked program with the shim (spec §7): argv ['main'], stdin given, no preopens, an
 *  empty environment. With `onOutput`, the program's output goes there as it is written and is
 *  not collected. With `outputLimit`, the program is stopped once its output passes it: what fits
 *  is delivered, and `outputLimitExceeded` is set. */
export declare function run({ wasm, stdin, args, observe, outputLimit, onOutput }: {
    wasm: Uint8Array | WebAssembly.Module;
    stdin?: Uint8Array;
    args?: string[];
    observe?: Observe;
    outputLimit?: number;
    onOutput?: ((stream: 'stdout' | 'stderr', bytes: Uint8Array) => void) | null;
}): Promise<Ran>;
export {};
