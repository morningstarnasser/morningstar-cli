import type { MCPToolCallResult } from "../mcp-client.js";
import type { ImageAttachment } from "../types.js";
/** Snapshot bounded inline images only; never fetch MCP-supplied URLs or paths. */
export declare function attachMCPImages(response: MCPToolCallResult, cache?: string): {
    images: ImageAttachment[];
    warning: string;
};
//# sourceMappingURL=mcp-images.d.ts.map