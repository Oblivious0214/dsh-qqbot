import { type HamuJobSettings, type HamuLora, type HamuModelSearchItem, type HamuSettings } from './types.ts';
import { type FetchImage } from './network.ts';
export declare const isLoraId: (value: unknown) => value is string;
export declare function parseSingleLora(row: unknown): HamuLora;
export declare function parseStyleLoras(value: unknown): HamuLora[];
export declare function parseLoras(value: unknown): NonNullable<HamuJobSettings['loras']>;
export declare function resolveRoleLora(settings: HamuSettings, roleId: string): HamuLora | undefined;
export declare function hamuboxForJob(settings: HamuSettings, roleId: string | undefined): HamuJobSettings;
export declare function fetchModelThumb(id: unknown, key: string, signal: AbortSignal, fetcher: FetchImage): Promise<Response>;
export declare function searchLoras(model: unknown, q: unknown, page: unknown, key: string, signal: AbortSignal, fetcher: FetchImage, type?: unknown, tags?: unknown): Promise<{
    items: HamuModelSearchItem[];
    more: boolean;
}>;
export declare function cleanLoraTriggers(value: string): string[];
export declare function applyLoras(prompt: string, settings: HamuJobSettings): {
    loras?: {
        secondary_strength?: number;
        id: string;
        strength: number;
    }[];
    scheduler?: string;
    sampler?: string;
    cfg?: number;
    steps?: number;
    model_allow_incompatible?: boolean;
    model_file_id?: string;
    base_model?: string;
    prompt: string;
};
