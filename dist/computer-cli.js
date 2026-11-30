import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname } from "node:path";
import { browserExecutable, computerEnvironment, detectDesktop, playwrightCli, WINDOWS_MCP_VERSION, windowsPython, withComputerDefaults } from "./computer-defaults.js";
import { loadSettings, updateGlobalComputerSettings } from "./settings.js";
import { MCPClient } from "./mcp-client.js";
const exec = promisify(execFile);
export async function computerCommand(args, cwd = process.cwd()) {
    const json = args.includes("--json");
    const words = args.filter(a => a !== "--json");
    const action = words[0] ?? "status";
    const e = computerEnvironment();
    const settings = loadSettings(cwd);
    const format = (data) => JSON.stringify(data, null, json ? undefined : 2);
    if (["on", "off"].includes(action) && words.length === 1) {
        updateGlobalComputerSettings({ enabled: action === "on" });
        return { code: 0, output: `Computer/browser defaults ${action}. Restart Morningstar to apply this to all connections.` };
    }
    if (action === "setup" && words.length <= 2 && [undefined, "browser", "desktop"].includes(words[1])) {
        const target = words[1] ?? "browser";
        if (target === "browser") {
            if (!browserExecutable(e))
                await exec(process.execPath, [playwrightCli(), "install", "chromium"], { timeout: 600_000, maxBuffer: 4_000_000 });
            return { code: 0, output: "Browser executable available. Run morningstar computer probe browser to verify launching it. Linux may need Playwright system libraries installed by the administrator." };
        }
        if (e.platform === "win32") {
            // Explicit setup only: isolate pinned backend from system Python and user packages.
            const python = windowsPython(e);
            const venv = dirname(dirname(python));
            await exec("uv", ["venv", "--python", "3.14", "--allow-existing", venv], { timeout: 600_000, maxBuffer: 2_000_000 });
            await exec("uv", ["pip", "install", "--python", python, `windows-mcp==${WINDOWS_MCP_VERSION}`], { timeout: 600_000, maxBuffer: 2_000_000 });
            return { code: 0, output: "Windows-MCP installed in Morningstar's private environment. Run Morningstar in your logged-in desktop terminal; computer probe desktop verifies the backend." };
        }
        return { code: detectDesktop(e).config ? 0 : 1, output: detectDesktop(e).detail };
    }
    if (action === "probe" && words.length === 2 && ["browser", "desktop"].includes(words[1])) {
        const name = words[1] === "desktop" ? "computer" : "browser";
        const config = withComputerDefaults(settings, e).mcpServers?.[name];
        if (!config?.autoConnect)
            return { code: 1, output: "Backend disabled or not installed. Run morningstar computer status." };
        const client = new MCPClient(config);
        try {
            await client.connect();
            const tools = await client.listTools();
            const candidates = name === "browser" ? ["browser_tabs"] : ["list_apps", "Snapshot", "list_windows"];
            const tool = tools.find(t => candidates.includes(t.name));
            if (!tool)
                throw new Error("No supported read-only probe tool advertised by this backend.");
            const result = await client.callTool(tool.name, name === "browser" ? { action: "list" } : tool.name === "Snapshot" ? { use_vision: false } : {});
            return { code: result.isError ? 1 : 0, output: format({ backend: name, checked: tool.name, success: !result.isError, observation: result.content.filter(c => c.type === "text").map(c => c.text).join("\n").slice(0, 16_000) }) };
        }
        finally {
            await client.disconnect();
        }
    }
    if (action !== "status" || words.length > 1)
        return { code: 2, output: "Usage: morningstar computer [status|on|off|setup browser|setup desktop|probe browser|probe desktop] [--json]" };
    const effective = withComputerDefaults(settings, e);
    const desktop = detectDesktop(e);
    return { code: 0, output: format({ platform: e.platform, enabled: settings.computer?.enabled !== false,
            browser: { autoConnect: effective.mcpServers?.browser?.autoConnect === true, backend: settings.mcpServers?.browser ? "configured MCP" : "Playwright MCP (bundled)", executableDetected: Boolean(browserExecutable(e)), probe: "morningstar computer probe browser" },
            desktop: { autoConnect: effective.mcpServers?.computer?.autoConnect === true, backend: settings.mcpServers?.computer ? "configured MCP" : desktop.backend, detail: desktop.detail, probe: "morningstar computer probe desktop" },
            note: "Detection does not verify OS permissions or a live desktop. All tool execution keeps normal Morningstar permissions. No MCP port or login service is opened." }) };
}
export async function runComputerCli(args) {
    try {
        const result = await computerCommand(args);
        console.log(result.output);
        return result.code;
    }
    catch (error) {
        console.error(`Computer: ${error.message}`);
        return 1;
    }
}
//# sourceMappingURL=computer-cli.js.map