// Trade 屏挂单区的读装配（SIGLA-513）—— 偏好 + 跨 context 挂单行 → 一份可见投影。
//
// 面板头部（徽标计数 / Cancel All 入口）、列表、空态与全部撤单 sheet 都调本 hook，
// 于是四处看到的是**同一份**过滤后的行——「看到什么就撤什么」靠同源，不靠各自再筛一遍。
// 过滤 / 排序 / 两类空态的判据全在 `@sigla/portfolio` 的 `projectAccountOpenOrders` 里，
// 壳只把偏好喂进去（ADR-0049：金融派生与筛排语义都不进 RN 组件）。
//
// `projectOpenOrders` 拆成只收 activity 的折叠（SIGLA-829）：History 屏的 Open Orders tab 已经为其它三张
// 历史表拿到了一份 `useAccountActivity`，若再调一遍本文件的 hook 会起第二条并行的跨 Perps/
// Spot/Outcomes 挂单读 + 重复的 map 构建与投影计算——两边读的是同一份账户，没有理由分两条。
// `useOpenOrdersProjection` 是 Trade 屏专用（它没有别的地方已经在拉这份 activity）；
// History 屏改直接调 `projectOpenOrders`，把自己已有的 `activity` / `preferences` 递进来。
import { usePerpMarkets } from "@sigla/perps";
import {
  useAccountActivity,
  type AccountActivityOpenOrdersPreferences,
  type AccountActivityPreferences,
  type AccountActivityRead,
  type AccountActivitySurfaceKind,
  type AccountOpenOrdersProjection,
} from "@sigla/portfolio";
import { hasActiveAccountActivityFilters, projectAccountOpenOrders } from "@sigla/portfolio/shell";
import type { Address } from "@sigla/shared-kernel";

import type { ActivityFilterPatch } from "../../platform/account-activity/ActivityFilterBar";
import {
  useAccountActivityPreferences,
  type AccountActivityPreferencesRead,
} from "../../platform/account-activity/useAccountActivityPreferences";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";

export interface OpenOrdersProjectionRead {
  readonly values: AccountActivityOpenOrdersPreferences;
  readonly projection: AccountOpenOrdersProjection;
  /** 当前 Trade market 存在时才给 `Market: Active` 选项——否则那是永远筛不出行的死选项。 */
  readonly hasActiveMarket: boolean;
  readonly hasActiveFilters: boolean;
  /**
   * 行还没齐。零行在这一态下不是「账户没有挂单」，壳据此别印基础空态。
   *
   * 除了挂单本身在飞，还包含**永续市场还没到**：投影按 coin join 市场，join 不上的行整条
   * 丢掉（`projectOpenOrderRows`），故市场未到时永续挂单一条都不会出现。
   */
  readonly isLoading: boolean;
  readonly onChange: (patch: ActivityFilterPatch) => void;
  readonly onClearFilters: () => void;
}

/** `useOpenOrdersProjection` 与 History 屏共用的折叠：不起读，调用方负责把 activity 带来。 */
export function projectOpenOrders(input: {
  readonly activity: AccountActivityRead;
  /** 挂单按 coin join 市场，join 不上的行会被整条丢掉——市场未到时先按 loading 处理。 */
  readonly isMarketsReady: boolean;
  readonly preferences: AccountActivityPreferences;
  readonly updateTable: AccountActivityPreferencesRead["updateTable"];
  readonly clearFilters: AccountActivityPreferencesRead["clearFilters"];
}): OpenOrdersProjectionRead {
  const { activity, preferences } = input;
  const values = preferences.tables.openOrders;
  const hasActiveFilters = hasActiveAccountActivityFilters(preferences, "openOrders");
  const projection = projectAccountOpenOrders({
    rows: activity.openOrders,
    filter: {
      type: values.type,
      side: values.side,
      market: values.market,
      activeMarketKey: activity.activeMarketKey,
    },
    hasActiveFilters,
    ordering: values.ordering,
  });

  return {
    values,
    projection,
    hasActiveMarket: activity.activeMarketKey !== undefined,
    hasActiveFilters,
    isLoading: activity.isOpenOrdersLoading || !input.isMarketsReady,
    // 控件条发的是并集补丁；本表只有 Type / Side / Market / ordering 四个轴，
    // 逐条挑出来写回，避免把 role / aggregate 这种别表的字段写进本表的持久化形状
    // （写进去会与 `parseAccountActivityPreferences` 的归一化结果不一致，每次启动都触发一次回写修复）。
    onChange: (patch) =>
      input.updateTable("openOrders", {
        ...(patch.type !== undefined ? { type: patch.type } : {}),
        ...(patch.side !== undefined ? { side: patch.side } : {}),
        ...(patch.market !== undefined ? { market: patch.market } : {}),
        ...(patch.ordering !== undefined ? { ordering: patch.ordering } : {}),
      }),
    onClearFilters: () => input.clearFilters("openOrders"),
  };
}

/**
 * @param surface 当前交易面（决定 `Market: Active` 指的是哪个市场）：永续面是 active perp
 *   coin、现货面是 active spot market。搞错 surface 会让「筛当前市场」筛出另一条腿的行。
 */
export function useOpenOrdersProjection(
  address: Address | undefined,
  surface: AccountActivitySurfaceKind = "perp",
): OpenOrdersProjectionRead {
  const { preferences, updateTable, clearFilters } = useAccountActivityPreferences();
  // `demand` 三张历史表全关 ⇒ 它们的 query 不发；`aggregateFills: true` 是同一份契约里
  // 「不要 fills」的那根杆（`aggregateFills && !demand.tradeHistory` ⇒ 地址传 undefined ⇒
  // 三个 context 的 userFills query 全部 disabled）。本面只要挂单。
  const activity = useAccountActivity(address, {
    surface,
    screenDemand: useScreenDemand(),
    aggregateFills: true,
    demand: { orderHistory: false, tradeHistory: false, fundingHistory: false },
  });
  const perpMarkets = usePerpMarkets();
  return projectOpenOrders({
    activity,
    isMarketsReady: perpMarkets.isReady,
    preferences,
    updateTable,
    clearFilters,
  });
}
