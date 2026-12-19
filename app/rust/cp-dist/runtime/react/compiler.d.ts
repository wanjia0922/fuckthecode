/**
 * React projects as modules for the preview frame. Every file is parsed by
 * acorn-jsx first: Sucrase accepts mismatched tags and can blame the wrong line
 * for arrow components. The AST also gives the import list and the places for
 * loop guards.
 */
/** Packages a project can import. The vendor bundle defines exactly these. */
export declare const REACT_PACKAGES: string[];
/** What the loop guard is called inside compiled code; the boot script defines it. */
export declare const LOOP_GUARD = "__playpadLoopGuard";
export interface CompiledModule {
    path: string;
    kind: 'js' | 'css' | 'json';
    text: string;
    /** Import specifier -> project file. Packages come from the vendor bundle. */
    links: Record<string, string>;
}
/** A problem with the learner's project, reported against one of its files. */
export declare class CompileError extends Error {
    readonly file: string;
    readonly reason: string;
    readonly line?: number | undefined;
    readonly column?: number | undefined;
    readonly hint?: string | undefined;
    constructor(file: string, reason: string, line?: number | undefined, column?: number | undefined, hint?: string | undefined);
}
export interface AstNode {
    type: string;
    start: number;
    end: number;
    loc: {
        start: {
            line: number;
            column: number;
        };
    };
    [key: string]: unknown;
}
export declare const isNode: (value: unknown) => value is AstNode;
export declare function walk(node: AstNode, visit: (node: AstNode) => void): void;
export declare function sucraseError(path: string, source: string, err: unknown): CompileError;
/** acorn reports columns from 0; editors and Sucrase count them from 1. */
export declare function parseModule(path: string, source: string): AstNode;
/** A time check at the top of every loop body. Inserted on the same line, so line numbers stay true. */
export declare function loopGuardInserts(ast: AstNode): {
    at: number;
    text: string;
}[];
export declare function applyInserts(source: string, inserts: {
    at: number;
    text: string;
}[]): string;
/** Resolve an import as Vite does: against the importing file, trying the extensions a learner may leave off. */
export declare function resolveImport(files: Record<string, string>, from: string, spec: string): string | undefined;
/** Compile the entry files and everything they import. A file nothing imports is not compiled, as in Vite. */
export declare function compileProject(files: Record<string, string>, entries: string[]): CompiledModule[];
