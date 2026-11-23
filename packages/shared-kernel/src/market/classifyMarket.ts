/** 市场类型分类（派发用）。perp / spot / outcome。HIP-3 归 perp。 */
export type MarketKind = "perp" | "spot" | "outcome";

/**
 * 按 HL coin 字符串语法把 coin 分类到市场类型。纯、同步、total（永不 throw）。
 *
 * 用于 `/trade` 单命名空间路由的派发（见 ADR-0024/0025）：廉价同步分类管派发，
 * coin 合法性（是否在活 universe）由 owning context 权威校验，本函数不管。
 */
export function classifyMarket(coin: string): MarketKind {
  if (coin.startsWith("#") || coin.startsWith("+")) return "outcome";
  if (coin.startsWith("@") || coin.includes("/")) return "spot";
  return "perp";
}
