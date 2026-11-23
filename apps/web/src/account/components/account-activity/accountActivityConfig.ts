/**
 * 共享账户活动表的调用方配置：模式（可写 / 只读）、tab 集合与顺序、每 tab 右侧控件。
 *
 * 配置是数据不是分支：交易页 / Portfolio 用 `ownAccountActivityConfig(kind, host)`，vault 详情等只读宿主
 * 自己列一份。表本身只按配置渲染，不认识任何宿主。
 */
import type { ReactNode } from "react";

import type { FundingHistoryScope } from "@sigla/perps";
import type { AccountActivityMarketFilter, AccountActivityPreferences } from "@sigla/portfolio";
import type { MarketKind } from "@sigla/shared-kernel";

import type { ActivityTabValue } from "./panel/useAccountActivityTab";

/**
 * - `interactive`：被观察地址 = 当前签名账户，行操作与批量操作（Close / Cancel / TP/SL / Repay …）齐全。
 * - `readOnly`：被观察地址是任意第三方账户（如 vault），不渲染任何写操作入口。
 */
export type AccountActivityMode = "interactive" | "readOnly";

/**
 * 每个 tab 能挂哪些右侧控件。只列该表真有筛选状态的轴——配置里写一个表不支持的控件是类型错误，
 * 而不是一个点了没反应的下拉。新增某表的筛选轴时在这里放开。
 */
export interface AccountActivityTabControlMap {
  readonly balances: "asset" | "hideSmallBalances";
  readonly positions: "side" | "market";
  readonly outcomes: never;
  readonly orders: "type" | "side" | "market";
  readonly twap: "type" | "side" | "market";
  readonly chase: never;
  readonly tradeHistory: "type" | "side" | "role" | "market" | "aggregate";
  readonly funding: "side" | "market";
  readonly orderHistory: "type" | "side" | "market";
}

export type AccountActivityControlKind = AccountActivityTabControlMap[ActivityTabValue];

/** 只能出现在当前账户视角的 tab：Outcomes 行内带平仓、Chase 是本机会话——对第三方地址无意义。 */
type InteractiveOnlyTab = "outcomes" | "chase";

export type ReadOnlyActivityTabValue = Exclude<ActivityTabValue, InteractiveOnlyTab>;

export type AccountActivityTabConfig<T extends ActivityTabValue = ActivityTabValue> = {
  readonly [K in T]: {
    readonly tab: K;
    readonly controls: ReadonlyArray<AccountActivityTabControlMap[K]>;
  };
}[T];

/**
 * 历史表（Trade History / Funding History / Order History）的可见窗口：缺省 30 行（官方交易页口径，
 * SIGLA-705）；`null` = 不截断，展示读到的全部记录（vault 详情，SIGLA-983 编排决策 4）。
 */
export const DEFAULT_ACCOUNT_ACTIVITY_HISTORY_ROW_LIMIT = 30;

/**
 * Portfolio（View All 落点）的历史表分页页长：与官方 `/tradeHistory` 等独立页同为 25 行/页（SIGLA-1248）。
 * 分页宿主不截断窗口（读到的全部记录都可翻到）。
 */
export const ACCOUNT_ACTIVITY_HISTORY_PAGE_SIZE = 25;

/** 历史表底部链接（官方：表格下方左侧文字链接，见 `AccountHistoryFooter`）。 */
export interface AccountActivityHistoryFooterConfig {
  /** `View All`：跳 Portfolio 对应历史 tab（只在交易页给；Portfolio 本身就是全量视图，见 `historyPageSize`）。 */
  readonly viewAll: boolean;
  /** `Export as CSV`（Trade / Funding History）与 `Export More`（Trade History）。 */
  readonly export: boolean;
}

