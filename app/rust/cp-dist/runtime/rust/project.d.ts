import type { Files } from '../../types.js';
export declare const MAX_FILES = 256;
export declare const MAX_SOURCE_BYTES = 2000000;
export declare function rustProject(code: string, files: Files | undefined, entry: string | undefined): {
    files: Record<string, string>;
    entry: string;
};
