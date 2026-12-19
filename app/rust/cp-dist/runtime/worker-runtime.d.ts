import type { CaseResult, LoadProgress, Result, RunOptions } from '../types.js';
/**
 * Everything a Worker-backed runtime needs that has nothing to do with the
 * language: boot, reboot, a single-file queue, streamed output, interactive
 * stdin, and stop-by-terminate.
 *
 * Both runtimes speak the same message protocol, so this lives in one place —
 * the bugs found in the Python path (errors never streaming, output arriving in
 * the wrong run, prompts holding the queue) were all in code like this, and
 * fixing them twice would be a mistake.
 */
export type WorkerMessage = {
    type: 'ready';
    version: string;
    interactiveStdin?: boolean; /** About how many bytes the first Run will download; 0 or absent: none. */
    download?: number;
} | {
    type: 'progress';
    id?: number;
    phase: LoadProgress['phase'];
    message: string;
} | {
    type: 'stdout';
    id: number;
    text: string;
} | {
    type: 'echo';
    id: number;
    text: string;
} | {
    type: 'stdin-request';
    id: number;
    request: number;
} | {
    type: 'stderr';
    id: number;
    text: string;
} | {
    type: 'result';
    id: number;
    value?: string;
    durationMs: number;
    memory?: Result['memory'];
    cases?: CaseResult[];
    passed?: number;
    total?: number;
} | {
    type: 'error';
    id: number;
    message: string;
    hint?: string;
    hintAbout?: 'stdin';
    durationMs: number;
    cases?: CaseResult[];
    discardWorker?: boolean;
} | {
    type: 'fatal';
    id?: number;
    message: string;
}
/** The running program needs a module the worker does not bundle (Java's library chunk). */
 | {
    type: 'module-request';
    id: number;
    name: string;
}
/** The worker asks the page to compile for it, and waits; the job stays open (answerCompile). */
 | {
    type: 'compile-request';
    id: number;
    request: number;
    payload: unknown;
}
/** Something the worker hands the page outside any job (receiveFromWorker). */
 | {
    type: 'handover';
    payload: unknown;
};
/**
 * A compile-request being answered: what answerCompile() checks between its steps. `cancelled`
 * once the job has ended (Stop, its time limit, another settlement) or its worker is gone;
 * `expired` once the job's time limit has passed, which a page busy compiling could not act on
 * at the time. Either way, stop: nothing more reaches the worker.
 */
export interface CompileCall {
    readonly cancelled: boolean;
    readonly expired: boolean;
    /** Reports progress to the job's widget, as the worker's own progress messages do. */
    progress(phase: LoadProgress['phase'], message: string): void;
}
/** answerCompile()'s answer: posted to the worker, with `transfer` moved rather than copied. */
export interface CompileReply {
    payload: unknown;
    transfer?: Transferable[];
}
export declare abstract class WorkerRuntime {
    #private;
    /** Worker source for this language. */
    protected abstract get source(): string;
    /**
     * End the worker after every run, so no run can see another's state. The next
     * job boots a new one. Booting must not download anything, or a Stop during
     * the download could not be told apart from a slow boot.
     */
    protected get recycleAfterRun(): boolean;
    /**
     * With recycleAfterRun: once a run's worker has ended and nothing is queued,
     * boot the next worker at once and send it `{ type: 'prepare' }`, so the next
     * run usually finds it ready (the Rust compiler's spec §7). The boot itself
     * still downloads nothing; preparing is the worker's own business and must
     * not download either (a worker whose files are not cached waits for its run).
     * A run that arrives meanwhile takes the new worker as usual.
     */
    protected get prepareAfterRecycle(): boolean;
    /**
     * Start a run's time limit when the worker first reports a phase past loading (compiling,
     * linking or running), not when the run is sent: downloading the compiler doesn't count
     * (decision D6 of the experimental browser compiler for Rust). A run that is still loading can
     * be stopped, but its time limit hasn't started.
     */
    protected get timeLimitAfterLoading(): boolean;
    /** How long a boot may take before it fails, for runtimes that recycle. */
    protected get startTimeoutMs(): number | undefined;
    /** Extra fields for the init message (e.g. where to fetch a runtime from). */
    protected initPayload(): Record<string, unknown>;
    /**
     * Extra fields for each run message, read when the run is sent. A worker started ahead of
     * its run (prepareAfterRecycle) took its init payload earlier, so a setting the page may
     * change in between belongs here too.
     */
    protected runPayload(): Record<string, unknown>;
    /**
     * The source of a module the worker asked for mid-run (`module-request`).
     * Only languages that split their worker override it; the default refuses,
     * and the worker reports that as an engine error.
     */
    protected loadModule(name: string): Promise<string>;
    /**
     * Compile on the page for a worker that cannot (`compile-request`): the experimental browser
     * compiler for Rust, after the engine's stack overflow in the worker (spec §7). The job stays
     * open while this runs; the answer goes back to the same worker only while that worker and
     * the job are still current, and a passed time limit ends the job instead. The default
     * refuses, and the worker reports that.
     */
    protected answerCompile(_payload: unknown, _call: CompileCall): Promise<CompileReply>;
    /**
     * A `handover` from the current worker, whether or not a job is active: the experimental
     * browser compiler for Rust hands back its compiled WebAssembly modules, so the next worker
     * need not compile them again. Ignored by default.
     */
    protected receiveFromWorker(_payload: unknown): void;
    get ready(): boolean;
    /** "<label> ready", with how much the first Run will download while that is still to come. */
    get readyMessage(): string;
    /** Widgets that show the ready line follow it with this: a Run in another widget can download
     *  the files, and then their hint is out of date (learner feedback §4, finding 9). */
    watchReadyMessage(listener: (message: string, previous: string) => void): () => void;
    get interactiveStdin(): boolean;
    protected get version(): string;
    load(onProgress?: (p: LoadProgress) => void): Promise<void>;
    run(code: string, options?: RunOptions): Promise<Result>;
    /**
     * Stop one run, or — with no argument — whatever is running.
     *
     * Pass the promise run() returned to cancel only that run. If it is still
     * queued, or waiting for the worker to boot, it is dropped and rejects with
     * RunStopped; nothing else is touched. Only if its code is already in the
     * worker is the worker killed and rebooted: user code that never yields
     * cannot be interrupted cooperatively without SharedArrayBuffer (which needs
     * site-wide COOP/COEP). A run that has already finished is a no-op.
     *
     * With no argument (the original behaviour), the worker is killed and the
     * active run fails, whoever owns it. Either way, queued runs survive and
     * execute on the fresh worker.
     */
    stop(run?: Promise<Result>): void;
    abstract get label(): string;
}
