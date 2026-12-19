/**
 * Source for the Pyodide worker.
 *
 * It ships as a string and is instantiated from a Blob URL so the package has
 * no separate worker file to host, and works identically from npm, a CDN, or a
 * bundler. Pyodide itself is pulled from the CDN at runtime, never bundled
 * (hard constraint 3).
 *
 * The same source runs as a module worker or as a classic one: module workers
 * get `pyodide.mjs` via dynamic import, classic workers get `pyodide.js` via
 * `importScripts`. Environments block one or the other often enough to be
 * worth supporting both.
 */
export declare const WORKER_SOURCE: string;
