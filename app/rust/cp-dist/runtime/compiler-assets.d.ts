/** Verified downloads for the C/C++ compiler worker. */
export declare function compilerAsset(name: string, spec: {
    bytes: number;
    sha256: string;
}, baseURL: string, cacheName: string, report: (message: string) => void, onBytes?: (bytes: number) => void): Promise<ArrayBuffer>;
