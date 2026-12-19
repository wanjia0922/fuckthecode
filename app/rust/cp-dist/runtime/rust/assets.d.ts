export interface AssetSpec {
    bytes: number;
    sha256: string;
    /** For a compressed file: what it decodes to. */
    decoded?: {
        name: string;
        bytes: number;
        sha256: string;
    };
}
export declare class NotCached extends Error {
    name: string;
}
export interface AssetOptions {
    cacheOnly?: boolean;
    /** For tests: stand-ins for the browser's fetch and Cache Storage. */
    fetch?: (url: string) => Promise<Response>;
    caches?: {
        open(name: string): Promise<Cache>;
    };
    /** Bytes read so far from the network (not from the cache), for a progress line. */
    onBytes?: (bytes: number) => void;
}
export declare function sha256Hex(bytes: Uint8Array): Promise<string>;
/** Decodes gzip into a buffer of exactly `bytes`; more, or less, is an error. */
export declare function gunzip(data: Uint8Array, bytes: number): Promise<Uint8Array>;
/** One pinned file from `baseURL`, through the named cache. Returns the decoded bytes. */
export declare function loadAsset(name: string, spec: AssetSpec, baseURL: string, cacheName: string, report: (message: string) => void, options?: AssetOptions): Promise<Uint8Array>;
