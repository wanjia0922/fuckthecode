/**
 * The reader's theme choice: saved per site and shared by every widget on it.
 * A window event carries changes, so widgets in this page, in its separate
 * windows and (through the storage event) in its other tabs all follow.
 */
export type ThemeMode = 'light' | 'dark';
export interface ThemePreference {
    /** Light or dark, as the reader chose it. null: follow the page, then the OS. */
    mode: ThemeMode | null;
    /** The editor theme for each mode, so toggling comes back to the same one. */
    light: string;
    dark: string;
}
export interface EditorThemeColors {
    bg: string;
    fg: string;
    muted: string;
    surface: string;
    border: string;
    accent: string;
    accentFg: string;
    danger: string;
    ok: string;
    selection: string;
    activeLine: string;
    comment: string;
    keyword: string;
    string: string;
    number: string;
    fn: string;
    type: string;
    variable: string;
}
export interface EditorTheme {
    id: string;
    label: string;
    mode: ThemeMode;
    /** Absent for the two built-in defaults, which keep the widget's own colours. */
    colors?: EditorThemeColors;
}
export declare const EDITOR_THEMES: readonly EditorTheme[];
export declare function getThemePreference(): ThemePreference;
/** Changes the reader's choice for every widget on this site. */
export declare function setThemePreference(change: Partial<ThemePreference>): ThemePreference;
/** Calls back on every change, here or in another tab. Returns how to stop. */
export declare function onThemePreferenceChange(listener: (preference: ThemePreference) => void): () => void;
/** Colours for the rest of the widget, so it matches its editor. */
export declare function editorThemeStyles(): string;
