import type { ToolResult } from "../types.js";
export declare const CMUX_READ_ACTIONS: Set<string>;
export type CmuxExec = (argv: string[], signal?: AbortSignal) => Promise<string>;
/** No shell, implicit focused surface, arbitrary cmux command, script or cookie export. */
export declare function cmuxArguments(args: Record<string, unknown>): string[];
export declare function cmuxBrowser(args: Record<string, unknown>, signal?: AbortSignal, run?: CmuxExec): Promise<ToolResult>;
//# sourceMappingURL=cmux-browser.d.ts.map