/** 只比较已授权的模型投影。隐藏字段和条件名称不会进入更新文本。 */
import type { Message } from '@deepseek-ai/dsh-llm';
import type { TurnHandle } from './contracts.ts';
import type { ModelProjection } from './types.ts';
export interface VisibleDynamics {
    readonly turnToken: string;
    readonly roleId: string;
    readonly generation: string;
    readonly projection: ModelProjection;
}
export declare function visibleDynamics(turn: TurnHandle | undefined): VisibleDynamics | undefined;
export declare function dynamicsUpdate(before: VisibleDynamics | undefined, turn: TurnHandle | undefined, history: readonly Message[]): {
    text: string;
    evidence: readonly Message[];
};
