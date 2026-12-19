/** "57 MB", or "7.1 MB" under 10 MB. */
export declare const megabytes: (bytes: number) => string;
/** The line a widget shows before a Run that has to download `bytes`. */
export declare const downloadHint: (bytes: number) => string;
/** After the download, or with nothing to download. WorkerRuntime clears the hint on either. */
export declare const STARTING = "Starting the compiler\u2026";
export declare const STARTING_CACHED = "Starting the compiler from the cache\u2026";
