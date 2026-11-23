/**
 * accountLedgerMerge —— 账户追加流（userFills / userFundings）的并入规则（ADR-0015 #05，SIG-64 迁入）。
 *
 * 是领域判断而非机制：快照替换还是并集、按什么去重、怎么排序，归本 context（ADR-0008）；
 * kernel 的 `defineAccountFeed` append 模式只保证每一批都交到这里。
 */
import type { UserFill, UserFunding } from "../entities/AccountDto";

/** userFills 上限（HL userFills 自身约 2000 上限，防长会话无界增长）。 */
export const MAX_FILLS = 2_000;
/** userFunding 最近一页上限（防长会话无界增长）。全量 scope 不设上限（它本来就是全历史）。 */
export const MAX_FUNDINGS = 2_000;

function fillKey(f: UserFill): string {
  return String(f.tid);
}

/** 快照替换；增量则新 fills 在前、按 tid 去重、上限截断。 */
export function mergeFills(
  prev: ReadonlyArray<UserFill> | undefined,
  incoming: ReadonlyArray<UserFill>,
  isSnapshot: boolean,
): ReadonlyArray<UserFill> {
  if (isSnapshot || !prev) return incoming.slice(0, MAX_FILLS);
  const seen = new Set<string>();
  const merged: UserFill[] = [];
  for (const f of [...incoming, ...prev]) {
    const k = fillKey(f);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(f);
    if (merged.length >= MAX_FILLS) break;
  }
  return merged;
}

function fundingKey(f: UserFunding): string {
  return `${String(f.time)}-${f.coin}`;
}

/**
 * funding 是不可变 append-only 账本（每小时每 coin 一条，结算后永不变），快照不做整体
 * 替换而是并集合并——避免深度未文档化的 WS snapshot 覆盖掉 REST 7 天窗口。
 * 去重 key = time+coin，按结算时间倒序，上限截断。
 */
export function mergeFundings(
  prev: ReadonlyArray<UserFunding> | undefined,
  incoming: ReadonlyArray<UserFunding>,
  cap: number = MAX_FUNDINGS,
): ReadonlyArray<UserFunding> {
  const seen = new Set<string>();
  const merged: UserFunding[] = [];
  for (const f of [...incoming, ...(prev ?? [])]) {
    const k = fundingKey(f);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(f);
  }
  merged.sort((a, b) => b.time - a.time);
  return merged.slice(0, cap);
}
