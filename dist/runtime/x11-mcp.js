import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
const exec = promisify(execFile);
const run = async (binary, args) => (await exec(binary, args, { encoding: "buffer", timeout: 10_000, maxBuffer: 3_000_000 })).stdout;
const text = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const windowId = (value) => {
    if (typeof value !== "string" || !/^(?:0x[0-9a-f]{1,16}|[1-9][0-9]{0,15})$/i.test(value))
        throw new Error("Use an observed numeric/hex window ID.");
    return value;
};
/** X11 only. Tokens bind one input to an observed window/PID/geometry for 30s. */
export class X11Computer {
    execute;
    now;
    snapshots = new Map();
    constructor(execute = run, now = Date.now) {
        this.execute = execute;
        this.now = now;
    }
    async state(window) {
        const pid = Number((await this.execute("/usr/bin/xdotool", ["getwindowpid", window])).toString().trim());
        const geometry = (await this.execute("/usr/bin/xdotool", ["getwindowgeometry", "--shell", window])).toString();
        const values = Object.fromEntries(geometry.split(/\r?\n/).flatMap(line => /^([A-Z]+)=(-?\d+)$/.test(line) ? [line.split("=")] : []));
        const result = { window, pid, x: Number(values.X), y: Number(values.Y), width: Number(values.WIDTH), height: Number(values.HEIGHT) };
        if (!Number.isSafeInteger(pid) || pid <= 0 || ![result.x, result.y, result.width, result.height].every(Number.isSafeInteger) || result.width < 1 || result.height < 1 || result.width > 4096 || result.height > 4096)
            throw new Error("Window geometry/PID unavailable or exceeds 4096 pixels.");
        return result;
    }
    async call(name, args) {
        if (name === "list_windows") {
            const raw = (await this.execute("/usr/bin/wmctrl", ["-lpG"])).toString();
            return text({ windows: raw.slice(0, 24000), columns: "window-id desktop pid x y width height host title", note: "Only X11 windows; snapshot the exact window before input." });
        }
        if (name === "snapshot") {
            const window = windowId(args.window);
            const before = await this.state(window);
            const image = await this.execute("/usr/bin/import", ["-window", window, "png:-"]);
            if (image.length > 2_000_000 || !image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
                throw new Error("Screenshot missing, invalid or exceeds 2 MB.");
            if (image.length < 24 || image.readUInt32BE(16) !== before.width || image.readUInt32BE(20) !== before.height)
                throw new Error("Screenshot dimensions differ from the observed window.");
            if (JSON.stringify(before) !== JSON.stringify(await this.state(window)))
                throw new Error("Window changed during capture. Inspect again.");
            const id = randomUUID();
            if (this.snapshots.size >= 32)
                this.snapshots.clear();
            this.snapshots.set(id, { state: before, at: this.now() });
            return { content: [{ type: "text", text: JSON.stringify({ ...before, snapshot: id, imageWidth: image.readUInt32BE(16), imageHeight: image.readUInt32BE(20), coordinates: "unscaled window-local pixels", expiresInSeconds: 30 }) }, { type: "image", mimeType: "image/png", data: image.toString("base64") }] };
        }
        if (name !== "input")
            throw new Error("Unknown X11 tool.");
        const token = typeof args.snapshot === "string" ? args.snapshot : "";
        const snapshot = this.snapshots.get(token);
        this.snapshots.delete(token); // Failed inputs cannot be replayed either.
        if (!snapshot || this.now() - snapshot.at > 30_000)
            throw new Error("Missing, used or expired snapshot. Inspect the window again.");
        const window = windowId(args.window);
        if (window !== snapshot.state.window || JSON.stringify(await this.state(window)) !== JSON.stringify(snapshot.state))
            throw new Error("Window/PID/geometry changed. Input not sent.");
        let argv;
        if (args.action === "type") {
            if (typeof args.text !== "string" || !args.text.length || args.text.length > 4000 || /[\x00-\x08\x0b-\x1f]/.test(args.text))
                throw new Error("Invalid text (1–4000 characters).");
            argv = ["type", "--window", window, "--clearmodifiers", "--delay", "2", "--", args.text];
        }
        else if (args.action === "key") {
            if (typeof args.key !== "string" || !/^(?:(?:ctrl|alt|shift|super)\+)*(?:[a-z0-9]|Return|Escape|Tab|BackSpace|Delete|Home|End|Left|Right|Up|Down|Page_Up|Page_Down|space|F(?:[1-9]|1[0-2]))$/i.test(args.key))
                throw new Error("Unsupported single key/chord.");
            argv = ["key", "--window", window, "--clearmodifiers", args.key];
        }
        else if (args.action === "click" || args.action === "scroll") {
            const { x, y } = args;
            if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0 || x >= snapshot.state.width || y >= snapshot.state.height)
                throw new Error("Coordinates must be inside the observed window.");
            const button = args.action === "scroll" ? args.direction === "up" ? 4 : args.direction === "down" ? 5 : 0 : args.button ?? 1;
            if (![1, 2, 3, 4, 5].includes(button))
                throw new Error("Invalid button/direction.");
            argv = ["mousemove", "--window", window, String(x), String(y), "click", "--window", window, String(button)];
        }
        else
            throw new Error("Unsupported input action.");
        await this.execute("/usr/bin/xdotool", argv);
        return text({ delivered: true, verified: false, next: "Take a fresh snapshot and verify the requested result. Some apps ignore targeted X11 synthetic events; never claim completion from delivery alone." });
    }
}
export async function serveX11MCP() {
    if (process.platform !== "linux" || !process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
        throw new Error("Native computer control requires an X11 DISPLAY; Wayland is not supported.");
    const computer = new X11Computer();
    const tools = [
        { name: "list_windows", description: "List visible native X11 desktop windows and IDs (read only).", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
        { name: "snapshot", description: "Screenshot an exact observed native X11 window; returns one-use token required for input. Requires vision-capable model.", inputSchema: { type: "object", properties: { window: { type: "string" } }, required: ["window"], additionalProperties: false } },
        { name: "input", description: "One targeted X11 input using a fresh snapshot. Does not verify result; take a new snapshot afterwards. No free shell or process launch.", inputSchema: { type: "object", properties: { window: { type: "string" }, snapshot: { type: "string" }, action: { enum: ["click", "type", "key", "scroll"] }, x: { type: "integer" }, y: { type: "integer" }, text: { type: "string" }, key: { type: "string" }, button: { type: "integer", enum: [1, 2, 3] }, direction: { enum: ["up", "down"] } }, required: ["window", "snapshot", "action"], additionalProperties: false } },
    ];
    for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
        if (Buffer.byteLength(line) > 64000)
            throw new Error("MCP request exceeds 64 KB");
        let request;
        try {
            request = JSON.parse(line);
        }
        catch {
            continue;
        }
        if (!request || request.id === undefined)
            continue;
        let result;
        if (request.method === "initialize")
            result = { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "morningstar-x11", version: "1.0.0" } };
        else if (request.method === "tools/list")
            result = { tools };
        else if (request.method === "ping")
            result = {};
        else if (request.method === "tools/call") {
            try {
                result = await computer.call(request.params?.name, request.params?.arguments ?? {});
            }
            catch (error) {
                result = { isError: true, content: [{ type: "text", text: error.message }] };
            }
        }
        else {
            process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "Method not found" } }) + "\n");
            continue;
        }
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\n");
    }
}
//# sourceMappingURL=x11-mcp.js.map