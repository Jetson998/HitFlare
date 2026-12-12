export const NANO_BANANA_MODEL = "gemini-nano-banana-3";
export const NANO_BANANA_SCALES = ["auto", "1k", "2k", "4k", "8k"];
export const NANO_BANANA_RATIOS = ["auto", "1:1", "1:4", "1:8", "2:3", "3:2", "3:4", "4:1", "4:3", "4:5", "5:4", "8:1", "9:16", "16:9", "21:9"];

export function isNanoBanana3(model) {
    return String(model || "").trim().toLowerCase().replace(/^models\//, "") === NANO_BANANA_MODEL;
}

export function nanoBananaSelection(size) {
    const [first, second, extra] = size.trim().toLowerCase().split(/\s+/);
    if (extra) return null;
    if (NANO_BANANA_SCALES.includes(first) && (!second || NANO_BANANA_RATIOS.includes(second))) return [first, second || "auto"];
    if (!second && NANO_BANANA_RATIOS.includes(first)) return ["auto", first];
    return null;
}

export function nanoBananaSize(scale, ratio) {
    if (scale === "auto") return ratio;
    return ratio === "auto" ? scale : `${scale} ${ratio}`;
}
