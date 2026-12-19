import type { Extension } from '@codemirror/state';
/** Extensions a file can have and still be highlighted. */
export declare function highlightedExtensions(): string[];
/**
 * The grammar for a filename, or null when there isn't one — plain text is the
 * honest answer for a .csv or a .txt, and better than a wrong grammar.
 * A missing optional peer dependency also lands here rather than throwing.
 */
export declare function editorLanguageForFile(name: string, runtime?: string): Promise<Extension | null>;
