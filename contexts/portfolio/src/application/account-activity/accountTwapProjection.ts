// TWAP 三子表（Active / History / Fill History）的 Market / Type / Side 筛选投影（SIGLA-835）——
// 与三张历史表、Deposits & Withdrawals 同一条原则：筛选谓词、Market 选项与「筛没了 vs 账户本来
// 就空」的判据归内核，壳只喂偏好、画结果。
//
// 不走 `projectAccountHistoryTable`：TWAP 读来自 perps 的用户级 TWAP channel（`twapStates` /
// `twapHistory` / `userTwapSliceFills`），没有历史表的逐表读状态与可见窗口管线。三子表共用一份
// 偏好，故 Market 选项取三者并集——切子 tab 时 chip 上的市场不会因为当前子表没有该市场而消失。
import type { AccountActivityTwapPreferences } from "./accountActivityPreferences";
import {
  activeMarketKeysOf,
  activityMarketOptions,
  filterAccountActivityRows,
  type AccountActivityMarketOption,
  type AccountActivityRowIdentity,
} from "./accountActivityProjection";

export interface AccountTwapSubTableProjection<T> {
  readonly visibleRows: ReadonlyArray<T>;
  /** 该子表有记录但全被筛掉——壳据此印 filtered-empty + 清空入口，而不是该子表的空态文案。 */
  readonly isFilteredEmpty: boolean;
}

export interface AccountTwapProjection<A, H, F> {
  readonly active: AccountTwapSubTableProjection<A>;
  readonly history: AccountTwapSubTableProjection<H>;
  readonly fills: AccountTwapSubTableProjection<F>;
  readonly marketOptions: ReadonlyArray<AccountActivityMarketOption>;
}

export function projectAccountTwap<
  A extends AccountActivityRowIdentity,
  H extends AccountActivityRowIdentity,
  F extends AccountActivityRowIdentity,
>(
  tables: {
    readonly active: ReadonlyArray<A>;
    readonly history: ReadonlyArray<H>;
    readonly fills: ReadonlyArray<F>;
  },
  values: AccountActivityTwapPreferences,
  activeMarketKey: string | undefined,
): AccountTwapProjection<A, H, F> {
  function project<T extends AccountActivityRowIdentity>(
    rows: ReadonlyArray<T>,
  ): AccountTwapSubTableProjection<T> {
    const visibleRows = filterAccountActivityRows(rows, { ...values, activeMarketKey });
    return { visibleRows, isFilteredEmpty: rows.length > 0 && visibleRows.length === 0 };
  }
  return {
    active: project(tables.active),
    history: project(tables.history),
    fills: project(tables.fills),
    marketOptions: activityMarketOptions([...tables.active, ...tables.history, ...tables.fills], {
      activeMarketKeys: activeMarketKeysOf({ activeMarketKey }),
    }),
  };
}
