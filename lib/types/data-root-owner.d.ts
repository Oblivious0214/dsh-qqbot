export declare function ownerFile(name: string): boolean;
/** The empty SQLite file supplies an OS lock. Never unlink its inode during cleanup. */
export declare function acquireDataRoot(root: string, profile: string): (() => void) | undefined;
export declare function acquireHostRoot(root: string, profile: string, pendingInstall: () => Promise<void> | undefined, warn: (error: unknown) => void): (() => void) | undefined;
