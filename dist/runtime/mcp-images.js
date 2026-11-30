import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attachImage } from "./images.js";
/** Snapshot bounded inline images only; never fetch MCP-supplied URLs or paths. */
export function attachMCPImages(response, cache) {
    const images = [];
    const warnings = [];
    const media = Array.isArray(response.content) ? response.content.filter(c => c?.type === "image") : [];
    if (media.length > 3)
        warnings.push("Only the first three MCP images were attached.");
    for (const item of media.slice(0, 3)) {
        let temporary;
        try {
            if (typeof item.data !== "string" || item.data.length > 7_000_000 || !item.data.length || /[^A-Za-z0-9+/=]/.test(item.data))
                throw new Error("Invalid or oversized base64 image");
            if (!/^(image\/(png|jpeg|gif|webp))$/.test(item.mimeType ?? ""))
                throw new Error("Unsupported image MIME type");
            const bytes = Buffer.from(item.data, "base64");
            if (bytes.toString("base64") !== item.data)
                throw new Error("Invalid base64 image");
            if (bytes.length > 5 * 1024 * 1024)
                throw new Error("Image exceeds 5 MiB");
            temporary = mkdtempSync(join(tmpdir(), "morningstar-mcp-image-"));
            const path = join(temporary, "screenshot");
            writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
            const attached = attachImage(path, images.length + 1, cache);
            if (attached.mimeType !== item.mimeType)
                throw new Error("Image bytes do not match MIME type");
            images.push(attached);
        }
        catch (error) {
            warnings.push(`MCP image not attached: ${error.message}. Use an accessibility/DOM snapshot; do not claim to have seen the screenshot.`);
        }
        finally {
            if (temporary)
                rmSync(temporary, { recursive: true, force: true });
        }
    }
    return { images, warning: warnings.join("\n") };
}
//# sourceMappingURL=mcp-images.js.map