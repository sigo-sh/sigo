// 账户活动筛选 / 排序控件的文案映射（SIGLA-517；SIGLA-513 起 Open Orders 面板共用）。
//
// 内核发布的是**稳定令牌**（`"perps" | "spot" | "outcomes"` / `"buy" | "sell"` /
// `"maker" | "taker"` / 排序 key 字面量），壳做一对一映射到译文——与 historyCards 的
// `Yes/No`、`Maker/Taker` 同一口径（SIGLA-515 / 518）：不直印令牌，也不反向从展示串推事实。
//
// 住 `platform/` 而不是某一屏下：History 屏与 Trade 屏的挂单面共用同一份映射与同一套控件，
// 两处各写一份就会让同一个排序 key 在两屏印出不同的词（归属判据见 apps/mobile/AGENTS.md）。
import { useLingui } from "@lingui/react/macro";

import type {
  AccountActivityFilterableTableKey,
  AccountActivityRoleFilter,
  AccountActivitySideFilter,
  AccountActivityTransferActionFilter,
  AccountActivityTypeFilter,
} from "@sigla/portfolio";
import { ACCOUNT_ACTIVITY_SORT_COLUMNS } from "@sigla/portfolio/shell";

export type ActivitySortColumn =
  | "time"
  | "market"
  | "direction"
  | "price"
  | "size"
  | "originalSize"
  | "tradeValue"
  | "fee"
  | "closedPnl"
  | "side"
  | "payment"
  | "rate"
  | "type"
  | "filledSize"
  | "orderValue"
  | "status"
  | "orderId";

export interface ActivityFilterLabels {
  readonly type: Readonly<Record<AccountActivityTypeFilter, string>>;
  readonly side: Readonly<Record<AccountActivitySideFilter, string>>;
  /** Order / Trade History 用（SIGLA-828）：token 印成方向化文案，与 web `SideFilter` 同 msgid。 */
  readonly sideDirectional: Readonly<Record<AccountActivitySideFilter, string>>;
  /** Funding History（SIGLA-828）/ Positions（SIGLA-989）用：没有「挂单方向」语义，只印 Long/Short。 */
  readonly sideFunding: Readonly<Record<AccountActivitySideFilter, string>>;
  readonly role: Readonly<Record<AccountActivityRoleFilter, string>>;
  /** Deposits & Withdrawals 的 Action 轴（SIGLA-833，照 mockup `screen-history.jsx` L883）。 */
  readonly action: Readonly<Record<AccountActivityTransferActionFilter, string>>;
  readonly sortColumn: Readonly<Record<ActivitySortColumn, string>>;
  readonly market: { readonly all: string; readonly active: string };
  readonly direction: { readonly asc: string; readonly desc: string };
  /**
   * Open Orders 表的 Market / Type chip 未设置时的专属文案（SIGLA-829，照 mockup
   * `screen-history.jsx` L768：`["All Pairs", "All Types"]`）——三张历史表的同轴 chip
   * 仍印通用 `market.all` / `type.all`（`"All"`），两者故意不同字，不是遗漏。
   */
  readonly openOrdersAll: { readonly market: string; readonly type: string };
}

export function useActivityFilterLabels(): ActivityFilterLabels {
  const { t } = useLingui();
  return {
    type: {
      all: t`All`,
      perps: t`Perps`,
      spot: t`Spot`,
      outcomes: t({ message: "Outcomes", context: "market-kind" }),
    },
    side: { all: t`All`, buy: t`Buy`, sell: t`Sell` },
    sideDirectional: { all: t`All`, buy: t`Long/Buy`, sell: t`Short/Sell` },
    sideFunding: { all: t`All`, buy: t`Long`, sell: t`Short` },
    role: { all: t`All`, maker: t`Maker`, taker: t`Taker` },
    action: {
      all: t`All`,
      // 独立 context：裸 `Deposit` msgid 已被入金按钮当动词用（多数 locale 译成动词），
      // 这里是动作类名词，与 Withdrawal / Transfer 同词性。
      deposit: t({ message: "Deposit", context: "transfer-action" }),
      withdrawal: t`Withdrawal`,
      // SIGLA-1286：三档改 deposit/withdrawal/transfer（原 send 改名，不再只覆盖点对点转账）。
      transfer: t`Transfer`,
    },
    sortColumn: {
      time: t`Time`,
      market: t`Market`,
      direction: t`Direction`,
      price: t`Price`,
      size: t`Size`,
      // 与挂单卡的 Original size 栏同一个 msgid（SIGLA-511 已建），排序入口不另造一个词。
      originalSize: t`Original size`,
      tradeValue: t`Trade value`,
      fee: t`Fee`,
      // 与 TradeCard 右上盈亏栏同一个 msgid（SIGLA-831 起改叫 Closed PnL，同 HL 官方与
      // Web Trade History 表头一致）：同一个值不该在卡片叫一个词、在排序里叫另一个词。
      closedPnl: t`Closed PnL`,
      side: t`Side`,
      payment: t`Payment`,
      rate: t`Rate`,
      type: t`Type`,
      filledSize: t`Filled`,
      orderValue: t`Order value`,
      status: t`Status`,
      orderId: t`Order ID`,
    },
    market: { all: t`All`, active: t`Active` },
    direction: { asc: t`Ascending`, desc: t`Descending` },
    openOrdersAll: { market: t`All Pairs`, type: t`All Types` },
  };
}

