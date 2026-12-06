import type { Context } from '@deepseek-ai/cordis';
import type { ImageTurn } from './context.ts';
import { type ImagePrompts } from './rewrite.ts';
import { withImageNetwork } from './network.ts';
import { type Backend, type ComfySettings, type HamuJobSettings } from './types.ts';
import type { AspectRatio, ImageJobView, ImageSettings } from './types.ts';
type Attachments = Context['attachments'];
type Ref = Awaited<ReturnType<Attachments['saveImage']>>;
type Phase = 'confirm' | 'dismissed' | 'rewriting' | 'submitting' | 'polling' | 'paused' | 'ready' | 'failed' | 'unknown';
export interface ImageJob extends ImageTurn {
    rewriteRaw?: string;
    errorSafe?: true;
    id: string;
    backend: Backend;
    relay?: ImageSettings['openai-images'];
    hamubox?: HamuJobSettings;
    model?: string;
    size?: readonly [number, number];
    prompts?: ImagePrompts;
    submittedPrompt?: string;
    comfy?: Pick<ComfySettings, 'baseUrl'>;
    role: string;
    roleId?: string;
    phase: Phase;
    ratio: AspectRatio;
    proxy: string;
    generation: string;
    remoteId?: string | undefined;
    attachment?: Ref;
    error?: string;
}
export declare function needsConfirmation(job: ImageJob): boolean;
type WorkerDeps = {
    network?: typeof withImageNetwork;
    warn(error: unknown): void;
};
type ImageRewrite = {
    run(signal: AbortSignal): Promise<ImagePrompts | undefined>;
    signal: AbortSignal;
    beforeSubmit(): Promise<void>;
};
export declare class ImageJobs {
    private readonly attachments;
    private readonly deps;
    private readonly file;
    private readonly jobs;
    private readonly pendingComfy;
    private readonly active;
    private stopped;
    private purged;
    private readonly network;
    private readonly workers;
    constructor(dir: string, attachments: Attachments, deps: WorkerDeps);
    private write;
    private save;
    forSession(session: string): ImageJob[];
    view(job: ImageJob, generation: string | undefined): ImageJobView;
    create(owner: ImageTurn, role: string, roleId: string | undefined, settings: ImageSettings, generation: string): {
        job: ImageJob;
        fresh: boolean;
    };
    launch(job: ImageJob, imageKey: string, guard: () => void, rewrite?: ImageRewrite): boolean;
    regenerate(job: ImageJob, key: string, guard: () => void): boolean;
    private track;
    confirm(job: ImageJob, action: 'submit' | 'dismiss', key: string | undefined, valid: boolean, guard?: () => void): boolean;
    private work;
    readImage(job: ImageJob, signal: AbortSignal): Promise<import("@deepseek-ai/dsh-attachment").StoredImageAttachment> | undefined;
    pauseGeneration(generation: string): void;
    dispose(purge?: boolean): Promise<void>;
}
export declare class SubmissionRejected extends Error {
}
export {};
