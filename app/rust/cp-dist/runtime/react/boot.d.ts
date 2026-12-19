/**
 * The one script written into the preview document. It runs first, wires the
 * frame to the widget, and waits for the project: the code arrives over a port
 * this script hands to its parent, and runs from created <script> elements, so
 * the HTML parser never sees learner code and nothing in it needs escaping. A
 * port rather than checking event.source, because a widget in a separate window
 * is run by the opening page's script, which is then the sender.
 */
export declare const REACT_BOOT_SOURCE: string;
