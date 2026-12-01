import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import React from "react";
import { render, Static, Text, Box } from "ink";
import { prepareInkSessionReset } from "../src/runtime/ink-session-reset.js";

test("deleting a session clears Ink's own Static replay cache even after a tall frame or resize", async () => {
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 60, rows: 5 });
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} });
  let output = ""; stdout.on("data", chunk => { output += chunk.toString(); });
  const tree = (key: number, text: string) => React.createElement(React.Fragment, {},
    React.createElement(Static<string>, { key, items: [text], children: value => React.createElement(Text, { key: value }, value) }),
    React.createElement(Box, { flexDirection: "column" }, React.createElement(Text, {}, "one\ntwo\nthree\nfour\nfive\nsix")));
  const app = render(tree(0, "old-secret-nonce"), { stdout: stdout as any, stdin: stdin as any, stderr: stdout as any, exitOnCtrlC: false, patchConsole: false });
  try {
    await new Promise(r => setTimeout(r, 100)); assert.match(output, /old-secret-nonce/);
    const reset = await prepareInkSessionReset(stdout as any); reset(); output = "";
    app.rerender(tree(1, "fresh result")); await new Promise(r => setTimeout(r, 100));
    stdout.columns = 50; stdout.emit("resize"); await new Promise(r => setTimeout(r, 100));
    assert.match(output, /fresh result/); assert.doesNotMatch(output, /old-secret-nonce/);
  } finally { app.unmount(); app.cleanup(); stdout.destroy(); stdin.destroy(); }
});

test("unrecognized renderer fails closed before erasure; nonterminal output needs no replay reset", async () => {
  await assert.rejects(prepareInkSessionReset({ isTTY: true } as any), /Nichts gelöscht/);
  const reset = await prepareInkSessionReset({ isTTY: false } as any); reset();
});
