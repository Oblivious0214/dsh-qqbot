import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { type GenerateOptions } from '@deepseek-ai/dsh-llm';
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt';
import type { PromptValues } from './types.ts';
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'qqbot-image-appearance': {
            kind: 'qqbot-image-appearance';
            form: 'notice';
        };
    }
}
export declare const IMAGE_TOOL = "qqbot_generate_image";
export declare const IMAGE_DESCRIPTION = "\u672C\u8F6E\u7528\u6237\u660E\u786E\u8981\u6C42\u753B\u56FE\u3001\u751F\u6210\u7167\u7247\u6216\u81EA\u62CD\u65F6\uFF0C\u8C03\u7528\u4E00\u6B21\u7ED8\u56FE\u5DE5\u5177\u3002prompt \u7528\u4E00\u4E24\u53E5\u4E2D\u6587\u6982\u62EC\u7528\u6237\u60F3\u770B\u7684\u753B\u9762\uFF0C\u4FDD\u7559\u7528\u6237\u6307\u5B9A\u7684\u4E3B\u4F53\u3001\u52A8\u4F5C\u3001\u573A\u666F\u548C\u6784\u56FE\u3002\u4EFB\u52A1\u53D7\u7406\u540E\u6309 QQ \u539F\u6709\u683C\u5F0F\u81EA\u7136\u56DE\u590D\uFF0C\u56FE\u7247\u5C31\u7EEA\u540E\u4F1A\u663E\u793A\u5728\u672C\u8F6E\u672B\u5C3E\u3002\u4E0D\u8981\u5728\u56DE\u590D\u4E2D\u63D2\u5165\u753B\u56FE\u6807\u8BB0\u6216\u56FE\u7247\u94FE\u63A5\uFF0C\u4E5F\u4E0D\u8981\u5728\u56FE\u7247\u5C31\u7EEA\u524D\u58F0\u79F0\u5DF2\u53D1\u56FE\u3002\u5DE5\u5177\u8FD4\u56DE\u5931\u8D25\u65F6\u6309\u72B6\u6001\u7B80\u77ED\u56DE\u5E94\u3002";
export declare const IMAGE_PARAMETERS: {
    type: "object";
    properties: {
        prompt: {
            type: "string";
            description: string;
        };
    };
    required: string[];
    additionalProperties: boolean;
};
export declare const APPEARANCE_REQUIRED_MESSAGE = "\u5F53\u524D\u89D2\u8272\u8FD8\u6CA1\u6709\u8BBE\u7F6E\u5916\u89C2\uFF0C\u8FD9\u6B21\u6CA1\u6709\u751F\u6210\u56FE\u7247\u3002\u8BF7\u7528\u4F60\u7684\u89D2\u8272\u53E3\u543B\u544A\u8BC9\u7528\u6237\uFF1A\u53BB\u300CDSH \u8BBE\u7F6E \u2192 QQ Bot \u2192 \u753B\u56FE \u2192 \u89D2\u8272\u5916\u89C2\u300D\uFF0C\u9009\u4E2D\u8FD9\u4E2A\u89D2\u8272\uFF0C\u586B\u5199\u5916\u89C2\u63CF\u8FF0\u5E76\u4FDD\u5B58\uFF0C\u7136\u540E\u518D\u8BA9\u4F60\u753B\u3002\u4E0D\u8981\u7F16\u9020\u5916\u89C2\uFF0C\u4E5F\u4E0D\u8981\u8BF4\u56FE\u7247\u5DF2\u7ECF\u53D1\u51FA\u3002";
export type ImageModelRoute = Pick<GenerateOptions, 'provider' | 'model'>;
type ImageStartResult = {
    status: 'accepted';
} | {
    status: 'appearance_required';
    message: string;
};
export interface ImageRuntime {
    withSettingsWrite?<T>(work: () => Promise<T>): Promise<T>;
    reloadSettings?(): void;
    /** 配置提交后计算，供同步捕获工具的宿主使用。 */
    visible(): boolean;
    prompts(): PromptValues;
    available(signal: AbortSignal): Promise<boolean>;
    start(agent: Agent, prompt: string, signal: AbortSignal, route?: ImageModelRoute, taskSignal?: AbortSignal): Promise<ImageStartResult>;
}
export declare const imageRuntimes: WeakMap<object, ImageRuntime>;
export declare function refreshImageTools(content: object): void;
export declare function toolDeclaration(input: AssembleContext): string;
export declare function previewImageTool(content: object): string;
export declare const inject: string[];
export declare function apply(ctx: Context): void;
export {};
