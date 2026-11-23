import type { Fill, FundingEvent, HistoricalOrder, Order, PerpMarket } from "@sigla/perps";
import { formatDateTime, formatOfficialQuote } from "@sigla/shared-kernel";

import {
  presentAccountFillRow,
  presentAccountFundingRow,
  presentAccountHistoricalOrderRow,
} from "./account-activity/accountActivityPresentation";
import {
  projectFillRows,
  projectFundingRows,
  projectHistoricalOrderRows,
  projectOpenOrderRows,
  type AccountActivityMarketMaps,
  type AccountFillRow,
  type AccountOpenOrderRow,
} from "./account-activity/accountActivityRows";
import type {
  PortfolioFundingActivityRow,
  PortfolioOpenOrderActivityRow,
  PortfolioOrderHistoryActivityRow,
  PortfolioTradeActivityRow,
} from "./PortfolioActivityData";
import { DASH, formatMaybePrice, formatMaybeSize } from "./portfolioActivityFormat";

const MAX_ACTIVITY_ROWS = 100;

/**
 * Market execution 的展示文案。与 `accountActivityPresentation` 的 `Close Position` / `Yes` /
 * `N/A` 同属一类：壳无关的裸英文串，壳只渲染不再解释。
 */
const MARKET_EXECUTION = "Market";

export interface PortfolioTradingActivityInput {
  readonly openOrders: ReadonlyArray<Order>;
  readonly fills: ReadonlyArray<Fill>;
  readonly funding: ReadonlyArray<FundingEvent>;
  readonly orderHistory: ReadonlyArray<HistoricalOrder>;
  readonly markets: ReadonlyMap<string, PerpMarket>;
  /** 时间列的展示语言（`@sigla/i18n-locales` 的 BCP-47 标签），由壳传当前应用 locale。 */
  readonly locale: string;
}

export interface PortfolioTradingActivity {
  readonly openOrders: ReadonlyArray<PortfolioOpenOrderActivityRow>;
  readonly tradeHistory: ReadonlyArray<PortfolioTradeActivityRow>;
  readonly fundingHistory: ReadonlyArray<PortfolioFundingActivityRow>;
  readonly orderHistory: ReadonlyArray<PortfolioOrderHistoryActivityRow>;
}

/**
 * Portfolio 页 / Vault 清算表的 perps-only 活动投影。
 *
 * 成交 / 资金费 / 历史订单三段的展示值一律走 `accountActivityPresentation`——那是跨
 * Perps / Spot / Outcomes 的唯一展示口径。本函数只负责「先把 perps DTO 投影成账户活动行」
 * 与「截断」，绝不自己再格式化一遍金融值（两份格式化必然漂移：同一笔手续费在这里印 2 位、
 * 在 History 印 4 位）。
 */
export function projectPortfolioTradingActivity(
  input: PortfolioTradingActivityInput,
): PortfolioTradingActivity {
  const maps: AccountActivityMarketMaps = {
    perpByCoin: input.markets,
    spotByCoin: new Map(),
    outcomeByCoin: new Map(),
  };
  const openOrders = projectOpenOrderRows(input.openOrders, [], [], maps).filter(
    (row): row is Extract<AccountOpenOrderRow, { type: "perps" }> => row.type === "perps",
  );
  const fills = projectFillRows(input.fills, [], [], maps).filter(
    (row): row is Extract<AccountFillRow, { type: "perps" }> => row.type === "perps",
  );
  const funding = projectFundingRows(input.funding, input.markets);
  const orderHistory = projectHistoricalOrderRows(input.orderHistory, [], [], maps).filter(
    (row) => row.type === "perps",
  );

  return {
    openOrders: openOrders.slice(0, MAX_ACTIVITY_ROWS).map(({ order, market }) => {
      // 执行价语义只认 `Order.executionPrice`（published language，与原生交易页挂单卡同一口径）：
      // 触发市价单发布 Market，触发限价单发布真实 limit；trigger 只归 trigger 字段。
      // 按 `isTrigger` 自行把 triggerPx 填进 price 会让 Stop/Take Limit 的真实限价被顶掉。
      const executionPrice = order.executionPrice;
      return {
        id: `open-${String(order.oid)}`,
        time: formatDateTime(order.timestamp, input.locale),
        type: order.orderType,
        coin: order.coin,
        direction: order.directionLabel,
        directionSide: order.isBuy ? "long" : "short",
        size: order.closesEntirePosition
          ? "Close Position"
          : formatMaybeSize(market, order.size, order.coin),
        // 整仓 TP/SL 的名义额不可计算（协议零 size 哨兵）→ DASH；fixed-size 触发市价单则为 Market。
        orderValue:
          order.orderValue !== undefined
            ? `${formatOfficialQuote(order.orderValue)} USDC`
            : order.closesEntirePosition
              ? DASH
              : MARKET_EXECUTION,
        price:
          executionPrice.kind === "market"
            ? MARKET_EXECUTION
            : formatMaybePrice(market, executionPrice.value),
        reduceOnly: order.reduceOnly ? "Yes" : "No",
        trigger: order.isTrigger ? formatMaybePrice(market, order.triggerPrice) : "N/A",
      };
    }),
    tradeHistory: fills
      .slice(0, MAX_ACTIVITY_ROWS)
      .map((row) => presentAccountFillRow(row, input.locale)),
    fundingHistory: funding
      .slice(0, MAX_ACTIVITY_ROWS)
      .map((row) => presentAccountFundingRow(row, input.locale)),
    orderHistory: orderHistory
      .slice(0, MAX_ACTIVITY_ROWS)
      .map((row) => presentAccountHistoricalOrderRow(row, input.locale)),
  };
}
