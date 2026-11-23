// 收件箱日计数（ADR-0252 §14 / §4，SIGLA-2138）：每用户 SocialInbox DO 的 daily_counters，按 UTC 日。
// 现在只有「新请求」一项；判定与写入同事务（DO 单线程，无并发窗口），超额返回 false 不落行。
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";

/** 请求额度的计数器名（与 day 组成主键）。 */
export const DM_REQUEST_QUOTA_COUNTER = "dm_request";

export interface DailyQuotaResult {
  readonly allowed: boolean;
  /** 本次判定时已用掉的数量（allowed = true 时含本次）。 */
  readonly used: number;
}

/** 取一格额度：未到上限就 +1 并放行；到上限原样返回 false（不抛错——超额是正常业务结果）。 */
export function consumeDailyQuota(
  storage: ChannelStorage,
  input: { readonly day: string; readonly counter: string; readonly limit: number },
): DailyQuotaResult {
  return storage.transactionSync(() => {
    const [row] = storage.sql
      .exec<{ value: number }>(
        "SELECT value FROM daily_counters WHERE day = ? AND counter = ?",
        input.day,
        input.counter,
      )
      .toArray();
    const used = row?.value ?? 0;
    if (used >= input.limit) return { allowed: false, used };
    if (row === undefined)
      storage.sql.exec(
        "INSERT INTO daily_counters (day, counter, value) VALUES (?, ?, 1)",
        input.day,
        input.counter,
      );
    else
      storage.sql.exec(
        "UPDATE daily_counters SET value = value + 1 WHERE day = ? AND counter = ?",
        input.day,
        input.counter,
      );
    return { allowed: true, used: used + 1 };
  });
}
