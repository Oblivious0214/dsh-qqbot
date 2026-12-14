/** Standing qqbot composition; every agent owns its scoped tool and frozen turn. */
import type { Context } from '@deepseek-ai/cordis';
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt';
export declare const name = "qqbot-role-dynamics";
export declare const inject: string[];
/** PTC 根只列出 run_code。QQ 预设仅补回本步已登记的能力。 */
export declare function toolDeclaration(ctx: Context, input: AssembleContext): string;
export declare function apply(ctx: Context): void;
