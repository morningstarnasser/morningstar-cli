import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
const root = () => join(homedir(), ".morningstar");
export const validSessionId = (id) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(id);
const validate = (id) => { if (!validSessionId(id))
    throw new Error("Ungültige Sitzungs-ID."); };
/** Never follow a symlink in private storage, including intermediate directories. */
function stat(base, file) {
    const rel = relative(base, file);
    if (rel.startsWith("..") || rel.startsWith(sep))
        throw new Error("Ungültiger Speicherpfad.");
    let path = base;
    for (const part of ["", ...rel.split(sep).filter(Boolean)]) {
        if (part)
            path = join(path, part);
        try {
            const s = lstatSync(path);
            if (s.isSymbolicLink() || (path !== file && !s.isDirectory()))
                throw new Error("Sitzungsspeicher enthält einen symbolischen Link oder ungültigen Ordner.");
            if (path === file)
                return s;
        }
        catch (error) {
            if (error.code === "ENOENT")
                return;
            throw error;
        }
    }
}
function read(base, file) {
    const s = stat(base, file);
    if (!s)
        return;
    if (!s.isFile() || s.size > 32 * 1024 * 1024)
        throw new Error("Sitzungsdatei ist ungültig oder zu gross.");
    return readFileSync(file, "utf8");
}
function names(base, dir) {
    const s = stat(base, dir);
    if (!s)
        return [];
    if (!s.isDirectory())
        throw new Error("Ungültiger Sitzungsordner.");
    return readdirSync(dir);
}
function atomic(base, file, text) {
    stat(base, file);
    const temp = join(dirname(file), `.erase-${randomUUID()}.tmp`);
    try {
        writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
        renameSync(temp, file);
    }
    finally {
        try {
            unlinkSync(temp);
        }
        catch (error) {
            if (error.code !== "ENOENT")
                throw error;
        }
    }
}
export function isSessionForgotten(id, base = root()) {
    if (!id || !validSessionId(id))
        return false;
    return Boolean(stat(base, join(base, "forgotten-sessions", `${id}.json`)));
}
/** Build and validate the complete local scope before changing any file. */
export function planSessionErasure(id, includeMemory = false, base = root()) {
    validate(id);
    const ids = new Set([id]), changes = [];
    for (const name of names(base, join(base, "forgotten-sessions"))) {
        if (!name.endsWith(".json") || !validSessionId(name.slice(0, -5)))
            continue;
        const data = JSON.parse(read(base, join(base, "forgotten-sessions", name)));
        if (data?.rootId === id && data.id === name.slice(0, -5))
            ids.add(data.id);
    }
    let legacyRecords = 0;
    const records = [];
    for (const name of names(base, join(base, "history"))) {
        if (!name.endsWith(".json") || !validSessionId(name.slice(0, -5)))
            continue;
        const file = join(base, "history", name), raw = read(base, file);
        let data;
        try {
            data = JSON.parse(raw);
        }
        catch {
            if (name === `${id}.json`)
                changes.push({ file, before: raw });
            continue;
        }
        if (data?.id === name.slice(0, -5))
            records.push({ file, raw, data });
    }
    let count;
    do {
        count = ids.size;
        for (const r of records)
            if (ids.has(r.data.sourceSessionId))
                ids.add(r.data.id);
    } while (count !== ids.size);
    for (const r of records)
        if (ids.has(r.data.id))
            changes.push({ file: r.file, before: r.raw });
    for (const name of names(base, join(base, "autosave"))) {
        if (!name.endsWith(".json"))
            continue;
        const file = join(base, "autosave", name), raw = read(base, file);
        const data = JSON.parse(raw);
        if (ids.has(data?.sourceSessionId))
            changes.push({ file, before: raw });
        else if (!data?.sourceSessionId)
            legacyRecords++;
    }
    for (const owner of ids) {
        const dir = join(base, "branches", owner);
        for (const name of names(base, dir)) {
            if (!/^[a-zA-Z0-9_-]+\.json$/.test(name))
                continue;
            const file = join(dir, name), raw = read(base, file);
            changes.push({ file, before: raw });
        }
    }
    const inputFile = join(base, "input-history.json"), input = read(base, inputFile);
    if (input !== undefined) {
        const all = JSON.parse(input);
        if (!Array.isArray(all) || all.some(e => !e || typeof e.input !== "string"))
            throw new Error("Eingabeverlauf ist beschädigt; nichts gelöscht.");
        const kept = all.filter(e => !ids.has(e.sourceSessionId));
        legacyRecords += all.filter(e => !e.sourceSessionId).length;
        if (kept.length !== all.length)
            changes.push({ file: inputFile, before: input, after: JSON.stringify(kept, null, 2) });
    }
    if (includeMemory) {
        const learning = join(base, "learning");
        const projects = join(learning, "projects");
        const locations = [learning, ...names(base, projects).filter(n => /^[a-zA-Z0-9_-]{1,80}$/.test(n)).map(n => join(projects, n))];
        for (const dir of locations) {
            for (const name of names(base, dir)) {
                if (!/^observations\.jsonl(?:\.\d+\.bak)?$/.test(name))
                    continue;
                const file = join(dir, name), raw = read(base, file);
                const rows = raw.split("\n").filter(Boolean).map(line => ({ line, data: JSON.parse(line) }));
                const kept = rows.filter(r => !ids.has(r.data?.sourceSessionId));
                legacyRecords += rows.filter(r => !r.data?.sourceSessionId).length;
                if (kept.length !== rows.length)
                    changes.push({ file, before: raw, after: kept.map(r => r.line).join("\n") + (kept.length ? "\n" : "") });
            }
            const instincts = dir === learning ? join(dir, "instincts", "personal") : join(dir, "instincts");
            for (const name of names(base, instincts)) {
                if (!/^[a-zA-Z0-9_-]+\.json$/.test(name))
                    continue;
                const file = join(instincts, name), raw = read(base, file);
                const data = JSON.parse(raw);
                if (["user-correction", "verified-check"].includes(data?.source)) {
                    if (ids.has(data.sourceSessionId))
                        changes.push({ file, before: raw });
                    else if (!data.sourceSessionId)
                        legacyRecords++;
                }
            }
        }
    }
    return { id, ids: [...ids], includeMemory, changes, legacyRecords, base };
}
/** Minimal tombstones contain no conversation text; stale writers must not revive it. */
export function eraseSession(plan) {
    const { base } = plan;
    for (const change of plan.changes)
        if (read(base, change.file) !== change.before)
            throw new Error("Sitzungsdaten wurden inzwischen geändert. Erneut auswählen und bestätigen.");
    stat(base, base);
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const tombstones = join(base, "forgotten-sessions");
    stat(base, tombstones);
    mkdirSync(tombstones, { recursive: true, mode: 0o700 });
    chmodSync(tombstones, 0o700);
    // Preflight every tombstone too: no partial deletion on a known symlink error.
    for (const id of plan.ids)
        stat(base, join(tombstones, `${id}.json`));
    const mark = (pending) => { for (const id of plan.ids)
        atomic(base, join(tombstones, `${id}.json`), JSON.stringify({ id, rootId: plan.id, pending, deletedAt: new Date().toISOString() })); };
    const errors = [];
    let files = 0;
    try {
        mark(true);
    }
    catch (error) {
        return { complete: false, files, errors: [`Löschsperre: ${error.message}`], ids: plan.ids, legacyRecords: plan.legacyRecords };
    }
    for (const change of plan.changes) {
        try {
            if (read(base, change.file) !== change.before)
                throw new Error("Datei wurde während des Löschens geändert.");
            if (change.after === undefined)
                unlinkSync(change.file);
            else
                atomic(base, change.file, change.after);
            files++;
        }
        catch (error) {
            errors.push(`${relative(base, change.file)}: ${error.message}`);
        }
    }
    if (!errors.length) {
        try {
            mark(false);
        }
        catch (error) {
            errors.push(`Löschabschluss: ${error.message}`);
        }
    }
    return { complete: !errors.length, files, errors, ids: plan.ids, legacyRecords: plan.legacyRecords };
}
export async function waitForSessionIdle(busy, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (busy()) {
        if (Date.now() >= deadline)
            throw new Error("Der Lauf beendet sich noch. Nichts gelöscht; nach dem Abschluss erneut versuchen.");
        await new Promise(resolve => setTimeout(resolve, 20));
    }
}
//# sourceMappingURL=session-erasure.js.map