import type { Files, PracticeSpec, Result, Runtime } from './types.js';
export interface RunEventDetail {
    code: string;
    language: string;
    /** Path of the file being run, e.g. "main.py". */
    entry: string;
    files: Files;
    /** Practice mode, when the widget has a `practice` spec. */
    practice?: PracticeSpec;
}
export interface OutputEventDetail extends Result {
    language: string;
}
export interface ErrorEventDetail {
    message: string;
    /** Plain-language guidance, when the runtime could work out the cause. */
    hint?: string;
    language: string;
    /** React: where the error is, when known. */
    file?: string;
    line?: number;
    column?: number;
}
/** React: one line of the preview's console. */
export interface ConsoleEventDetail {
    level: 'log' | 'info' | 'warn' | 'error';
    text: string;
    language: string;
}
/** React: the text of the preview's #root, after it changes. Learner code can
 *  forge this, so it is a lesson check, not proof of completion. */
export interface RenderEventDetail {
    rootText: string;
    language: string;
}
/** A file the reader or the page added, renamed or removed. */
export interface FilesChangeEventDetail {
    action: 'add' | 'rename' | 'remove';
    name: string;
    /** Rename only: what the file was called. */
    previousName?: string;
    files: Files;
}
/**
 * `class X extends HTMLElement` is evaluated when the module loads, so importing
 * this package during server rendering (Next.js, Astro, SvelteKit) would throw
 * before defineCodePlayPad() ever got the chance to decline. The stand-in is
 * never instantiated — there is nothing to construct without a DOM.
 */
declare const ElementBase: typeof HTMLElement;
export declare class CodePlayPadElement extends ElementBase {
    #private;
    static get observedAttributes(): string[];
    constructor();
    /** Contents of the file currently on screen. */
    get code(): string;
    set code(value: string);
    /**
     * Practice mode (Java): Run calls `practice.method` with each of
     * `practice.cases` instead of running main, and `Result.cases` reports
     * them. Set it as a property, or as the `practice` attribute (JSON).
     */
    get practice(): PracticeSpec | null;
    set practice(value: PracticeSpec | null);
    /** Every file in this widget, entry point included. */
    get files(): Files;
    set files(value: Files);
    /** Path of the file that gets executed. */
    get entry(): string;
    set entry(value: string);
    /** Bring a file on screen. */
    openFile(name: string): void;
    /** Adds a file and opens it. Throws if a rule refuses the name. */
    addFile(name: string, contents?: string): void;
    /** Renames a file, keeping its contents. Throws if a rule refuses it. */
    renameFile(from: string, to: string): void;
    /** Removes a file. If it's open, a neighbouring file opens. Throws if a rule refuses it. */
    removeFile(name: string): void;
    get stdin(): string;
    set stdin(value: string);
    /** Which runtime executes the code: "python", "javascript" or "typescript".
     *  Deliberately not `lang`, which is a standard global HTML attribute for the
     *  *human* language of an element's text — putting "python" there would feed
     *  a bogus BCP-47 tag to screen readers and `:lang()` selectors. */
    get language(): string;
    set language(value: string);
    getCode(): string;
    getFiles(): Files;
    /** Restore the files the page shipped with. */
    reset(): void;
    /** Runs the entry file, with every other file placed alongside it first. */
    run(): Promise<Result | undefined>;
    /** Stops this widget's own run — queued or executing — and nobody else's.
     *  The runtime is shared, so a bare runtime.stop() would kill whichever
     *  widget happens to be running. */
    stop(): void;
    /**
     * Moves the project to a separate window that the reader can resize, and runs
     * it there. The widget in that window is this page's code, so the page keeps
     * getting its events. Edits come back when the window closes, or with
     * closeWindow(). Call it from a click: browsers block other popups. Returns
     * false when the browser blocked it.
     */
    openWindow(): boolean;
    /** Closes the separate window, and brings its edits back to this widget. */
    closeWindow(): void;
    /** Boot the runtime without running anything. Safe to call repeatedly. */
    prewarm(): Promise<Runtime>;
    connectedCallback(): void;
    disconnectedCallback(): void;
    attributeChangedCallback(name: string, _old: string | null, value: string | null): void;
}
/** Register the element. Idempotent, and a no-op during SSR. */
export declare function defineCodePlayPad(tag?: string): void;
export {};
