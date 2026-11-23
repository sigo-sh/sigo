/**
 * 共享账户活动表的行数据契约。
 *
 * 表只吃 `AccountActivityData`，不自己按地址拉数：当前账户走 `useOwnAccountActivityData`，第三方地址
 * （如 vault）由宿主用自己的读模型装出同一形状。市场目录 / mark 等与地址无关的参照数据不在契约里，表自己订。
 */
import type { AccountSummary, Fill, Order, TwapOrder, VisiblePosition } from "@sigla/perps";
import type { AccountActivityRead, AccountHistoryRead } from "@sigla/portfolio";
import type { SpotBalance, SpotTwapFill, SpotTwapOrder } from "@sigla/spot";

import type { PerpUsdcBalance } from "./spot/perpUsdcBalance";

/** TWAP 一张子表的读模型：HL 的 TWAP 读是用户级、perps / spot 混发，两侧各自解码后并列给表。 */
export interface AccountActivityTwapTable<P, S> {
  readonly perp: ReadonlyArray<P>;
  readonly spot: ReadonlyArray<S>;
  /** 首帧未到（空行不代表「没有」）。 */
  readonly isLoading: boolean;
}

/** TWAP tab 三子表（Active / History / Fill History）。 */
export interface AccountActivityTwapData {
  readonly active: AccountActivityTwapTable<TwapOrder, SpotTwapOrder>;
  readonly history: AccountActivityTwapTable<TwapOrder, SpotTwapOrder>;
  readonly fills: AccountActivityTwapTable<Fill, SpotTwapFill>;
}

export interface AccountActivityData {
  /**
   * 挂单 / 成交 / 资金费 / 历史订单行（跨 Perps / Spot / Outcomes 统一行模型）与当前市场键；
   * 逐表读状态 `*Read`（loading / error + Retry / degraded / ready / unavailable）驱动表体呈现。
   */
  readonly activity: Pick<
    AccountActivityRead,
    | "activeMarketKey"
    | "activeAssetKey"
    | "activeAssetKeys"
    | "activeOutcomePositionMarketKey"
    | "openOrders"
    | "fills"
    | "fundings"
    | "historicalOrders"
    | "openOrdersRead"
    | "tradeHistoryRead"
    | "fundingHistoryRead"
    | "orderHistoryRead"
  >;
  /** perps 主 DEX 账户摘要：Balances 的 Perps 可提额、逐仓加保证金上限。 */
  readonly account: {
    readonly summary: AccountSummary | undefined;
  };
  /**
   * 持仓行（全部 DEX，主 DEX + HIP-3，SIGLA-1076）：已剔 flat、已 join 市场，逐行带所属 DEX 账户切片。
   * `read` = 读状态（SIGLA-1229，`AccountHistoryRead` 五态）：首帧未到 ≠ 没有持仓，读失败 ≠ 没有持仓。
   */
  readonly positions: {
    readonly rows: ReadonlyArray<VisiblePosition>;
    readonly read: AccountHistoryRead<VisiblePosition>;
  };
  /** perps 挂单原始实体：持仓行的 TP/SL 摘要要按 coin 反查。`isReady` = 已有首帧。 */
  readonly perpOrders: {
    readonly orders: ReadonlyArray<Order>;
    readonly isReady: boolean;
  };
  readonly spotBalances: ReadonlyArray<SpotBalance>;
  /**
   * perp 侧 USDC（Balances 的 `USDC (Perps)` 行）。当前账户视角恒为 null（不改交易页 / Portfolio 的
   * Balances 行集）；vault 等第三方地址视角由宿主从自己的读模型给出。
   */
  readonly perpUsdcBalance: PerpUsdcBalance | null;
  /**
   * 挂单行不是全量：HL 每地址只给最近 100 条挂单（vault 等第三方视角会撞到）。计数印 `(n+)`。
   * 当前账户视角恒 false（交易页挂单走 info + WS，行为不变）。
   */
  readonly openOrdersTruncated: boolean;
  readonly twap: AccountActivityTwapData;
  readonly chaseCount: number;
}
