/** Shared names keep the page and its disposable compiler workers in one cache. */
export declare const CPP_CACHE = "code-playpad-cpp-20.1.2-emscripten-4.0.6-r1";
/**
 * Open from the page before a compiler worker uses Cache Storage. In WebKit,
 * worker-only caches can become inaccessible when that worker is terminated.
 * Keep the page's Cache handle alive across Stop/restart; workers still perform
 * all byte reads, integrity checks and writes. This does not download assets.
 */
export declare function prepareCompilerCache(name: string): Promise<void>;
