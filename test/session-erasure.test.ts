import { test, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { planSessionErasure, eraseSession, isSessionForgotten, waitForSessionIdle } from "../src/runtime/session-erasure.js";

function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), "morningstar-erasure-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const put = (path: string, value: unknown, raw = false) => { const file = join(base, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, raw ? value as string : JSON.stringify(value)); return file; };
  const has = (path: string) => existsSync(join(base, path));
  const get = (path: string) => readFileSync(join(base, path), "utf8");
  for (const id of ["a", "b"]) put(`history/${id}.json`, { id, name: id, messages: [{ role: "user", content: `${id}-private-nonce` }] });
  put("history/checkpoint.json", { id: "checkpoint", sourceSessionId: "a" });
  put("history/nested.json", { id: "nested", sourceSessionId: "checkpoint" });
  put("autosave/a.json", { sourceSessionId: "a" }); put("autosave/legacy.json", { messages: ["legacy"] });
  put("branches/a/one.json", { content: "branch nonce" }); put("branches/b/one.json", { content: "keep" });
  put("input-history.json", [{ input: "same", sourceSessionId: "a" }, { input: "same", sourceSessionId: "b" }, { input: "legacy" }]);
  const rows = [{ input: "a check", sourceSessionId: "a" }, { input: "b check", sourceSessionId: "b" }, { input: "legacy" }].map(r => JSON.stringify(r)).join("\n") + "\n";
  for (const path of ["observations.jsonl", "projects/proj/observations.jsonl", "projects/proj/observations.jsonl.123.bak"]) put(`learning/${path}`, rows, true);
  for (const prefix of ["learning/instincts/personal", "learning/projects/proj/instincts"]) {
    for (const id of ["a", "b"]) put(`${prefix}/${id}.json`, { source: "user-correction", sourceSessionId: id });
    put(`${prefix}/legacy.json`, { source: "verified-check" });
    put(`${prefix}/manual.json`, { source: "import", sourceSessionId: "a" });
  }
  for (const path of ["MEMORY.md", "AGENTS.md", "brain.json", "memory/manual.md"]) put(path, "permanent manual content", true);
  return { base, put, get, has };
}

test("default erasure removes exactly the selected family and preserves permanent memory and other sessions", t => {
  const f = fixture(t), plan = planSessionErasure("a", false, f.base);
  assert.deepEqual(new Set(plan.ids), new Set(["a", "checkpoint", "nested"]));
  assert.ok(f.has("history/a.json"), "preview is read-only");
  const result = eraseSession(plan); assert.equal(result.complete, true); assert.ok(result.legacyRecords > 0);
  for (const path of ["history/a.json", "history/checkpoint.json", "history/nested.json", "autosave/a.json", "branches/a/one.json"]) assert.equal(f.has(path), false, path);
  assert.deepEqual(JSON.parse(f.get("input-history.json")).map((r: any) => r.sourceSessionId), ["b", undefined]);
  for (const path of ["history/b.json", "branches/b/one.json", "autosave/legacy.json", "learning/projects/proj/instincts/a.json", "MEMORY.md", "AGENTS.md", "brain.json", "memory/manual.md"]) assert.ok(f.has(path), path);
  assert.match(f.get("learning/observations.jsonl"), /a check/);
  assert.ok(isSessionForgotten("a", f.base));
  assert.doesNotMatch(f.get("forgotten-sessions/a.json"), /private-nonce|messages|content/);
  assert.equal(JSON.parse(f.get("forgotten-sessions/a.json")).pending, false);
});

test("memory flag removes only attributed automatic learning, including rotations, and can be applied after default deletion", t => {
  const f = fixture(t); eraseSession(planSessionErasure("a", false, f.base));
  const result = eraseSession(planSessionErasure("a", true, f.base)); assert.equal(result.complete, true);
  for (const path of ["observations.jsonl", "projects/proj/observations.jsonl", "projects/proj/observations.jsonl.123.bak"]) {
    assert.doesNotMatch(f.get(`learning/${path}`), /a check/); assert.match(f.get(`learning/${path}`), /b check/); assert.match(f.get(`learning/${path}`), /legacy/);
  }
  for (const prefix of ["learning/instincts/personal", "learning/projects/proj/instincts"]) {
    assert.equal(f.has(`${prefix}/a.json`), false);
    for (const id of ["b", "manual", "legacy"]) assert.ok(f.has(`${prefix}/${id}.json`));
  }
});

test("invalid identifiers, symlink ancestors and changed/shared corrupt data fail before deletion", t => {
  const f = fixture(t);
  for (const id of ["../a", "/a", "a/../../", "", "a\\b"]) assert.throws(() => planSessionErasure(id, false, f.base));
  const plan = planSessionErasure("a", false, f.base); f.put("input-history.json", [{ input: "new" }]);
  assert.throws(() => eraseSession(plan), /inzwischen/); assert.ok(f.has("history/a.json")); assert.equal(isSessionForgotten("a", f.base), false);
  f.put("input-history.json", "{broken", true); assert.throws(() => planSessionErasure("a", false, f.base)); assert.ok(f.has("history/a.json"));
  f.put("input-history.json", []);
  // Windows file symlinks require developer mode; directory junctions do not.
  rmSync(join(f.base, "branches/a"), { recursive: true });
  symlinkSync(join(f.base, "branches/b"), join(f.base, "branches/a"), process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => planSessionErasure("a", false, f.base), /symbolischen/); assert.ok(f.has("branches/b/one.json")); assert.ok(f.has("history/a.json"));
});