/**
 * 该表提供哪些筛选轴（与 Web 逐条对齐）。
 *
 * `sort` 只留给 Open Orders（SIGLA-828）：History 三张表固定时间倒序，不出排序 chip——
 * 稿上没有这个入口，`ordering` 仍在偏好里，只是没有 UI 能改它。
 * Deposits & Withdrawals 只有 `action` 一个轴（SIGLA-833）：转账没有市场 / 方向身份。
 * TWAP 三子表是 Market / Type / Side（SIGLA-835）：无 Role、无 Aggregate、无排序。
 * Positions 只有 Side / Market（SIGLA-989，同官方 vault 页）：持仓恒为永续，Type 轴无意义。
 */
export function activityFilterAxes(table: AccountActivityFilterableTableKey): {
  readonly type: boolean;
  readonly side: boolean;
  readonly role: boolean;
  readonly market: boolean;
  readonly action: boolean;
  readonly aggregate: boolean;
  readonly sort: boolean;
} {
  const isTransfers = table === "transfers";
  return {
    type: table !== "fundingHistory" && table !== "positions" && !isTransfers,
    side: !isTransfers,
    role: table === "tradeHistory",
    market: !isTransfers,
    action: isTransfers,
    aggregate: table === "tradeHistory",
    sort: table === "openOrders",
  };
}

/** 该表的 Side 轴该印什么文案（SIGLA-828，照 mockup `screen-history.jsx`）。 */
export function sideLabelsForTable(
  table: AccountActivityFilterableTableKey,
  labels: ActivityFilterLabels,
): Readonly<Record<AccountActivitySideFilter, string>> {
  // 资金费与持仓没有「挂单方向」语义，只印 Long/Short。
  if (table === "fundingHistory" || table === "positions") return labels.sideFunding;
  if (table === "orderHistory" || table === "tradeHistory" || table === "twap") {
    return labels.sideDirectional;
  }
  return labels.side;
}

/**
 * 该表 Market / Type chip「未筛选」该印什么文案（SIGLA-829，与 `sideLabelsForTable` 同一模式）——
 * 只有 Open Orders 用 `openOrdersAll`（"All Pairs"/"All Types"），其余表仍印通用 `market.all`/
 * `type.all`（"All"）。单点决定这两个 axis 的「空值」怎么显示，不在调用处散落判断。
 */
export function unfilteredLabelsForTable(
  table: AccountActivityFilterableTableKey,
  labels: ActivityFilterLabels,
): { readonly market: string; readonly type: string } {
  if (table === "openOrders") return labels.openOrdersAll;
  return { market: labels.market.all, type: labels.type.all };
}

/**
 * 各表允许的排序 key。三张历史表与 Open Orders 都照内核发布的列集（`ACCOUNT_ACTIVITY_SORT_COLUMNS`）
 * ——都是内核发布的定长列表，壳只是把它们并成一张按表查的映射，不自己写列名。
 */
export const ACTIVITY_SORT_COLUMNS: Readonly<
  Record<AccountActivityFilterableTableKey, ReadonlyArray<string>>
> = {
  // `satisfies` 而不是只写值：内核给某张表加新 key 时，若这里没有对应译文，
  // 编译当场报错——否则排序 sheet 会静默渲染一行空 Text + 空 accessibilityLabel。
  tradeHistory:
    ACCOUNT_ACTIVITY_SORT_COLUMNS.tradeHistory satisfies ReadonlyArray<ActivitySortColumn>,
  fundingHistory:
    ACCOUNT_ACTIVITY_SORT_COLUMNS.fundingHistory satisfies ReadonlyArray<ActivitySortColumn>,
  orderHistory:
    ACCOUNT_ACTIVITY_SORT_COLUMNS.orderHistory satisfies ReadonlyArray<ActivitySortColumn>,
  openOrders: ACCOUNT_ACTIVITY_SORT_COLUMNS.openOrders satisfies ReadonlyArray<ActivitySortColumn>,
  // 无排序轴（`activityFilterAxes` 里 sort 恒 false），占位只为让按表查的映射保持穷尽。
  positions: [],
  transfers: [],
  twap: [],
};
