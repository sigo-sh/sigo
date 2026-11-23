// 币种标签 → 交易定位串（SIG-251，ADR-0365 §8）：壳把当前网络的 perps / spot universe 递进来，
// 纯函数给出「点了去哪里」。语法分类走 kernel 的 `classifyTradeLocator`（perp / spot 同一套 coin 语法），
// 存在性只看活市场清单——不认识的符号返回 null，界面保持普通文字不可点。
import { classifyTradeLocator, type TradeLocator } from "@sigla/shared-kernel";

/** 币种标签解析要的活市场清单（壳从 perps / spot 读模型投影）。 */
export interface CashtagMarketIndex {
  /** perp coin 原文（`BTC` / `kPEPE` / `xyz:XYZ100`）。 */
  readonly perpCoins: readonly string[];
  /** spot 规范定位串（`PURR/USDC` 或 `@NNN`，ADR-0167）。 */
  readonly spotLocators: readonly string[];
}

/**
 * 币种符号 → 交易定位串。先按 coin 语法判 perp / spot，再到对应清单里找同一条；
 * 找不到（币不存在 / 本网络没有）→ null。`outcome` 不参与：币种标签只覆盖可交易的 perp / spot。
 */
export function resolveCashtagTradeTarget(
  symbol: string,
  markets: CashtagMarketIndex,
): TradeLocator | null {
  const classified = classifyTradeLocator(symbol);
  if (classified.kind === "perp") {
    const coin = markets.perpCoins.find((candidate) => candidate === classified.locator);
    return coin === undefined ? null : { kind: "perp", locator: coin };
  }
  if (classified.kind === "spot") {
    const locator = markets.spotLocators.find((candidate) => candidate === classified.locator);
    return locator === undefined ? null : { kind: "spot", locator };
  }
  return null;
}