test("partial filesystem failure stays explicit, suppresses old writers, and retries associated snapshots", { skip: process.platform === "win32" || process.getuid?.() === 0 }, t => {
  const f = fixture(t), directory = join(f.base, "branches/a");
  const plan = planSessionErasure("a", false, f.base); chmodSync(directory, 0o500);
  let result;
  try { result = eraseSession(plan); } finally { chmodSync(directory, 0o700); }
  assert.equal(result.complete, false); assert.ok(result.errors.length); assert.ok(isSessionForgotten("a", f.base));
  assert.equal(JSON.parse(f.get("forgotten-sessions/a.json")).pending, true);
  const retry = planSessionErasure("a", false, f.base); assert.ok(retry.ids.includes("checkpoint"));
  assert.equal(eraseSession(retry).complete, true); assert.equal(f.has("branches/a/one.json"), false);
});

test("busy work must settle; timeout fails without silently deleting", async () => {
  await assert.rejects(waitForSessionIdle(() => true, 5), /Nichts gelöscht/);
  let busy = true; const timer = setTimeout(() => { busy = false; }, 25);
  try { await waitForSessionIdle(() => busy, 500); } finally { clearTimeout(timer); }
});

const scratch = mkdtempSync(join(tmpdir(), "morningstar-erasure-writers-"));
const previousHome = process.env.HOME, previousProfile = process.env.USERPROFILE;
process.env.HOME = process.env.USERPROFILE = scratch;
after(() => {
  if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome;
  if (previousProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = previousProfile;
  rmSync(scratch, { recursive: true, force: true });
});
test("real persistence APIs retain ownership, do not revive a deleted session, and start an empty new identity", async () => {
  const h = await import("../src/history.js"), input = await import("../src/input-history.js");
  const { SessionController } = await import("../src/session-controller.js");
  const { ActiveLearning } = await import("../src/runtime/active-learning.js");
  const branches = await import("../src/conversation-branch.js");
  const { loadInstincts } = await import("../src/continuous-learning.js");
  const session = new SessionController(scratch, "fake", [{ role: "user", content: "old transcript nonce" }], { id: "live-session" });
  session.save(); const snapshot = session.checkpoint()!; h.saveConversation("updated snapshot", session.messages, "fake", scratch, snapshot);
  assert.equal(h.loadConversation(snapshot)?.sourceSessionId, session.id);
  h.autoSave(session.messages, "project", "fake", session.id); input.addToInputHistory("same prompt", session.id); input.addToInputHistory("same prompt", "other-session");
  const branch = branches.createBranch(session.id, "branch", session.messages);
  const learning = new ActiveLearning(scratch, "Merke dir: Verwende immer kurze Absätze.", session.id); learning.finish(true);
  assert.ok(loadInstincts(learning.projectId).some(i => i.sourceSessionId === session.id));
  const oldId = session.id;
  assert.equal(eraseSession(planSessionErasure(oldId, true)).complete, true);
  session.save(); h.autoSave(session.messages, "project", "fake", oldId); branches.saveBranch(oldId, branch); input.addToInputHistory("must not revive", oldId); learning.finish(true);
  assert.throws(() => h.saveConversation("revive", session.messages, "fake", scratch, oldId), /gelöscht/);
  assert.throws(() => branches.createBranch(oldId, "revive", session.messages), /gelöscht/);
  assert.equal(h.loadConversation(oldId), null); assert.equal(h.loadConversation(snapshot), null); assert.equal(h.getLastAutoSave("project"), null);
  assert.deepEqual(input.getInputHistory(), ["same prompt"]); assert.equal(loadInstincts(learning.projectId).some(i => i.sourceSessionId === oldId), false);
  assert.equal(existsSync(join(scratch, ".morningstar/branches", oldId, `${branch.id}.json`)), false);
  session.discard("fresh system"); assert.notEqual(session.id, oldId); assert.equal(session.project, scratch); assert.equal(session.model, "fake"); assert.deepEqual(session.messages, [{ role: "system", content: "fresh system" }]);
  session.update([...session.messages, { role: "user", content: "fresh request" }]); session.save(); assert.equal(h.loadConversation(session.id)?.messages.length, 2);
});


test("preserved learning stays editable after default deletion and a disabled preference is not relearned under another session", async () => {
  const { ActiveLearning } = await import("../src/runtime/active-learning.js");
  const { loadInstincts, saveInstinct } = await import("../src/continuous-learning.js");
  const first = new ActiveLearning(scratch, "Merke dir: Verwende immer lesbare Variablennamen.", "learning-a"); first.finish(true);
  const rule = loadInstincts(first.projectId).find(i => i.sourceSessionId === "learning-a")!; assert.ok(rule);
  eraseSession(planSessionErasure("learning-a"));
  saveInstinct({ ...rule, disabled: true });
  assert.equal(loadInstincts(first.projectId).find(i => i.id === rule.id)?.disabled, true);
  const next = new ActiveLearning(scratch, "Merke dir: Verwende immer lesbare Variablennamen.", "learning-b");
  assert.deepEqual(next.finish(true), []); assert.doesNotMatch(next.context(), /lesbare Variablennamen/);
});
