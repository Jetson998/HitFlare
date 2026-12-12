import { NANO_BANANA_RATIOS as ratios } from "../../../shared/nano-banana.mjs";

export { isNanoBanana3, NANO_BANANA_SCALES, nanoBananaSelection, nanoBananaSize } from "../../../shared/nano-banana.mjs";

export const NANO_BANANA_RATIOS = ratios.map(value => {
    const [width, height] = value === "auto" ? [0, 0] : value.split(":").map(Number);
    return { value, width, height };
});
