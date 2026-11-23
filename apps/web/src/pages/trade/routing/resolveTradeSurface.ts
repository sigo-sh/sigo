import { classifyTradeLocator, type MarketKind } from "@sigla/shared-kernel";

/**
 * Header 只从 pathname 取 kind；实际 surface 仍由 TradePage 的 route param 权威派发。
 * 定位串语法分类归 kernel（ADR-0180），本壳不拼 context 谓词。
 */
export function resolveTradeSurfaceKindFromPathname(pathname: string): MarketKind | null {
  const match = /\/trade(?:\/(.*))?$/.exec(pathname);
  if (!match) return null;

  const encodedCoin = match[1];
  if (!encodedCoin) return "perp";

  try {
    return classifyTradeLocator(decodeURIComponent(encodedCoin)).kind;
  } catch {
    return classifyTradeLocator(encodedCoin).kind;
  }
}
