import type { Result } from '../types.js';
/**
 * Results whose `hint` is about standard input ("input() asked for a line
 * that standard input did not have"). The widget opens the stdin box for
 * those, and only those: a hint about a runaway loop or a memory limit has
 * nothing to do with input.
 *
 * A module of its own, so the widget can read it without statically pulling
 * the worker runtime into its bundle. Not part of the public API.
 */
export declare const inputHints: WeakSet<Result>;
