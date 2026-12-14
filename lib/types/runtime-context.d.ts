/** DSH 的 runtime-context 是整份替换。首次和失去依据时交给宿主，
 * 平常的独立变化以 pre-step 上下文通知追加，避免一个字段替换其他状态。 */
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { type UserMessage } from '@deepseek-ai/dsh-llm';
import { type QqbotRegistryStore, type QqbotSession } from './registry.ts';
import type { TurnHandle } from './role-dynamics/contracts.ts';
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'qqbot-context-update': {
            kind: 'qqbot-context-update';
            form: 'notice';
            summary: string;
        };
    }
}
export declare function renderRuntime(store: QqbotRegistryStore, session: QqbotSession): string;
/** 只跟踪当前 Agent 的可见投影和证明它的消息。候选组装、被拒绝的步骤均不算准入。 */
export declare class RuntimeContext {
    private readonly agent;
    private readonly store;
    turn: TurnHandle | undefined;
    private base;
    private last;
    private pending;
    private readonly evidence;
    private checkedGeneration;
    private recovery;
    constructor(agent: Agent, store: QqbotRegistryStore);
    private frame;
    /** 两个 required provider 在溢出重试时仍会调用。基线未丢失时保持相同的宿主快照。 */
    runtime(): string;
    dynamics(): string;
    reset(): void;
    private checkHistory;
    observe(message: UserMessage): void;
    private adopt;
    propose(messages: readonly UserMessage[]): UserMessage | undefined;
}
export declare function runtimeFor(agent: Agent): RuntimeContext | undefined;
export declare function trackRuntime(ctx: Context, store: QqbotRegistryStore): void;
