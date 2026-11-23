/**
 * tradeHistorySummary — 时间窗内成交 + 资金费按币聚合（bot `hl__get_trade_history`，SIGLA-1657）。
 *
 * 口径（HL userFills / userFunding 文档）：
 * - `closedPnl` 为该笔成交的已实现盈亏、**不含**手续费；`fee` 为总手续费（含 builder fee，负 = maker 返佣）
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-fills
 * - `userFunding.delta.usdc` 带符号：负 = 用户支付、正 = 用户收取
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-a-users-funding-history-or-non-funding-ledger-updates
 * - 成交额 = Σ px × sz（USDC 名义价值）；净盈亏 = 已实现 − 手续费 + 资金费收付。
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import type { UserFill, UserFunding } from "../entities/AccountDto";

export interface CoinTradeSummary {
  readonly coin: string;
  readonly fillCount: number;
  readonly buyCount: number;
  readonly sellCount: number;
  /** Σ px × sz（USDC）。 */
  readonly volume: BigNumber;
  /** Σ closedPnl（不含手续费）。 */
  readonly realizedPnl: BigNumber;
  /** Σ fee（含 builder fee；负 = 返佣）。 */
  readonly fees: BigNumber;
  /** Σ funding usdc（正 = 收取、负 = 支付）。 */
  readonly funding: BigNumber;
  /** realizedPnl − fees + funding。 */
  readonly netPnl: BigNumber;
}

export interface TradeHistoryTotals {
  readonly fillCount: number;
  readonly volume: BigNumber;
  readonly realizedPnl: BigNumber;
  readonly fees: BigNumber;
  readonly funding: BigNumber;
  readonly netPnl: BigNumber;
}

interface Accumulator {
  fillCount: number;
  buyCount: number;
  sellCount: number;
  volume: BigNumber;
  realizedPnl: BigNumber;
  fees: BigNumber;
  funding: BigNumber;
}

const ZERO = new BigNumber(0);

function emptyAccumulator(): Accumulator {
  return {
    fillCount: 0,
    buyCount: 0,
    sellCount: 0,
    volume: ZERO,
    realizedPnl: ZERO,
    fees: ZERO,
    funding: ZERO,
  };
}

/** 按币聚合；有成交或有资金费的币都出一行，按成交额降序（同额按币名）。 */
export function summarizeTradesByCoin(
  fills: ReadonlyArray<UserFill>,
  fundings: ReadonlyArray<UserFunding>,
): ReadonlyArray<CoinTradeSummary> {
  const byCoin = new Map<string, Accumulator>();
  const accumulatorFor = (coin: string): Accumulator => {
    let acc = byCoin.get(coin);
    if (acc === undefined) {
      acc = emptyAccumulator();
      byCoin.set(coin, acc);
    }
    return acc;
  };

  for (const fill of fills) {
    const acc = accumulatorFor(fill.coin);
    acc.fillCount += 1;
    if (fill.side === "buy") acc.buyCount += 1;
    else acc.sellCount += 1;
    acc.volume = acc.volume.plus(safeBN(fill.px).times(safeBN(fill.sz)));
    acc.realizedPnl = acc.realizedPnl.plus(safeBN(fill.closedPnl));
    acc.fees = acc.fees.plus(safeBN(fill.fee));
  }
  for (const funding of fundings) {
    const acc = accumulatorFor(funding.coin);
    acc.funding = acc.funding.plus(safeBN(funding.usdc));
  }

  return [...byCoin.entries()]
    .map(([coin, acc]) => ({
      coin,
      ...acc,
      netPnl: acc.realizedPnl.minus(acc.fees).plus(acc.funding),
    }))
    .sort((a, b) => b.volume.comparedTo(a.volume) || a.coin.localeCompare(b.coin));
}

/** 全部币的合计（与逐币行同一份累加，不另算一遍原始成交）。 */
export function totalTradeSummary(rows: ReadonlyArray<CoinTradeSummary>): TradeHistoryTotals {
  return rows.reduce<TradeHistoryTotals>(
    (total, row) => ({
      fillCount: total.fillCount + row.fillCount,
      volume: total.volume.plus(row.volume),
      realizedPnl: total.realizedPnl.plus(row.realizedPnl),
      fees: total.fees.plus(row.fees),
      funding: total.funding.plus(row.funding),
      netPnl: total.netPnl.plus(row.netPnl),
    }),
    {
      fillCount: 0,
      volume: ZERO,
      realizedPnl: ZERO,
      fees: ZERO,
      funding: ZERO,
      netPnl: ZERO,
    },
  );
}
