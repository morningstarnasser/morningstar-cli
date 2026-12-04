import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const validModel = (value) => typeof value === "string"
    && value.length <= 256 && /^[a-zA-Z0-9][a-zA-Z0-9._:/@+~-]*(?:\[1m\])?$/.test(value);
const label = (value, fallback = "") => typeof value === "string"
    ? value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ").slice(0, 240).trim() || fallback : fallback;
/** Same initialize catalog exposed by the vendor SDK's supportedModels(). */
export function parseClaudeModels(value) {
    if (!Array.isArray(value) || value.length > 2000)
        throw new Error("Claude CLI: invalid model catalog.");
    const seen = new Set();
    return value.flatMap(item => {
        if (!item || !validModel(item.value) || seen.has(item.value))
            return [];
        seen.add(item.value);
        return [{ value: item.value, displayName: label(item.displayName, item.value), description: label(item.description),
                ...(validModel(item.resolvedModel) ? { resolvedModel: item.resolvedModel } : {}) }];
    });
}
/** No user prompt/model inference: only a bounded, tool-free control handshake. */
export async function discoverClaudeModels(executable, timeoutMs = 12_000) {
    const root = mkdtempSync(join(tmpdir(), "morningstar-claude-models-"));
    const requestId = randomUUID();
    const args = ["--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
        "--no-session-persistence", "--tools", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
        "--setting-sources", "", "--disable-slash-commands", "--permission-mode", "dontAsk"];
    const child = spawn(executable.file, [...executable.args, ...args], {
        cwd: root, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32",
        env: { ...process.env, NO_COLOR: "1", CI: "1" },
    });
    const closed = new Promise(resolve => child.once("close", () => resolve()));
    let timer;
    child.stdout.setEncoding("utf8");
    child.stderr.resume(); // Account paths/tokens from stderr must never reach the picker.
    child.stdin.on("error", () => { });
    try {
        return await new Promise((resolve, reject) => {
            let buffer = "", total = 0;
            timer = setTimeout(() => reject(new Error("Claude CLI: model catalog timed out.")), timeoutMs);
            child.once("error", () => reject(new Error("Claude CLI: model catalog process failed.")));
            child.once("close", () => reject(new Error("Claude CLI: model catalog unavailable.")));
            child.stdout.on("data", (chunk) => {
                total += Buffer.byteLength(chunk);
                if (total > 2 * 1024 * 1024) {
                    reject(new Error("Claude CLI: model catalog exceeds limit."));
                    return;
                }
                buffer += chunk;
                const lines = buffer.split("\n");
                buffer = lines.pop() ?? "";
                for (const line of lines) {
                    if (!line.trim())
                        continue;
                    try {
                        const event = JSON.parse(line);
                        if (event.type === "control_request")
                            throw new Error("Unexpected request during catalog discovery.");
                        if (event.type !== "control_response" || event.response?.request_id !== requestId)
                            continue;
                        if (event.response.subtype !== "success")
                            throw new Error("Catalog request failed.");
                        resolve(parseClaudeModels(event.response.response?.models));
                    }
                    catch {
                        reject(new Error("Claude CLI: invalid model catalog response."));
                        return;
                    }
                }
            });
            child.stdin.write(JSON.stringify({ type: "control_request", request_id: requestId, request: { subtype: "initialize" } }) + "\n");
        });
    }
    finally {
        if (timer)
            clearTimeout(timer);
        if (child.pid && child.exitCode === null && child.signalCode === null) {
            if (process.platform === "win32")
                spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 5000 });
            else {
                try {
                    process.kill(-child.pid, "SIGKILL");
                }
                catch {
                    child.kill("SIGKILL");
                }
            }
        }
        await closed;
        rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
}
//# sourceMappingURL=claude-model-catalog.js.map