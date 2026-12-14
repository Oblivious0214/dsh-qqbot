/** Shared data contracts; this file has no host or Node dependencies. */
import type { ModelProjection, StateValue, Values } from './types.ts';
export interface Target {
    sessionId: string;
    roleId: string;
}
export interface Snapshot extends Target {
    progressId: string;
    generation: string;
    revision: number;
    configRevision: string;
    dataEpoch: string;
    values: Values;
}
export interface SourceHandle {
    readonly token: string;
    readonly name: string;
}
export interface Operation {
    operationId: string;
    baseRevision: number;
    configRevision: string;
    dataEpoch: string;
    source: SourceHandle;
    progressId: string;
    generation: string;
    changes: {
        name: string;
        value: StateValue;
    }[];
}
export type CommitStatus = 'committed' | 'no-change' | 'discarded' | 'conflict' | 'pending';
export interface CommitResult {
    status: CommitStatus;
    snapshot: Snapshot;
    error?: string;
}
/** 上一轮结算所用的 Native 调用。仅在本次读出时生成，不持久化，也不写入提示词。 */
export interface SettledCall {
    readonly field: string;
    readonly callId: string;
    readonly assistantId: string;
    readonly resultId: string;
}
export interface TurnHandle {
    readonly token: string;
    readonly snapshot: Snapshot;
    readonly projection: ModelProjection;
    readonly source: SourceHandle;
    readonly settled?: readonly SettledCall[];
    /** 上一轮工具曾提出其他值，但最后仍停在原值。下一轮只澄清这些可见字段。 */
    readonly corrections?: readonly string[];
}
