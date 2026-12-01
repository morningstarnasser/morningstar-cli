import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
/** Ink 5's public clear() leaves its Static replay cache intact. Validate the
 * installed renderer before deletion, then reset that cache alongside our mirror.
 * Kept in one adapter so an incompatible Ink upgrade fails before data is erased. */
export async function prepareInkSessionReset(stdout = process.stdout) {
    if (!stdout.isTTY)
        return () => { };
    const entry = createRequire(import.meta.url).resolve("ink");
    const { default: instances } = await import(pathToFileURL(join(dirname(entry), "instances.js")).href);
    const ink = instances?.get(stdout);
    if (!ink || typeof ink.fullStaticOutput !== "string" || typeof ink.lastOutput !== "string"
        || typeof ink.log?.clear !== "function" || typeof ink.throttledLog?.cancel !== "function"
        || typeof ink.rootNode?.onRender?.cancel !== "function") {
        throw new Error("Dieser Terminal-Renderer unterstützt das sichere Leeren noch nicht. Nichts gelöscht.");
    }
    return () => {
        ink.rootNode.onRender.cancel();
        ink.throttledLog.cancel();
        ink.log.clear();
        ink.fullStaticOutput = "";
        ink.lastOutput = "";
    };
}
//# sourceMappingURL=ink-session-reset.js.map