interface AccountActivityConfigBase {
  readonly historyRowLimit?: number | null;
  /** 历史表分页页长（「x-y of N」+ 翻页）；缺省 = 不分页（交易页 30 行窗口 / vault 分批挂载）。 */
  readonly historyPageSize?: number;
  /** Funding History 读范围：`all` = 账户首条起全量（只 Portfolio 给）；缺省 = 最近一页。 */
  readonly fundingScope?: FundingHistoryScope;
  /**
   * Market 下拉提供「Active」（宿主当前打开的市场）的 tab；缺省 = 都不提供（vault 等没有当前市场的宿主）。
   * 不提供的 tab 上，偏好里残留的 `active` 按 All 生效（`effectiveAccountActivityPreferences`）。
   */
  readonly activeMarketTabs?: ReadonlyArray<ActivityTabValue>;
  /** 历史表底部链接；缺省不出（只读宿主按需打开，如 vault 详情的 Trade / Funding History export）。 */
  readonly historyFooter?: AccountActivityHistoryFooterConfig;
  /**
   * 「账户真没有数据」时的空态文案覆盖（区别于筛完零命中的 `AccountActivityFilteredEmpty`，那条走
   * 各表自己的 `filteredEmpty` / `window`）；缺省沿用各表默认文案。vault 详情等只读宿主对齐官方口径时用
   * （SIGLA-1309），交易页 / Portfolio 不设故文案不变。
   */
  readonly emptyStateText?: {
    readonly positions?: ReactNode;
    readonly funding?: ReactNode;
    readonly orderHistory?: ReactNode;
  };
}

/** 模式与 tab 集合绑在一起：只读模式在类型上就排不进 Outcomes / Chase。 */
export type AccountActivityConfig =
  | (AccountActivityConfigBase & {
      readonly mode: "interactive";
      readonly tabs: ReadonlyArray<AccountActivityTabConfig>;
    })
  | (AccountActivityConfigBase & {
      readonly mode: "readOnly";
      readonly tabs: ReadonlyArray<AccountActivityTabConfig<ReadOnlyActivityTabValue>>;
    });

/** 本配置的历史表窗口；`undefined` = 不截断。 */
export function historyRowLimitOf(config: AccountActivityConfig): number | undefined {
  if (config.historyRowLimit === null) return undefined;
  return config.historyRowLimit ?? DEFAULT_ACCOUNT_ACTIVITY_HISTORY_ROW_LIMIT;
}

/** 宿主的市场类型（交易页按 surface 传，Portfolio 传 perp）：定活动数据口径与 Market「Active」指向哪个市场。 */
export type AccountActivityKind = MarketKind;

/** 当前账户视角的宿主：交易页底部面板 / Portfolio 页。定 Market「Active」与历史表底部链接。 */
export type OwnAccountActivityHost = "trade" | "portfolio";

/**
 * 宿主首屏 tab（浏览器偏好缺失、或偏好不属于本宿主时的回落；`useAccountActivityTab` 的
 * `defaultTab`，只在 storage 为空或非法时才用——已有的合法持久值原样生效，不在此改写）：
 * Portfolio 取官方 `Positions`（SIGLA-165 曾裁决、被 d85e8e266 连带冲回，SIGLA-1288 补回）；
 * 交易页按当前市场类型分叉——spot 首屏 `Balances`，perp / outcome 首屏 `Positions`
 * （官方 `hyperliquid.wide_account_table` 口径，SIGLA-1267）。
 *
 * 只分叉「首屏默认」，不追加「已持久化的选择按市场类型实时镜像」：Balances / Positions /
 * Funding History 三个 tab 在交易页恒同时可选（SIGLA 单一账户「账户层恒在，市场层按 coin
 * 语法切」的既有设计，见根 CLAUDE.md），用户在 perp 页显式停在 Balances（或 spot 页停在
 * Positions / Funding History）是既有、被 e2e 覆盖的合法用法（`account-activity-alignment.spec.ts`
 * 九个 tab 对齐、`spot-repay-flow` / `core-evm-transfer-flow` 等写流程都先 `tab-balances.click()`
 * 再操作）。照搬官方「按市场类型互斥显示三个 tab」的完整镜像会打穿这些既有路径，故本票范围收在
 * 冷启动默认分叉——这是本票的保守取舍，见 SIGLA-1267 的 Linear 证据 comment。
 */
