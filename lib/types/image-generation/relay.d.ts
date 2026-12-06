import { type FetchImage } from './network.ts';
import type { RelaySettings } from './types.ts';
export declare function relayImage(settings: RelaySettings, prompt: string, key: string, stop: AbortSignal, limit: number, fetcher: FetchImage): Promise<{
    data: Uint8Array<ArrayBufferLike>;
    mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
    name: string;
}>;
