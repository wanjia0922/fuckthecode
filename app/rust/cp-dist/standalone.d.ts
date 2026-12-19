/**
 * Single-file build for CDN use: CodeMirror is bundled in, so a static HTML
 * page needs one script tag and no import map.
 *
 * Pyodide is still fetched at runtime and never bundled — that is the whole
 * reason this file is ~100KB gzipped instead of ~6MB.
 *
 *   <script type="module" src="https://cdn.jsdelivr.net/npm/code-playpad@0.3.1/dist/standalone.js"></script>
 *
 * The bare package URL works too from 0.3.1: jsDelivr serves dist/cdn.js
 * there, which re-exports this file by absolute URL (see
 * vite.standalone.config.ts).
 *   <code-playpad>print("hi")</code-playpad>
 *
 * Prefer the "." entry (with CodeMirror as peer dependencies) if you already
 * use CodeMirror or a bundler — this build cannot share those copies.
 */
export * from './index.js';
