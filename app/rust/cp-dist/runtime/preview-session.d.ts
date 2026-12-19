import type { PreviewBinding, Result } from '../types.js';
/** One run's frame, from creation until it is replaced. */
export declare class PreviewSession {
    #private;
    readonly preview: PreviewBinding;
    readonly payload: Record<string, unknown>;
    /** Next.js: the app moved to another URL. */
    readonly onRoute?: ((route: {
        url: string;
        canBack: boolean;
        canForward: boolean;
    }) => void) | undefined;
    constructor(preview: PreviewBinding, payload: Record<string, unknown>, resolve: (result: Result) => void, reject: (err: Error) => void, 
    /** Next.js: the app moved to another URL. */
    onRoute?: ((route: {
        url: string;
        canBack: boolean;
        canForward: boolean;
    }) => void) | undefined);
    get live(): boolean;
    /** Tell the app in the frame something. It treats this as untrusted, like anything else it reads. */
    send(message: Record<string, unknown>): void;
    open(html: string, before?: HTMLElement[]): void;
    /** A failure with no frame to speak for it. */
    fail(message: string, location?: {
        file?: string;
        line?: number;
        column?: number;
    }, hint?: string): void;
    showCompileBanner(hint: string | undefined): void;
    /** Removes the frame. Replacing the element, not resetting srcdoc, is what
     *  recovers from a stuck frame: a new document would wait on the stuck process. */
    dispose(stopped: boolean): void;
}
