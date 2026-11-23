// 账户活动偏好契约（SIGLA-517）—— 筛选 / 各表 ordering / Trade Aggregate 的**平台中立**形状、
// 默认值与版本校验。两壳共用这一份；storage 只由各壳绑定（web → localStorage，mobile → AsyncStorage）。
//
// 🔒 为什么规则归 application 而不是各壳：偏好决定的是「用户看到哪些行、按什么排、聚不聚合」——
// 那是账户活动投影的输入，不是渲染细节。两壳各写一套解析，就会各自漂出一套「未知 enum 怎么办」
// 「版本对不上怎么办」的答案，同一账户在两端看到不同的历史窗口（本票要消灭的正是这类分叉）。
//
// 恢复规则（两壳逐条一致）：
//   - 非法 JSON / 非对象 / 版本不匹配  → 整份回落默认值（不做半份合并：版本对不上时字段语义未知）。
//   - 未知 enum / 未知排序 key / 非法 ordering → **该字段**回落默认值，其余字段照常保留。
//   - storage 不可用（读或写抛）→ 用默认值继续，绝不阻断历史读取。
import type { OutcomePositionSideFilter } from "@sigla/outcome";

import type { PortfolioTransferActionKind } from "../../domain/PortfolioActivity";
import {
  BALANCE_SORT_COLUMNS,
  FUNDING_HISTORY_SORT_COLUMNS,
  OPEN_ORDER_SORT_COLUMNS,
  ORDER_HISTORY_SORT_COLUMNS,
  OUTCOME_SORT_COLUMNS,
  POSITION_SORT_COLUMNS,
  TRADE_HISTORY_SORT_COLUMNS,
  type AccountActivityOrdering,
} from "./accountActivityOrdering";
import type {
  AccountActivityMarketFilter,
  AccountActivityRoleFilter,
  AccountActivitySideFilter,
  AccountActivityTypeFilter,
} from "./accountActivityProjection";

/** 两壳共用的 storage 键。版本号在 payload 里，键本身不再带版本（换版靠 `version` 判别）。 */
export const ACCOUNT_ACTIVITY_PREFERENCES_KEY = "sigla-account-activity-preferences-v1";

/** 当前契约版本。改形状时递增，旧 payload 整份回落默认值。 */
export const ACCOUNT_ACTIVITY_PREFERENCES_VERSION = 1;

export interface AccountActivityOpenOrdersPreferences {
  readonly type: AccountActivityTypeFilter;
  readonly side: AccountActivitySideFilter;
  readonly market: AccountActivityMarketFilter;
  readonly ordering: AccountActivityOrdering | null;
}

export interface AccountActivityBalancesPreferences {
  readonly asset: AccountActivityMarketFilter;
  readonly hideSmallBalances: boolean;
  readonly ordering: AccountActivityOrdering | null;
}

/** Positions 的 Side（多 / 空）与 Market 筛选 + 列排序；Current market 开关是另一条宿主级状态。 */
export interface AccountActivityPositionsPreferences {
  readonly side: AccountActivitySideFilter;
  readonly market: AccountActivityMarketFilter;
  readonly ordering: AccountActivityOrdering | null;
}

export interface AccountActivityTradeHistoryPreferences {
  readonly type: AccountActivityTypeFilter;
  readonly side: AccountActivitySideFilter;
  readonly role: AccountActivityRoleFilter;
  readonly market: AccountActivityMarketFilter;
  /** 真实改变 fills 读取（HL `aggregateByTime`），不是壳内合并相邻卡片。 */
  readonly aggregate: boolean;
  readonly ordering: AccountActivityOrdering | null;
}

export interface AccountActivityFundingHistoryPreferences {
  readonly side: AccountActivitySideFilter;
  readonly market: AccountActivityMarketFilter;
  readonly ordering: AccountActivityOrdering | null;
}

export interface AccountActivityOrderHistoryPreferences {
  readonly type: AccountActivityTypeFilter;
  readonly side: AccountActivitySideFilter;
  readonly market: AccountActivityMarketFilter;
  readonly ordering: AccountActivityOrdering | null;
}

export interface AccountActivityOutcomesPreferences {
  readonly side: OutcomePositionSideFilter;
  readonly market: AccountActivityMarketFilter;
  readonly ordering: AccountActivityOrdering | null;
}

