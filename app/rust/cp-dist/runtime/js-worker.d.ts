/**
 * Source for the JavaScript / TypeScript worker.
 *
 * Unlike Python there is no runtime to download — the engine is already here.
 * The only thing that may be loaded is a TypeScript transform (Sucrase), and
 * only when the code actually needs one (a .ts file, JSX, or ES module syntax
 * across several files). It ships in this package: the worker asks the page
 * for it (module-request), as the Java worker asks for its library. Plain
 * single-file JavaScript costs nothing beyond this file.
 */
export declare const JS_WORKER_SOURCE: string;
