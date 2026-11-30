import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
export const CMUX_READ_ACTIONS = new Set(["status", "workspaces", "panes", "surfaces", "identify", "snapshot", "url", "text"]);
const ACTIONS = new Set([...CMUX_READ_ACTIONS, "navigate", "click", "fill", "press", "scroll", "back", "forward", "reload"]);
const execute = async (argv, signal) => {
    const { stdout } = await exec("cmux", argv, { encoding: "utf8", timeout: 20_000, maxBuffer: 512_000, signal });
    return stdout;
};
function str(args, key, max = 2000, empty = false) {
    const value = args[key];
    if (typeof value !== "string" || (!empty && !value.trim()) || value.length > max || value.includes("\0") || value.startsWith("--"))
        throw new Error(`Invalid ${key}.`);
    return value;
}
function ref(args, key) {
    const value = str(args, key, 80);
    if (!new RegExp(`^(?:${key}:[1-9][0-9]*|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, "i").test(value))
        throw new Error(`Invalid ${key} reference; use an observed UUID or ${key}:N.`);
    return value;
}
/** No shell, implicit focused surface, arbitrary cmux command, script or cookie export. */
export function cmuxArguments(args) {
    const action = str(args, "action", 30);
    if (!ACTIONS.has(action))
        throw new Error("Unsupported cmux browser action.");
    const flags = ["--json", "--id-format", "both"];
    if (action === "status")
        return [...flags, "browser", "status"];
    if (action === "workspaces")
        return [...flags, "list-workspaces"];
    if (action === "panes" || action === "surfaces") {
        return [...flags, action === "panes" ? "list-panes" : "list-pane-surfaces", "--workspace", ref(args, "workspace"), ...(args.pane ? ["--pane", ref(args, "pane")] : [])];
    }
    const surface = ref(args, "surface");
    if (action === "identify")
        return [...flags, "identify", "--surface", surface, ...(args.workspace ? ["--workspace", ref(args, "workspace")] : [])];
    // Text mode returns the DOM snapshot alone; JSON mode also serializes the
    // entire page HTML (often megabytes of inline scripts).
    const base = ["browser", "--surface", surface];
    if (action === "snapshot")
        return [...base, "snapshot", "--compact"];
    if (action === "url")
        return [...base, "url"];
    if (action === "text")
        return [...base, "get", "text", "body"];
    if (action === "navigate") {
        const url = str(args, "url", 8192);
        const parsed = new URL(url);
        if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password)
            throw new Error("Use an http(s) URL without embedded credentials.");
        return [...base, "navigate", url, "--snapshot-after"];
    }
    // Snapshot labels use [ref=eN]; cmux actions accept @eN, not CSS [ref=eN].
    const selector = () => str(args, "selector").replace(/^\[ref=(e\d+)\]$/, "@$1");
    if (action === "click")
        return [...base, "click", "--selector", selector(), "--snapshot-after"];
    if (action === "fill")
        return [...base, "fill", "--selector", selector(), "--text", str(args, "text", 16000, true), "--snapshot-after"];
    if (action === "press")
        return [...base, "press", "--key", str(args, "key", 80), "--snapshot-after"];
    if (action === "scroll") {
        if (!Number.isSafeInteger(args.dy) || Math.abs(args.dy) > 5000)
            throw new Error("dy must be an integer between -5000 and 5000.");
        return [...base, "scroll", "--dy", String(args.dy), "--snapshot-after"];
    }
    return [...base, action, "--snapshot-after"];
}
export async function cmuxBrowser(args, signal, run = execute) {
    try {
        let argv = cmuxArguments(args);
        if (args.surface && args.action !== "identify") {
            const identity = JSON.parse(await run(cmuxArguments({ action: "identify", surface: args.surface, workspace: args.workspace }), signal)).caller;
            if (!identity?.is_browser_surface || typeof identity.surface_id !== "string")
                throw new Error("The selected surface is not an identified browser.");
            if (args.workspace && ![identity.workspace_id?.toLowerCase(), identity.workspace_ref].includes(String(args.workspace).toLowerCase()))
                throw new Error("Surface does not belong to the requested workspace.");
            if (![identity.surface_id.toLowerCase(), identity.surface_ref].includes(String(args.surface).toLowerCase()))
                throw new Error("cmux returned a different surface; action not executed.");
            argv = cmuxArguments({ ...args, surface: identity.surface_id });
        }
        const raw = await run(argv, signal);
        const parsed = argv.includes("--json") ? JSON.parse(raw) : undefined;
        if (parsed?.ok === false || parsed?.error)
            throw new Error(JSON.stringify(parsed.error ?? parsed));
        if (args.action === "identify" && !parsed?.caller?.surface_id)
            throw new Error("Requested surface was not found. Re-list surfaces in the requested workspace; never switch silently to the focused window.");
        // cmux includes raw script-heavy HTML beside its usable DOM snapshot. Keep
        // the snapshot/URL/title, not script payloads that swamp a local model.
        const output = parsed === undefined ? raw : JSON.stringify(args.action === "identify" ? { target: parsed.caller, socket_path: parsed.socket_path } : parsed, (key, value) => key === "html" ? undefined : value, 2);
        return { tool: "cmux_browser", success: true, result: output.slice(0, 24000) + (output.length > 24000 ? "\n[truncated]" : "") };
    }
    catch (error) {
        const failure = error;
        const detail = (failure.stderr || failure.message).slice(0, 2000);
        const hint = failure.code === "ENOENT" ? "cmux CLI nicht installiert oder nicht im PATH."
            : /socket not found|ECONNREFUSED/i.test(detail) ? "cmux-Steuersocket nicht erreichbar. App und Settings > Automation > Socket Control prüfen; keine Oberfläche wurde bedient."
                : "cmux-Aufruf fehlgeschlagen; keinen erfolgreichen Browserzustand daraus ableiten.";
        return { tool: "cmux_browser", success: false, result: `${hint}\n${detail}` };
    }
}
//# sourceMappingURL=cmux-browser.js.map