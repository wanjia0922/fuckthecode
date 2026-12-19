/**
 * Student progress lives in IndexedDB, not in app memory, so it survives page
 * navigation regardless of which shell (MPA, soft nav, SPA) wraps the widget.
 */
export interface ProgressRecord {
    id: string;
    completed: boolean;
    updatedAt: number;
    [key: string]: unknown;
}
/** Persist the editor contents for a lesson id. */
export declare function saveSnippet(id: string, code: string): Promise<void>;
export declare function loadSnippet(id: string): Promise<string | null>;
export declare function clearSnippet(id: string): Promise<void>;
export declare function saveStarters(id: string, files: string): Promise<void>;
export declare function loadStarters(id: string): Promise<string | null>;
export declare function setProgress(id: string, data?: Partial<ProgressRecord>): Promise<ProgressRecord>;
export declare function getProgress(id: string): Promise<ProgressRecord | null>;
export declare function allProgress(): Promise<ProgressRecord[]>;
