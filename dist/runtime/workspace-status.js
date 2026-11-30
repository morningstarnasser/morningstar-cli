import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { basename, win32 } from "node:path";
import { displayText } from "./work-log.js";
const exec = promisify(execFile);
/** NUL records also support tabs/newlines in filenames and Git's rename records. */
export function parseNumstat(output) {
    let added = 0, removed = 0, binary = 0;
    const records = output.split("\0");
    if (records.pop() !== "")
        throw new Error("Incomplete numstat output");
    for (let i = 0; i < records.length; i++) {
        const row = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(records[i]);
        if (!row)
            throw new Error("Invalid numstat record");
        if (!row[3]) {
            if (!records[i + 1] || !records[i + 2])
                throw new Error("Incomplete rename record");
            i += 2;
        }
        if (row[1] === "-" && row[2] === "-")
            binary++;
        else {
            if (row[1] === "-" || row[2] === "-")
                throw new Error("Invalid binary record");
            added += Number(row[1]);
            removed += Number(row[2]);
            if (![added, removed].every(Number.isSafeInteger))
                throw new Error("Diff count exceeds integer range");
        }
    }
    return { kind: "ready", added, removed, binary };
}
/** Read-only net working-tree diff against HEAD: staged + unstaged, no double count. */
export async function readWorkspaceDiff(cwd, signal) {
    const git = (args, overrides = []) => exec("git", ["--no-pager", "-c", "core.fsmonitor=false", ...overrides, ...args], {
        cwd, signal, encoding: "utf8", timeout: 3000, maxBuffer: 1024 * 1024, windowsHide: true,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
    });
    try {
        // Even --no-ext-diff/--no-textconv can invoke clean/process filters. Discover
        // their configuration keys without running them, then disable them for this read.
        let keys = [];
        try {
            keys = (await git(["config", "--null", "--name-only", "--get-regexp", "^filter\\..*\\.(clean|process|required)$"])).stdout.split("\0").filter(Boolean);
        }
        catch (error) {
            if (error.code !== 1)
                throw error;
        }
        if (keys.length > 256 || keys.some(key => !/^filter\.[^\r\n]+\.(clean|process|required)$/i.test(key)))
            throw new Error("Unsupported filter configuration");
        const filters = [...new Set(keys.map(key => key.replace(/\.(clean|process|required)$/i, "")))];
        const overrides = filters.flatMap(key => ["-c", `${key}.clean=`, "-c", `${key}.process=`, "-c", `${key}.required=false`]);
        return parseNumstat((await git(["diff", "--numstat", "-z", "--no-relative", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", "HEAD", "--"], overrides)).stdout);
    }
    catch {
        if (signal?.aborted)
            return { kind: "unavailable" };
        try {
            if ((await git(["rev-parse", "--is-inside-work-tree"])).stdout.trim() !== "true")
                return { kind: "none" };
            try {
                await git(["rev-parse", "--verify", "--quiet", "HEAD"]);
            }
            catch (error) {
                if (error.code === 1)
                    return { kind: "unborn" };
            }
        }
        catch (error) {
            if (String(error.stderr).includes("not a git repository"))
                return { kind: "none" };
        }
        return { kind: "unavailable" };
    }
}
export function workspaceName(cwd) {
    const name = /^[a-z]:[\\/]|^\\\\/i.test(cwd) ? win32.basename(cwd) : basename(cwd);
    return displayText(name || cwd).replace(/[\r\n\t]/g, " ");
}
export function sessionDuration(start, now = Date.now()) {
    if (!Number.isFinite(start) || !Number.isFinite(now))
        return "—";
    const seconds = Math.max(0, Math.floor((now - start) / 1000));
    if (seconds < 60)
        return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
export function diffLabel(diff) {
    if (diff.kind === "ready")
        return `+${diff.added} -${diff.removed}${diff.binary ? ` · ${diff.binary} bin` : ""}`;
    return { loading: "Git …", none: "kein Git", unborn: "Git ohne HEAD", unavailable: "Git ?" }[diff.kind];
}
//# sourceMappingURL=workspace-status.js.map