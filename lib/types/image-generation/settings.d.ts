import { type ModelTuning, type ImageSettings, type PromptValues } from './types.ts';
import type { HamuBaseModel, FlexModel, FlexRecipe } from './types.ts';
export declare const defaultPrompts: PromptValues;
export interface Stored extends ImageSettings {
    'openai-images': ImageSettings['openai-images'] & {
        generation: string;
    };
    version: 1;
    generation: string;
    prompts: Partial<PromptValues>;
    novelai: ImageSettings['novelai'] & {
        generation: string;
    };
    comfyui: ImageSettings['comfyui'] & {
        generation: string;
    };
}
export declare function promptsFor(settings: Stored): PromptValues;
export declare function isDefaultPrompt(key: keyof PromptValues, value: unknown): boolean;
export declare function promptValue(key: keyof PromptValues, value: unknown): string;
export declare function string(value: unknown, max: number): string;
export declare function defaults(): Stored;
export declare function parseBaseModel(row: Record<string, unknown>, model: FlexModel): HamuBaseModel;
export declare function parseTuning(value: unknown): ModelTuning;
export declare function parseFlexRecipe(row: Record<string, unknown>, model: FlexModel): FlexRecipe;
export declare function parseSettings(raw: Record<string, unknown>, base: Stored, warn?: (err: unknown) => void): Stored;
export declare function loadSettings(file: string, warn: (err: unknown) => void, migrate?: boolean): Stored;
