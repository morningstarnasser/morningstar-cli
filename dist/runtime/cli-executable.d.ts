export interface CliExecutable {
    file: string;
    args: string[];
}
/** PATH plus documented per-user install locations; never search the workspace. */
export declare function findCliExecutable(bin: string, options?: {
    env?: NodeJS.ProcessEnv;
    platform?: string;
    home?: string;
    usable?: (path: string) => boolean;
}): CliExecutable | undefined;
export declare function cliInvocation(bin: string, args: string[]): CliExecutable;
//# sourceMappingURL=cli-executable.d.ts.map