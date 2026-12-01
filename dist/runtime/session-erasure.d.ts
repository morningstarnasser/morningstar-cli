export declare const validSessionId: (id: string) => boolean;
export declare function isSessionForgotten(id?: string, base?: string): boolean;
interface Change {
    file: string;
    before: string;
    after?: string;
}
export interface ErasurePlan {
    id: string;
    ids: string[];
    includeMemory: boolean;
    changes: Change[];
    legacyRecords: number;
    base: string;
}
/** Build and validate the complete local scope before changing any file. */
export declare function planSessionErasure(id: string, includeMemory?: boolean, base?: string): ErasurePlan;
export interface ErasureResult {
    complete: boolean;
    files: number;
    errors: string[];
    ids: string[];
    legacyRecords: number;
}
/** Minimal tombstones contain no conversation text; stale writers must not revive it. */
export declare function eraseSession(plan: ErasurePlan): ErasureResult;
export declare function waitForSessionIdle(busy: () => boolean, timeoutMs?: number): Promise<void>;
export {};
//# sourceMappingURL=session-erasure.d.ts.map