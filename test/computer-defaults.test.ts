import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { withComputerDefaults, detectDesktop, windowsPython, windowsModule, type ComputerEnvironment } from "../src/computer-defaults.js";
import { mergeSettings } from "../src/settings.js";
import { parseSettings, resolveSettings } from "../src/settings-sources.js";
import { X11Computer } from "../src/runtime/x11-mcp.js";

const env = (platform: NodeJS.Platform, paths: string[] = [], values: NodeJS.ProcessEnv = {}): ComputerEnvironment => ({ platform, home: platform === "win32" ? "C:\\Users\\test" : "/home/test", exists: p => paths.includes(p), env: values });
test("Mac defaults detect installed backend and launch separate sandboxed browser without downloads", () => {
  const e = env("darwin", ["/Applications/KimiCU.app/Contents/MacOS/kimi-cu", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"], { NVIDIA_NIM_API_KEY: "private", DISPLAY: ":5" });
  const s = withComputerDefaults({}, e);
  assert.equal(s.mcpServers?.computer?.command, "/Applications/KimiCU.app/Contents/MacOS/kimi-cu");
  assert.ok(s.mcpServers?.browser?.args?.includes("--isolated"));
  assert.ok(s.mcpServers?.browser?.args?.includes("--sandbox"));
  assert.ok(!JSON.stringify(s).includes("private"));
  assert.ok(!JSON.stringify(s).includes("npx"));
  assert.equal(s.mcpServers?.browser?.env?.DISPLAY, ":5");
});
test("explicit servers and opt-outs win; disabling defaults does not alter unrelated MCPs", () => {
  const original = { command: "custom", autoConnect: false };
  const s = withComputerDefaults({ mcpServers: { computer: original, browser: original, other: { command: "other", autoConnect: true } }, computer: { enabled: false } }, env("darwin"));
  assert.equal(s.mcpServers?.other.autoConnect, true);
  assert.equal(s.mcpServers?.browser.autoConnect, false);
  assert.equal(original.autoConnect, false);
  assert.equal(withComputerDefaults({ mcpServers: { browser: original } }, env("linux")).mcpServers?.browser, original);
  assert.equal(withComputerDefaults({ computer: { browser: false } }, env("darwin")).mcpServers?.browser, undefined);
});
test("Windows detects only private pinned environment and disables telemetry", () => {
  const e = env("win32");
  assert.equal(detectDesktop(e).config, undefined);
  const path = windowsPython(e);
  assert.equal(detectDesktop(env("win32", [path])).config, undefined);
  const s = withComputerDefaults({}, env("win32", [path, windowsModule(e)]));
  assert.equal(s.mcpServers?.computer?.command, path);
  assert.ok(s.mcpServers?.computer?.args?.includes("-I"));
  assert.ok(s.mcpServers?.computer?.args?.includes("serve"));
  assert.equal(s.mcpServers?.computer?.env?.ANONYMIZED_TELEMETRY, "false");
  assert.ok(!s.mcpServers?.computer?.args?.join(" ").includes("PowerShell"));
});
test("Linux X11, Wayland and headless capabilities are distinct", () => {
  const paths = ["/usr/bin/xdotool", "/usr/bin/wmctrl", "/usr/bin/import"];
  assert.ok(detectDesktop(env("linux", paths, { DISPLAY: ":19" })).config);
  assert.equal(detectDesktop(env("linux", paths, { DISPLAY: ":19", WAYLAND_DISPLAY: "wayland-0" })).config, undefined);
  assert.equal(detectDesktop(env("linux", paths)).config, undefined);
  assert.ok(withComputerDefaults({}, env("linux")).mcpServers?.browser?.args?.includes("--headless"));
  assert.ok(!withComputerDefaults({ computer: { headless: false } }, env("linux")).mcpServers?.browser?.args?.includes("--headless"));
});
test("untrusted project cannot enable desktop; managed opt-out overrides trusted sources", () => {
  assert.equal(mergeSettings({ computer: { enabled: false } }, { computer: { enabled: true } }).computer?.enabled, false);
  assert.throws(() => parseSettings({ computer: { command: "evil" } }), /boolean/);
  assert.throws(() => parseSettings({ computer: { enabled: "false" } }), /boolean/);
  const dir = mkdtempSync(join(tmpdir(), "computer-settings-"));
  try {
    const userPath = join(dir, "user.json"), managedPath = join(dir, "managed.json");
    writeFileSync(userPath, JSON.stringify({ computer: { enabled: true, headless: true } }));
    writeFileSync(managedPath, JSON.stringify({ computer: { enabled: false } }));
    assert.equal(resolveSettings(dir, { sources: ["user"], userPath, managedPath }).settings.computer?.enabled, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("computer CLI preserves global settings, supports off/status and refuses corrupt files", () => {
  const home = mkdtempSync(join(tmpdir(), "computer-cli-"));
  const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
  const settings = join(home, ".morningstar/settings.json");
  const run = (...args: string[]) => execFileSync(process.execPath, ["--import", "tsx", entry, "computer", ...args], { env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: "utf8", timeout: 15000 });
  try {
    mkdirSync(join(home, ".morningstar"));
    writeFileSync(settings, JSON.stringify({ language: "de", mcpServers: { custom: { command: "kept" } } }));
    run("off");
    const saved = JSON.parse(readFileSync(settings, "utf8"));
    assert.equal(saved.language, "de"); assert.equal(saved.mcpServers.custom.command, "kept");
    assert.equal(JSON.parse(run("status", "--json")).enabled, false);
    writeFileSync(settings, "{");
    assert.throws(() => run("on")); assert.equal(readFileSync(settings, "utf8"), "{");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6LZsAAAAASUVORK5CYII=", "base64");
function fixture() {
  let pid = 23, now = 0;
  const calls: string[][] = [];
  const computer = new X11Computer(async (binary, args) => {
    calls.push([binary, ...args]);
    if (binary.endsWith("import")) return png;
    if (args[0] === "getwindowpid") return Buffer.from(String(pid));
    if (args[0] === "getwindowgeometry") return Buffer.from("X=10\nY=20\nWIDTH=1\nHEIGHT=1");
    return Buffer.from("");
  }, () => now);
  const snapshot = async () => JSON.parse((await computer.call("snapshot", { window: "0x123" })).content[0].text!).snapshot;
  return { computer, calls, snapshot, changePid: () => { pid++; }, expire: () => { now += 31000; } };
}
test("X11 input is window-bound, one-use, shell-free and requires explicit verification", async () => {
  const f = fixture();
  const token = await f.snapshot();
  const result = await f.computer.call("input", { window: "0x123", snapshot: token, action: "type", text: "$(touch nope); example" });
  assert.equal(JSON.parse(result.content[0].text!).verified, false);
  assert.deepEqual(f.calls.at(-1), ["/usr/bin/xdotool", "type", "--window", "0x123", "--clearmodifiers", "--delay", "2", "--", "$(touch nope); example"]);
  await assert.rejects(f.computer.call("input", { window: "0x123", snapshot: token, action: "key", key: "Return" }), /used/);
});
test("X11 rejects stale/replaced/wrong windows and unsafe input without an action", async () => {
  for (const mode of ["pid", "time", "window", "key", "bounds"]) {
    const f = fixture(); const snapshot = await f.snapshot();
    if (mode === "pid") f.changePid(); if (mode === "time") f.expire();
    await assert.rejects(f.computer.call("input", { window: mode === "window" ? "0x456" : "0x123", snapshot,
      action: mode === "bounds" ? "click" : "key", key: mode === "key" ? "Return;exec" : "Return", x: 1, y: 0 }));
    assert.ok(!f.calls.some(c => ["key", "mousemove", "type"].includes(c[1])));
  }
  await assert.rejects(fixture().computer.call("snapshot", { window: "--help" }));
});
