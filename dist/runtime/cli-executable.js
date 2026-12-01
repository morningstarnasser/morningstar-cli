import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, win32 } from "node:path";
const NPM_ENTRIES = {
    claude: ["@anthropic-ai", "claude-code", "cli.js"], codex: ["@openai", "codex", "bin", "codex.js"],
    gemini: ["@google", "gemini-cli", "bundle", "gemini.js"], qwen: ["@qwen-code", "qwen-code", "cli.js"],
    opencode: ["opencode-ai", "bin", "opencode"], cline: ["cline", "bin", "cline"],
};
/** PATH plus documented per-user install locations; never search the workspace. */
export function findCliExecutable(bin, options = {}) {
    const env = options.env ?? process.env, platform = options.platform ?? process.platform;
    const home = options.home ?? homedir(), path = platform === "win32" ? win32 : { join, isAbsolute };
    const usable = options.usable ?? ((file) => {
        try {
            if (!statSync(file).isFile())
                return false;
            accessSync(file, platform === "win32" ? constants.F_OK : constants.X_OK);
            return true;
        }
        catch {
            return false;
        }
    });
    const override = env[`${bin.toUpperCase()}_BIN`];
    if (override && path.isAbsolute(override) && usable(override) && !/\.(?:cmd|bat|ps1)$/i.test(override))
        return { file: override, args: [] };
    const pathKey = Object.keys(env).find(k => k.toLowerCase() === "path") ?? "PATH";
    const dirs = [
        ...(env[pathKey] ?? "").split(platform === "win32" ? ";" : delimiter),
        ...[".local/bin", ".npm-global/bin", ".bun/bin", ".opencode/bin", ".kimi-code/bin", ".cargo/bin"].map(p => path.join(home, ...p.split("/"))),
        ...(platform === "win32" ? [
            env.APPDATA ? path.join(env.APPDATA, "npm") : path.join(home, "AppData", "Roaming", "npm"),
            path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agy", "bin"),
        ] : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]),
    ];
    for (const raw of new Set(dirs)) {
        const dir = raw.replace(/^"|"$/g, "");
        if (!path.isAbsolute(dir))
            continue;
        const native = path.join(dir, platform === "win32" ? `${bin}.exe` : bin);
        if (usable(native))
            return { file: native, args: [] };
        if (platform === "win32" && NPM_ENTRIES[bin]) {
            const entry = path.join(dir, "node_modules", ...NPM_ENTRIES[bin]);
            if (usable(entry))
                return { file: process.execPath, args: [entry] };
            // Recent Qwen packages renamed their entry point.
            const alternative = bin === "qwen" ? path.join(dir, "node_modules", "@qwen-code", "qwen-code", "cli-entry.js") : bin === "gemini" ? path.join(dir, "node_modules", "@google", "gemini-cli", "dist", "index.js") : "";
            if (alternative && usable(alternative))
                return { file: process.execPath, args: [alternative] };
        }
    }
}
export function cliInvocation(bin, args) {
    const executable = findCliExecutable(bin);
    if (!executable)
        throw new Error(`${bin} CLI not found. Install it or check PATH.`);
    return { file: executable.file, args: [...executable.args, ...args] };
}
//# sourceMappingURL=cli-executable.js.map