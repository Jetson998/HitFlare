import { modelOptionName, type AiConfig } from "@/stores/use-config-store";

export const REVERSE_PROMPT_GIF_NOTICE = "反推框架适配中，预计 1130 上线";
export const IMAGE_OUTPUT_FORMATS = ["png", "jpeg", "webp", "gif"] as const;
export type ImageOutputFormat = (typeof IMAGE_OUTPUT_FORMATS)[number];

export function isImage26Model(model: string) {
    const name = modelOptionName(model).trim().toLowerCase();
    return name === "gpt-image-2.6-flare" || name === "gpt-image-2.6-sunburst";
}

export function isExtendedImageQualityModel(model: string) {
    const name = modelOptionName(model).trim().toLowerCase();
    return /^gpt-image-2\.5-(?:flare|sunburst)$/.test(name) || isImage26Model(model);
}

export function storedOutputFormat(value: string | undefined): ImageOutputFormat | "" {
    const format = value?.trim().toLowerCase();
    return format === "png" || format === "jpeg" || format === "webp" || format === "gif" ? format : "";
}

/** Request format. A saved GIF stays in config, but a non-2.6 model sends PNG. */
export function effectiveOutputFormat(model: string, value: string | undefined): ImageOutputFormat {
    const stored = storedOutputFormat(value);
    if (stored === "gif" && !isImage26Model(model)) return "png";
    return stored || "png";
}

export function closedTransparentNotice(format: ImageOutputFormat) {
    if (format === "jpeg") return "官方 JPEG 不能使用透明背景，已关闭透明背景";
    if (format === "gif") return "官方 GIF 不能使用透明背景，已关闭透明背景";
    return "透明背景仅支持 PNG，已关闭透明背景";
}

export function restoredPngNotice(format: ImageOutputFormat) {
    return format === "webp" ? "透明背景仅支持 PNG，已改回 PNG" : "官方透明背景不能用于当前格式，已改回 PNG";
}

export function snapFrameDuration(value: number) {
    return Math.min(2000, Math.max(20, Math.round(value / 10) * 10));
}

function readOptionalInteger(value: string | undefined) {
    const text = value?.trim() || "";
    if (!text) return undefined;
    if (!/^\d+$/.test(text)) return "invalid" as const;
    return Number(text);
}

/** Returns a number to send, undefined to omit, or invalid so the caller refuses without rewriting it. */
export function frameCountForRequest(format: ImageOutputFormat, value: string | undefined) {
    if (format !== "gif") return undefined;
    const count = readOptionalInteger(value);
    if (count === "invalid" || (count !== undefined && (count < 2 || count > 16))) return "invalid" as const;
    return count === 9 ? undefined : count;
}

export function frameDurationForRequest(format: ImageOutputFormat, value: string | undefined) {
    if (format !== "gif") return undefined;
    const duration = readOptionalInteger(value);
    if (duration === "invalid" || (duration !== undefined && (duration < 20 || duration > 2000 || duration % 10 !== 0))) return "invalid" as const;
    return duration === 200 ? undefined : duration;
}

export function isGifBytes(bytes: Uint8Array) {
    const head = String.fromCharCode(...bytes.subarray(0, 6));
    return head === "GIF87a" || head === "GIF89a";
}

export function isStaticImageBytes(bytes: Uint8Array) {
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true;
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
    return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
}

/** Extension is ignored. A PNG/JPEG/WebP header is not a GIF even if the browser labels it image/gif. */
export function isReversePromptGif(bytes: Uint8Array, mime = "") {
    if (isStaticImageBytes(bytes)) return false;
    return isGifBytes(bytes) || mime === "image/gif";
}
