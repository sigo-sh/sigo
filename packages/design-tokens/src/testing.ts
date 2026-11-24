/**
 * `@herdbeat/design-tokens/testing`：对比度闸的求值器。
 * 只把 token 落成 sRGB 的纯函数开给闸用，不进壳产物。
 */
export { composite, contrastRatio, isInGamut, withAlpha } from "./color.ts";
export { tokenColor, tokenLiteral } from "./resolve.ts";
