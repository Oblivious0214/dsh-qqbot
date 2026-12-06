import { type FetchImage } from './network.ts';
import type { ComfySettings, Workflow, WorkflowNode, LoraOverride } from './types.ts';
export declare function parseWorkflow(raw: unknown): Workflow;
export declare function nodeList(workflow: Workflow | null): WorkflowNode[];
export declare function loraOverrides(value: unknown, nodes: WorkflowNode[]): Record<string, LoraOverride>;
export declare function submitComfy(config: ComfySettings, prompt: string, negative: string, signal: AbortSignal, raw: FetchImage): Promise<string>;
export declare function pollComfy(baseUrl: string, id: string, stop: AbortSignal, limit: number, raw: FetchImage, check: () => void): Promise<{
    data: Uint8Array<ArrayBufferLike>;
    mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
    name: string;
}>;
