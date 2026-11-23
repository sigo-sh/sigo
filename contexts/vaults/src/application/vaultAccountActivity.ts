/**
 * Vault Account State 流水侧投影：被观察地址集合里每个地址的流水 → 合并后的一张表。
 *
 * 规则（FINDINGS「流水类 tab」+ SIGLA-983 编排决策 4 / 6）：多地址记录拼接、按去重键去重、按时间倒序，
 * **不轧差、不截断**；唯一例外是挂单——HL 订阅每地址至多 100 条，合并后按官方截 100、计数 `(100+)`。
 * Parent Vault 与普通 vault 同一条路径（后者只有自身一个地址）。
 */
import {
  VAULT_OPEN_ORDERS_DISPLAY_LIMIT,
  type VaultActiveTwap,
  type VaultFill,
  type VaultFunding,
  type VaultHistoricalOrder,
  type VaultHistoryRead,
  type VaultOpenOrder,
  type VaultOpenOrdersFrame,
  type VaultOpenOrdersState,
  type VaultTwapHistoryEntry,
} from "../domain/VaultAccountActivity";

/** 拼接 → 按 key 去重（先到者留）→ 按时间倒序（同刻保持输入次序）。 */
function mergeNewestFirst<T>(
  lists: readonly (readonly T[])[],
  keyOf: (record: T) => string,
  timeOf: (record: T) => number,
): readonly T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const list of lists) {
    for (const record of list) {
      const key = keyOf(record);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(record);
    }
  }
  // 就地 sort（不是 toSorted）：merged 是本函数新建的数组；Hermes（mobile 壳）不实现 toSorted。
  return merged.sort((left, right) => timeOf(right) - timeOf(left));
}

/** 挂单：去重键 `oid`（HL 订单号全局唯一），按下单时间倒序，截到展示上限。 */
export function projectVaultOpenOrders(
  frames: readonly VaultOpenOrdersFrame[],
): VaultOpenOrdersState {
  const merged = mergeNewestFirst(
    frames.map((frame) => frame.orders),
    (order: VaultOpenOrder) => String(order.oid),
    (order) => order.timestamp,
  );
  return {
    orders: merged.slice(0, VAULT_OPEN_ORDERS_DISPLAY_LIMIT),
    isTruncated:
      frames.some((frame) => frame.isTruncated) || merged.length > VAULT_OPEN_ORDERS_DISPLAY_LIMIT,
  };
}

/** 订单历史：一条 = 一次状态事件，去重键 `(oid, status, statusTimestamp)`，按状态时间倒序。 */
export function mergeVaultOrderHistory(
  lists: readonly (readonly VaultHistoricalOrder[])[],
): readonly VaultHistoricalOrder[] {
  return mergeNewestFirst(
    lists,
    (entry) => `${String(entry.order.oid)}:${entry.status}:${String(entry.statusTimestamp)}`,
    (entry) => entry.statusTimestamp,
  );
}

/** 运行中 TWAP：去重键 `(地址, twapId)`，按起始时间倒序。 */
export function mergeVaultTwapActive(
  lists: readonly (readonly VaultActiveTwap[])[],
): readonly VaultActiveTwap[] {
  return mergeNewestFirst(
    lists,
    (twap) => `${twap.address}:${String(twap.twapId)}`,
    (twap) => twap.state.timestamp,
  );
}

/** TWAP 历史：一条 = 一次状态事件，去重键 `(地址, twapId, status, time)`，按创建时间倒序。 */
export function mergeVaultTwapHistory(
  lists: readonly (readonly VaultTwapHistoryEntry[])[],
): readonly VaultTwapHistoryEntry[] {
  return mergeNewestFirst(
    lists,
    (entry) =>
      `${entry.address}:${String(entry.twapId ?? entry.state.coin)}:${entry.status}:${String(entry.time)}`,
    (entry) => entry.time,
  );
}

/**
 * 成交（Trade History / TWAP 子单成交）：去重键 `tid`（FINDINGS：`hash` 不唯一——同一笔 tx 里两个
 * component 各成交一笔；`tid` 零重复），按成交时间倒序。WS 增量与 HTTP 首帧的并集也走这里。
 */
export function mergeVaultFills(lists: readonly (readonly VaultFill[])[]): readonly VaultFill[] {
  return mergeNewestFirst(
    lists,
    (fill) => String(fill.tid),
    (fill) => fill.timestamp,
  );
}

/**
 * 资金费：每地址每币每整点一条，去重键 `(地址, time, coin)`——**不按币轧差**，同刻两个 component 的
 * 同币两腿各成一行（FINDINGS「流水类 tab」）。按结算时间倒序。
 */
export function mergeVaultFundings(
  lists: readonly (readonly VaultFunding[])[],
): readonly VaultFunding[] {
  return mergeNewestFirst(
    lists,
    (funding) => `${funding.address}:${String(funding.time)}:${funding.coin}`,
    (funding) => funding.time,
  );
}

/**
 * 多地址流水读 → 一张合并表：先按各自规则合并，再按全部地址里**最晚的覆盖下沿**截齐——早于它的时段里
 * 至少有一个 component 的记录已被 HL 条数上限截掉，留着就是「看似完整、实则缺腿」的尾巴。
 */
function mergeCovered<T>(
  reads: readonly VaultHistoryRead<T>[],
  merge: (lists: readonly (readonly T[])[]) => readonly T[],
  timeOf: (record: T) => number,
): readonly T[] {
  const merged = merge(reads.map((read) => read.rows));
  const floors = reads.flatMap((read) => (read.coversFrom === null ? [] : [read.coversFrom]));
  if (floors.length === 0) return merged;
  const floor = Math.max(...floors);
  return merged.filter((record) => timeOf(record) >= floor);
}

/** Trade History：成交合并（按 tid 去重、时间倒序）+ 覆盖下沿截齐。 */
export function mergeVaultFillHistory(
  reads: readonly VaultHistoryRead<VaultFill>[],
): readonly VaultFill[] {
  return mergeCovered(reads, mergeVaultFills, (fill) => fill.timestamp);
}

/** Funding History：资金费合并（每腿一行、时间倒序）+ 覆盖下沿截齐。 */
export function mergeVaultFundingHistory(
  reads: readonly VaultHistoryRead<VaultFunding>[],
): readonly VaultFunding[] {
  return mergeCovered(reads, mergeVaultFundings, (funding) => funding.time);
}
