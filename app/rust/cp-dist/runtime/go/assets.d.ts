/** Pinned official Go build; see toolchains/go/inputs.lock.json and assets.lock.json. */
export declare const GO_TOOLCHAIN_VERSION = "code-playpad go1.27.3 r1";
export declare const GO_ASSETS: Record<string, {
    bytes: number;
    sha256: string;
}>;
/** The only packages a program may import. The linker alone sees the rest of the closure. */
export declare const GO_PUBLIC_PACKAGES: string[];
/** toolchains/go/zz_playpad_runtime.go: links syscall/js, whose absence panics Go's idle wake-up. */
export declare const GO_INJECTED_FILE = "zz_playpad_runtime.go";
export declare const GO_INJECTED_SOURCE = "package main\n\nimport _ \"os\"\n";
/** Cache name for these assets. Kept here, not in compiler-cache.ts, so other workers' bundles don't change. */
export declare const GO_CACHE = "code-playpad-go-1.27.3-r1";
