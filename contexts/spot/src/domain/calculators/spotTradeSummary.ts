/**
 * spotTradeSummary — 时间窗内现货成交按 pair 聚合（bot `hl__get_trade_history`，SIGLA-1823）。
 *
 * 口径（HL userFills 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-fills）：
 * - `px` / 名义额以该 pair 的 quote token 计价，`sz` 是 base 数量；名义额 = Σ px × sz；
 * - `fee` 以 `feeToken` 计价（现货买单常收 base token），各币种分开累加、**不折算**（稳定币也不默认 1:1）。
 * 现货无资金费、无仓位，故不出净盈亏。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

export interface SpotTradeFillInput {
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly price: Numeric;
  readonly size: Numeric;
  readonly fee: Numeric;
  readonly feeToken: string;
}

export interface SpotFeeTotal {
  readonly token: string;
  /** Σ fee（含 builder fee；负 = 返佣），该 token 计价。 */
  readonly amount: BigNumber;
}

export interface SpotCoinTradeSummary {
  /** HL universe name（`@107` / `PURR/USDC`）。 */
  readonly coin: string;
  readonly fillCount: number;
  readonly buyCount: number;
  readonly sellCount: number;
  /** base 数量。 */
  readonly boughtSize: BigNumber;
  readonly soldSize: BigNumber;
  /** quote 计价。 */
  readonly boughtNotional: BigNumber;
  readonly soldNotional: BigNumber;
  /** boughtNotional + soldNotional。 */
  readonly volume: BigNumber;
  /** 按 token 名升序。 */
  readonly fees: ReadonlyArray<SpotFeeTotal>;
}

interface Accumulator {
  buyCount: number;
  sellCount: number;
  boughtSize: BigNumber;
  soldSize: BigNumber;
  boughtNotional: BigNumber;
  soldNotional: BigNumber;
  fees: Map<string, BigNumber>;
}

const ZERO = new BigNumber(0);

/** 按 pair 聚合，按名义额降序（同额按 coin）。 */
export function summarizeSpotTradesByCoin(
  fills: ReadonlyArray<SpotTradeFillInput>,
): ReadonlyArray<SpotCoinTradeSummary> {
  const byCoin = new Map<string, Accumulator>();
  for (const fill of fills) {
    let acc = byCoin.get(fill.coin);
    if (acc === undefined) {
      acc = {
        buyCount: 0,
        sellCount: 0,
        boughtSize: ZERO,
        soldSize: ZERO,
        boughtNotional: ZERO,
        soldNotional: ZERO,
        fees: new Map(),
      };
      byCoin.set(fill.coin, acc);
    }
    const size = safeBN(fill.size);
    const notional = safeBN(fill.price).times(size);
    if (fill.side === "buy") {
      acc.buyCount += 1;
      acc.boughtSize = acc.boughtSize.plus(size);
      acc.boughtNotional = acc.boughtNotional.plus(notional);
    } else {
      acc.sellCount += 1;
      acc.soldSize = acc.soldSize.plus(size);
      acc.soldNotional = acc.soldNotional.plus(notional);
    }
    acc.fees.set(fill.feeToken, (acc.fees.get(fill.feeToken) ?? ZERO).plus(safeBN(fill.fee)));
  }
  return [...byCoin.entries()]
    .map(([coin, acc]): SpotCoinTradeSummary => ({
      coin,
      fillCount: acc.buyCount + acc.sellCount,
      buyCount: acc.buyCount,
      sellCount: acc.sellCount,
      boughtSize: acc.boughtSize,
      soldSize: acc.soldSize,
      boughtNotional: acc.boughtNotional,
      soldNotional: acc.soldNotional,
      volume: acc.boughtNotional.plus(acc.soldNotional),
      fees: [...acc.fees.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([token, amount]) => ({ token, amount })),
    }))
    .sort(
      (a, b) => b.volume.comparedTo(a.volume) || (a.coin < b.coin ? -1 : a.coin > b.coin ? 1 : 0),
    );
}
