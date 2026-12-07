export declare class ImageInputError extends Error {
}
export declare const IMAGE_PATH = "/api/qqbot/images";
export declare const IMAGE_SETTINGS_PATH = "/api/qqbot/image-settings";
export declare const MODEL_THUMB_PATH: string;
export declare function normalizeModelSearchQuery(query: string): string;
export declare const ASPECT_RATIOS: readonly ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9"];
export type AspectRatio = typeof ASPECT_RATIOS[number];
export declare const PROMPT_STYLES: readonly ["auto", "anima", "hybrid", "tags", "compat"];
export type PromptStyle = typeof PROMPT_STYLES[number];
export declare const FLEX_MODELS: readonly ["anima-flex-v1", "illustrious-flex-v1", "noobai-flex-v1"];
export declare const HAMU_NAI_MODELS: readonly ["nai-diffusion-5-full", "nai-diffusion-5-curated"];
export declare const HAMU_MODELS: readonly ["anima-flex-v1", "illustrious-flex-v1", "noobai-flex-v1", "nai-diffusion-5-full", "nai-diffusion-5-curated"];
export declare const isHamuNai: (model: string | undefined) => boolean;
export declare const FLEX_RESOLUTIONS: readonly ["1024p", "1536p", "2048p"];
export declare const FLEX_QUEUES: readonly ["priority", "default"];
export type FlexQueue = typeof FLEX_QUEUES[number];
export declare const MAX_STYLE_LORAS = 7;
export interface HamuLora {
    id: string;
    name: string;
    version: string;
    base: string;
    selectable: boolean;
    compatible: boolean;
    enabled: boolean;
    strength: number;
    clip?: number;
    triggers: string;
}
export type HamuModelSearchItem = HamuLora & {
    thumbnailUrl?: string;
};
export type FlexModel = typeof FLEX_MODELS[number];
export declare const BASE_MODELS: Record<FlexModel, string[]>;
export type HamuModelFile = Pick<HamuLora, 'id' | 'name' | 'version' | 'base' | 'selectable' | 'compatible'>;
export interface HamuBaseModel {
    baseModel?: string;
    modelFile?: HamuModelFile;
}
export interface FlexRecipe extends HamuBaseModel {
    roleLora?: HamuLora;
    styleLoras?: HamuLora[];
    styleTags?: string;
}
export type FlexRecipes = Partial<Record<FlexModel, FlexRecipe>>;
export type RoleRecipes = Record<string, FlexRecipes>;
export interface FlexTuning {
    steps?: number;
    cfg?: number;
    sampler?: string;
    scheduler?: string;
}
export type ModelTuning = Partial<Record<FlexModel, FlexTuning>>;
export interface HamuSettings {
    model: string;
    resolution: typeof FLEX_RESOLUTIONS[number];
    queue: FlexQueue;
    tuning?: ModelTuning;
    roleRecipes?: RoleRecipes;
}
export declare function recipesFor(settings: HamuSettings, roleId: string): FlexRecipes | undefined;
export type HamuJobSettings = Omit<HamuSettings, 'roleRecipes' | 'tuning' | 'queue'> & {
    queue?: FlexQueue;
    tuning?: Partial<Record<FlexModel, FlexTuning & Omit<FlexRecipe, 'roleLora'> & {
        styleLora?: HamuLora;
    }>>;
    loras?: Partial<Record<FlexModel, HamuLora[]>>;
};
export interface RelaySettings {
    baseUrl: string;
    model: string;
    size: readonly [number, number] | null;
    downloadHost: string;
    proxy: string;
}
export interface ImageSettings {
    'openai-images': RelaySettings;
    hamubox: HamuSettings;
    backend: Backend;
    enabled: boolean;
    ratio: AspectRatio;
    proxy: string;
    novelai: {
        model: string;
        proxy: string;
    };
    comfyui: ComfySettings;
    appearances: Record<string, string>;
    promptStyle?: PromptStyle;
}
export declare const PROMPT_KEYS: readonly ["optimizer", "optimizerExtra", "appearanceRefine", "toolDescription", "toolParamDescription", "appearanceRequired"];
export type PromptKey = typeof PROMPT_KEYS[number];
export type PromptValues = Record<PromptKey, string>;
export declare const promptLimit: (key: PromptKey) => 500 | 4000;
export interface ImageSettingsView extends Omit<ImageSettings, 'comfyui'> {
    promptStyle: PromptStyle;
    effectivePromptStyle: Exclude<PromptStyle, 'auto'>;
    comfyui: Omit<ComfySettings, 'workflow'> & {
        nodes: WorkflowNode[];
        count: number;
    };
    prompts: PromptValues;
    defaultPrompts: PromptValues;
    customPrompts: Record<PromptKey, boolean>;
    hasKey: boolean;
    hasToken: boolean;
    hasRelayKey: boolean;
}
export interface ImageJobView {
    id: string;
    turn: number;
    startSeq: number;
    role: string;
    ratio?: AspectRatio;
    status: 'generating' | 'ready' | 'failed' | 'unknown' | 'paused' | 'confirm' | 'dismissed';
    prompt?: string;
    negativePrompt?: string;
    hamuNai?: boolean;
    canResume?: boolean;
    canRegenerate?: boolean;
    submittedPrompt?: string;
    error?: string;
}
export type Backend = 'hamubox' | 'novelai' | 'comfyui' | 'openai-images';
export type Workflow = Record<string, {
    class_type: string;
    inputs: Record<string, unknown>;
    _meta?: {
        title?: string;
    };
}>;
export interface LoraOverride {
    enabled: boolean;
    strength_model?: number;
    strength_clip?: number;
}
export interface WorkflowNode {
    lora?: {
        name: string;
        model: number | null;
        clip?: number | null;
    };
    id: string;
    title: string;
    type: string;
    text: boolean;
}
export interface ComfySettings {
    loraOverrides?: Record<string, LoraOverride>;
    baseUrl: string;
    proxy: string;
    workflow: Workflow | null;
    positive: string;
    negative: string;
    randomSeed: boolean;
}
export declare const MODELS: readonly ["nai-diffusion-4-5-full", "nai-diffusion-4-5-curated", "nai-diffusion-4-full", "nai-diffusion-4-curated-preview", "nai-diffusion-3"];
export declare const SIZES: Record<AspectRatio, readonly [number, number]>;
