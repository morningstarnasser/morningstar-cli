import type { CliExecutable } from "../runtime/cli-executable.js";
export interface ClaudeModelInfo {
    value: string;
    displayName: string;
    description: string;
    resolvedModel?: string;
}
/** Same initialize catalog exposed by the vendor SDK's supportedModels(). */
export declare function parseClaudeModels(value: unknown): ClaudeModelInfo[];
/** No user prompt/model inference: only a bounded, tool-free control handshake. */
export declare function discoverClaudeModels(executable: CliExecutable, timeoutMs?: number): Promise<ClaudeModelInfo[]>;
//# sourceMappingURL=claude-model-catalog.d.ts.map