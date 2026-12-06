interface SavedPath {
    path: string;
    existed: boolean;
    checksum?: string;
    expected?: string;
    expectedEmptyDirectory?: boolean;
}
interface Manifest {
    version: 1;
    stamp: string;
    state: 'prepared' | 'committed' | 'rolled-back';
    paths: SavedPath[];
    metadata: unknown;
}
export type TransactionFault = (stage: 'prepared' | 'changed' | 'commit' | 'committed' | 'rollback') => void;
export declare function inside(root: string, path: string): string;
/** A single plugin instance owns each domain and at most one open transaction. */
export declare class TransactionDomain {
    readonly root: string;
    readonly domain: string;
    private active;
    private pending;
    private ready;
    constructor(root: string, domain: string);
    reload(): void;
    prepare(paths: readonly string[], metadata: unknown, fault?: TransactionFault): FileDataTransaction;
    opened(tx: FileDataTransaction): void;
    closed(tx: FileDataTransaction, terminal: boolean): void;
}
export declare class FileDataTransaction {
    private readonly root;
    readonly manifest: Manifest;
    private readonly fault;
    private readonly owner?;
    readonly dir: string;
    private constructor();
    static create(owner: TransactionDomain, paths: readonly string[], metadata: unknown, fault?: TransactionFault): FileDataTransaction;
    private persist;
    /** ROLE.md 的唯一预期新字节，防止失败恢复覆盖等待期间的外部手写修改。 */
    expectFile(path: string, text: string, newDirectory?: boolean): void;
    changed(): void;
    commit(): void;
    get committed(): boolean;
    rollback(): void;
    endAttempt(): void;
    static recover(root: string, domain: string, stamp?: string): void;
}
export {};
