import type { Context } from '@deepseek-ai/cordis';
export declare function pendingInstall(root: string): Promise<void> | undefined;
export declare const inject: string[];
export declare function apply(ctx: Context): void;
