import type { Runtime } from '../types.js';
export { configureRust } from './rust/config.js';
/** The naming rule (spec header; runtime discussion §9.4, D1(a)): never just "Rust". */
export declare const RUST_LABEL = "Experimental browser compiler for Rust, based on rustc 1.99.1";
export declare const RUST_NOTICE = "Not affiliated with or endorsed by the Rust Project or the Rust Foundation.";
/** Tests only: forget the handed-over modules, so that the next worker downloads, checks and
 *  compiles its own (the download and integrity checks). */
export declare function forgetHandedModules(): void;
export declare const rustRuntime: Runtime;
