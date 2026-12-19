import type { Files } from '../../types.js';
export declare function projectPath(name: string): string;
export declare function cppProject(code: string, files: Files | undefined, entry: string | undefined, language: 'c' | 'cpp'): {
    files: {
        [x: string]: string;
    };
    sources: string[];
    entry: string;
};
