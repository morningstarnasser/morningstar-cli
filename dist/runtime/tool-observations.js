import { imageData, MAX_IMAGES } from "./images.js";
/** Preserve the transcript and user uploads; bound only tool images in requests. */
export function recentToolObservations(messages) {
    const uploads = messages.filter(m => m.contextKind !== "tool-feedback").flatMap(m => m.images ?? []);
    const bytes = (image) => Buffer.byteLength(imageData(image), "base64");
    let remaining = 20 * 1024 * 1024 - uploads.reduce((n, image) => n + bytes(image), 0);
    let available = Math.max(0, MAX_IMAGES - uploads.length), observations = 0;
    return [...messages].reverse().map(message => {
        if (message.contextKind !== "tool-feedback" || !message.images?.length)
            return message;
        observations++;
        const images = message.images.filter(image => {
            if (observations > 3 || available <= 0)
                return false;
            const size = bytes(image);
            if (size > remaining)
                return false;
            available--;
            remaining -= size;
            return true;
        });
        return images.length === message.images.length ? message : {
            ...message, images: images.length ? images : undefined,
            content: message.content + " [Older or excess tool images omitted from this request. Inspect the current AX/DOM state when needed.]",
        };
    }).reverse();
}
//# sourceMappingURL=tool-observations.js.map