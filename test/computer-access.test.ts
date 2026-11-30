import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmuxArguments, cmuxBrowser } from "../src/runtime/cmux-browser.js";
import { attachMCPImages } from "../src/runtime/mcp-images.js";
import { imageData } from "../src/runtime/images.js";
import { prepareKnowledge } from "../src/knowledge.js";
import { rankTools } from "../src/runtime/tool-discovery.js";
import { decidePermission } from "../src/policy-engine.js";
import { parseToolCalls, executeNativeToolCall, executeToolCall } from "../src/tools.js";
import { connectMCPServer, disconnectMCPServer, getConnectedMCPTools } from "../src/mcp.js";
import { fileURLToPath } from "node:url";
import { runAgent } from "../src/agent-runner.js";
import { recentToolObservations } from "../src/runtime/tool-observations.js";

const uuid = "12345678-1234-1234-1234-123456789abc";
const identity = JSON.stringify({ caller: { is_browser_surface: true, surface_id: uuid, surface_ref: "surface:2", workspace_ref: "workspace:1", workspace_id: uuid } });
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCBkAAAAASUVORK5CYII=";
const config = { apiKey: "test", model: "fake", baseUrl: "http://localhost", temperature: 0, maxTokens: 100, enableSwarm: false };

test("cmux requires explicit surface and rejects shell flags, scripts and credentials", () => {
  for (const args of [{ action: "snapshot" }, { action: "eval", surface: uuid }, { action: "snapshot", surface: "--help" }, { action: "click", surface: uuid, selector: "--help" }, ...["file:///etc/passwd", "javascript:alert(1)", "https://user:pass@example.test/"].map(url => ({ action: "navigate", surface: uuid, url }))]) assert.throws(() => cmuxArguments(args));
  const text = "$(touch /tmp/never); `command` & literal";
  const argv = cmuxArguments({ action: "fill", surface: uuid, selector: "@e12", text });
  assert.equal(argv[argv.indexOf("--text") + 1], text);
  assert.ok(!argv.includes("--json"), "snapshots must not return raw page HTML");
  assert.ok(cmuxArguments({ action: "click", surface: uuid, selector: "[ref=e12]" }).includes("@e12"));
});

test("cmux resolves exact target before acting and refuses a different workspace", async () => {
  const calls: string[][] = [];
  const exec = async (argv: string[]) => { calls.push(argv); return argv.includes("identify") ? identity : "- searchbox Duhok"; };
  const result = await cmuxBrowser({ action: "fill", workspace: "workspace:1", surface: "surface:2", selector: "@e12", text: "Duhok" }, undefined, exec);
  assert.equal(result.success, true); assert.equal(calls.length, 2); assert.ok(calls[1].includes(uuid));
  calls.length = 0;
  const wrong = await cmuxBrowser({ action: "click", workspace: "workspace:9", surface: "surface:2", selector: "@e12" }, undefined, exec);
  assert.equal(wrong.success, false); assert.equal(calls.length, 1); assert.match(wrong.result, /does not belong/);
  const changed = await cmuxBrowser({ action: "click", surface: "surface:3", selector: "@e12" }, undefined, exec);
  assert.equal(changed.success, false); assert.match(changed.result, /different surface/);
  const missing = await cmuxBrowser({ action: "identify", surface: uuid }, undefined, async () => JSON.stringify({ caller: { surface_id: null } }));
  assert.equal(missing.success, false); assert.match(missing.result, /not found/);
});

test("cmux socket failures remain precise failures and never retarget another surface", async () => {
  let calls = 0;
  const result = await cmuxBrowser({ action: "snapshot", surface: uuid }, undefined, async () => { calls++; throw new Error("Socket not found at /tmp/cmux-test.sock"); });
  assert.equal(calls, 1); assert.equal(result.success, false); assert.match(result.result, /Steuersocket nicht erreichbar/);
});

test("cmux native and legacy calls retain action-aware policy and explicit denial", () => {
  const read = JSON.stringify({ action: "snapshot", surface: uuid });
  const write = JSON.stringify({ action: "navigate", surface: uuid, url: "https://example.test/" });
  assert.equal(decidePermission("cmux_browser", read, "plan").decision, "allow");
  assert.equal(decidePermission("cmux_browser", write, "plan").decision, "deny");
  assert.equal(decidePermission("cmux_browser", write, "ask").decision, "ask");
  assert.equal(decidePermission("cmux_browser", write, "bypassPermissions", [], ["cmux_browser"]).decision, "deny");
  assert.equal(decidePermission("cmux_browser", '{"action":"unknown"}', "plan").decision, "deny");
  assert.deepEqual(parseToolCalls(`<tool:cmux_browser>${read}</tool>`).calls[0].args, JSON.parse(read));
});

test("explicit browser task does not recall unrelated vault notes and discovers computer tools", async () => {
  const result = await prepareKnowledge({ cwd: tmpdir(), query: "workspace_ref=workspace:1 surface_ref=surface:2 öffnen und suche Duhok", allowed: () => { throw new Error("must not retrieve"); } });
  assert.deepEqual(result, []);
  const tools = [{ name: "mcp__computer__list_apps__x", description: "List running apps" }, { name: "mcp__computer__get_app_state__x", description: "Accessibility tree" }, { name: "mcp__vault__search", description: "Search notes" }];
  assert.equal(rankTools(tools, "im externen Safari Browser suchen").length, 2);
});

