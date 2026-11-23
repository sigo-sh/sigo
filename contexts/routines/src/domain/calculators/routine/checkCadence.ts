import type { CheckInterval } from "../../value-objects/routine/trigger";

// 条件触发器的检查节拍（SIGLA-1619）：每个所有者每个间隔档一个节拍，同档的条件 Routine 共用一次读取。
//
// - **错开**：节拍时刻 = 间隔整倍数 + 按 `user_id` 哈希的固定偏移，所有者之间均匀摊开（不在整点一起打 HL）；
//   同一所有者的节拍时刻恒定，与 Routine 何时建无关。
// - **不补跑**：下一拍恒取「此刻之后」的第一个节拍时刻，错过的直接跳过。
// - **退避**：一条 Routine 连续检查失败 k 次后，距上次检查不足 `间隔 × 2^k`（封顶 60 min）的节拍跳过它。

const MINUTE_MS = 60_000;

/** 退避的等待上限：再久也至少每小时试一次。 */
export const CHECK_BACKOFF_CAP_MIN = 60;

/** FNV-1a 32 位：只为把 `user_id` 摊进偏移窗口，不作安全用途。 */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** 该所有者在这一档的节拍偏移（毫秒，按整秒落在 [0, 间隔) 内）。 */
export function checkSlotOffsetMs(userId: string, intervalMin: CheckInterval): number {
  return (fnv1a(userId) % (intervalMin * 60)) * 1000;
}

/** `after` 之后（不含）的第一个节拍时刻。 */
export function nextCheckAt(userId: string, intervalMin: CheckInterval, after: Date): Date {
  const period = intervalMin * MINUTE_MS;
  const offset = checkSlotOffsetMs(userId, intervalMin);
  // 毫秒整数取模（非金融值）：落在节拍上的也算「已过」，取下一拍。
  const elapsed = after.getTime() - offset;
  const sinceSlot = ((elapsed % period) + period) % period;
  return new Date(elapsed - sinceSlot + period + offset);
}

/**
 * 退避中的 Routine 这一拍是否该检查：没失败过恒检查；连续失败 k 次后要等 `间隔 × 2^k`（≤ 60 min，留 1 s 容差
 *——节拍回调可能比整点早到一点）。
 */
export function isCheckDue(
  routine: { readonly lastCheckedAt: string | null; readonly checkFailures: number },
  intervalMin: CheckInterval,
  now: Date,
): boolean {
  if (routine.checkFailures === 0 || routine.lastCheckedAt === null) return true;
  const waitMin = Math.min(
    intervalMin * 2 ** routine.checkFailures,
    Math.max(CHECK_BACKOFF_CAP_MIN, intervalMin),
  );
  return now.getTime() - Date.parse(routine.lastCheckedAt) >= waitMin * MINUTE_MS - 1000;
}
