import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CLI_PROVIDERS, refreshCliProviders, clearCliInventory, getCliInventory, findCliExecutable, parseCliModelTable, configuredCliModels } from "../src/cli-provider-discovery.js";
import { detectProvider, getProvider, getProviderApiKeyEnv, listProviders, resolveModelName } from "../src/providers.js";
import { KEYLESS_PROVIDERS } from "../src/cli-bootstrap.js";
import { prepareVendorInvocation, vendorEventParser, runVendor } from "../src/providers/vendor-text-cli.js";
import { modelEmptyState } from "../src/components/ModelPicker.js";
import { codexCatalogPath, refreshCodexModels } from "../src/providers/codex-cli.js";

afterEach(clearCliInventory);
const found = (bin: string) => ({ file: `/opt/bin/${bin}`, args: [] });
const claudeModels = async () => ["default", "opus", "sonnet", "haiku"].map(value => ({ value, displayName: value, description: "" }));
const probe = async (_exe: unknown, args: string[]) => ({ stdout: args[0] === "auth" ? '{"loggedIn":true}' : args[0] === "login" ? "Logged in using ChatGPT" : args[0] === "models" ? "model-one\tModel One\nmodel-two\tModel Two\n" : "--agent-file --policy --core-tools --only-tools --remove-tools", stderr: "" });

test("installed providers appear, uninstall removes them, reinstall is discovered without restart", async () => {
  let installed = new Set(["agy", "claude"]);
  const find = (bin: string) => installed.has(bin) ? found(bin) : undefined;
  await refreshCliProviders({ claudeModels, find, probe });
  assert.deepEqual(getCliInventory().map(p => p.id), ["claude-cli", "agy-cli"]);
  assert.equal(listProviders().find(p => p.name === "agy-cli")?.models.length, 2);
  installed = new Set(["codex"]);
  await refreshCliProviders({ claudeModels, find, probe, codexModels: () => ["current-model"] });
  assert.equal(listProviders().some(p => p.name === "agy-cli"), false);
  assert.deepEqual(getCliInventory()[0].models, ["codex-cli", "codex-cli/current-model"]);
  installed.add("agy");
  await refreshCliProviders({ claudeModels, find, probe });
  assert.ok(getCliInventory().some(p => p.id === "agy-cli"));
});

test("live catalogs replace removed IDs, successful empty list stays empty, failure is explicit", async () => {
  const find = (b: string) => b === "agy" ? found(b) : undefined;
  await refreshCliProviders({ claudeModels, find, probe });
  await refreshCliProviders({ claudeModels, find, probe: async () => ({ stdout: "new-model\tNew Model\n", stderr: "" }) });
  assert.deepEqual(getCliInventory()[0].models, ["agy-cli/new-model"]);
  await refreshCliProviders({ claudeModels, find, probe: async () => ({ stdout: "", stderr: "" }) });
  assert.deepEqual(getCliInventory()[0].models, []);
  await refreshCliProviders({ claudeModels, find, probe: async () => { throw new Error("secret-token-never-display"); } });
  assert.equal(getCliInventory()[0].state, "failed");
  assert.doesNotMatch(JSON.stringify(getCliInventory()), /secret-token/);
  assert.match(modelEmptyState("agy-cli", "", undefined), /Anmeldung/);
});

test("Codex discovery rereads its changed vendor catalog instead of keeping the import cache", async () => {
  const root = mkdtempSync(join(tmpdir(), "cli-codex-catalog-"));
  const fs = createRequire(import.meta.url)("node:fs");
  const originalRead = fs.readFileSync, originalExists = fs.existsSync;
  const file = join(root, "models_cache.json"), vendorPath = codexCatalogPath();
  fs.readFileSync = (path: unknown, ...args: unknown[]) => originalRead(path === vendorPath ? file : path, ...args);
  fs.existsSync = (path: unknown) => originalExists(path === vendorPath ? file : path);
  syncBuiltinESMExports(); refreshCodexModels();
  try {
    const find = (b: string) => b === "codex" ? found(b) : undefined;
    writeFileSync(file, JSON.stringify({ models: [{ slug: "first" }] }));
    await refreshCliProviders({ claudeModels, find, probe });
    assert.deepEqual(getCliInventory()[0].models, ["codex-cli", "codex-cli/first"]);
    writeFileSync(file, JSON.stringify({ models: [{ slug: "replacement" }] }));
    await refreshCliProviders({ claudeModels, find, probe });
    assert.deepEqual(getCliInventory()[0].models, ["codex-cli", "codex-cli/replacement"]);
  } finally {
    fs.readFileSync = originalRead; fs.existsSync = originalExists;
    syncBuiltinESMExports(); refreshCodexModels();
    rmSync(root, { recursive: true, force: true });
  }
});

