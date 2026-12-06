import type { LookupFunction } from 'node:net';
export declare const publicLookup: LookupFunction;
export type FetchImage = (url: string, init?: RequestInit) => Promise<Response>;
export declare function httpUrl(value: string): URL;
export declare function limitedBytes(response: Response, limit: number): Promise<Uint8Array>;
export declare function imageType(data: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
export declare function withImageNetwork<T>(proxy: string, run: (fetcher: FetchImage) => Promise<T>, publicOnly?: boolean): Promise<T>;
export declare function networkErrorCode(error: unknown): string | undefined;
export declare function imageResponseReason(error: unknown): string | undefined;
export declare function safeHamuCode(value: unknown, key: string): string;
export declare class BackendError extends Error {
    readonly terminal: boolean;
    constructor(message: string, terminal?: boolean);
}