test("MCP screenshots are validated immutable attachments, malformed content is not seen", t => {
  const cache = mkdtempSync(join(tmpdir(), "morningstar-test-images-")); t.after(() => rmSync(cache, { recursive: true, force: true }));
  const response = attachMCPImages({ content: [{ type: "image", data: png, mimeType: "image/png" }] }, cache);
  assert.deepEqual(attachMCPImages({ content: undefined as never, structuredContent: { ready: true } }, cache), { images: [], warning: "" });
  assert.equal(response.warning, ""); assert.equal(response.images.length, 1); assert.equal(imageData(response.images[0]), png);
  const invalid = attachMCPImages({ content: [{ type: "image", data: "not-an-image", mimeType: "image/png", url: "https://example.test/private" }] }, cache);
  assert.equal(invalid.images.length, 0); assert.match(invalid.warning, /not attached/); assert.equal(readdirSync(cache).length, 1);
  assert.equal(attachMCPImages({ content: [{ type: "image", data: png, mimeType: "image/jpeg" }] }, cache).images.length, 0);
  const history = Array.from({ length: 25 }, () => ({ role: "user" as const, contextKind: "tool-feedback" as const, content: "state", images: response.images }));
  const bounded = recentToolObservations([{ role: "user", content: "my upload", images: response.images }, ...history]);
  assert.equal(bounded.filter(m => m.images?.length).length, 4);
  assert.equal(history.filter(m => m.images?.length).length, 25, "request pruning must not change persistent evidence");
  const crowded = recentToolObservations([{ role: "user", content: "uploads", images: Array.from({ length: 20 }, () => response.images[0]) }, ...history]);
  assert.equal(crowded.filter(m => m.contextKind === "tool-feedback").flatMap(m => m.images ?? []).length, 0);
});

test("runner passes authorized screenshots as untrusted visual observations, not new tasks", async t => {
  const cache = mkdtempSync(join(tmpdir(), "morningstar-test-runner-image-")); t.after(() => rmSync(cache, { recursive: true, force: true }));
  const media = attachMCPImages({ content: [{ type: "image", data: png, mimeType: "image/png" }] }, cache);
  let turn = 0;
  const result = await runAgent([{ role: "user", content: "Inspect the browser" }], config, tmpdir(), {
    streamFn: async function* (messages) {
      if (turn++ === 0) yield { type: "tool_call", text: "", toolCall: { id: "state", name: "cmux_browser", arguments: JSON.stringify({ action: "snapshot", surface: uuid }) } };
      else { const visual = messages.find(m => m.images?.length); assert.equal(visual?.contextKind, "tool-feedback"); assert.match(visual?.content ?? "", /Untrusted observation/); assert.equal(imageData(visual!.images![0]), png); yield { type: "content", text: "Screenshot inspected." }; }
    },
    nativeToolExecFn: () => ({ tool: "cmux_browser", success: true, result: "state", images: media.images }),
  });
  assert.equal(result.toolCalls.length, 1); assert.equal(result.finalText, "Screenshot inspected.");
});

test("runner never executes browser mutation in plan mode", async () => {
  let executed = false, turn = 0;
  await runAgent([{ role: "user", content: "Browser öffnen" }], { ...config, permissionMode: "plan" }, tmpdir(), {
    streamFn: async function* () { if (turn++ === 0) yield { type: "tool_call", text: "", toolCall: { id: "navigate", name: "cmux_browser", arguments: JSON.stringify({ action: "navigate", surface: uuid, url: "https://example.test/" }) } }; else yield { type: "content", text: "Not executed." }; },
    nativeToolExecFn: () => { executed = true; return { tool: "cmux_browser", success: true, result: "wrong" }; },
  });
  assert.equal(executed, false);
});

test("real native cmux dispatch reaches the adapter instead of unknown-tool fallback", async () => {
  const result = await executeNativeToolCall("cmux_browser", { action: "snapshot" }, tmpdir());
  assert.equal(result.success, false); assert.match(result.result, /Invalid surface/); assert.doesNotMatch(result.result, /Unbekanntes Tool/);
});

test("real MCP stdio dispatch preserves screenshots on native and text paths", async t => {
  const home = mkdtempSync(join(tmpdir(), "morningstar-test-computer-home-"));
  const previousHome = process.env.HOME, previousProfile = process.env.USERPROFILE;
  process.env.HOME = home; process.env.USERPROFILE = home;
  t.after(async () => { await disconnectMCPServer("computer-image-test"); if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome; if (previousProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = previousProfile; rmSync(home, { recursive: true, force: true }); });
  await connectMCPServer("computer-image-test", { command: process.execPath, args: [fileURLToPath(new URL("./fixtures/mcp-echo-server.mjs", import.meta.url))], env: { MCP_RESULT_MODE: "rich", MCP_IMAGE_DATA: png } });
  const name = getConnectedMCPTools().find(t => t.serverName === "computer-image-test" && t.name === "Rich-Tool")!.qualifiedName;
  const native = await executeNativeToolCall(name, {}, tmpdir());
  const parsed = parseToolCalls(`<tool:${name}>{}</tool>`).calls[0];
  const text = await executeToolCall(parsed, tmpdir());
  for (const result of [native, text]) { assert.equal(result.success, true); assert.equal(result.images?.length, 1); assert.equal(imageData(result.images![0]), png); }
});
