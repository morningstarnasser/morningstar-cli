export type WorkspaceDiff = {
    kind: "ready";
    added: number;
    removed: number;
    binary: number;
} | {
    kind: "loading" | "none" | "unborn" | "unavailable";
};
/** NUL records also support tabs/newlines in filenames and Git's rename records. */
export declare function parseNumstat(output: string): WorkspaceDiff;
/** Read-only net working-tree diff against HEAD: staged + unstaged, no double count. */
export declare function readWorkspaceDiff(cwd: string, signal?: AbortSignal): Promise<WorkspaceDiff>;
export declare function workspaceName(cwd: string): string;
export declare function sessionDuration(start: number, now?: number): string;
export declare function diffLabel(diff: WorkspaceDiff): string;
//# sourceMappingURL=workspace-status.d.ts.map