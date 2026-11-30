import type { MorningstarSettings } from "./settings.js";
import type { MCPServerConfig } from "./mcp-client.js";
export declare const WINDOWS_MCP_VERSION = "0.9.0";
export declare const WINDOWS_TOOLS = "Snapshot,Screenshot,Click,Type,Scroll,Move,Shortcut,App,Wait,WaitFor,ControlStatus,DisplayInventory";
export interface ComputerEnvironment {
    platform: NodeJS.Platform;
    home: string;
    env: NodeJS.ProcessEnv;
    exists: (path: string) => boolean;
}
export declare const computerEnvironment: () => ComputerEnvironment;
export declare function browserCli(): string;
export declare function playwrightCli(): string;
export declare function windowsPython(e: ComputerEnvironment): string;
export declare function windowsModule(e: ComputerEnvironment): string;
export declare function browserExecutable(e: ComputerEnvironment): string | undefined;
export declare function detectDesktop(e: ComputerEnvironment): {
    backend: string;
    config?: MCPServerConfig;
    detail: string;
};
/** Product defaults are fixed executables, never repo-supplied commands or npx downloads. */
export declare function withComputerDefaults(settings: MorningstarSettings, e?: ComputerEnvironment): MorningstarSettings;
//# sourceMappingURL=computer-defaults.d.ts.map