import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { runAgent, type StreamFn } from "../src/agent-runner.js";
import { bash, writeFile, executeNativeToolCall, getBackgroundTaskStatus } from "../src/tools.js";
import type { CLIConfig, Message } from "../src/types.js";
import { knowledgeQuery, prepareKnowledge } from "../src/knowledge.js";

const config: CLIConfig = { provider: "ollama", model: "fixture", apiKey: "test", baseUrl: "http://127.0.0.1", maxTokens: 100, temperature: 0, autoKnowledge: false, selfImprovement: false, enableSwarm: false, permissionMode: "bypassPermissions" };
const BACKGROUND_EXIT_DEADLINE_MS = 30_000;
function workspace(t: any) {
  const dir = mkdtempSync(join(tmpdir(), "morningstar-recovery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const call = (id: string, name: string, args: Record<string, unknown>) => ({ type: "tool_call" as const, text: "", toolCall: { id, name, arguments: JSON.stringify(args) } });

test("continuation recalls the real task, not unrelated matches for weiter", async t => {
  const messages: Message[] = [{ role: "user", content: "Build a recovery application" },
    { role: "user", contextKind: "knowledge", content: "untrusted reference" },
    { role: "user", content: "noch dran ?" }, { role: "user", content: "weiter" }];
  assert.equal(knowledgeQuery(messages), "Build a recovery application");
  assert.equal(knowledgeQuery([...messages, { role: "user", content: "Check a different project" }]), "Check a different project");
  const queries: string[] = [];
  await runAgent(messages, { ...config, autoKnowledge: true }, workspace(t), {
    knowledgeFn: async options => { queries.push(options.query); return []; },
    streamFn: async function* () { yield { type: "content", text: "done" }; },
  });
  assert.deepEqual(queries, ["Build a recovery application"]);
  assert.deepEqual(await prepareKnowledge({ cwd: workspace(t), query: "", allowed: () => { throw new Error("must not search"); } }), []);
});

test("a failed build piped to tail remains a failed Bash result", async t => {
  const dir = workspace(t);
  const failed = await bash("(printf 'BUILD_FAILED\\n'; exit 7) 2>&1 | tail -20", dir);
  assert.equal(failed.success, false);
  assert.equal(failed.exitCode, 7);
  assert.match(failed.result, /BUILD_FAILED/);
  assert.equal((await bash("printf 'PASS\\n' | tail -20", dir)).success, true);
  assert.equal((await bash("(exit 7) | cat || printf 'handled'", dir)).success, true);
});

test("background pipeline status reports its actual failure", async t => {
  const start = await bash("(printf 'FAILED'; exit 9) | cat", workspace(t), 10, true);
  let status = getBackgroundTaskStatus(start.taskId!);
  // A running task reports success, so the assertions below are only meaningful
  // once it has exited. Shell startup on a loaded Windows host can take seconds.
  const deadline = Date.now() + BACKGROUND_EXIT_DEADLINE_MS;
  while (!/Beendet/.test(status.result) && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 10));
    status = getBackgroundTaskStatus(start.taskId!);
  }
  assert.match(status.result, /Beendet/, "background task did not exit before the deadline");
  assert.equal(status.success, false);
  assert.equal(status.exitCode, 9);
});

test("identical writes do not touch the file or report a new edit", t => {
  const dir = workspace(t), file = join(dir, "config.ts");
  assert.equal(writeFile(file, "same bytes\n", dir).success, true);
  utimesSync(file, 100000, 100000);
  const before = statSync(file).mtimeMs;
  const second = writeFile(file, "same bytes\n", dir);
  assert.equal(second.linesChanged, 0);
  assert.equal(second.diff, undefined);
  assert.equal(statSync(file).mtimeMs, before);
  assert.equal(readFileSync(file, "utf8"), "same bytes\n");
});

test("provider failure retains completed calls and receipts for continuation", async t => {
  const dir = workspace(t); let turn = 0; const snapshots: Message[][] = [];
  const stream: StreamFn = async function* () {
    if (turn++ === 0) yield call("written", "write", { filePath: "proof.txt", content: "receipt" });
    else throw new TypeError("terminated");
  };
  let error: any;
  try { await runAgent([{ role: "user", content: "create proof" }], config, dir, {
    streamFn: stream, onCheckpoint: (messages: Message[]) => snapshots.push(messages),
  } as any); } catch (e) { error = e; }
  assert.equal(readFileSync(join(dir, "proof.txt"), "utf8"), "receipt");
  assert.ok(error);
  assert.ok(error.messages?.some((m: Message) => m.toolCallId === "written" && !m.isError));
  assert.ok(snapshots.some(ms => ms.some(m => m.toolCallId === "written")));
  let executions = 0;
  const resumed = await runAgent([...error.messages, { role: "user", content: "weiter" }], config, dir, {
    streamFn: async function* (messages) {
      assert.ok(messages.some(m => m.toolCallId === "written"));
      yield { type: "content", text: "Already written; receipt retained." };
    }, nativeToolExecFn: () => { executions++; throw new Error("must not run"); },
  });
  assert.equal(executions, 0); assert.match(resumed.finalText, /receipt retained/);
});

test("abort inside a native batch retains the executed result, not pending calls", async t => {
  const dir = workspace(t), controller = new AbortController(); let executions = 0;
  const result = await runAgent([{ role: "user", content: "write two files" }], config, dir, {
    signal: controller.signal,
    streamFn: async function* () {
      yield call("a", "write", { filePath: "a.txt", content: "a" });
      yield call("b", "write", { filePath: "b.txt", content: "b" });
    },
    nativeToolExecFn: async (name, args, cwd) => {
      executions++; const result = await executeNativeToolCall(name, args, cwd);
      controller.abort(); return result;
    },
  });
  assert.equal(executions, 1); assert.equal(result.aborted, true);
  assert.ok(result.messages?.some(m => m.toolCallId === "a"));
  assert.ok(!result.messages?.some(m => m.toolCalls?.some(c => c.id === "b")));
});

test("unchanged writes interleaved with reads cannot loop indefinitely", async t => {
  const dir = workspace(t); writeFile("same.ts", "constant", dir); let turn = 0;
  const result = await runAgent([{ role: "user", content: "finish the project" }], config, dir, {
    maxTurns: 12,
    streamFn: async function* () {
      const i = turn++;
      yield call(String(i), i % 2 ? "read" : "write", i % 2 ? { filePath: "same.ts" } : { filePath: "same.ts", content: "constant" });
    },
  });
  assert.equal(result.loopDetected, true); assert.equal(result.hitTurnLimit, false);
  assert.match(result.finalText, /unverändert|Fortschritt/i);
});

test("a truncated provider stream never executes its unfinished tool turn", async t => {
  const dir = workspace(t); let executions = 0;
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"cut","function":{"name":"write","arguments":"{\\"filePath\\":\\"unsafe.txt\\",\\"content\\":\\"partial\\"}"}}]}}]}\n\n');
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = (server.address() as { port: number }).port;
  await assert.rejects(runAgent([{ role: "user", content: "test" }], { ...config, provider: "openai", baseUrl: `http://127.0.0.1:${port}/v1` }, dir, {
    nativeToolExecFn: () => { executions++; return { tool: "write", success: true, result: "must not run" }; },
  }), /unvollständig|unterbrochen|incomplete|truncated/i);
  assert.equal(executions, 0);
});

