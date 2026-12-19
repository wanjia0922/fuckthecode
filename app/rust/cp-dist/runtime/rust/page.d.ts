import { compile, type Entries } from './compiler.js';
import type { CompileCall, CompileReply } from '../worker-runtime.js';
/** The Run ended (Stop, its time limit, a new worker) while the page worked for it. */
export declare class Cancelled extends Error {
    name: string;
}
type Compiler = {
    rustc: WebAssembly.Module;
    sysroot: Entries;
};
/** What the manager uses, replaceable in tests. */
export interface PageDeps {
    loadFiles(url: string, report: (message: string) => void): Promise<Compiler>;
    compile: typeof compile;
}
/** For tests: forget the loaded compiler. */
export declare function resetPageCompiler(): void;
export declare function compileOnPage(payload: unknown, call: CompileCall, deps?: PageDeps): Promise<CompileReply>;
export {};
