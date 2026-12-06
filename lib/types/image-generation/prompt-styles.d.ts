import type { ImageSettings, PromptStyle } from './types.ts';
type BuiltInStyle = Exclude<PromptStyle, 'auto'>;
export declare const optimizerTemplates: Record<BuiltInStyle, string>;
export declare function effectivePromptStyle(settings: Pick<ImageSettings, 'backend' | 'novelai' | 'promptStyle'> & {
    hamubox?: Pick<ImageSettings['hamubox'], 'model'>;
}): BuiltInStyle;
export {};
