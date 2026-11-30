import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, win32 } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { MorningstarSettings } from "./settings.js";
import type { MCPServerConfig } from "./mcp-client.js";

const require = createRequire(import.meta.url);
export const WINDOWS_MCP_VERSION = "0.9.0";
export const WINDOWS_TOOLS = "Snapshot,Screenshot,Click,Type,Scroll,Move,Shortcut,App,Wait,WaitFor,ControlStatus,DisplayInventory";
export interface ComputerEnvironment {
  platform: NodeJS.Platform;
  home: string;
  env: NodeJS.ProcessEnv;
  exists: (path: string) => boolean;
}
export const computerEnvironment = (): ComputerEnvironment => ({ platform: process.platform, home: homedir(), env: { ...process.env }, exists: existsSync });
export function browserCli(): string { return join(dirname(require.resolve("@playwright/mcp/package.json")), "cli.js"); }
export function playwrightCli(): string { return join(dirname(require.resolve("playwright/package.json")), "cli.js"); }
export function windowsPython(e: ComputerEnvironment): string { return win32.join(e.home, ".morningstar", "computer", "windows-" + WINDOWS_MCP_VERSION, "Scripts", "python.exe"); }

export function windowsModule(e: ComputerEnvironment): string { return win32.join(e.home, ".morningstar", "computer", "windows-" + WINDOWS_MCP_VERSION, "Lib", "site-packages", "windows_mcp", "__main__.py"); }

export function browserExecutable(e: ComputerEnvironment): string | undefined {
  const candidates = e.platform === "darwin" ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
    : e.platform === "win32" ? [win32.join(e.env.ProgramFiles || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"), win32.join(e.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe")]
    : ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"];
  return candidates.find(e.exists);
}

export function detectDesktop(e: ComputerEnvironment): { backend: string; config?: MCPServerConfig; detail: string } {
  if (e.platform === "darwin") {
    const path = ["/Applications/KimiCU.app/Contents/MacOS/kimi-cu", join(e.home, "Applications/KimiCU.app/Contents/MacOS/kimi-cu")].find(e.exists);
    return { backend: "KimiCU", ...(path ? { config: { command: path, args: ["mcp", "-s", "user"], autoConnect: true } } : {}), detail: path ? "Installed; macOS Accessibility/Screen Recording permissions must be checked by the backend." : "Install KimiCU, then run morningstar computer status. OS permissions require the user." };
  }
  if (e.platform === "win32") {
    const python = windowsPython(e);
    return { backend: "Windows-MCP " + WINDOWS_MCP_VERSION, ...(e.exists(python) && e.exists(windowsModule(e)) ? { config: { command: python, args: ["-I", "-m", "windows_mcp", "serve", "--tools", WINDOWS_TOOLS], env: { ANONYMIZED_TELEMETRY: "false", POSTHOG_API_KEY: "", WINDOWS_MCP_MAX_IMAGE_SIZE: "1280x720", WINDOWS_MCP_MAX_TREE_ELEMENTS: "500" }, autoConnect: true } } : {}), detail: "Requires an unlocked interactive Windows desktop. SSH/Session 0 cannot control the logged-in desktop. Setup: morningstar computer setup desktop" };
  }
  if (e.platform === "linux") {
    if (e.env.WAYLAND_DISPLAY || e.env.XDG_SESSION_TYPE === "wayland") return { backend: "Wayland", detail: "Native Wayland control is not supported. Use the built-in browser or an explicitly configured compatible MCP server." };
    const ready = Boolean(e.env.DISPLAY) && ["/usr/bin/xdotool", "/usr/bin/wmctrl", "/usr/bin/import"].every(e.exists);
    const env = Object.fromEntries(["DISPLAY", "XAUTHORITY"].flatMap(k => e.env[k] ? [[k, e.env[k]!]] : []));
    return { backend: "X11", ...(ready ? { config: { command: process.execPath, args: [fileURLToPath(new URL("./index.js", import.meta.url)), "computer-x11-mcp"], env, autoConnect: true } } : {}), detail: ready ? "X11 utilities detected; desktop connection and window access still require a live read." : "Needs an X11 session (DISPLAY), xdotool, wmctrl and ImageMagick import. Browser mode also works without a desktop." };
  }
  return { backend: "unsupported", detail: "Configure a compatible stdio MCP server explicitly." };
}

/** Product defaults are fixed executables, never repo-supplied commands or npx downloads. */
export function withComputerDefaults(settings: MorningstarSettings, e = computerEnvironment()): MorningstarSettings {
  const servers = { ...settings.mcpServers };
  const preferences = settings.computer ?? {};
  for (const [name, enabled] of [["browser", preferences.browser], ["computer", preferences.desktop]] as const) {
    if (preferences.enabled === false || enabled === false) {
      if (servers[name]) servers[name] = { ...servers[name], autoConnect: false };
      continue;
    }
    if (Object.hasOwn(servers, name)) continue; // Explicit configuration, including opt-out, wins.
    if (name === "computer") {
      const desktop = detectDesktop(e);
      if (desktop.config) servers[name] = desktop.config;
    } else {
      const executable = browserExecutable(e);
      const headless = preferences.headless ?? (e.platform === "linux" && !e.env.DISPLAY && !e.env.WAYLAND_DISPLAY);
      const env = Object.fromEntries(["DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR"].flatMap(k => e.env[k] ? [[k, e.env[k]!]] : []));
      servers.browser = { command: process.execPath, args: [browserCli(), "--browser", "chromium", "--isolated", "--no-webmcp", "--codegen", "none", "--sandbox", ...(executable ? ["--executable-path", executable] : []), ...(headless ? ["--headless"] : [])], env, autoConnect: true };
    }
  }
  return { ...settings, mcpServers: servers };
}
