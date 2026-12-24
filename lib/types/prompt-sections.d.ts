import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt';
import type { PromptPart } from './prompt.ts';
import type { QqbotRegistryStore } from './registry.ts';
export declare function hostVersion(): string | undefined;
export declare function supportsScopedSections(version: string | undefined): boolean;
interface ActiveSection {
    order: number;
    text: string;
}
/** 只认仍在模型历史里的准入结果。旧 complete 到分段的整体失效通知由宿主负责。 */
export declare function admittedSections(session: Agent['session']): Map<string, ActiveSection>;
export declare function installScopedSections(ctx: Context, store: QqbotRegistryStore, assemble: (input: AssembleContext) => PromptPart[]): void;
export {};
