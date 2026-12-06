import { setTimeout as delay } from 'node:timers/promises';
import { type FetchImage } from './network.ts';
import { type ImagePrompts } from './rewrite.ts';
import { type HamuJobSettings, type AspectRatio } from './types.ts';
export declare const HAMUBOX_MODEL = "anima-flex-v1";
declare const STATUSES: readonly ["queued", "in_progress", "completed", "failed", "unknown"];
type Status = typeof STATUSES[number];
export declare const POLL_WINDOW = 180000;
export declare const REQUEST_TIMEOUT = 15000;
export declare class HamuError extends Error {
    readonly status: number;
    readonly code: string;
    readonly retryAfter: number;
    readonly detail: string;
    constructor(status: number, code: string, retryAfter: number, detail?: string);
}
declare function task(response: Response, key: string, nai?: boolean): Promise<{
    errorMessage?: string;
    id: string;
    status: Status;
    url: unknown;
    mime: unknown;
    errorCode: string;
}>;
export declare function submitHamuBox(prompts: ImagePrompts, ratio: AspectRatio, key: string, signal: AbortSignal, fetcher: FetchImage, settings?: HamuJobSettings): Promise<{
    errorMessage?: string;
    id: string;
    status: Status;
    url: unknown;
    mime: unknown;
    errorCode: string;
}>;
export declare function submitHamuNai(jobId: string, model: string, ratio: AspectRatio, prompts: ImagePrompts, key: string, signal: AbortSignal, fetcher: FetchImage): Promise<{
    errorMessage?: string;
    id: string;
    status: Status;
    url: unknown;
    mime: unknown;
    errorCode: string;
}>;
export declare function resultUrl(value: unknown): URL;
type Task = Awaited<ReturnType<typeof task>>;
export declare function readHamuBox(id: string, key: string, signal: AbortSignal, limit: number, fetcher: FetchImage, beforeRequest: () => void, initial?: Task, wait?: typeof delay, window?: number, nai?: boolean): Promise<{
    failure: string;
    errorMessage: string | undefined;
    image?: never;
} | {
    image: {
        data: Uint8Array<ArrayBufferLike>;
        mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
        name: string;
    };
    failure?: never;
    errorMessage?: never;
}>;
export {};