test("login state is separate from installation and logout removes selectable models", async () => {
  const find = (b: string) => b === "claude" ? found(b) : undefined;
  await refreshCliProviders({ claudeModels, find, probe });
  assert.equal(getCliInventory()[0].state, "authenticated");
  await refreshCliProviders({ claudeModels, find, probe: async () => ({ stdout: '{"loggedIn":false}', stderr: "" }) });
  assert.equal(getCliInventory()[0].state, "logged-out");
  assert.deepEqual(getCliInventory()[0].models, []);
  await refreshCliProviders({ claudeModels, find: b => b === "agy" ? found(b) : undefined, probe: async () => { throw Object.assign(new Error("exit 1"), { stderr: "Please sign in. secret-account-data" }); } });
  assert.equal(getCliInventory()[0].state, "logged-out");
  assert.doesNotMatch(JSON.stringify(getCliInventory()), /secret-account-data/);
  await refreshCliProviders({ claudeModels, find, probe: async () => { throw Object.assign(new Error("exit 1"), { stdout: '{"loggedIn":false,"authMethod":"none"}' }); } });
  assert.equal(getCliInventory()[0].state, "logged-out");
});

test("unknown adapters are identified but cannot be selected or executed as models", async () => {
  await refreshCliProviders({ claudeModels, find: b => b === "cline" ? found(b) : undefined, probe });
  assert.equal(getCliInventory()[0].state, "unsupported");
  assert.deepEqual(getCliInventory()[0].models, []);
  assert.throws(() => getProvider({ provider: "cline-cli", model: "cline-cli" } as any), /Unknown provider/);
});

test("overlapping refreshes share work rather than restoring an obsolete snapshot", async () => {
  let calls = 0, release!: () => void;
  const blocked = new Promise<void>(r => { release = r; });
  const options = { find: (b: string) => b === "agy" ? found(b) : undefined, probe: async () => { calls++; await blocked; return { stdout: "one\tOne", stderr: "" }; } };
  const first = refreshCliProviders(options), second = refreshCliProviders(options);
  release();
  assert.deepEqual(await first, await second);
  assert.equal(calls, 1);
});

test("PATH resolution skips relative/workspace locations and handles Windows npm shims without a shell", () => {
  assert.equal(findCliExecutable("agy", { home: "/test-home", env: { PATH: ".:relative:/bin" }, platform: "linux", usable: p => p === "agy" }), undefined);
  const file = "C:\\Users\\test\\AppData\\Roaming\\npm\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js";
  const result = findCliExecutable("gemini", { platform: "win32", home: "C:\\Users\\test", env: { Path: "C:\\Users\\test\\AppData\\Roaming\\npm" }, usable: p => p === file });
  assert.deepEqual(result, { file: process.execPath, args: [file] });
  assert.equal(findCliExecutable("agy", { platform: "linux", home: "/test-home", env: { PATH: "", AGY_BIN: "/override/agy" }, usable: p => p === "/override/agy" })?.file, "/override/agy");
  const nativeAgy = "C:\\Users\\test\\AppData\\Local\\agy\\bin\\agy.exe";
  assert.equal(findCliExecutable("agy", { platform: "win32", home: "C:\\Users\\test", env: { Path: "C:\\Users\\test\\.local\\bin" }, usable: p => p.endsWith("agy.cmd") || p === nativeAgy })?.file, nativeAgy);
});

test("model table parser ignores banners, invalid IDs and deduplicates", () => {
  assert.deepEqual(parseCliModelTable("Fetching available models...\nalpha\tAlpha\nalpha\tAlpha\n  beta  Beta\n--evil\tBad\nnot!valid\tBad"), ["alpha", "beta"]);
});

test("local CLI model aliases refresh without exposing provider credentials or other auth families", () => {
  assert.deepEqual(configuredCliModels("kimi-cli", '[providers.test]\napi_key="private-value"\n[models.coder]\n[models."vendor/current"]\n'), ["kimi-cli/coder", "kimi-cli/vendor/current"]);
  assert.deepEqual(configuredCliModels("qwen-cli", JSON.stringify({ security: { auth: { selectedType: "openai" } }, modelProviders: { openai: [{ id: "active", apiKey: "private-value" }], anthropic: [{ id: "other" }] } })), ["qwen-cli/active"]);
  assert.deepEqual(configuredCliModels("qwen-cli", "bad json"), []);
  assert.deepEqual(configuredCliModels("kimi-cli", ""), []);
});

