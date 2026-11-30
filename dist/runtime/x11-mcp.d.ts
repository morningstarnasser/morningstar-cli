import type { MCPToolCallResult } from "../mcp-client.js";
type Run = (binary: string, args: string[]) => Promise<Buffer>;
/** X11 only. Tokens bind one input to an observed window/PID/geometry for 30s. */
export declare class X11Computer {
    private execute;
    private now;
    private snapshots;
    constructor(execute?: Run, now?: () => number);
    private state;
    call(name: string, args: Record<string, unknown>): Promise<MCPToolCallResult>;
}
export declare function serveX11MCP(): Promise<void>;
export {};
//# sourceMappingURL=x11-mcp.d.ts.map