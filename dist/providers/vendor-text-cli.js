import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cliProvider, findCliExecutable } from "../cli-provider-discovery.js";
const BRIDGE_INSTRUCTIONS = "You are Morningstar's text model. Follow the supplied conversation. Native tools are disabled. When needed, emit Morningstar's textual tool protocol exactly as specified in the supplied system instructions; the caller executes those tools. Do not claim tool results without an actual tool result in the conversation.";
/** Each invocation has a fresh workspace; never load project hooks/config. */
export function prepareVendorInvocation(provider, model, messages, root, env = process.env) {
    const system = messages.filter(m => m.role === "system").map(m => m.content).join("\n\n");
    const prompt = messages.filter(m => m.role !== "system").map(m => `${m.role}: ${m.content}`).join("\n\n");
    const full = `${BRIDGE_INSTRUCTIONS}\n\n${system}\n\n${prompt}`;
    const modelArgs = model ? ["--model", model] : [];
    const childEnv = { ...env, NO_COLOR: "1", CI: "1" };
    const write = (name, content) => { const file = join(root, name); writeFileSync(file, content, { mode: 0o600 }); return file; };
    if (provider === "agy-cli") {
        const settings = { toolPermission: "strict", permissions: { deny: ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "mcp(*)"] } };
        return { args: ["--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands", "--settings", JSON.stringify(settings), ...modelArgs],
            input: JSON.stringify({ event: "user", message: { content: full } }) + "\n", env: childEnv };
    }
    if (provider === "kimi-cli") {
        const agent = write("morningstar-bridge.md", `---\nname: morningstar-bridge\ndescription: Text-only model bridge\ntools: []\nsubagents: []\n---\n${full}`);
        mkdirSync(join(root, "skills"));
        return { args: ["--agent-file", agent, "--skills-dir", join(root, "skills"), "--output-format", "stream-json", ...modelArgs, "-p", "Respond to the supplied conversation."], input: "", env: childEnv };
    }
    if (provider === "gemini-cli") {
        const policy = write("deny.toml", '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n');
        const settings = write("settings.json", JSON.stringify({ tools: { core: [] }, mcp: { allowed: [] }, hooksConfig: { enabled: false }, context: { fileName: "MORNINGSTAR-NO-CONTEXT.md" } }));
        return { args: ["--output-format", "stream-json", "--skip-trust", "--policy", policy, "--extensions", "none", ...modelArgs, "-p", "Respond to the supplied conversation."], input: full,
            env: { ...childEnv, GEMINI_CLI_SYSTEM_SETTINGS_PATH: settings, GEMINI_SYSTEM_MD: write("system.md", `${BRIDGE_INSTRUCTIONS}\n${system}`) } };
    }
    if (provider === "qwen-cli") {
        return { args: ["--safe-mode", "--core-tools", "morningstar_no_native_tools", "--max-tool-calls", "0", "--output-format", "stream-json", ...modelArgs, "-p", "Respond to the supplied conversation."], input: full, env: childEnv };
    }
    throw new Error("No verified text adapter for this CLI.");
}
/** Parse protocols incrementally; final summaries never duplicate streamed text. */
export function vendorEventParser(provider) {
    let emitted = false;
    return line => {
        if (!line.trim())
            return [];
        let event;
        try {
            event = JSON.parse(line);
        }
        catch {
            throw new Error(`${provider}: invalid JSON event.`);
        }
        if (provider === "agy-cli" && event.event === "init" && event.init?.permission_mode !== "strict") {
            throw new Error("AGY did not enable strict tool permissions; stopped.");
        }
        const kind = event.type ?? event.event;
        if (kind === "tool_use" || kind === "tool_call" || event.step_update?.step_type === "tool"
            || event.message?.content?.some?.((b) => b.type === "tool_use")) {
            throw new Error(`${provider}: native tool attempt blocked; Morningstar owns tool execution.`);
        }
        if (kind === "error" || event.is_error || event.result?.status && event.result.status !== "SUCCESS"
            || event.type === "result" && event.status === "error") {
            // Omit untrusted backend payloads (may contain tokens, paths, account data).
            throw new Error(`${provider}: request failed. Check the vendor CLI login, quota and model selection.`);
        }
        let text = "";
        if (provider === "agy-cli") {
            if (event.step_update?.step_type === "agent_response")
                text = event.step_update.text_delta ?? "";
            if (kind === "result" && !emitted)
                text = event.result?.response ?? "";
        }
        else if ((kind === "message" || !kind) && event.role === "assistant")
            text = event.content ?? "";
        else if (kind === "stream_event" && event.event?.delta?.type === "text_delta")
            text = event.event.delta.text ?? "";
        else if (kind === "content_block_delta" && event.delta?.type === "text_delta")
            text = event.delta.text ?? "";
        else if (kind === "assistant" && !emitted)
            text = (event.message?.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
        else if (kind === "result" && !emitted && typeof event.result === "string")
            text = event.result;
        else if (kind === "completion" && !emitted && typeof event.completion === "string")
            text = event.completion;
        if (typeof text !== "string" || !text)
            return [];
        emitted = true;
        return [{ type: "content", text }];
    };
}
export async function* vendorTextCliStream(provider, model, messages, signal) {
    const spec = cliProvider(provider), exe = spec && findCliExecutable(spec.bin);
    if (spec?.bridge === "unsupported")
        throw new Error(`${spec.label}: no verified model adapter for this CLI interface yet.`);
    if (!spec || spec.bridge !== "text" || !exe)
        throw new Error(`${provider}: CLI unavailable. Install it and refresh the model picker.`);
    if (messages.some(m => m.images?.length))
        throw new Error(`${spec.label}: this bridge supports text only; select a vision provider for images.`);
    if (signal?.aborted)
        return;
    const root = mkdtempSync(join(tmpdir(), "morningstar-cli-bridge-"));
    try {
        const invocation = prepareVendorInvocation(provider, model, messages, root);
        if (signal?.aborted)
            return;
        yield* runVendor(exe, invocation, root, provider, signal);
    }
    finally {
        rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
}
export async function* runVendor(exe, invocation, root, provider, signal) {
    if (signal?.aborted)
        return;
    const child = spawn(exe.file, [...exe.args, ...invocation.args], { cwd: root, env: invocation.env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
    const closed = new Promise(resolve => {
        child.once("error", error => resolve({ code: 1, error }));
        child.once("close", code => resolve({ code: code ?? 1 }));
    });
    child.stdout.setEncoding("utf8");
    let diagnostic = "";
    child.stderr.on("data", chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4000); });
    child.stdin.on("error", () => { });
    child.stdin.end(invocation.input);
    let buffer = "", emitted = false, total = 0;
    const parse = vendorEventParser(provider);
    let stopped = false, timedOut = false;
    const stop = () => {
        if (stopped)
            return;
        stopped = true;
        if (child.pid) {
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
        child.stdout.destroy();
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, 180_000);
    signal?.addEventListener("abort", stop, { once: true });
    try {
        for await (const chunk of child.stdout) {
            total += chunk.length;
            if (total > 8 * 1024 * 1024)
                throw new Error(`${provider}: output exceeds limit.`);
            buffer += chunk.toString();
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines)
                for (const token of parse(line)) {
                    emitted = true;
                    yield token;
                }
        }
        for (const token of parse(buffer)) {
            emitted = true;
            yield token;
        }
        const result = await closed;
        if (signal?.aborted)
            return;
        if (timedOut)
            throw new Error(`${provider}: CLI request timed out.`);
        if (/UNSUPPORTED_CLIENT|client is no longer supported/i.test(diagnostic))
            throw new Error("Gemini CLI: this account is no longer supported by the vendor. Select AGY / Antigravity or configure a supported Gemini API account.");
        if (result.error || result.code !== 0)
            throw new Error(`${provider}: CLI request failed (exit ${result.code}). Check login, quota and CLI version.`);
        if (!emitted)
            throw new Error(`${provider}: no assistant response received.`);
    }
    catch (error) {
        if (signal?.aborted)
            return;
        if (timedOut)
            throw new Error(`${provider}: CLI request timed out.`);
        throw error;
    }
    finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
        stop();
        await closed;
    }
}
//# sourceMappingURL=vendor-text-cli.js.map