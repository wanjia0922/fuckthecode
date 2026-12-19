import type { Extension } from '@codemirror/state';
export interface EditorHandle {
    getCode(): string;
    setCode(code: string): void;
    /** Switch buffers, keeping each file's own undo history and cursor. */
    openFile(name: string, doc: string): void;
    /** Contents of a buffer that is not currently on screen. */
    fileCode(name: string, fallback: string): string;
    forgetFiles(keep: string[]): void;
    /** The same buffer under a new name: text, cursor and undo history all stay. */
    renameFile(from: string, to: string): void;
    /** `themeId` names one of EDITOR_THEMES; without it, the default for the mode. */
    setTheme(dark: boolean, themeId?: string): void;
    setReadOnly(readOnly: boolean): void;
    setLanguage(language: Extension): void;
    focus(): void;
    destroy(): void;
    /** true when CodeMirror failed to load and a plain textarea took over */
    readonly fallback: boolean;
}
export interface EditorOptions {
    parent: HTMLElement;
    doc: string;
    /** Name of the buffer `doc` belongs to, when the widget has several. */
    name?: string;
    dark: boolean;
    themeId?: string;
    readOnly: boolean;
    language?: Extension | null;
    onRun?: () => void;
    onChange?: (code: string) => void;
}
/**
 * CodeMirror, or a textarea if it will not load. The widget must never be a
 * dead box on the page just because a CDN blinked.
 */
export declare function createEditor(options: EditorOptions): Promise<EditorHandle>;
