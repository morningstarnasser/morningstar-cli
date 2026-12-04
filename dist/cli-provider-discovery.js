import { findCliExecutable } from "./runtime/cli-executable.js";
export { findCliExecutable } from "./runtime/cli-executable.js";
import { readFileSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { listCodexModels, refreshCodexModels } from "./providers/codex-cli.js";
import { discoverClaudeModels } from "./providers/claude-model-catalog.js";
// Only known, reviewed protocols are executed. Finding an arbitrary executable
// does not prove it can be used as a model backend.
export const CLI_PROVIDERS = [
    { id: "claude-cli", bin: "claude", label: "Claude CLI", bridge: "existing" },
    { id: "codex-cli", bin: "codex", label: "Codex CLI", bridge: "existing" },
    { id: "opencode", bin: "opencode", label: "OpenCode", bridge: "existing" },
    { id: "agy-cli", bin: "agy", label: "AGY · Antigravity", bridge: "text" },
    { id: "gemini-cli", bin: "gemini", label: "Gemini CLI", bridge: "text" },
    { id: "kimi-cli", bin: "kimi", label: "Kimi CLI", bridge: "text" },
    { id: "qwen-cli", bin: "qwen", label: "Qwen Code", bridge: "text" },
    { id: "droid-cli", bin: "droid", label: "Droid", bridge: "unsupported" },
    ...["cline", "amp", "hermes", "aider", "goose", "copilot", "openhands", "cn", "blackbox", "cursor-agent", "auggie", "crush", "vibe", "cody"].map(bin => ({
        id: `${bin}-cli`, bin, label: bin === "cn" ? "Continue CLI" : `${bin[0].toUpperCase()}${bin.slice(1)} CLI`, bridge: "unsupported",
    })),
];
export const cliProvider = (id) => CLI_PROVIDERS.find(item => item.id === id);
export const safeCliModel = (s) => s.length <= 256 && /^[a-zA-Z0-9][a-zA-Z0-9._:/@+~-]*$/.test(s);
export function parseCliModelTable(text) {
    return [...new Set(text.split(/\r?\n/).flatMap(line => {
            const match = /^\s*([\w][\w.:/@+~-]*)\s{2,}|^([\w][\w.:/@+~-]*)\t/.exec(line);
            const id = match?.[1] ?? match?.[2];
            return id && safeCliModel(id) ? [id] : [];
        }))].slice(0, 2000);
}
/** Local aliases, not API credentials, are the only values exported here. */
export function configuredCliModels(provider, raw) {
    if (raw.length > 2 * 1024 * 1024)
        return [];
    let ids = [];
    if (provider === "kimi-cli") {
        ids = raw.split(/\r?\n/).flatMap(line => {
            const m = /^\[models\.(?:"([^"\\]+)"|'([^']+)'|([\w-]+))\]\s*$/.exec(line);
            return m ? [m[1] ?? m[2] ?? m[3]] : [];
        });
    }
    else if (provider === "qwen-cli") {
        try {
            const settings = JSON.parse(raw), auth = settings.security?.auth?.selectedType;
            // Other auth families require a different CLI login/configuration.
            const models = settings.modelProviders?.[auth];
            if (Array.isArray(models))
                ids = models.map(m => m?.id).filter(m => typeof m === "string");
        }
        catch {
            return [];
        }
    }
    return [...new Set(ids.filter(safeCliModel))].slice(0, 2000).map(m => `${provider}/${m}`);
}
function localModels(provider) {
    try {
        const file = provider === "kimi-cli" ? join(process.env.KIMI_CODE_HOME || join(homedir(), ".kimi-code"), "config.toml") : join(homedir(), ".qwen", "settings.json");
        if (statSync(file).size > 2 * 1024 * 1024)
            return [];
        return configuredCliModels(provider, readFileSync(file, "utf8"));
    }
    catch {
        return [];
    }
}
export const probeCli = async (exe, args) => promisify(execFile)(exe.file, [...exe.args, ...args], {
    cwd: tmpdir(), timeout: 12_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", CI: "1" },
});
let inventory;
let inFlight;
export const cliModelDisplayName = (model) => inventory?.find(p => p.id === "claude-cli")?.modelInfo?.[model]?.displayName;
export function getCliInventory() {
    // Synchronous presence-only bootstrap keeps imports and startup offline/cheap.
    return inventory ?? CLI_PROVIDERS.flatMap(p => {
        const executable = findCliExecutable(p.bin);
        return executable ? [{ ...p, executable, state: p.bridge === "unsupported" ? "unsupported" : "installed",
                models: [], detail: "Noch nicht geprüft; Modellauswahl aktualisiert automatisch." }] : [];
    });
}
export function cliStatus(id) {
    const item = getCliInventory().find(p => p.id === id);
    if (!item)
        return cliProvider(id) ? "CLI nicht installiert" : undefined;
    return ({ installed: "CLI erkannt", authenticated: "angemeldet", "logged-out": "Login nötig", failed: "Prüfung fehlgeschlagen", unsupported: "Adapter fehlt" })[item.state];
}
export async function refreshCliProviders(options = {}) {
    if (inFlight)
        return inFlight;
    const find = options.find ?? findCliExecutable, probe = options.probe ?? probeCli;
    inFlight = (async () => {
        const next = await Promise.all(CLI_PROVIDERS.map(async (p) => {
            const executable = find(p.bin);
            if (!executable)
                return;
            const entry = { ...p, executable, state: "installed", models: [p.id], detail: "CLI installiert; Login und Kontingent prüft der Anbieter beim Aufruf." };
            if (p.bridge === "unsupported")
                return { ...entry, state: "unsupported", models: [], detail: "CLI erkannt. Für diese Schnittstelle gibt es noch keinen geprüften Modell-Adapter; direkt in der CLI nutzbar." };
            try {
                if (p.id === "claude-cli") {
                    const { stdout } = await probe(executable, ["auth", "status"]);
                    const auth = JSON.parse(stdout);
                    if (auth.loggedIn !== true)
                        return { ...entry, models: [], state: "logged-out", detail: "Mit claude auth login anmelden, danach Ctrl+R." };
                    entry.state = "authenticated";
                    const catalog = await (options.claudeModels ?? discoverClaudeModels)(executable);
                    const entries = catalog.map(model => [model.value === "default" ? p.id : `${p.id}/${model.value}`, model]);
                    entry.models = entries.map(([id]) => id);
                    entry.modelInfo = Object.fromEntries(entries);
                    entry.detail = catalog.length ? "Aktueller Katalog der Claude CLI, einschliesslich weiterer Versionen. Kontingent und Modellzugriff prüft der Anbieter beim Aufruf." : "Claude CLI meldet einen leeren Modellkatalog; Ctrl+R erneut prüfen.";
                }
                else if (p.id === "codex-cli") {
                    const r = await probe(executable, ["login", "status"]);
                    if (!/logged in/i.test(r.stdout + r.stderr))
                        throw new Error("login");
                    entry.state = "authenticated";
                    refreshCodexModels();
                    entry.models = [p.id, ...(options.codexModels?.() ?? listCodexModels().map(m => m.slug)).filter(safeCliModel).map(m => `${p.id}/${m}`)];
                    entry.detail = "Standardmodell plus Codex-eigener lokaler Modellkatalog (wird von Codex gepflegt).";
                }
                else if (p.id === "agy-cli") {
                    const { stdout } = await probe(executable, ["models"]);
                    entry.models = parseCliModelTable(stdout).map(m => `${p.id}/${m}`);
                    entry.detail = "Aktuell von agy models für dieses Konto gemeldet; Kontingent erst beim Aufruf geprüft.";
                }
                else if (p.id !== "opencode") {
                    const { stdout } = await probe(executable, ["--help"]);
                    const required = p.id === "kimi-cli" ? "--agent-file" : p.id === "qwen-cli" ? "--core-tools" : "--policy";
                    if (!stdout.includes(required))
                        throw new Error("protocol");
                    if (p.id === "kimi-cli" || p.id === "qwen-cli")
                        entry.models.push(...(options.localModels ?? localModels)(p.id));
                    entry.detail = "Standardmodell der CLI; folgt deren Konfiguration ohne feste Modell-ID. Login/Kontingent noch nicht geprüft.";
                }
            }
            catch (error) {
                // Never expose subprocess stderr: it may contain credentials or account data.
                const diagnostic = `${error?.stderr ?? ""} ${error?.stdout ?? ""}`;
                const loginRequired = /(?:please sign in|not logged in|logged out|unauthenticated|authentication required|"loggedIn"\s*:\s*false)/i.test(diagnostic);
                entry.state = loginRequired ? "logged-out" : "failed";
                entry.models = [];
                entry.detail = loginRequired
                    ? `${p.label}: zuerst in der Anbieter-CLI anmelden, danach Ctrl+R.`
                    : `${p.label}: Anmeldung, Verbindung oder CLI-Version prüfen; Ctrl+R wiederholt die Erkennung.`;
            }
            return entry;
        }));
        inventory = next.filter((item) => Boolean(item));
        return inventory;
    })();
    try {
        return await inFlight;
    }
    finally {
        inFlight = undefined;
    }
}
export function clearCliInventory() { inventory = undefined; }
//# sourceMappingURL=cli-provider-discovery.js.map