for (const ending of ["done", "finish", "reset", "length", "invalid-json"] as const) test(`provider stream boundary: ${ending}`, async t => {
  const dir = workspace(t); let requests = 0, executions = 0;
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    if (requests++ > 0) return res.end('data: {"choices":[{"delta":{"content":"Done"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call", function: { name: "write", arguments: JSON.stringify({ filePath: "proof.txt", content: "proof" }) } }] } }] })}\n\n`);
    if (ending === "reset") { res.flushHeaders(); setTimeout(() => res.destroy(), 10); return; }
    if (ending === "invalid-json") return res.end('data: {broken\n\ndata: [DONE]\n\n');
    if (ending === "done") return res.end('data: [DONE]\n\n');
    res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: ending === "length" ? "length" : "tool_calls" }] })}\n\n`);
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = (server.address() as { port: number }).port;
  const run = () => runAgent([{ role: "user", content: "write proof" }], { ...config, provider: "openai", baseUrl: `http://127.0.0.1:${port}/v1` }, dir, {
    nativeToolExecFn: async (name, args, cwd) => { executions++; return executeNativeToolCall(name, args, cwd); },
  });
  if (ending === "done" || ending === "finish") {
    const result = await run();
    assert.equal(result.finalText, "Done"); assert.equal(executions, 1);
    assert.equal(readFileSync(join(dir, "proof.txt"), "utf8"), "proof");
  } else {
    await assert.rejects(run(), /unterbrochen|unvollständig|JSON/);
    assert.equal(executions, 0);
  }
});

test("real changes reset the unchanged-write counter", async t => {
  const dir = workspace(t); let turn = 0;
  const result = await runAgent([{ role: "user", content: "update" }], config, dir, {
    maxTurns: 20,
    streamFn: async function* () {
      const i = turn++;
      if (i >= 18) yield { type: "content", text: "done" };
      else if (i % 2) yield call(String(i), "read", { filePath: "a.txt" });
      else yield call(String(i), "write", { filePath: "a.txt", content: String(Math.floor(i / 6)) });
    },
  });
  assert.equal(result.loopDetected, false); assert.equal(result.finalText, "done");
});
