import type { Files } from '../../types.js';
export declare function goProject(code: string, files: Files | undefined, entry: string | undefined): {
    files: {
        [x: string]: string;
    };
    sources: string[];
};
