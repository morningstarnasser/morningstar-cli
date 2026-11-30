export interface ComputerCommandResult {
    code: number;
    output: string;
}
export declare function computerCommand(args: string[], cwd?: string): Promise<ComputerCommandResult>;
export declare function runComputerCli(args: string[]): Promise<number>;
//# sourceMappingURL=computer-cli.d.ts.map