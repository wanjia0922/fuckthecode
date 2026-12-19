import type { Extension } from '@codemirror/state';
/** Tabular result — used by SQL-style runtimes. Present from day one so
 *  adding one later is not a breaking change. */
export interface Table {
    columns: string[];
    rows: unknown[][];
}
export interface Result {
    stdout: string;
    stderr?: string;
    /** repr of the last expression, if the snippet ended in one */
    value?: string;
    table?: Table;
    /** Runtime guidance about a failure, in plain language — not program output. */
    hint?: string;
    durationMs: number;
    /** Experimental compilers: sampled Wasm linear memory after each phase.
     * Excludes JS heap, compiled code, caches, and other instances; not process peak. */
    memory?: {
        compilerBytes: number;
        programBytes: number;
    };
    /** React: the error that failed the run, with where it is when known. */
    problem?: PreviewProblem;
    /** Practice mode: one result per case, in order. */
    cases?: CaseResult[];
    /** Practice mode: cases that passed, and cases run. */
    passed?: number;
    total?: number;
    /**
     * Whether the run failed. Python and JavaScript: any stderr output counts.
     * Java: the run's own status decides (an exception, a compile error, a
     * non-zero System.exit), so javac's warnings and System.err output on a
     * run that finished normally do not, as in a terminal.
     */
    failed?: boolean;
}
/** A value in practice mode, in its JSON encoding (see the README's "Practice mode"). */
export type PracticeValue = null | boolean | number | string | PracticeValue[] | {
    [key: string]: PracticeValue;
};
export interface PracticeCase {
    /** Shown in results; defaults to "1", "2", ... */
    id?: string;
    args: PracticeValue[];
    /** Omitted: the case runs and reports what it returned. */
    expected?: PracticeValue;
}
/**
 * Practice mode (Java): call one method of the program with test cases,
 * instead of running main, and report each case.
 */
export interface PracticeSpec {
    /** The class declaring the method; by default, the one class with a method of that name. */
    className?: string;
    method: string;
    /** Parameter types as Java writes them (`["int[]", "int"]`), to pick an overload. */
    params?: string[];
    cases: PracticeCase[];
    /** Compare the return value (default), or an argument after the call (for a void method that fills one in). */
    compare?: {
        kind: 'return';
        tolerance?: number;
    } | {
        kind: 'argument';
        index: number;
        tolerance?: number;
    };
    /** Linked-list or tree node classes whose shape is not obvious from their fields. */
    nodes?: Record<string, {
        kind: 'list' | 'tree';
        value?: string;
        next?: string;
        left?: string;
        right?: string;
    }>;
}
export type CaseStatus = 'passed' | 'failed' | 'completed' | 'runtime-error' | 'resource-limit' | 'engine-limitation' | 'invalid-case' | 'not-run';
export interface CaseResult {
    id: string;
    status: CaseStatus;
    args: PracticeValue[];
    expected?: PracticeValue;
    actual?: PracticeValue;
    /** What the case printed. */
    stdout: string;
    stderr: string;
    /** The stack trace or limit message, as for a whole program; or why the case is invalid. */
    error?: string;
    hint?: string;
    /** For not-run: `compile-error`, `invalid-practice` or `engine-failure`. */
    reason?: string;
    instructions: number;
    durationMs: number;
}
export interface LoadProgress {
    phase: 'booting' | 'packages' | 'ready' | 'downloading' | 'compiling' | 'linking' | 'running';
    message: string;
}
/** name -> contents. Names are relative paths: "utils.py", "pkg/__init__.py",
 *  "data.csv". Written into the runtime's filesystem before the run. */
