import BigNumber from "bignumber.js";

import { toUsd } from "@sigla/agent-tooling";
import { formatHlSize, safeBN } from "@sigla/shared-kernel/server";
import { estimateTwapSuborders } from "@sigla/trading-kernel/server";

import type { HlOrderSide } from "../protocol/hlOrderProtocol";
import type { HlTwapIntent, HlTwapQuote } from "../protocol/hlTwapProtocol";

// `hl__place_twap` 的报价与回读匹配（SIGLA-1838，ADR-0218 §1 第 2 段）：纯函数、BigNumber 全程（铁律 3）。TWAP 没有价格：总额按 mark，
// 子单由 HL 每 30 s 一片市价执行（单片滑点上限 3%）。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-twap-order ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types · 实测 docs/spikes/hl-twap-margin-leverage/FINDINGS.md

/** `twapOrder` 的 wire 内容（`{a, b, s, r, m, t}`；nonce / 签名归执行适配器，协议无 builder / cloid）。 */
export interface HlTwapWire {
  readonly asset: number;
  readonly isBuy: boolean;
  readonly sz: string;
  readonly reduceOnly: boolean;
  readonly minutes: number;
  readonly randomize: boolean;
}

export interface HlTwapMarket {
  readonly assetId: number;
  readonly szDecimals: number;
  readonly markPx: string;
}

export type HlTwapQuoteResult =
  | { readonly ok: true; readonly quote: HlTwapQuote; readonly wire: HlTwapWire }
  | {
      readonly ok: false;
      readonly error: "invalid_input" | "connector_unavailable";
      readonly message: string;
    };

/** 意图 + 现读 mark → 总量（金额按 mark 换、截到 `szDecimals`）+ 总额 + 子单估算。$100 下限归策略闸（`gateHlTwap`）。 */
export function quoteHlTwap(
  intent: HlTwapIntent,
  market: HlTwapMarket,
  leverage: number | null,
  asOf: string,
): HlTwapQuoteResult {
  const mark = safeBN(market.markPx);
  if (!mark.isFinite() || !mark.gt(0))
    return { ok: false, error: "connector_unavailable", message: "no live price for this market" };
  let size: string;
  try {
    // 金额换数量向上取到 lot：给 $100 就真够 $100（HL 下限，向下截会差一点被拒）；给数量的照原样截
    size = formatHlSize(
      intent.size === null
        ? safeBN(intent.notionalUsd).div(mark).decimalPlaces(market.szDecimals, BigNumber.ROUND_UP)
        : safeBN(intent.size),
      market.szDecimals,
    );
  } catch {
    return {
      ok: false,
      error: "invalid_input",
      message: `the size is below the smallest lot (${market.szDecimals} decimals) of this market`,
    };
  }
  const estimate = estimateTwapSuborders({
    totalMinutes: intent.minutes,
    size,
    price: mark.toFixed(),
  });
  return {
    ok: true,
    quote: {
      asOf,
      markPx: mark.toFixed(),
      size,
      notionalUsd: toUsd(safeBN(size).times(mark)),
      suborders: estimate.numberOfOrders,
      suborderSize: estimate.sizePerSuborder
        .decimalPlaces(market.szDecimals, BigNumber.ROUND_DOWN)
        .toFixed(),
      leverage,
    },
    wire: {
      asset: market.assetId,
      isBuy: intent.side === "buy",
      sz: size,
      reduceOnly: intent.reduceOnly,
      minutes: intent.minutes,
      randomize: intent.randomize,
    },
  };
}

/** spot 可用余额（`total − hold`）：买看 quote（USDC），卖看 base。 */
export interface SpotTwapBalances {
  readonly baseAvailable: string;
  readonly quoteAvailable: string;
}

/** spot 余额可用量 = total − hold（HL `spotClearinghouseState`）。 */
export function spotAvailable(total: string, hold: string): string {
  return safeBN(total).minus(safeBN(hold)).toFixed();
}

/**
 * spot TWAP 余额预检（HL 下单时不查，子单会陆续失败，实测 W4）：买要 USDC ≥ 总额，卖要 base ≥ 总量。够 → null；不够 → 给模型的说明。
 */
export function spotTwapShortfall(
  side: HlOrderSide,
  quote: Pick<HlTwapQuote, "size" | "notionalUsd">,
  balances: SpotTwapBalances,
  baseLabel: string,
): string | null {
  if (side === "buy")
    return safeBN(balances.quoteAvailable).gte(quote.notionalUsd)
      ? null
      : `the spot USDC balance ${toUsd(balances.quoteAvailable)} is below the TWAP total $${quote.notionalUsd}`;
  return safeBN(balances.baseAvailable).gte(quote.size)
    ? null
    : `the spot ${baseLabel} balance ${balances.baseAvailable} is below the TWAP size ${quote.size}`;
}

/** `twapHistory` 一条（perp / spot 同形状里要的字段）。 */
export interface TwapHistoryRow {
  readonly twapId?: number;
  readonly state: {
    readonly coin: string;
    readonly side: HlOrderSide;
    readonly sz: string;
    readonly minutes: number;
    readonly timestamp: number;
  };
}

/**
 * 驱逐后回读（`twapOrder` 无 cloid）：同币 / 同方向 / 同量 / 同分钟、在提交时刻（留 1 s 时钟余量）之后起跑的那条 → twapId；没有 → null。
 * 窗口里同参数的多条取起跑最晚的（串行车道里一次只发一个，最晚的就是本次）。
 */
export function placedTwapIdOf(
  history: readonly TwapHistoryRow[],
  coin: string,
  wire: Pick<HlTwapWire, "isBuy" | "sz" | "minutes">,
  submittedAtMs: number,
): number | null {
  const side: HlOrderSide = wire.isBuy ? "buy" : "sell";
  // HL `twapHistory` 新的在前（实测），这里不靠顺序：取匹配里起跑最晚的那条
  const matches = history.filter(
    (row) =>
      row.twapId !== undefined &&
      row.state.coin === coin &&
      row.state.side === side &&
      safeBN(row.state.sz).eq(wire.sz) &&
      row.state.minutes === wire.minutes &&
      row.state.timestamp >= submittedAtMs - 1_000,
  );
  const latest = matches.reduce<TwapHistoryRow | null>(
    (best, row) => (best === null || row.state.timestamp > best.state.timestamp ? row : best),
    null,
  );
  return latest?.twapId ?? null;
}