/** Deposits & Withdrawals 的 Action 筛选（SIGLA-833，SIGLA-1286 改三档）：`all` 或某一动作类。 */
export type AccountActivityTransferActionFilter = "all" | PortfolioTransferActionKind;

/** Deposits & Withdrawals 只有 Action 一个筛选轴：无市场、无方向、无排序（固定时间倒序）。 */
export interface AccountActivityTransfersPreferences {
  readonly action: AccountActivityTransferActionFilter;
}

/**
 * TWAP 的 Type 轴只有 Perps / Spot（SIGLA-835）：HL `twapOrder` 的 `a` 是通用 asset id，spot 走
 * `10000 + index`（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
 * 与 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids），testnet 已实测
 * spot TWAP（SIGLA-301，twapId 17169 PURR/USDC）；outcome TWAP 未经验证，不提供。
 */
export const ACCOUNT_ACTIVITY_TWAP_TYPE_FILTERS = ["all", "perps", "spot"] as const;
export type AccountActivityTwapTypeFilter = (typeof ACCOUNT_ACTIVITY_TWAP_TYPE_FILTERS)[number];

/** 壳的筛选补丁是各表并集形状（Type 含 `outcomes`）；落 twap 表前用它收窄。 */
export function isAccountActivityTwapTypeFilter(
  value: AccountActivityTypeFilter,
): value is AccountActivityTwapTypeFilter {
  return (ACCOUNT_ACTIVITY_TWAP_TYPE_FILTERS as ReadonlyArray<string>).includes(value);
}

/** TWAP 三子表（Active / History / Fill History）共用一份筛选：Market / Type / Side，无排序。 */
export interface AccountActivityTwapPreferences {
  readonly type: AccountActivityTwapTypeFilter;
  readonly side: AccountActivitySideFilter;
  readonly market: AccountActivityMarketFilter;
}

export interface AccountActivityPreferenceTables {
  readonly openOrders: AccountActivityOpenOrdersPreferences;
  readonly balances: AccountActivityBalancesPreferences;
  readonly positions: AccountActivityPositionsPreferences;
  readonly tradeHistory: AccountActivityTradeHistoryPreferences;
  readonly fundingHistory: AccountActivityFundingHistoryPreferences;
  readonly orderHistory: AccountActivityOrderHistoryPreferences;
  readonly outcomes: AccountActivityOutcomesPreferences;
  readonly transfers: AccountActivityTransfersPreferences;
  readonly twap: AccountActivityTwapPreferences;
}

export interface AccountActivityPreferences {
  readonly version: typeof ACCOUNT_ACTIVITY_PREFERENCES_VERSION;
  readonly tables: AccountActivityPreferenceTables;
}

/** 三张历史表的键；筛选是否「已生效」按表判定，故清除动作也按表。 */
export type AccountActivityHistoryTableKey = "tradeHistory" | "fundingHistory" | "orderHistory";

/**
 * 带「可清空筛选」语义的表键 = 三张历史表 + Open Orders（SIGLA-513）+ Deposits & Withdrawals
 * （SIGLA-833，ledger 不走历史表的逐表读状态 / 窗口管线，故同样不并进历史表键）+ TWAP 三子表
 * （SIGLA-835，同理：TWAP 读来自 perps TWAP channel，不走历史表管线）。
 *
 * Open Orders 不是历史表（没有时间窗口、行会被撤单实时移除），所以不并进
 * `AccountActivityHistoryTableKey`；但它和历史表共享同一条判据：**筛没了 ≠ 账户本来就没有**，
 * 于是「当前是否有生效筛选」与「一键清空」必须是同一份规则，否则两壳会各写一套
 * 「Type 算不算筛选」的答案。
 *
 * Positions 只有 Side / Market 两轴（SIGLA-989：mobile vault 详情的持仓卡筛选），同一条判据。
 */
export type AccountActivityFilterableTableKey =
  AccountActivityHistoryTableKey | "openOrders" | "positions" | "transfers" | "twap";

