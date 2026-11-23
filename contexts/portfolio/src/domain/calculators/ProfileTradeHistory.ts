import type BigNumber from "bignumber.js";

/** 个人主页读成交所需的最小形状（`@sigla/perps` 的 `Fill` 结构兼容）。 */
export interface ProfileFill {
  readonly key: string;
  readonly coin: string;
  /** HL `dir` 原文，如 `Open Long` / `Close Short`；现货成交为 `Buy` / `Sell`。 */
  readonly dir?: string;
  readonly timestamp: number;
  readonly size: BigNumber;
  /** 成交价 × 成交量。 */
  readonly tradeValue: BigNumber;
  /** closedPnl − 费用（净额口径）。 */
  readonly netClosedPnl: BigNumber;
}

export interface ClosedTradeRow {
  readonly key: string;
  readonly coin: string;
  /** 被平掉的仓位方向。 */
  readonly side: "long" | "short";
  readonly size: BigNumber;
  readonly valueUsdc: BigNumber;
  readonly pnlUsdc: BigNumber;
  readonly timestamp: number;
}

const DEFAULT_CLOSED_LIMIT = 20;

/**
 * 已平仓行 = HL `dir` 为 `Close Long` / `Close Short` 的成交（一笔平仓 fill 一行），按时间倒序。
 * 方向取被平掉的那一侧，不是成交 side。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint（userFills `dir`）
 */
export function closedTradesOf(
  fills: ReadonlyArray<ProfileFill>,
  limit: number = DEFAULT_CLOSED_LIMIT,
): ReadonlyArray<ClosedTradeRow> {
  return fills
    .flatMap((f): ClosedTradeRow[] => {
      const side = f.dir === "Close Long" ? "long" : f.dir === "Close Short" ? "short" : undefined;
      if (side === undefined) return [];
      return [
        {
          key: f.key,
          coin: f.coin,
          side,
          size: f.size,
          valueUsdc: f.tradeValue,
          pnlUsdc: f.netClosedPnl,
          timestamp: f.timestamp,
        },
      ];
    })
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit);
}

/** 窗口（含起点）内的成交笔数。 */
export function countTradesSince(fills: ReadonlyArray<ProfileFill>, sinceMs: number): number {
  return fills.filter((f) => f.timestamp >= sinceMs).length;
}