export function defaultActivityTabFor(
  host: OwnAccountActivityHost,
  kind: AccountActivityKind,
): ActivityTabValue {
  if (host === "portfolio") return "positions";
  return kind === "spot" ? "balances" : "positions";
}

/**
 * 交易页 / Portfolio（当前账户）的 9 tab 与右侧控件。
 *
 * Market「Active」= 交易页当前打开的市场，只交易页提供，且只在该表口径里装得下这个市场时提供：
 * Positions / Funding History 只有永续 → 只永续交易页；TWAP 含永续 / 现货 → 永续、现货交易页；
 * 其余表（Balances / Open Orders / Trade History / Order History）各交易页都提供。
 * Portfolio 没有「当前市场」（那里的 active 只是最近看过的永续币，语义不对），所有表都不提供。
 * 历史表底部：View All 只交易页给，Export 两个宿主都给。
 */
export function ownAccountActivityConfig(
  kind: AccountActivityKind,
  host: OwnAccountActivityHost,
): AccountActivityConfig {
  const onTradePage = host === "trade";
  return {
    mode: "interactive",
    tabs: [
      { tab: "balances", controls: ["asset", "hideSmallBalances"] },
      { tab: "positions", controls: ["side", "market"] },
      { tab: "outcomes", controls: [] },
      { tab: "orders", controls: ["type", "side", "market"] },
      { tab: "twap", controls: ["type", "side", "market"] },
      { tab: "chase", controls: [] },
      { tab: "tradeHistory", controls: ["type", "side", "role", "market", "aggregate"] },
      { tab: "funding", controls: ["side", "market"] },
      { tab: "orderHistory", controls: ["type", "side", "market"] },
    ],
    activeMarketTabs: onTradePage
      ? [
          "balances",
          "orders",
          "tradeHistory",
          "orderHistory",
          ...(kind === "perp" ? (["positions", "funding"] as const) : []),
          ...(kind !== "outcome" ? (["twap"] as const) : []),
        ]
      : [],
    historyFooter: { viewAll: onTradePage, export: true },
    // Portfolio = View All 落点：历史表全量 + 25 行/页分页；Funding 全量读只在这里开（交易页挂载不触发）。
    ...(onTradePage
      ? {}
      : {
          historyRowLimit: null,
          historyPageSize: ACCOUNT_ACTIVITY_HISTORY_PAGE_SIZE,
          fundingScope: "all" as const,
        }),
  };
}

/** 某 tab 在本配置里挂了哪些控件；未配置的 tab 视为无控件。 */
export function controlsFor<K extends ActivityTabValue>(
  config: AccountActivityConfig,
  tab: K,
): ReadonlySet<AccountActivityTabControlMap[K]> {
  const entry = config.tabs.find((candidate) => candidate.tab === tab);
  return new Set((entry?.controls ?? []) as ReadonlyArray<AccountActivityTabControlMap[K]>);
}

/** 本配置下该 tab 的 Market 下拉是否提供「Active」。 */
export function offersActiveMarket(config: AccountActivityConfig, tab: ActivityTabValue): boolean {
  return config.activeMarketTabs?.includes(tab) ?? false;
}

/**
 * 只让「本宿主挂了控件」的筛选轴生效，其余轴按默认值（不筛）。
 *
 * 偏好可能来自别的宿主（同一份浏览器偏好），也可能是没挂控件的旧值：用户看不见、改不了的筛选
 * 不能偷偷收窄行。Market 轴同理：本宿主该 tab 不提供 Active 时，残留的 `active` 也按默认（All）算——
 * 下拉里没有这一项，它就不能在背后生效（vault 没有当前市场，Active 会把表筛空）。
 * ordering 不受影响（表头排序恒在）。
 */
