import { findCliExecutable, type CliExecutable } from "./runtime/cli-executable.js";
export { findCliExecutable, type CliExecutable } from "./runtime/cli-executable.js";
import { discoverClaudeModels, type ClaudeModelInfo } from "./providers/claude-model-catalog.js";
export declare const CLI_PROVIDERS: readonly [{
    readonly id: "claude-cli";
    readonly bin: "claude";
    readonly label: "Claude CLI";
    readonly bridge: "existing";
}, {
    readonly id: "codex-cli";
    readonly bin: "codex";
    readonly label: "Codex CLI";
    readonly bridge: "existing";
}, {
    readonly id: "opencode";
    readonly bin: "opencode";
    readonly label: "OpenCode";
    readonly bridge: "existing";
}, {
    readonly id: "agy-cli";
    readonly bin: "agy";
    readonly label: "AGY · Antigravity";
    readonly bridge: "text";
}, {
    readonly id: "gemini-cli";
    readonly bin: "gemini";
    readonly label: "Gemini CLI";
    readonly bridge: "text";
}, {
    readonly id: "kimi-cli";
    readonly bin: "kimi";
    readonly label: "Kimi CLI";
    readonly bridge: "text";
}, {
    readonly id: "qwen-cli";
    readonly bin: "qwen";
    readonly label: "Qwen Code";
    readonly bridge: "text";
}, {
    readonly id: "droid-cli";
    readonly bin: "droid";
    readonly label: "Droid";
    readonly bridge: "unsupported";
}, ...{
    id: string;
    bin: string;
    label: string;
    bridge: string;
}[]];
export declare const cliProvider: (id: string) => {
    id: string;
    bin: string;
    label: string;
    bridge: string;
} | {
    readonly id: "claude-cli";
    readonly bin: "claude";
    readonly label: "Claude CLI";
    readonly bridge: "existing";
} | {
    readonly id: "codex-cli";
    readonly bin: "codex";
    readonly label: "Codex CLI";
    readonly bridge: "existing";
} | {
    readonly id: "opencode";
    readonly bin: "opencode";
    readonly label: "OpenCode";
    readonly bridge: "existing";
} | {
    readonly id: "agy-cli";
    readonly bin: "agy";
    readonly label: "AGY · Antigravity";
    readonly bridge: "text";
} | {
    readonly id: "gemini-cli";
    readonly bin: "gemini";
    readonly label: "Gemini CLI";
    readonly bridge: "text";
} | {
    readonly id: "kimi-cli";
    readonly bin: "kimi";
    readonly label: "Kimi CLI";
    readonly bridge: "text";
} | {
    readonly id: "qwen-cli";
    readonly bin: "qwen";
    readonly label: "Qwen Code";
    readonly bridge: "text";
} | {
    readonly id: "droid-cli";
    readonly bin: "droid";
    readonly label: "Droid";
    readonly bridge: "unsupported";
} | undefined;
export interface CliInventoryEntry {
    id: string;
    bin: string;
    label: string;
    executable: CliExecutable;
    state: "installed" | "authenticated" | "logged-out" | "failed" | "unsupported";
    models: string[];
    detail: string;
    modelInfo?: Record<string, ClaudeModelInfo>;
}
export declare const safeCliModel: (s: string) => boolean;
export declare function parseCliModelTable(text: string): string[];
/** Local aliases, not API credentials, are the only values exported here. */
export declare function configuredCliModels(provider: string, raw: string): string[];
export type CliProbe = (exe: CliExecutable, args: string[]) => Promise<{
    stdout: string;
    stderr: string;
}>;
export declare const probeCli: CliProbe;
export declare const cliModelDisplayName: (model: string) => string | undefined;
export declare function getCliInventory(): CliInventoryEntry[];
export declare function cliStatus(id: string): string | undefined;
export declare function refreshCliProviders(options?: {
    find?: typeof findCliExecutable;
    probe?: CliProbe;
    codexModels?: () => string[];
    localModels?: (provider: string) => string[];
    claudeModels?: typeof discoverClaudeModels;
}): Promise<CliInventoryEntry[]>;
export declare function clearCliInventory(): void;
//# sourceMappingURL=cli-provider-discovery.d.ts.map