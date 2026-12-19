import type { Files } from '../../types.js';
export declare function csharpProject(code: string, files: Files | undefined, entry: string | undefined): {
    names: string[];
    sources: string[];
};
