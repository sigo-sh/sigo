/**
 * 订单类型定义文案 —— 唯一来源。行尾 ⓘ（`OrderTypeHelpTip`）与 Pro▾「Learn More」弹窗
 *（`AboutOrderTypesDialog`）共同消费，避免两处口径漂移。
 */
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

/** perps 全集；spot 的 `SpotOrderTypeTab` 是其子集，索引时自然兼容。 */
export type OrderTypeHelpKey =
  | "market"
  | "limit"
  | "chase"
  | "scale"
  | "stopLimit"
  | "stopMarket"
  | "takeLimit"
  | "takeMarket"
  | "trailingStop"
  | "twap";

/** 官方订单类型文档页，弹窗底部的深读入口。 */
export const ORDER_TYPES_DOC_URL =
  "https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types";

// 定义按官方 `ORDER_TYPES_DOC_URL` 口径。
// 官方对 Stop / Take 四项用的是同一句话，这里只在「trigger price」前补 stop / take-profit 以区分，
// 其余不改写。
export const ORDER_TYPE_HELP: Record<OrderTypeHelpKey, MessageDescriptor> = {
  market: msg`An order that executes immediately at the current market price.`,
  limit: msg`An order that executes at the selected limit price or better.`,
  chase: msg`A Post Only (ALO) limit order that automatically re-prices to track the best bid or ask until it is filled or terminated.`,
  scale: msg`Multiple limit orders in a set price range.`,
  stopLimit: msg`A limit order that is activated when the price reaches the selected stop trigger price.`,
  stopMarket: msg`A market order that is activated when the price reaches the selected stop trigger price.`,
  takeLimit: msg`A limit order that is activated when the price reaches the selected take-profit trigger price.`,
  takeMarket: msg`A market order that is activated when the price reaches the selected take-profit trigger price.`,
  trailingStop: msg`A market order that is activated when the mark price retraces from its best level by the selected distance or percentage.`,
  twap: msg`A large order divided into smaller suborders and executed at regular intervals, based on order size and running time inputs.`,
};
