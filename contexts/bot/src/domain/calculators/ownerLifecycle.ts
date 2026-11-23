// 所有者生命周期的时间判定（SIGLA-1624 / SIGLA-1664）：休眠判定、非活跃满 180 天硬删及其 7 天预告、生命周期节拍时刻。
// 纯函数，时刻一律 UTC ISO。

const DAY_MS = 86_400_000;

/** 最近这么多天客户端没连上过 ⇒ 休眠。 */
export const DORMANT_AFTER_DAYS = 30;
/** 已无任何推送订阅、且最近这么多天没连上过 ⇒ 休眠。 */
export const DORMANT_WITHOUT_PUSH_AFTER_DAYS = 7;
/** 已停用 / 休眠满这么多天 ⇒ 硬删该所有者全部数据。 */
export const PURGE_AFTER_DAYS = 180;
/** 硬删前这么多天投一条预告推送。 */
export const PURGE_NOTICE_DAYS = 7;
/** 生命周期节拍的常规间隔：每日一次。 */
export const LIFECYCLE_TICK_MS = DAY_MS;

export interface DormancyInput {
  readonly lastConnectedAt: string | null;
  /** 从没连上过时的起点（owner 行建行时刻）。 */
  readonly createdAt: string;
}

/**
 * 活跃所有者的休眠判定：`dormant` = 30 天没连上；`needs_subscriptions` = 7 天没连上，还要问 server 推送订阅数（0 ⇒ 休眠）；
 * `active` = 7 天内连上过。
 */
export function dormancyCheck(
  input: DormancyInput,
  now: Date,
): "active" | "needs_subscriptions" | "dormant" {
  const idleMs = now.getTime() - Date.parse(input.lastConnectedAt ?? input.createdAt);
  if (idleMs >= DORMANT_AFTER_DAYS * DAY_MS) return "dormant";
  if (idleMs >= DORMANT_WITHOUT_PUSH_AFTER_DAYS * DAY_MS) return "needs_subscriptions";
  return "active";
}

/** 进入非活跃那一刻 → `purge_at`（回到活跃置 null）。 */
export function purgeAtFrom(inactiveSince: Date): string {
  return new Date(inactiveSince.getTime() + PURGE_AFTER_DAYS * DAY_MS).toISOString();
}

/** 硬删预告的时刻：到期前 7 天。 */
export function purgeNoticeAt(purgeAt: string): string {
  return new Date(Date.parse(purgeAt) - PURGE_NOTICE_DAYS * DAY_MS).toISOString();
}

/** 非活跃所有者此刻在硬删倒计时的哪一段。 */
export function purgePhase(purgeAt: string, now: Date): "waiting" | "notice" | "purge" {
  const at = now.getTime();
  if (at >= Date.parse(purgeAt)) return "purge";
  return at >= Date.parse(purgeNoticeAt(purgeAt)) ? "notice" : "waiting";
}

/**
 * 下一次生命周期节拍：常规一天一拍；非活跃时预告 / 到期时刻若早于那一拍就准点到（不靠每日一拍的粒度）。
 * `purgeAt` = null ⇒ 活跃。
 */
export function nextLifecycleTickAt(purgeAt: string | null, now: Date): string {
  const candidates = [now.getTime() + LIFECYCLE_TICK_MS];
  if (purgeAt !== null) {
    for (const at of [Date.parse(purgeNoticeAt(purgeAt)), Date.parse(purgeAt)]) {
      if (at > now.getTime()) candidates.push(at);
    }
  }
  return new Date(Math.min(...candidates)).toISOString();
}
