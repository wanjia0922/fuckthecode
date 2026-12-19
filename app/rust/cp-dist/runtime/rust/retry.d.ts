import { type InputRecord, type LinkManifest, type Outcome } from './compiler.js';
export declare const OUTPUT_LIMIT = 1000000;
/** The oracle's flags (tests/rust-oracle/config.mjs; decision D4), and a `bin` crate. */
export declare const FLAGS: string[];
export declare const OUTPUT = "/tmp/main.wasm";
export declare const RETRY_VERSION = 1;
/** The job's own copy of what it compiles, taken when the worker received the Run. */
export interface CompileRequest {
    version: number;
    /** The job's id as the compiler sees it: a canonical decimal string. */
    runId: string;
    toolchainURL: string;
    sources: Record<string, string>;
    entry: string;
}
export interface CompileAnswer {
    version: number;
    runId: string;
    outcome: Outcome;
    status: number | null;
    trap: string | null;
    stdout: string;
    stderr: string;
    truncated: boolean;
    memoryBytes: number | null;
    ms: number;
    manifest: LinkManifest | null;
    inputs: InputRecord[];
}
/** A job id the compiler sees: WorkerRuntime's ids are positive integers. */
export declare const canonicalRunId: (id: unknown) => id is string;
/** Why a request is malformed, or null. */
export declare function requestProblem(request: unknown): string | null;
/** Why an answer cannot be used for `runId`, or null: every field, and whether they agree with
 *  each other (Codex's §12 finding 2). An 'ok' answer's manifest is checked here as link() checks
 *  it, and its inputs against the manifest by unpackInputs(). */
export declare function answerProblem(answer: unknown, runId: string, libraryProvider: string): string | null;
