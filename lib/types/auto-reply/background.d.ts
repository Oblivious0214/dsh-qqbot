/** Optional host timers for an extension explicitly enabled in one QQ session. */
export type BackgroundCloseReason = 'disposed' | 'unavailable' | 'error' | 'reset';
export interface BackgroundReplyHooks {
    delaySeconds(): number | null;
    wake(send: (text: string, summary: string) => void): void;
    userInput(): void;
    closed(reason: BackgroundCloseReason): void;
}
export interface BackgroundReplyHandle {
    reschedule(): void;
    dueAt(): number | undefined;
    dispose(): void;
}
export declare class BackgroundReplies {
    private readonly port;
    private readonly sessions;
    constructor(port: {
        available(id: string): {
            allowed: boolean;
            busy: boolean;
        };
        ordinaryEnabled(id: string): boolean;
        send(id: string, text: string, summary: string): void;
        cancelPending(id: string): void;
        warn(error: unknown): void;
    });
    owns(id: string): boolean;
    open(id: string, hooks: BackgroundReplyHooks): BackgroundReplyHandle;
    busy(id: string): void;
    idle(id: string): void;
    userInput(id: string): void;
    close(id: string, reason?: BackgroundCloseReason): void;
    clear(reason?: BackgroundCloseReason): void;
}
