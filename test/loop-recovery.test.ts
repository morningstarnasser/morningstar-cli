import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAgent } from "../src/agent-runner.js";
import { executeNativeToolCall } from "../src/tools.js";
import type { CLIConfig, Message } from "../src/types.js";

const config: CLIConfig = { provider: "ollama", model: "fixture", apiKey: "", baseUrl: "http://127.0.0.1", maxTokens: 100, temperature: 0, autoKnowledge: false, selfImprovement: false, enableSwarm: false, permissionMode: "bypassPermissions" };
const args = { filePath: "types.ts", oldStr: "'secure'", newStr: "'secure-erase'" };
const call = (id: string, name = "edit", input: Record<string, unknown> = args) => ({ type: "tool_call" as const, text: "", toolCall: { id, name, arguments: JSON.stringify(input) } });

test("a repeated successful edit gets one correction opportunity without executing twice", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "morningstar-loop-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "types.ts"), "export type Tab = 'secure';\n");
  let turn = 0, edits = 0;
  const result = await runAgent([{ role: "user", content: "Fix the tab then verify it" }], config, cwd, {
    streamFn: async function* (messages) {
      turn++;
      if (turn <= 2) yield call(String(turn));
      else if (turn === 3) {
        assert.ok(messages.some(m => m.toolCallId === "2" && m.isError && /nicht.*ausgeführt/i.test(m.content)));
        yield call("verify", "read", { filePath: "types.ts" });
      } else { assert.ok(messages.some(m => m.toolCallId === "verify" && m.content.includes("secure-erase"))); yield { type: "content", text: "Changed once and verified." }; }
    },
    nativeToolExecFn: (name, input, dir) => { if (name === "edit") edits++; return executeNativeToolCall(name, input, dir); },
  });
  assert.equal(edits, 1); assert.equal(result.turns, 4); assert.equal(result.loopDetected, false);
  assert.equal(result.finalText, "Changed once and verified.");
  assert.equal(readFileSync(join(cwd, "types.ts"), "utf8"), "export type Tab = 'secure-erase';\n");
});

test("a repeated mutation after a recovery read still stops and persists its reason", async () => {
  let turn = 0, mutations = 0; const checkpoints: Message[][] = [];
  const result = await runAgent([{ role: "user", content: "Do work" }], config, tmpdir(), {
    maxTurns: 10,
    streamFn: async function* () { turn++; yield turn === 3 ? call(String(turn), "read", { filePath: "types.ts" }) : call(String(turn)); },
    nativeToolExecFn: name => { if (name === "edit") mutations++; return { tool: name, success: true, result: "existing result" }; },
    onCheckpoint: messages => checkpoints.push(messages),
  });
  assert.equal(mutations, 1); assert.equal(result.turns, 4); assert.equal(result.loopDetected, true);
  assert.match(result.finalText, /nicht abgeschlossen/i);
  assert.ok(result.messages?.some(m => m.toolCallId === "4" && m.isError));
  assert.ok(checkpoints.at(-1)?.some(m => m.role === "assistant" && m.isError && /nicht abgeschlossen/i.test(m.content)));
});

test("duplicate recovery cannot exceed maxTurns", async () => {
  let requests = 0, executions = 0;
  const result = await runAgent([{ role: "user", content: "Do work" }], config, tmpdir(), {
    maxTurns: 2, streamFn: async function* () { yield call(String(++requests)); },
    nativeToolExecFn: name => { executions++; return { tool: name, success: true, result: "done" }; },
  });
  assert.equal(requests, 2); assert.equal(executions, 1); assert.equal(result.loopDetected, true);
  assert.match(result.finalText, /nicht abgeschlossen/i);
});

test("a blocked permission stays blocked during correction", async () => {
  let requests = 0, executions = 0;
  const result = await runAgent([{ role: "user", content: "Do work" }], { ...config, permissionMode: "dontAsk", disallowedTools: ["edit"] }, tmpdir(), {
    maxTurns: 8, streamFn: async function* () { yield call(String(++requests)); },
    nativeToolExecFn: name => { executions++; return { tool: name, success: true, result: "must not run" }; },
  });
  assert.equal(executions, 0); assert.equal(result.loopDetected, true); assert.equal(requests, 3);
});
