/**
 * 共享账户活动表的视图状态（选中 tab / 各表筛选排序偏好 / TWAP·Chase 子表排序 / TWAP 子表）。
 *
 * 由宿主持有而不是表内部持有：宿主的取数要读它（只在 Order History tab 选中时才拉历史订单、
 * TWAP History / Fill History 只在停在该子表时才订阅、Aggregate 开关真实改变 fills 读取），表只消费它。
 *
 * 持久化按粒度分三档（`persist`，SIGLA-1307）：`full` 整份读写交易页同一份存储（交易页 / Portfolio
 * 默认）；`tabAndOrdering` 只共享 tab 与各表 ordering——这两条是「表格怎么排、停在哪个 tab」这类用户
 * 级界面偏好，跟看哪个地址无关；筛选 / Aggregate 维持会话内，不读也不写（第三方地址只读视角，如
 * vault 详情——筛选依赖具体地址的持仓 / 币种集合，共用会让交易页继承 vault 页的筛选）；`none` 三者
 * 都不读写（测试隔离）。
 */
import { useState } from "react";

import type { AccountActivityOrdering } from "@sigla/portfolio";

import type { AccountActivityConfig } from "./accountActivityConfig";
import { useAccountActivityTab, type ActivityTabValue } from "./panel/useAccountActivityTab";
import {
  useAccountActivityPreferences,
  type AccountActivityPreferences,
} from "./useAccountActivityPreferences";

/**
 * 排序不在两壳共用偏好契约里的子表（TWAP 三子表 / Chase 两子表）：加字段就得改契约、牵动 mobile，
 * 故只在 web 会话内记住，不持久化。放在宿主持有的视图状态而不是子表组件里，切走 tab 再回来不丢。
 */
export type AccountActivitySessionSortTable =
  "twapActive" | "twapHistory" | "twapFills" | "chaseActive" | "chaseHistory";

type SessionOrderings = Partial<Record<AccountActivitySessionSortTable, AccountActivityOrdering>>;

/** 视图状态的持久化粒度；见文件头说明。 */
export type AccountActivityPersistMode = "full" | "tabAndOrdering" | "none";

/** TWAP tab 的二级子表：Active / History / Fill History。 */
export type AccountActivityTwapSubTab = "active" | "history" | "fills";

interface UseAccountActivityViewStateOptions {
  readonly config: AccountActivityConfig;
  /** 偏好缺失时的首屏 tab；缺省 Balances。 */
  readonly defaultTab?: ActivityTabValue;
  /** 持久化粒度；缺省 `full`。 */
  readonly persist?: AccountActivityPersistMode;
  /** `persist` 非 `full` 时筛选 / Aggregate 的起步值；缺省为契约默认值。 */
  readonly initialPreferences?: AccountActivityPreferences;
  /** 宿主追加的额外 tab value；选中与标准 tab 一样写同一个浏览器偏好 key。 */
  readonly extraTabs?: ReadonlyArray<string>;
  /** 首屏选中的 tab（深链）；非法值忽略。 */
  readonly initialTab?: string | undefined;
}

export interface AccountActivityViewState {
  readonly activeTab: string;
  readonly selectTab: (value: string) => void;
  readonly preferences: ReturnType<typeof useAccountActivityPreferences>["preferences"];
  readonly updateTable: ReturnType<typeof useAccountActivityPreferences>["updateTable"];
  readonly clearFilters: ReturnType<typeof useAccountActivityPreferences>["clearFilters"];
  /** TWAP / Chase 子表用户选的排序；缺项 = 用表默认。 */
  readonly sessionOrderings: SessionOrderings;
  readonly setSessionOrdering: (
    table: AccountActivitySessionSortTable,
    ordering: AccountActivityOrdering,
  ) => void;
  /** TWAP 当前子表（会话内记住、不持久化，同子表排序）；取数按它门控 History / Fill History。 */
  readonly twapSubTab: AccountActivityTwapSubTab;
  readonly selectTwapSubTab: (subTab: AccountActivityTwapSubTab) => void;
}

export function useAccountActivityViewState({
  config,
  defaultTab,
  persist = "full",
  initialPreferences,
  extraTabs,
  initialTab,
}: UseAccountActivityViewStateOptions): AccountActivityViewState {
  const { activeTab, selectTab } = useAccountActivityTab({
    tabs: config.tabs.map((entry) => entry.tab),
    persist: persist !== "none",
    // 额外 tab 跟标准 tab / ordering 不是同一份契约（不在两壳共用的 ACTIVITY_TABS 里）：`full` 模式
    // 延续既有行为持久化（Portfolio 的账本 tab）；`tabAndOrdering` 只共享 tab 选择与排序，vault 专属
    // tab 不该写进去（SIGLA-1307）。
    persistExtraTabs: persist === "full",
    initialTab,
    ...(defaultTab ? { defaultTab } : {}),
    ...(extraTabs ? { extraTabs } : {}),
  });
  const { preferences, updateTable, clearFilters } = useAccountActivityPreferences({
    persist: persist === "full" ? "full" : persist === "tabAndOrdering" ? "orderingOnly" : "none",
    ...(initialPreferences ? { initial: initialPreferences } : {}),
  });
  const [sessionOrderings, setSessionOrderings] = useState<SessionOrderings>({});
  const [twapSubTab, selectTwapSubTab] = useState<AccountActivityTwapSubTab>("active");
  const setSessionOrdering = (
    table: AccountActivitySessionSortTable,
    ordering: AccountActivityOrdering,
  ): void => setSessionOrderings((current) => ({ ...current, [table]: ordering }));
  return {
    activeTab,
    selectTab,
    preferences,
    updateTable,
    clearFilters,
    sessionOrderings,
    setSessionOrdering,
    twapSubTab,
    selectTwapSubTab,
  };
}
