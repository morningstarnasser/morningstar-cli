import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import React from "react";
import { render } from "ink";
import { PassThrough } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import stringWidth from "string-width";
import { parseNumstat, readWorkspaceDiff, sessionDuration, workspaceName } from "../src/runtime/workspace-status.js";
import { WorkspaceStatus } from "../src/components/WorkspaceStatus.js";

function fixture(t: any) {
  const cwd = mkdtempSync(join(tmpdir(), "workspace-status-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q"); git("config", "user.email", "test@example.invalid"); git("config", "user.name", "Fixture");
  writeFileSync(join(cwd, "code.txt"), "one\ntwo\nthree\n");git("add", ".");git("commit", "-qm", "baseline");
  return { cwd, git };
}
test("NUL numstat handles binary and renamed files, unusual names, empty and malformed data", () => {
  assert.deepEqual(parseNumstat("2\t1\tname\twith\nnewline\0-\t-\timage\0" + "0\t0\t\0old\0new\0"), { kind: "ready", added: 2, removed: 1, binary: 1 });
  assert.deepEqual(parseNumstat(""), { kind: "ready", added: 0, removed: 0, binary: 0 });
  for (const s of ["3\t1\tx", "-\t1\tx\0", "1\t2\t\0old\0", "9007199254740993\t0\tx\0"]) assert.throws(() => parseNumstat(s));
});
test("real Git counts net HEAD changes once, including staged changes across the repository", async t => {
  const { cwd, git } = fixture(t);mkdirSync(join(cwd, "sub"));
  writeFileSync(join(cwd, "code.txt"), "one\nchanged\nthree\nextra\n");git("add", "code.txt");
  assert.deepEqual(await readWorkspaceDiff(join(cwd, "sub")), { kind: "ready", added: 2, removed: 1, binary: 0 });
  writeFileSync(join(cwd, "code.txt"), "one\ntwo\nthree\n");
  assert.deepEqual(await readWorkspaceDiff(cwd), { kind: "ready", added: 0, removed: 0, binary: 0 });
  writeFileSync(join(cwd, "untracked.txt"), "not tracked\n");
  assert.equal((await readWorkspaceDiff(cwd) as any).added, 0);
  git("mv", "code.txt", "renamed.txt");
  assert.deepEqual(await readWorkspaceDiff(cwd), { kind: "ready", added: 0, removed: 0, binary: 0 });
});
test("missing repository, unborn HEAD and cancelled reads are not fake zero counts", async t => {
  const dir = mkdtempSync(join(tmpdir(), "no-git-status-"));t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal((await readWorkspaceDiff(dir)).kind, "none");
  execFileSync("git", ["init", "-q"], { cwd: dir });assert.equal((await readWorkspaceDiff(dir)).kind, "unborn");
  const controller = new AbortController();controller.abort();assert.equal((await readWorkspaceDiff(dir, controller.signal)).kind, "unavailable");
});
test("background Git inspection never runs configured clean filters, fsmonitor or external diff", async t => {
  const { cwd, git } = fixture(t);
  writeFileSync(join(cwd, "marker.cjs"), "require('node:fs').writeFileSync('EXECUTED', 'bad'); process.stdin.pipe(process.stdout);");
  writeFileSync(join(cwd, ".gitattributes"), "code.txt filter=proof diff=proof\n");
  git("config", "filter.proof.clean", "node marker.cjs");git("config", "filter.proof.required", "true");
  git("config", "diff.proof.command", "node marker.cjs");git("config", "core.fsmonitor", "node marker.cjs");
  writeFileSync(join(cwd, "code.txt"), "changed\n");
  assert.deepEqual(await readWorkspaceDiff(cwd), { kind: "ready", added: 1, removed: 3, binary: 0 });
  assert.equal(existsSync(join(cwd, "EXECUTED")), false);
  git("config", "filter.proof.process", "node marker.cjs");
  assert.deepEqual(await readWorkspaceDiff(cwd), { kind: "ready", added: 1, removed: 3, binary: 0 });
  assert.equal(existsSync(join(cwd, "EXECUTED")), false);
});
test("folder and duration retain real values, Windows paths and safe terminal text", () => {
  assert.equal(workspaceName("C:\\Users\\example\\ExampleProject"), "ExampleProject");
  assert.equal(workspaceName("/tmp/\x1b[31mproject\nname"), "project name");
  assert.equal(sessionDuration(1000, 1000 + (12 * 60 + 58) * 60000), "12h 58m");
  assert.equal(sessionDuration(0, 59000), "59s");assert.equal(sessionDuration(0, 60000), "1m");
  assert.equal(sessionDuration(1000, 0), "0s");assert.equal(sessionDuration(NaN), "—");
});
test("live component renders counts and duration; cwd switch never keeps old counts; narrow CJK fits", async t => {
  const { cwd } = fixture(t);writeFileSync(join(cwd, "code.txt"), "changed\n");
  const outside = mkdtempSync(join(tmpdir(), "資料-"));t.after(() => rmSync(outside, { recursive: true, force: true }));
  const stdout = new PassThrough() as any;stdout.columns = 40;stdout.rows = 24;stdout.isTTY = false;
  const stdin = new PassThrough() as any;stdin.isTTY = false;let frame = "";
  stdout.on("data", (b: Buffer) => { frame = stripVTControlCharacters(b.toString()); });
  const start = Date.now() - (12 * 60 + 58) * 60000;
  const app = render(React.createElement(WorkspaceStatus, { cwd, sessionStart: start }), { stdout, stdin, stderr: stdout, debug: true, exitOnCtrlC: false });
  const waitFor = async (predicate: () => boolean) => { for (let i = 0; i < 100 && !predicate(); i++) await new Promise(r => setTimeout(r, 20));assert.ok(predicate(), frame); };
  try {
    await waitFor(() => frame.includes("+1 -3"));assert.match(frame, /12h 58m/);
    app.rerender(React.createElement(WorkspaceStatus, { cwd: outside, sessionStart: start }));
    await waitFor(() => frame.includes("kein Git"));assert.doesNotMatch(frame, /\+1 -3/);
    assert.ok(frame.split("\n").every(l => stringWidth(l) <= 40), frame);
  } finally { app.unmount(); }
});