export function effectiveAccountActivityPreferences(
  preferences: AccountActivityPreferences,
  config: AccountActivityConfig,
  /** 契约默认偏好（`DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES`）。 */
  defaultPreferences: AccountActivityPreferences,
): AccountActivityPreferences {
  const defaults = defaultPreferences.tables;
  const { balances, positions, openOrders, twap, tradeHistory, fundingHistory, orderHistory } =
    preferences.tables;
  const balancesControls = controlsFor(config, "balances");
  const positionsControls = controlsFor(config, "positions");
  const ordersControls = controlsFor(config, "orders");
  const twapControls = controlsFor(config, "twap");
  const tradeControls = controlsFor(config, "tradeHistory");
  const fundingControls = controlsFor(config, "funding");
  const orderHistoryControls = controlsFor(config, "orderHistory");
  const marketOf = (
    tab: ActivityTabValue,
    hasControl: boolean,
    value: AccountActivityMarketFilter,
    fallback: AccountActivityMarketFilter,
  ): AccountActivityMarketFilter =>
    hasControl && (value !== "active" || offersActiveMarket(config, tab)) ? value : fallback;
  return {
    ...preferences,
    tables: {
      ...preferences.tables,
      balances: {
        ...balances,
        asset: marketOf(
          "balances",
          balancesControls.has("asset"),
          balances.asset,
          defaults.balances.asset,
        ),
        hideSmallBalances: balancesControls.has("hideSmallBalances")
          ? balances.hideSmallBalances
          : defaults.balances.hideSmallBalances,
      },
      positions: {
        ...positions,
        side: positionsControls.has("side") ? positions.side : defaults.positions.side,
        market: marketOf(
          "positions",
          positionsControls.has("market"),
          positions.market,
          defaults.positions.market,
        ),
      },
      openOrders: {
        ...openOrders,
        type: ordersControls.has("type") ? openOrders.type : defaults.openOrders.type,
        side: ordersControls.has("side") ? openOrders.side : defaults.openOrders.side,
        market: marketOf(
          "orders",
          ordersControls.has("market"),
          openOrders.market,
          defaults.openOrders.market,
        ),
      },
      twap: {
        ...twap,
        type: twapControls.has("type") ? twap.type : defaults.twap.type,
        side: twapControls.has("side") ? twap.side : defaults.twap.side,
        market: marketOf("twap", twapControls.has("market"), twap.market, defaults.twap.market),
      },
      tradeHistory: {
        ...tradeHistory,
        type: tradeControls.has("type") ? tradeHistory.type : defaults.tradeHistory.type,
        side: tradeControls.has("side") ? tradeHistory.side : defaults.tradeHistory.side,
        role: tradeControls.has("role") ? tradeHistory.role : defaults.tradeHistory.role,
        market: marketOf(
          "tradeHistory",
          tradeControls.has("market"),
          tradeHistory.market,
          defaults.tradeHistory.market,
        ),
        aggregate: tradeControls.has("aggregate")
          ? tradeHistory.aggregate
          : defaults.tradeHistory.aggregate,
      },
      fundingHistory: {
        ...fundingHistory,
        side: fundingControls.has("side") ? fundingHistory.side : defaults.fundingHistory.side,
        market: marketOf(
          "funding",
          fundingControls.has("market"),
          fundingHistory.market,
          defaults.fundingHistory.market,
        ),
      },
      orderHistory: {
        ...orderHistory,
        type: orderHistoryControls.has("type") ? orderHistory.type : defaults.orderHistory.type,
        side: orderHistoryControls.has("side") ? orderHistory.side : defaults.orderHistory.side,
        market: marketOf(
          "orderHistory",
          orderHistoryControls.has("market"),
          orderHistory.market,
          defaults.orderHistory.market,
        ),
      },
    },
  };
}
