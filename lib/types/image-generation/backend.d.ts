import { novelImage } from './novelai.ts';
import type { ImageJob } from './jobs.ts';
import type { ImagePrompts } from './rewrite.ts';
import type { FetchImage } from './network.ts';
import { type ComfySettings } from './types.ts';
type Image = Omit<Awaited<ReturnType<typeof novelImage>>, 'data'> & {
    data: Uint8Array;
};
interface Result {
    image?: Image;
    failure?: string | undefined;
    errorMessage?: string | undefined;
}
interface Backend {
    canResume: boolean;
    submit(prompts: ImagePrompts, signal: AbortSignal, comfy?: ComfySettings): Promise<{
        remoteId: string;
    } | {
        image: Image;
    }>;
    poll?(id: string, signal: AbortSignal, check: () => void): Promise<Result>;
}
export declare function backendFor(job: ImageJob, key: string, limit: number, fetcher: FetchImage): Backend;
export {};
