import type { Runtime } from '../types.js';
type RuntimeLoader = () => Promise<Runtime>;
/** Add a language. Adding a second runtime should be a new file, not a rewrite. */
export declare function registerRuntime(id: string, loader: RuntimeLoader): void;
export declare function listRuntimes(): string[];
/** Lazily imports the runtime module, so a page with no Python widget never
 *  downloads the Python glue. Cached per id. */
export declare function getRuntime(id: string): Promise<Runtime>;
export {};
