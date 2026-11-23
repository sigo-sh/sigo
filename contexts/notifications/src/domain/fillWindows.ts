// fills 合并窗口的规则（ADR-0174）：同账户同币种 30 秒内的成交合并成一条提醒；通知有效期 5 分钟；
// 首次开启前的历史、过期的、来自未来的成交一律不提醒。存储（DO SQLite）在 infrastructure/sqlite/fillWindowStore。
import type { FillPushIntent } from "../contract/pushIntents";
import { isoAt, NOTICE_TTL_MS, NOTICE_WINDOW_MS } from "./pushKinds";

/** 归一化后的一笔成交：`eventKey` 是跨快照 / 重连的去重键。 */
export interface NotificationFill {
  account: string;
  coin: string;
  occurredAt: number;
  eventKey: string;
}

/** 允许的时钟偏差：交易所时间比本机快这么多以内的成交仍收。 */
const FUTURE_SKEW_MS = 10_000;

/** 这笔成交该不该进窗口：账户开着、开通之后发生、仍在有效期内、不来自未来。 */
export function isFillAdmissible(
  fill: NotificationFill,
  enabledAt: number | undefined,
  now: number,
): boolean {
  return (
    enabledAt !== undefined &&
    fill.occurredAt >= enabledAt &&
    fill.occurredAt + NOTICE_TTL_MS > now &&
    fill.occurredAt <= now + FUTURE_SKEW_MS
  );
}

/** 新开窗口的到期时刻：之后同账户同币种的成交并进这个窗口，直到它到期。 */
export function fillWindowDueAt(now: number): number {
  return now + NOTICE_WINDOW_MS;
}

/** 窗口内仍在有效期的成交的下界（更早的不算「最晚一笔」）。 */
export function fillWindowFreshAfter(now: number): number {
  return now - NOTICE_TTL_MS;
}

/**
 * 到期窗口 → 一条 fills 推送意图。意图键由窗口 ID 确定性派生：崩溃重放仍撞同一个 `intentId`，消费者按它去重。
 */
export function fillIntentOfWindow(input: {
  windowId: string;
  userId: string;
  coin: string;
  occurredAt: number;
}): FillPushIntent {
  return {
    v: 1,
    kind: "fills",
    intentId: `fills-${input.windowId.replaceAll("-", "")}`,
    userId: input.userId,
    coin: input.coin,
    occurredAt: isoAt(input.occurredAt),
    expiresAt: isoAt(input.occurredAt + NOTICE_TTL_MS),
  };
}
