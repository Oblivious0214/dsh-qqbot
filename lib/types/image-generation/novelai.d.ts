import { type FetchImage } from './network.ts';
export declare function novelImage(model: string, size: readonly [number, number], prompt: string, negative: string, key: string, stop: AbortSignal, limit: number, fetcher: FetchImage): Promise<{
    data: Buffer<ArrayBuffer>;
    mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
    name: string;
}>;
