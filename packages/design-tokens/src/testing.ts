/**
 * `@sigla/design-tokens/testing`：对比度闸的求值器（ADR-0184 决策 4）。
 * 闸本体住涨跌 hex 的拥有者 `@sigla/trade-settings`（`src/contrast.test.ts`），本包不依赖它——
 * 这里只把 token 落成 sRGB 的纯函数开给闸用，不进产物、不给壳用。
 */
export { composite, contrastRatio, isInGamut, withAlpha } from "./color";
export { BASE_SCOPE, SCOPES, isScoped, scopeLabel, tokenColor, tokenLiteral } from "./resolve";
export type { Scope, TradeResolverFor } from "./resolve";