export const DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES: AccountActivityPreferences = {
  version: ACCOUNT_ACTIVITY_PREFERENCES_VERSION,
  tables: {
    openOrders: { type: "all", side: "all", market: "all", ordering: null },
    balances: { asset: "all", hideSmallBalances: true, ordering: null },
    positions: { side: "all", market: "all", ordering: null },
    tradeHistory: {
      type: "all",
      side: "all",
      role: "all",
      market: "all",
      aggregate: true,
      ordering: null,
    },
    fundingHistory: { side: "all", market: "all", ordering: null },
    orderHistory: { type: "all", side: "all", market: "all", ordering: null },
    outcomes: { side: "all", market: "all", ordering: null },
    transfers: { action: "all" },
    twap: { type: "all", side: "all", market: "all" },
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function enumValue<T extends string>(value: unknown, allowed: ReadonlySet<string>, fallback: T): T {
  return typeof value === "string" && allowed.has(value) ? (value as T) : fallback;
}

function marketValue(
  value: unknown,
  fallback: AccountActivityMarketFilter,
): AccountActivityMarketFilter {
  if (value === "all" || value === "active") return value;
  return typeof value === "string" && value.startsWith("market:") && value.length > 7
    ? (value as `market:${string}`)
    : fallback;
}

function orderingValue(
  value: unknown,
  allowedColumns: ReadonlySet<string>,
): AccountActivityOrdering | null {
  if (!isRecord(value)) return null;
  if (
    typeof value["column"] !== "string" ||
    !allowedColumns.has(value["column"]) ||
    (value["direction"] !== "asc" && value["direction"] !== "desc")
  ) {
    return null;
  }
  return { column: value["column"], direction: value["direction"] };
}

/** 账户活动 Type 轴全集（三张历史表 + Open Orders 的 Type sheet 照此列）。 */
export const ACCOUNT_ACTIVITY_TYPE_FILTERS: ReadonlyArray<AccountActivityTypeFilter> = [
  "all",
  "perps",
  "spot",
  "outcomes",
];

const TYPE_VALUES = new Set<string>(ACCOUNT_ACTIVITY_TYPE_FILTERS);
const SIDE_VALUES = new Set(["all", "buy", "sell"]);
const ROLE_VALUES = new Set(["all", "maker", "taker"]);
const OUTCOME_SIDE_VALUES = new Set(["all", "yes", "no"]);
const TWAP_TYPE_VALUES = new Set<string>(ACCOUNT_ACTIVITY_TWAP_TYPE_FILTERS);
// SIGLA-1286：三档改 deposit/withdrawal/transfer（原 send 改名）；旧持久化值 "send" 不在集合内，
// 按文件头「未知 enum → 该字段回落默认值」规则自动落回 "all"，不致白屏。
const TRANSFER_ACTION_VALUES = new Set(["all", "deposit", "withdrawal", "transfer"]);
const OPEN_ORDER_ORDERING_COLUMNS = new Set<string>(OPEN_ORDER_SORT_COLUMNS);
const BALANCE_ORDERING_COLUMNS = new Set<string>(BALANCE_SORT_COLUMNS);
const POSITION_ORDERING_COLUMNS = new Set<string>(POSITION_SORT_COLUMNS);
const OUTCOME_ORDERING_COLUMNS = new Set<string>(OUTCOME_SORT_COLUMNS);
const TRADE_HISTORY_ORDERING_COLUMNS = new Set<string>(TRADE_HISTORY_SORT_COLUMNS);
const FUNDING_HISTORY_ORDERING_COLUMNS = new Set<string>(FUNDING_HISTORY_SORT_COLUMNS);
const ORDER_HISTORY_ORDERING_COLUMNS = new Set<string>(ORDER_HISTORY_SORT_COLUMNS);

/** 各历史表允许的排序 key（壳的排序入口照此枚举，不各自硬编码列名）。 */
export const ACCOUNT_ACTIVITY_HISTORY_SORT_COLUMNS: Readonly<
  Record<AccountActivityHistoryTableKey, ReadonlyArray<string>>
> = {
  tradeHistory: TRADE_HISTORY_SORT_COLUMNS,
  fundingHistory: FUNDING_HISTORY_SORT_COLUMNS,
  orderHistory: ORDER_HISTORY_SORT_COLUMNS,
};

/**
 * 把任意 parse 出来的值归约成一份合法偏好。
 * 版本不匹配整份回落；单字段非法只回落该字段（见文件头恢复规则）。
 */
export function parseAccountActivityPreferences(value: unknown): AccountActivityPreferences {
  if (
    !isRecord(value) ||
    value["version"] !== ACCOUNT_ACTIVITY_PREFERENCES_VERSION ||
    !isRecord(value["tables"])
  ) {
    return DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;
  }
  const tables = value["tables"];
  const openOrders = isRecord(tables["openOrders"]) ? tables["openOrders"] : {};
  const balances = isRecord(tables["balances"]) ? tables["balances"] : {};
  const positions = isRecord(tables["positions"]) ? tables["positions"] : {};
  const tradeHistory = isRecord(tables["tradeHistory"]) ? tables["tradeHistory"] : {};
  const fundingHistory = isRecord(tables["fundingHistory"]) ? tables["fundingHistory"] : {};
  const orderHistory = isRecord(tables["orderHistory"]) ? tables["orderHistory"] : {};
  const outcomes = isRecord(tables["outcomes"]) ? tables["outcomes"] : {};
  const transfers = isRecord(tables["transfers"]) ? tables["transfers"] : {};
  const twap = isRecord(tables["twap"]) ? tables["twap"] : {};

  return {
    version: ACCOUNT_ACTIVITY_PREFERENCES_VERSION,
    tables: {
      openOrders: {
        type: enumValue(openOrders["type"], TYPE_VALUES, "all"),
        side: enumValue(openOrders["side"], SIDE_VALUES, "all"),
        market: marketValue(openOrders["market"], "all"),
        ordering: orderingValue(openOrders["ordering"], OPEN_ORDER_ORDERING_COLUMNS),
      },
      balances: {
        asset: marketValue(balances["asset"], "all"),
        hideSmallBalances:
          typeof balances["hideSmallBalances"] === "boolean"
            ? balances["hideSmallBalances"]
            : DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.balances.hideSmallBalances,
        ordering: orderingValue(balances["ordering"], BALANCE_ORDERING_COLUMNS),
      },
      positions: {
        side: enumValue(positions["side"], SIDE_VALUES, "all"),
        market: marketValue(positions["market"], "all"),
        ordering: orderingValue(positions["ordering"], POSITION_ORDERING_COLUMNS),
      },
      tradeHistory: {
        type: enumValue(tradeHistory["type"], TYPE_VALUES, "all"),
        side: enumValue(tradeHistory["side"], SIDE_VALUES, "all"),
        role: enumValue(tradeHistory["role"], ROLE_VALUES, "all"),
        market: marketValue(tradeHistory["market"], "all"),
        aggregate:
          typeof tradeHistory["aggregate"] === "boolean"
            ? tradeHistory["aggregate"]
            : DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.tradeHistory.aggregate,
        ordering: orderingValue(tradeHistory["ordering"], TRADE_HISTORY_ORDERING_COLUMNS),
      },
      fundingHistory: {
        side: enumValue(fundingHistory["side"], SIDE_VALUES, "all"),
        market: marketValue(fundingHistory["market"], "all"),
        ordering: orderingValue(fundingHistory["ordering"], FUNDING_HISTORY_ORDERING_COLUMNS),
      },
      orderHistory: {
        type: enumValue(orderHistory["type"], TYPE_VALUES, "all"),
        side: enumValue(orderHistory["side"], SIDE_VALUES, "all"),
        market: marketValue(orderHistory["market"], "all"),
        ordering: orderingValue(orderHistory["ordering"], ORDER_HISTORY_ORDERING_COLUMNS),
      },
      outcomes: {
        side: enumValue(outcomes["side"], OUTCOME_SIDE_VALUES, "all"),
        market: marketValue(outcomes["market"], "all"),
        ordering: orderingValue(outcomes["ordering"], OUTCOME_ORDERING_COLUMNS),
      },
      transfers: {
        action: enumValue(transfers["action"], TRANSFER_ACTION_VALUES, "all"),
      },
      twap: {
        type: enumValue(twap["type"], TWAP_TYPE_VALUES, "all"),
        side: enumValue(twap["side"], SIDE_VALUES, "all"),
        market: marketValue(twap["market"], "all"),
      },
    },
  };
}

export interface StoredAccountActivityPreferences {
  readonly preferences: AccountActivityPreferences;
  /**
   * 存下来的串与归一化结果不一致（非法 JSON / 旧版本 / 被改坏的字段）。
   * 壳据此把修好的形状写回去，让下次读取不再走一遍修复。
   */
  readonly shouldRepairStorage: boolean;
}

/** 把 storage 里的原始串归约成偏好 + 是否需要回写修复。storage 读取失败由调用方传 `null` 并自行标记。 */
export function readAccountActivityPreferences(
  serialized: string | null,
): StoredAccountActivityPreferences {
  if (serialized === null) {
    return { preferences: DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES, shouldRepairStorage: false };
  }
  try {
    const preferences = parseAccountActivityPreferences(JSON.parse(serialized));
    return {
      preferences,
      shouldRepairStorage: JSON.stringify(preferences) !== serialized,
    };
  } catch {
    return { preferences: DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES, shouldRepairStorage: true };
  }
}

export function serializeAccountActivityPreferences(
  preferences: AccountActivityPreferences,
): string {
  return JSON.stringify(preferences);
}

/** 单表补丁合并（两壳共用，避免各写一套浅合并深浅不一）。 */
export function updateAccountActivityPreferenceTable<
  K extends keyof AccountActivityPreferenceTables,
>(
  preferences: AccountActivityPreferences,
  table: K,
  patch: Partial<AccountActivityPreferenceTables[K]>,
): AccountActivityPreferences {
  return {
    ...preferences,
    tables: {
      ...preferences.tables,
      [table]: { ...preferences.tables[table], ...patch },
    },
  };
}

/**
 * 该历史表当前是否有生效中的筛选。
 *
 * 🔒 只看筛选，**不看 ordering / aggregate**：这条判据的唯一用途是区分「筛掉了所有行」与
 * 「账户真的没有历史」。排序和聚合都不会让匹配集变空，把它们算进来会让「排了个序的空账户」
 * 被误报成「筛选筛没了」，并给出一个清空后依旧为空的清除入口。
 */
export function hasActiveAccountActivityFilters(
  preferences: AccountActivityPreferences,
  table: AccountActivityFilterableTableKey,
): boolean {
  if (table === "transfers") return preferences.tables.transfers.action !== "all";
  const values = preferences.tables[table];
  if (values.market !== "all") return true;
  if (values.side !== "all") return true;
  if (table === "openOrders") return preferences.tables.openOrders.type !== "all";
  if (table === "twap") return preferences.tables.twap.type !== "all";
  if (table === "tradeHistory") {
    const tradeHistory = preferences.tables.tradeHistory;
    return tradeHistory.type !== "all" || tradeHistory.role !== "all";
  }
  if (table === "orderHistory") return preferences.tables.orderHistory.type !== "all";
  return false;
}

/** 清空该历史表的筛选，保留 ordering 与 aggregate（用户清的是「看哪些行」，不是「怎么排」）。 */
export function clearAccountActivityFilters(
  preferences: AccountActivityPreferences,
  table: AccountActivityFilterableTableKey,
): AccountActivityPreferences {
  const defaults = DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables;
  if (table === "transfers") {
    return updateAccountActivityPreferenceTable(preferences, "transfers", {
      action: defaults.transfers.action,
    });
  }
  if (table === "twap")
    return updateAccountActivityPreferenceTable(preferences, "twap", defaults.twap);
  if (table === "positions") {
    return updateAccountActivityPreferenceTable(preferences, "positions", {
      side: defaults.positions.side,
      market: defaults.positions.market,
    });
  }
  if (table === "openOrders") {
    return updateAccountActivityPreferenceTable(preferences, "openOrders", {
      type: defaults.openOrders.type,
      side: defaults.openOrders.side,
      market: defaults.openOrders.market,
    });
  }
  if (table === "tradeHistory") {
    return updateAccountActivityPreferenceTable(preferences, "tradeHistory", {
      type: defaults.tradeHistory.type,
      side: defaults.tradeHistory.side,
      role: defaults.tradeHistory.role,
      market: defaults.tradeHistory.market,
    });
  }
  if (table === "orderHistory") {
    return updateAccountActivityPreferenceTable(preferences, "orderHistory", {
      type: defaults.orderHistory.type,
      side: defaults.orderHistory.side,
      market: defaults.orderHistory.market,
    });
  }
  return updateAccountActivityPreferenceTable(preferences, "fundingHistory", {
    side: defaults.fundingHistory.side,
    market: defaults.fundingHistory.market,
  });
}

/** 该表 Type 筛选列哪些品类：TWAP 只有 Perps / Spot（SIGLA-835），其余表四档全集。 */
export function accountActivityTypeFilterOptions(
  table: AccountActivityFilterableTableKey,
): ReadonlyArray<AccountActivityTypeFilter> {
  return table === "twap" ? ACCOUNT_ACTIVITY_TWAP_TYPE_FILTERS : ACCOUNT_ACTIVITY_TYPE_FILTERS;
}
