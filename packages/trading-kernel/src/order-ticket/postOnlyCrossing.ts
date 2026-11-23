import type BigNumber from "bignumber.js";

import { safeBNNullable } from "@sigla/shared-kernel";

import type { OrderTicketSide } from "./types";

/** 判据只需每侧最优价；缺哪侧就不判哪侧。perps / spot 的 BBO 投影都满足此形状。 */
export interface PostOnlyBbo {
  readonly bid?: BigNumber | undefined;
  readonly ask?: BigNumber | undefined;
}

export interface PostOnlyCrossingInput {
  readonly side: OrderTicketSide;
  readonly price: string | BigNumber;
  readonly bbo: PostOnlyBbo | undefined;
}

/**
 * ALO（post only）只能作为 resting order：买价触及 best ask、卖价触及 best bid 都会立即成交，
 * HL 会直接取消（https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types）。
 * 边界相等也算穿价（官方 UI 两站实测 = ask 本身即拦，SIGLA-213 / SIGLA-1100）。
 *
 * 返回被穿过的那一侧；不穿、所需一侧缺失、价格缺失 / 非有限数 ⇒ `null`（不拦，价格合法性归调用方）。
 */
export function postOnlyCrossedSide({
  side,
  price,
  bbo,
}: PostOnlyCrossingInput): "ask" | "bid" | null {
  const px = safeBNNullable(price);
  if (px === null || !px.isFinite()) return null;
  if (side === "buy") return bbo?.ask !== undefined && px.gte(bbo.ask) ? "ask" : null;
  return bbo?.bid !== undefined && px.lte(bbo.bid) ? "bid" : null;
}
