import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { discoverClaudeModels, parseClaudeModels } from "../src/providers/claude-model-catalog.js";
import { clearCliInventory, refreshCliProviders } from "../src/cli-provider-discovery.js";
import { listProviders, resolveModelName } from "../src/providers.js";
import { buildModelChoices, filterModelChoices } from "../src/components/ModelPicker.js";

test("Claude keeps all vendor entries including overflow, custom IDs and extended context, never account data", () => {
  const models = parseClaudeModels([
    { value: "default", displayName: "Default" },
    { value: "fable", displayName: "Fable current", resolvedModel: "claude-fable-current", account: "private" },
    { value: "claude-older", overflow: true }, { value: "sonnet[1m]" },
    { value: "arn:aws:bedrock:region:123:inference-profile/custom" },
    { value: "fable" }, { value: "--inject" }, { value: "bad\u001b[31m" },
  ]);
  assert.equal(models.length, 5);
  assert.equal(models[1].resolvedModel, "claude-fable-current");
  assert.equal(models[2].displayName, "claude-older");
  assert.doesNotMatch(JSON.stringify(models), /private|inject/);
  assert.equal(resolveModelName("claude-cli/sonnet[1m]", "claude-cli"), "sonnet[1m]");
  assert.throws(() => parseClaudeModels(undefined), /invalid/);
  assert.deepEqual(parseClaudeModels([]), []);
  assert.doesNotMatch(parseClaudeModels([{ value: "safe", displayName: "\u001b[31mred\u202e" }])[0].displayName, /[\u001b\u202e]/);
});

test("fresh catalog reaches actual picker, new models appear, removed models disappear, failure stays explicit", async () => {
  const find = (bin: string) => bin === "claude" ? { file: "/fixture/claude", args: [] } : undefined;
  const probe = async () => ({ stdout: '{"loggedIn":true}', stderr: "" });
  let models = [{ value: "default", displayName: "Default", description: "" }, { value: "fable", displayName: "Fable future", description: "" }];
  const claudeModels = async () => models;
  try {
    await refreshCliProviders({ find, probe, claudeModels });
    const choices = buildModelChoices(listProviders(), "claude-cli", "claude-cli");
    assert.equal(filterModelChoices(choices, "Fable future")[0].model, "claude-cli/fable");
    models = [{ value: "new-version", displayName: "New version", description: "" }];
    await refreshCliProviders({ find, probe, claudeModels });
    assert.deepEqual(listProviders().find(p => p.name === "claude-cli")?.models, ["claude-cli/new-version"]);
    models = [];
    await refreshCliProviders({ find, probe, claudeModels });
    assert.deepEqual(listProviders().find(p => p.name === "claude-cli")?.models, []);
    await refreshCliProviders({ find, probe, claudeModels: async () => { throw new Error("private account payload"); } });
    assert.deepEqual(listProviders().find(p => p.name === "claude-cli")?.models, []);
    assert.doesNotMatch(JSON.stringify(listProviders()), /private account/);
  } finally { clearCliInventory(); }
});

test("real subprocess handshake sends no prompt, denies tools, decodes split UTF-8 and cleans up", async () => {
  const root = mkdtempSync(join(tmpdir(), "claude-catalog-test-"));
  const report = join(root, "report.json"), script = join(root, "fixture.cjs");
  writeFileSync(script, `const fs=require('fs');process.stdin.once('data',chunk=>{
    const request=JSON.parse(chunk);fs.writeFileSync(${JSON.stringify(report)},JSON.stringify({request,args:process.argv.slice(2),cwd:process.cwd()}));
    const out=Buffer.from(JSON.stringify({type:'control_response',response:{subtype:'success',request_id:request.request_id,response:{models:[{value:'fable',displayName:'Modèle aktuell'}]}}})+'\\n');
    const split=out.indexOf(Buffer.from('è'))+1;process.stdout.write(out.subarray(0,split));setTimeout(()=>process.stdout.write(out.subarray(split)),10);
  });setInterval(()=>{},1000);`);
  try {
    assert.equal((await discoverClaudeModels({ file: process.execPath, args: [script] }))[0].displayName, "Modèle aktuell");
    const data = JSON.parse(readFileSync(report, "utf8"));
    assert.equal(data.request.type, "control_request");
    assert.deepEqual(data.request.request, { subtype: "initialize" });
    assert.equal(data.args[data.args.indexOf("--tools") + 1], "");
    assert.ok(data.args.includes("--strict-mcp-config"));
    assert.ok(data.args.includes("--no-session-persistence"));
    assert.equal(existsSync(data.cwd), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("unavailable process, timeout, malformed/error and unexpected tool requests fail without leaking payloads", async () => {
  await assert.rejects(discoverClaudeModels({ file: join(tmpdir(), "no-such-morningstar-claude-executable"), args: [] }), /process failed/);
  const root = mkdtempSync(join(tmpdir(), "claude-catalog-fail-"));
  try {
    for (const [name, body, timeout] of [
      ["timeout", "setInterval(()=>{},1000)", 150],
      ["malformed", "process.stdout.write('private invalid json\\n')", 2000],
      ["tool", "process.stdout.write(JSON.stringify({type:'control_request',request:{subtype:'can_use_tool',private:'secret'}})+'\\n')", 2000],
      ["error", "process.stdin.once('data',b=>process.stdout.write(JSON.stringify({type:'control_response',response:{subtype:'error',request_id:JSON.parse(b).request_id,error:'secret'}})+'\\n'))", 2000],
    ] as const) {
      const script = join(root, name + ".cjs"); writeFileSync(script, body);
      await assert.rejects(discoverClaudeModels({ file: process.execPath, args: [script] }, timeout), error => {
        assert.doesNotMatch(String(error), /private|secret/); return true;
      });
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
