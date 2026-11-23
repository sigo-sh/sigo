import { summarizePortfolioHistory } from "@sigla/portfolio/server";
import type { Address } from "@sigla/shared-kernel/server";

import type { HlReaders } from "../../read/hlReaders";

/**
 * 账户近 24 h 盈亏（HL `portfolio` 的 `day`：PnL = 账户价值 + 净入金，含未实现盈亏，与 Portfolio 页同一公式），日亏底线用。读不到 →
 * null（底线 fail-closed）。下单 / 改单共用。判官：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-graphs
 */
export async function readDayPnl(readers: HlReaders, account: Address): Promise<string | null> {
  try {
    const history = await readers.portfolioHistory(account);
    const day = history.find((entry) => entry.range === "day");
    return day === undefined ? null : summarizePortfolioHistory(day).pnlChangeUsdc;
  } catch {
    return null;
  }
}
