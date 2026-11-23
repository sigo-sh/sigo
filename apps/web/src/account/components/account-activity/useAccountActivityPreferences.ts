// 账户活动偏好的 **web storage 绑定**。
//
// 形状、默认值、版本校验与恢复规则全在 `@sigla/portfolio` 的平台中立契约里（SIGLA-517）：
// 两壳共用一份，才不会在「未知 enum 怎么办 / 版本对不上怎么办」上各漂出一套答案。
// 本文件只负责把它接到 `localStorage` 上（mobile 侧接 AsyncStorage）。
import { useEffect, useState } from "react";

import type {
  AccountActivityFilterableTableKey,
  AccountActivityOrdering,
  AccountActivityPreferences,
  AccountActivityPreferenceTables,
  StoredAccountActivityPreferences,
} from "@sigla/portfolio";
import {
  ACCOUNT_ACTIVITY_PREFERENCES_KEY,
  clearAccountActivityFilters,
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  readAccountActivityPreferences,
  serializeAccountActivityPreferences,
  updateAccountActivityPreferenceTable,
} from "@sigla/portfolio/shell";

export type { AccountActivityPreferences, AccountActivityPreferenceTables } from "@sigla/portfolio";

/**
 * 持久化粒度（SIGLA-1307）：
 * - `full`：整份偏好（筛选 / ordering / Aggregate）读写交易页同一个 key（交易页 / Portfolio 默认）。
 * - `orderingOnly`：只共享各表 ordering；筛选 / Aggregate 只在本次会话生效，不读也不写存储
 *   （第三方地址只读视角，如 vault 详情——跟交易页共用 tab / 排序是用户级界面偏好，筛选依赖具体
 *   地址的持仓 / 币种集合，不该跨宿主继承）。
 * - `none`：两者都不读写（测试隔离）。
 */
export type AccountActivityPreferencesPersistMode = "full" | "orderingOnly" | "none";

/** 支持持久化排序的表（契约里有 `ordering` 字段的六张）；outcomes / transfers / twap 没有排序。 */
const ORDERED_PREFERENCE_TABLE_KEYS = [
  "openOrders",
  "balances",
  "positions",
  "tradeHistory",
  "fundingHistory",
  "orderHistory",
] as const satisfies ReadonlyArray<keyof AccountActivityPreferenceTables>;

function persistPreferences(preferences: AccountActivityPreferences): void {
  try {
    globalThis.localStorage.setItem(
      ACCOUNT_ACTIVITY_PREFERENCES_KEY,
      serializeAccountActivityPreferences(preferences),
    );
  } catch {
    // localStorage 不可用时仍保留当前会话内状态。
  }
}

function readPreferences(): StoredAccountActivityPreferences {
  try {
    return readAccountActivityPreferences(
      globalThis.localStorage.getItem(ACCOUNT_ACTIVITY_PREFERENCES_KEY),
    );
  } catch {
    // 读取本身抛错（隐私模式 / 被禁用）：用默认值继续，不阻断账户活动读取。
    return { ...readAccountActivityPreferences(null), shouldRepairStorage: true };
  }
}

/** 把 `stored` 里六张表的 ordering 叠到 `base` 上，其余字段不动（`orderingOnly` 宿主起步用）。 */
function withStoredOrderings(
  base: AccountActivityPreferences,
  stored: AccountActivityPreferences,
): AccountActivityPreferences {
  return ORDERED_PREFERENCE_TABLE_KEYS.reduce(
    (preferences, table) =>
      updateAccountActivityPreferenceTable(preferences, table, {
        ordering: stored.tables[table].ordering,
      }),
    base,
  );
}

/** `patch` 里带的 ordering 值；`undefined` = 本次补丁不含 ordering（筛选 / Aggregate 补丁）。 */
function orderingPatchOf<K extends keyof AccountActivityPreferenceTables>(
  patch: Partial<AccountActivityPreferenceTables[K]>,
): AccountActivityOrdering | null | undefined {
  const maybe = patch as { ordering?: AccountActivityOrdering | null };
  return "ordering" in maybe ? maybe.ordering : undefined;
}

/**
 * `orderingOnly` 模式的写入：读出最新存储、只 patch 该表的 `ordering` 字段，绝不把本次会话的
 * 筛选 / Aggregate 写进去，也不覆盖别的宿主（交易页）已存的筛选（SIGLA-1307）。
 */
function persistOrderingPatch<K extends keyof AccountActivityPreferenceTables>(
  table: K,
  ordering: AccountActivityOrdering | null,
): void {
  const latest = readPreferences().preferences;
  const merged = updateAccountActivityPreferenceTable(latest, table, {
    ordering,
  } as unknown as Partial<AccountActivityPreferenceTables[K]>);
  persistPreferences(merged);
}

interface UseAccountActivityPreferencesOptions {
  /** 持久化粒度；缺省 `full`（交易页与 Portfolio 共用一份）。 */
  readonly persist?: AccountActivityPreferencesPersistMode;
  /**
   * 起步偏好：`full` 以外模式下筛选 / Aggregate 的来源（如 vault 页 Aggregate 默认开）；
   * 缺省为契约默认值。`orderingOnly` 模式会在此基础上叠加存储里的 ordering。
   */
  readonly initial?: AccountActivityPreferences;
}

export function useAccountActivityPreferences({
  persist = "full",
  initial,
}: UseAccountActivityPreferencesOptions = {}): {
  readonly preferences: AccountActivityPreferences;
  readonly updateTable: <K extends keyof AccountActivityPreferenceTables>(
    table: K,
    patch: Partial<AccountActivityPreferenceTables[K]>,
  ) => void;
  readonly clearFilters: (table: AccountActivityFilterableTableKey) => void;
} {
  const defaults = DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;
  const [stored, setStored] = useState(() => {
    if (persist === "full") return readPreferences();
    const base = initial ?? defaults;
    if (persist === "orderingOnly") {
      return {
        preferences: withStoredOrderings(base, readPreferences().preferences),
        shouldRepairStorage: false,
      };
    }
    return { preferences: base, shouldRepairStorage: false };
  });

  useEffect(() => {
    // 只在 `full` 模式自动回写修复：`orderingOnly` / `none` 没有整份偏好的所有权，回写会把
    // 本次会话的筛选 / Aggregate 泄进两壳共用的存储（SIGLA-1307）。
    if (persist === "full" && stored.shouldRepairStorage) {
      persistPreferences(stored.preferences);
    }
  }, [persist, stored.preferences, stored.shouldRepairStorage]);

  const updateTable = <K extends keyof AccountActivityPreferenceTables>(
    table: K,
    patch: Partial<AccountActivityPreferenceTables[K]>,
  ): void => {
    setStored((current) => {
      const preferences = updateAccountActivityPreferenceTable(current.preferences, table, patch);
      if (persist === "full") {
        persistPreferences(preferences);
      } else if (persist === "orderingOnly") {
        const orderingPatch = orderingPatchOf(patch);
        if (orderingPatch !== undefined) persistOrderingPatch(table, orderingPatch);
      }
      return { preferences, shouldRepairStorage: false };
    });
  };

  // 只清筛选，保留 ordering 与 Aggregate——用户清的是「看哪些行」，不是「怎么排」。
  const clearFilters = (table: AccountActivityFilterableTableKey): void => {
    setStored((current) => {
      const preferences = clearAccountActivityFilters(current.preferences, table);
      if (persist === "full") persistPreferences(preferences);
      return { preferences, shouldRepairStorage: false };
    });
  };

  return { preferences: stored.preferences, updateTable, clearFilters };
}
