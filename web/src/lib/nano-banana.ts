export const NANO_BANANA_MODEL = "gemini-nano-banana-3";
export const NANO_BANANA_SCALES = ["auto", "1k", "2k", "4k", "8k"];
export const NANO_BANANA_RATIOS = [
    { value: "auto", width: 0, height: 0 },
    { value: "1:1", width: 1, height: 1 },
    { value: "1:4", width: 1, height: 4 },
    { value: "1:8", width: 1, height: 8 },
    { value: "2:3", width: 2, height: 3 },
    { value: "3:2", width: 3, height: 2 },
    { value: "3:4", width: 3, height: 4 },
    { value: "4:1", width: 4, height: 1 },
    { value: "4:3", width: 4, height: 3 },
    { value: "4:5", width: 4, height: 5 },
    { value: "5:4", width: 5, height: 4 },
    { value: "8:1", width: 8, height: 1 },
    { value: "9:16", width: 9, height: 16 },
    { value: "16:9", width: 16, height: 9 },
    { value: "21:9", width: 21, height: 9 },
];

export function isNanoBanana3(model: string) {
    return String(model || "").trim().toLowerCase().replace(/^models\//, "") === NANO_BANANA_MODEL;
}

export function nanoBananaImageConfig(scale: string, ratio: string, transparent: boolean) {
    const normalizedScale = String(scale || "").trim().toLowerCase();
    const normalizedRatio = String(ratio || "").trim();
    const image: { imageSize?: string; aspectRatio?: string; background?: "transparent" } = {};
    if (NANO_BANANA_SCALES.includes(normalizedScale) && normalizedScale !== "auto") image.imageSize = normalizedScale.toUpperCase();
    if (NANO_BANANA_RATIOS.some((item) => item.value === normalizedRatio) && normalizedRatio !== "auto") image.aspectRatio = normalizedRatio;
    if (transparent) image.background = "transparent";
    return Object.keys(image).length ? { imageConfig: image } : {};
}