export type Files = Record<string, string>;
export interface PreviewProblem {
    message: string;
    file?: string;
    line?: number;
    column?: number;
}
/** Where a runtime that renders a page (React) shows it, and how it reports back. */
export interface PreviewBinding {
    host: HTMLElement;
    onStart?: () => void;
    onConsole: (level: 'log' | 'info' | 'warn' | 'error', text: string) => void;
    onRender: (rootText: string) => void;
    /** An error after the run finished: in an event handler or a later render. */
    onError: (problem: PreviewProblem) => void;
}
export interface RunOptions {
    /** Progress for this run, including compiler downloads and compilation. */
    onProgress?: (progress: LoadProgress) => void;
    /** Optional wall-clock limit after dispatch, including asset loading. */
    timeoutMs?: number;
    /** Used by the C/C++ facades to select a shared compiler's language mode. */
    compilerLanguage?: 'c' | 'cpp';
    stdin?: string;
    /** Extra files to place next to the entry point before running. */
    files?: Files;
    /** Path the entry code is written to, so tracebacks name a real file. */
    entry?: string;
    /** Fires when the job leaves the queue and actually reaches the runtime. */
    onStart?: () => void;
    /** Input echoed back as it is consumed, the way a terminal echoes typing.
     *  Display only — it is not part of the program's stdout. */
    onEcho?: (text: string) => void;
    /** Called when the program blocks on input() and the pre-filled lines have
     *  run out. Resolve with a line, or null for EOF. */
    onStdinRequest?: () => Promise<string | null>;
    /** Streamed as the program writes; the full text is also in Result.stdout. */
    onStdout?: (chunk: string) => void;
    onStderr?: (chunk: string) => void;
    /** Practice mode, for runtimes that support it (`supportsPractice`). */
    practice?: PracticeSpec;
    /** For runtimes that render a page (React). */
    preview?: PreviewBinding;
}
export interface Runtime {
    /** stable id used by the registry, e.g. "python" */
    id: string;
    /** human label, e.g. "Python 3.14" */
    label: string;
    /** A line the widget shows in its toolbar whenever this runtime is chosen, e.g. a compiler's
     *  statement that it is not affiliated with the language's project. */
    readonly notice?: string;
    /** CodeMirror language support, loaded on demand */
    editorLanguage(): Promise<Extension>;
    load(onProgress?: (p: LoadProgress) => void): Promise<void>;
    run(code: string, options?: RunOptions): Promise<Result>;
    /** Hard stop. Optional per the interface.
     *  Given the promise run() returned, stops only that run: a queued run is
     *  dropped (it rejects with RunStopped) and nothing else is touched; a run
     *  already executing kills the worker, which reboots. With no argument, kills
     *  the worker and fails whichever run is active. */
    stop?(run?: Promise<Result>): void;
    /** Runtimes that render a page: whether this preview's app is still running. */
    hasLivePreview?(host: HTMLElement): boolean;
    /** Runtimes that render a page: remove this preview's app. */
    dispose?(host: HTMLElement): void;
    /** true once load() has resolved and the runtime is usable */
    readonly ready: boolean;
    /** The line a widget shows while this runtime is ready, when it says more than "<label>
     *  ready": how much the first Run will download, say. */
    readonly readyMessage?: string;
    /** Calls `listener` when readyMessage changes (another widget's Run downloaded the files, say),
     *  with the new line and the one it replaces. Returns a function that stops the calls. */
    watchReadyMessage?(listener: (message: string, previous: string) => void): () => void;
    /** Whether run() honors RunOptions.practice (Java). */
    readonly supportsPractice?: boolean;
    /** Whether a run's own status, not stderr output, says whether it failed (Java). */
    readonly statusDecidesFailure?: boolean;
    /** Whether this runtime can block on input() and wait for the page to answer.
     *  False falls back to consuming pre-filled lines and raising EOFError. */
    readonly interactiveStdin: boolean;
}
/** Thrown when a run is cancelled by stop(). */
export declare class RunStopped extends Error {
    constructor(message?: string);
}
/** Thrown when the environment refuses to give us a Worker (CSP, etc.). */
export declare class WorkerUnavailable extends Error {
    constructor(message?: string);
}
