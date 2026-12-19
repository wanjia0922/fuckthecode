import type { CSSProperties } from 'react';
import { CodePlayPadElement } from './element.js';
import type { ErrorEventDetail, OutputEventDetail, RunEventDetail } from './element.js';
import type { Files, PracticeSpec } from './types.js';
export interface CodePlayPadProps {
    /** Single-file shorthand. Ignored when `files` is given. */
    code?: string;
    /** Several files: modules, packages ("pkg/__init__.py"), data files. */
    files?: Files;
    /** Which file Run executes. Defaults to main.py, else the first file. */
    entry?: string;
    stdin?: string;
    /** "python" (default), "javascript" or "typescript". */
    language?: string;
    height?: number | string;
    /** Bounds for `height="auto"`. A number means pixels. */
    minHeight?: number | string;
    maxHeight?: number | string;
    /** language="react": the preview's height. A number means pixels. */
    previewHeight?: number | string;
    /** The file tree's width: a percentage such as "20%", or a number of pixels. */
    treeWidth?: number | string;
    /** How to list several files: "tabs" (default) or "tree". */
    fileView?: 'tabs' | 'tree';
    /** Shows a toolbar button that switches between tabs and the tree. */
    fileViewSwitch?: boolean;
    /** Lets the reader add, rename and remove files. */
    fileActions?: boolean;
    /** Which file is on screen to begin with, if not the entry. */
    openFile?: string;
    theme?: 'light' | 'dark' | 'auto';
    /** false hides the theme button and editor theme list. */
    themeControls?: boolean;
    /** false hides the marks that show code hasn't run yet. */
    changeMarks?: boolean;
    readOnly?: boolean;
    autoRun?: boolean;
    /** IndexedDB key: edits are restored on the student's next visit */
    persist?: string;
    /** Practice mode (Java): call a method with test cases instead of running main. */
    practice?: PracticeSpec;
    className?: string;
    style?: CSSProperties;
    onReady?: (detail: {
        language: string;
        label: string;
    }) => void;
    onRun?: (detail: RunEventDetail) => void;
    onOutput?: (detail: OutputEventDetail) => void;
    onError?: (detail: ErrorEventDetail) => void;
}
/**
 * Thin wrapper. Properties are assigned through the ref rather than JSX props,
 * which keeps React 18 (no non-string prop support on custom elements) working
 * the same as React 19.
 */
export declare function CodePlayPad({ code, files, entry, stdin, language, height, minHeight, maxHeight, previewHeight, treeWidth, fileView, fileViewSwitch, fileActions, openFile, theme, themeControls, changeMarks, readOnly, autoRun, persist, practice, className, style, onReady, onRun, onOutput, onError }: CodePlayPadProps): import("react").JSX.Element;
declare module 'react' {
    namespace JSX {
        interface IntrinsicElements {
            'code-playpad': React.DetailedHTMLProps<React.HTMLAttributes<CodePlayPadElement> & Record<string, unknown>, CodePlayPadElement>;
        }
    }
}
export default CodePlayPad;
