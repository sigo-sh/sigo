import { toUsd } from "@sigla/agent-tooling";
import { safeBN } from "@sigla/shared-kernel/server";

import type { HlOrderIntent, HlOrderQuote } from "../protocol/hlOrderProtocol";
import type { HlOrdersIntent } from "../protocol/hlOrdersProtocol";

// 批量下单报价（SIGLA-2209，ADR-0260 §3）：每笔就是一张不带 TP/SL 的单笔意图，逐笔交给 `quoteHlOrder`；合计 notional 全程
// BigNumber（铁律 3）。

/** 批里第 `index` 笔 → 单笔下单意图（同网络 / 账户 / 市场类型，无 TP/SL、非平仓）。 */
export function legIntentOf(intent: HlOrdersIntent, index: number): HlOrderIntent {
  const leg = intent.orders[index];
  if (leg === undefined) throw new RangeError(`no order #${index} in the batch`);
  return {
    venue: "hl",
    network: intent.network,
    account: intent.account,
    action: "order",
    marketType: intent.marketType,
    coin: leg.coin,
    label: leg.label,
    side: leg.side,
    size: leg.size,
    notionalUsd: leg.notionalUsd,
    orderType: leg.orderType,
    limitPx: leg.limitPx,
    tif: leg.tif,
    reduceOnly: leg.reduceOnly,
    tpTriggerPx: null,
    slTriggerPx: null,
    closeFraction: null,
  };
}

/** 逐笔报价 notional 之和（USD 2 位）。 */
export function totalNotionalOf(quotes: readonly Pick<HlOrderQuote, "notionalUsd">[]): string {
  return toUsd(quotes.reduce((sum, quote) => sum.plus(safeBN(quote.notionalUsd)), safeBN(0)));
}