test("every implemented CLI routes without inheriting an HTTP API key", () => {
  for (const p of CLI_PROVIDERS.filter(p => p.bridge === "text")) {
    assert.equal(detectProvider(`${p.id}/model`), p.id);
    assert.equal(resolveModelName(`${p.id}/model`, p.id), "model");
    assert.equal(resolveModelName(p.id, p.id), "");
    assert.equal(resolveModelName("explicit-model", p.id), "explicit-model");
    assert.equal(resolveModelName("vendor/model", p.id), "vendor/model");
    assert.equal(getProviderApiKeyEnv(p.id), "");
    assert.ok(KEYLESS_PROVIDERS.has(p.id));
    assert.equal(getProvider({ provider: p.id, model: p.id } as any).supportsTools, false);
  }
});

test("vendor invocations disable native tools, preserve literal prompts and use fresh state", () => {
  for (const p of CLI_PROVIDERS.filter(p => p.bridge === "text")) {
    const root = mkdtempSync(join(tmpdir(), "cli-invocation-test-"));
    try {
      const invocation = prepareVendorInvocation(p.id, "test-model", [{ role: "user", content: "literal $(touch unsafe); `hello`" }], root, {});
      assert.ok(invocation.args.includes("test-model"));
      assert.ok(!invocation.args.some(x => /skip-permissions|--yolo|--auto$/.test(x)));
      if (p.id === "agy-cli") assert.equal(JSON.parse(invocation.args[invocation.args.indexOf("--settings") + 1]).toolPermission, "strict");
      if (p.id === "kimi-cli") assert.match(readFileSync(join(root, "morningstar-bridge.md"), "utf8"), /tools: \[\]/);
      if (p.id === "gemini-cli") assert.match(readFileSync(join(root, "deny.toml"), "utf8"), /decision = "deny"/);
      if (p.id === "qwen-cli") assert.equal(invocation.args[invocation.args.indexOf("--max-tool-calls") + 1], "0");
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test("AGY parser verifies strict mode and avoids duplicate final text", () => {
  const parse = vendorEventParser("agy-cli");
  assert.throws(() => parse('{"event":"init","init":{"permission_mode":"auto"}}'), /strict/);
  assert.deepEqual(parse('{"event":"init","init":{"permission_mode":"strict"}}'), []);
  assert.deepEqual(parse('{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"hi"}}'), [{ type: "content", text: "hi" }]);
  assert.deepEqual(parse('{"event":"result","result":{"status":"SUCCESS","response":"hi"}}'), []);
  assert.throws(() => parse('{"event":"step_update","step_update":{"step_type":"tool"}}'), /native tool/);
});

test("protocol errors, malformed data and native tool calls fail closed", () => {
  for (const p of CLI_PROVIDERS.filter(p => p.bridge === "text")) {
    assert.throws(() => vendorEventParser(p.id)("{bad"), /invalid JSON/);
    assert.throws(() => vendorEventParser(p.id)('{"type":"tool_use"}'), /native tool/);
    assert.throws(() => vendorEventParser(p.id)('{"type":"error","message":"secret"}'), e => e instanceof Error && !e.message.includes("secret"));
  }
});

test("Kimi role-only events are supported without dropping the response", () => {
  assert.deepEqual(vendorEventParser("kimi-cli")('{"role":"assistant","content":"hello"}'), [{ type: "content", text: "hello" }]);
});

test("real subprocess transport handles split JSON and cancellation without hanging", async () => {
  const root = mkdtempSync(join(tmpdir(), "cli-transport-test-"));
  try {
    const controller = new AbortController();
    const script = `const b=Buffer.from('{"role":"assistant","content":"grüß"}\\n');const i=b.indexOf(0xc3)+1;process.stdout.write(b.subarray(0,i));setTimeout(()=>{process.stdout.write(b.subarray(i));setInterval(()=>{},1000)},20)`;
    const chunks: string[] = [];
    for await (const token of runVendor({ file: process.execPath, args: ["-e", script] }, { args: [], input: "", env: process.env }, root, "kimi-cli", controller.signal)) {
      chunks.push(token.text); controller.abort();
    }
    assert.deepEqual(chunks, ["grüß"]);
    await assert.rejects(async () => { for await (const _ of runVendor({ file: join(root, "missing"), args: [] }, { args: [], input: "", env: process.env }, root, "kimi-cli")) {} }, /request failed/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
