export { downloadHint, megabytes, STARTING, STARTING_CACHED } from './download-hint.js';
export interface PlannedFile {
    /** The file's address, which is also its key in Cache Storage. */
    url: string;
    cache: string;
    /** The bytes counted while reading it (decoded, if the server compressed it). */
    size: number;
    /** About how many bytes the network sends for it (TRANSFER_ESTIMATES, else its size). */
    estimate: number;
}
/** `toolchain` names the package whose measured sizes apply: rust, cpp or csharp. They apply only
 *  at the address measured; from any other host a file counts at its full size. */
export declare function plannedFile(toolchain: string, name: string, baseURL: string, cache: string, size: number): PlannedFile;
type Storage = {
    open(name: string): Promise<Cache>;
} | undefined;
/** The files Cache Storage doesn't hold. Without Cache Storage, all of them. A cached entry is
 *  still checked when it is read; a damaged one is downloaded again then. */
export declare function stillNeeded(files: PlannedFile[], storage?: Storage): Promise<PlannedFile[]>;
export declare const estimateOf: (files: PlannedFile[]) => number;
type Phase = 'downloading' | 'booting';
/** One progress line over every file the loader fetches: "Downloading the compiler (first Run
 *  only): 42% of about 57 MB". It starts from the files Cache Storage lacked, and follows what the
 *  loader actually does (learner feedback §4 findings 6–8, §6 findings 5–7):
 *  - a file fetched although it was planned from the cache (a damaged entry, or one evicted since)
 *    joins the line, and the estimate grows;
 *  - a planned file that turns out to be cached (another tab filled it) leaves it, and the line
 *    is drawn again with the smaller estimate;
 *  - the share never goes down, and reaches 100% only when every fetched file is in;
 *  - "Starting the compiler…" follows the last fetched file; "Starting the compiler from the
 *    cache…" when nothing was fetched after all;
 *  - a fetch after either of those starts a new line, for the files fetched from then on;
 *  - finish(), once the loader has asked for every file it needs, drops planned files it never
 *    asked for, so the line can end.
 *  The share is of the bytes read, so a compressed transfer moves it as evenly as an
 *  uncompressed one. */
export declare class DownloadMeter {
    #private;
    constructor(plan: PlannedFile[], needed: PlannedFile[], report: (phase: Phase, message: string) => void);
    get downloading(): boolean;
    /** The first line: the download, or a compiler found whole in the cache. */
    start(): void;
    /** `bytes` read so far of `url`, from the network (0 when it went to the network, before any
     *  bytes arrive). */
    progress(url: string, bytes: number): void;
    /** `url` is loaded and checked, from the network or from the cache. */
    loaded(url: string): void;
    /** The loader has asked for every file it needs: planned files it never asked for leave the
     *  line. */
    finish(): void;
    message(): string;
}
