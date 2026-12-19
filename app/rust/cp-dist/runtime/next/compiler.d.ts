import { CompileError } from '../react/compiler.js';
export { CompileError };
export interface ServerModule {
    path: string;
    kind: 'js' | 'json' | 'client-ref';
    text?: string;
    links: Record<string, string>;
    directive?: 'server' | null;
}
export interface ClientModule {
    path: string;
    kind: 'js' | 'json' | 'server-ref';
    text?: string;
    links: Record<string, string>;
    exportNames?: string[];
}
export interface NextProject {
    server: ServerModule[];
    client: ClientModule[];
    css: {
        path: string;
        text: string;
    }[];
    routeFiles: string[];
    notices: string[];
}
export declare function compileProject(input: Record<string, string>): NextProject;
/** The URL a project opens at: the page the entry names, when that page has one fixed URL. */
export declare function startPath(entry: string): string;
