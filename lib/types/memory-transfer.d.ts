export type MemoryEntry = {
    name: string;
    memory: string;
};
export declare function sealMemories(rows: readonly MemoryEntry[], password: string): Promise<{
    format: string;
    version: number;
    salt: string;
    iv: string;
    ciphertext: string;
}>;
export declare function openMemories(file: unknown, password: string): Promise<MemoryEntry[]>;
