import {
  registerCardKinds,
  type ConnectorManifest,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import { HL_ACCOUNT_CONTRACT } from "./hlAccount";
import { HL_ADJUST_ISOLATED_MARGIN_CONTRACT } from "./hlAdjustIsolatedMargin";
import { HL_CANCEL_ORDERS_CONTRACT } from "./hlCancelOrders";
import { HL_CANDLES_CONTRACT } from "./hlCandles";
import { HL_CLOSE_POSITION_CONTRACT } from "./hlClosePosition";
import { HL_LEADERBOARD_CONTRACT } from "./hlLeaderboard";
import { HL_MARKET_CONTRACT, HL_MARKETS_CONTRACT } from "./hlMarkets";
import { HL_MODIFY_ORDER_CONTRACT } from "./hlModifyOrder";
import { HL_ORDERS_CONTRACT } from "./hlOrders";
import { HL_PERFORMANCE_CONTRACT } from "./hlPerformance";
import { HL_PLACE_ORDER_CONTRACT } from "./hlPlaceOrder";
import { HL_PLACE_ORDERS_CONTRACT } from "./hlPlaceOrders";
import { HL_PLACE_TWAP_CONTRACT } from "./hlPlaceTwap";
import { HL_SET_LEVERAGE_CONTRACT } from "./hlSetLeverage";
import { HL_SET_POSITION_TPSL_CONTRACT } from "./hlSetPositionTpsl";
import type { HlReadToolName } from "./hlToolNames";
import { HL_TRADE_HISTORY_CONTRACT } from "./hlTradeHistory";
import { HL_TRADER_CONTRACT } from "./hlTrader";

// HL connector 清单（ADR-0288 §3：官方目录 venue connector `hl`，native、委托授权，tool 名与写管线不变）：`hl__*` 读 tool
// + 写 tool（SIGLA-1832 起 `hl__place_order`，SIGLA-1836 `hl__cancel_orders` / `hl__close_position`，SIGLA-1837
// `hl__modify_order` / `hl__set_position_tpsl`，SIGLA-1838 `hl__adjust_isolated_margin` / `hl__place_twap` /
// `hl__set_leverage`，SIGLA-2209 `hl__place_orders`，spec §6.2）。exposure 按 spec §6.1 声明，`deferred` 恒经 `tool_search` 加载（ADR-0294 §1）。

const HL_READ_FACTS = {
  layer: "connector",
  connector: "hl",
  effect: "read",
  concurrency: "parallel",
  sources: ["user", "routine"],
  // HL 读面没有 ADR-0220 (c) 级自由文本；(b) 清洗不过降级的污染按实际输出算（外壳构建器），不靠这个静态声明。
  taintSource: false,
} as const satisfies Partial<ToolFacts>;

/** `hl__*`：读网络 = bot 的委托网络，无委托 = 部署 Worker 的网络（spec §6）。 */
const HL_READ_TOOLS: Readonly<Record<HlReadToolName, ToolContract>> = {
  hl__get_account: {
    name: "hl__get_account",
    ...HL_ACCOUNT_CONTRACT,
    facts: {
      ...HL_READ_FACTS,
      networks: ["mainnet", "testnet"],
      exposure: "direct",
      cardKinds: ["hl.account"],
    },
  },
  hl__get_markets: {
    name: "hl__get_markets",
    ...HL_MARKETS_CONTRACT,
    facts: {
      ...HL_READ_FACTS,
      networks: ["mainnet", "testnet"],
      exposure: "direct",
      cardKinds: ["hl.markets"],
    },
  },
  hl__get_market: {
    name: "hl__get_market",
    ...HL_MARKET_CONTRACT,
    facts: {
      ...HL_READ_FACTS,
      networks: ["mainnet", "testnet"],
      exposure: "direct",
      cardKinds: ["hl.market"],
    },
  },
  hl__get_orders: {
    name: "hl__get_orders",
    ...HL_ORDERS_CONTRACT,
    facts: {
      ...HL_READ_FACTS,
      networks: ["mainnet", "testnet"],
      exposure: "direct",
      cardKinds: ["hl.orders"],
    },
  },
  hl__get_trade_history: {
    name: "hl__get_trade_history",
    ...HL_TRADE_HISTORY_CONTRACT,
    facts: {
      ...HL_READ_FACTS,
      networks: ["mainnet", "testnet"],
      exposure: "deferred",
      cardKinds: ["hl.fills"],
    },
  },
  hl__get_candles: {
    name: "hl__get_candles",
    ...HL_CANDLES_CONTRACT,
    facts: {
      ...HL_READ_FACTS,
      networks: ["mainnet", "testnet"],
      exposure: "deferred",
      cardKinds: ["hl.candles"],
    },
  },
  hl__get_portfolio_performance: {
    name: "hl__get_portfolio_performance",
    ...HL_PERFORMANCE_CONTRACT,
    facts: {
      ...HL_READ_FACTS,
      networks: ["mainnet", "testnet"],
      exposure: "deferred",
      cardKinds: ["hl.performance"],
    },
  },
  // 交易员地址卡的配套读（SIGLA-2090）：地址是入参，只读；不出卡。
  hl__get_trader: {
    name: "hl__get_trader",
    ...HL_TRADER_CONTRACT,
    facts: {
      ...HL_READ_FACTS,
      networks: ["mainnet", "testnet"],
      exposure: "deferred",
      cardKinds: [],
    },
  },
  // 公开 Leaderboard（SIGLA-2109）：经 server 榜单缓存读，只读；出可点的交易员卡。
  hl__get_leaderboard: {
    name: "hl__get_leaderboard",
    ...HL_LEADERBOARD_CONTRACT,
    facts: {
      ...HL_READ_FACTS,
      networks: ["mainnet", "testnet"],
      exposure: "deferred",
      // 榜单名 / 用户名是第三方文本 (c)：输出可能带 untrusted 包装（实际污染位由外壳构建器算）。
      taintSource: true,
      cardKinds: ["hl.traders"],
    },
  },
};

/** 本 connector 产的卡（ADR-0221 §6，`<id>.` 命名空间）。 */
export const HL_CARD_KINDS = registerCardKinds("hl", [
  "hl.account",
  "hl.markets",
  "hl.market",
  "hl.orders",
  "hl.fills",
  "hl.candles",
  "hl.performance",
  "hl.traders",
]);

export const HL_CONNECTOR: ConnectorManifest = {
  id: "hl",
  title: "Hyperliquid",
  kind: "venue",
  source: "catalog",
  implementation: "native",
  auth: "delegation",
  // 读与签只经 perps / spot 等 context 的 `/server` 门（ADR-0288 §12），不走 `ConnectorHttp`。
  egress: [],
  dataUse: "standard",
  cardKinds: HL_CARD_KINDS.kinds,
  policyDimensions: [
    "notional",
    "leverage",
    "market_allowlist",
    "price_protection",
    "reduce_only",
    "action_budget",
    "liquidation_distance",
    "twap_minutes",
  ],
  tools: [
    ...Object.values(HL_READ_TOOLS),
    HL_PLACE_ORDER_CONTRACT,
    HL_CANCEL_ORDERS_CONTRACT,
    HL_CLOSE_POSITION_CONTRACT,
    HL_MODIFY_ORDER_CONTRACT,
    HL_SET_POSITION_TPSL_CONTRACT,
    HL_ADJUST_ISOLATED_MARGIN_CONTRACT,
    HL_PLACE_TWAP_CONTRACT,
    HL_PLACE_ORDERS_CONTRACT,
    HL_SET_LEVERAGE_CONTRACT,
  ],
};
