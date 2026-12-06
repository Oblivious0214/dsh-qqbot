import type { Agent } from '@deepseek-ai/dsh-agent';
import type { HistoryHost } from '../role-dynamics/host-history.ts';
import type { HistoryEvent } from '../role-dynamics/history.ts';
export interface ImageInput {
    request: string;
    sceneHint: string;
    recentMessages: {
        role: 'user' | 'assistant';
        text: string;
    }[];
    character: {
        name: string;
        appearance: string;
        loraTriggers?: string;
    };
}
export interface ImageTurn {
    session: string;
    turn: number;
    startSeq: number;
    userMessageId: string;
    userMessageSeq: number;
}
export declare function readImageHistory(query: HistoryHost['sessionQuery'], agent: Agent): Promise<{
    events: HistoryEvent[];
    visible: Set<number>;
    replaced: Set<number>;
}>;
export declare function findImageTurn(events: readonly HistoryEvent[], owner: ImageTurn, replaced?: Set<number>): boolean;
export declare function captureImageInput(session: string, history: Pick<Awaited<ReturnType<typeof readImageHistory>>, 'events' | 'visible'>, sceneHint: string): {
    owner: ImageTurn;
    input: Omit<ImageInput, 'character'>;
} | undefined;
