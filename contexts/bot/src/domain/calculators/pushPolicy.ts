import type { RoutineApprovalPushReason } from "@sigla/notifications/contract";

import type { ApprovalReasonCode } from "../entities/approval";
import type { PushQuota } from "../value-objects/botConfig";

// 推送投递判定的纯函数（SIGLA-1663 / SIGLA-1625）：冷却挂 Routine、只拦推送；每日配额按所有者 × UTC 日计。

/** 命中推送的有效期：过了还没送到就丢弃——一小时前的风控命中已不是「提醒」，线程里照样能看到。 */
export const ROUTINE_PUSH_TTL_MS = 3_600_000;
/** 所有者级系统通知的有效期（凭证失效 / 休眠 / purge 预告）：状态通知，晚到一些仍有意义。 */
export const OWNER_NOTICE_TTL_MS = 86_400_000;

/** UTC `YYYY-MM-DD`（`quota_counters.day`）。 */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** 同一 Routine 上次推送后 `cooldownMin` 分钟内 ⇒ 冷却中（0 = 不冷却）。 */
export function inPushCooldown(
  lastPushedAt: string | null,
  now: Date,
  cooldownMin: number,
): boolean {
  if (lastPushedAt === null || cooldownMin <= 0) return false;
  return now.getTime() - Date.parse(lastPushedAt) < cooldownMin * 60_000;
}

/** 意图幂等键：同一个 Run 的第 `seq` 条推送，DO / Queue 重试撞同一个键。 */
export function runPushIntentId(runId: string, seq: number): string {
  return `${runId}:${String(seq)}`;
}

/** 审批推送的幂等键（一张审批至多推一次）。 */
export function approvalPushIntentId(approvalId: string): string {
  return `approval:${approvalId}`;
}

/** 所有者级系统通知的幂等键：按通知种类 + 触发那一刻（如凭证状态切换时刻）派生。 */
export function ownerNoticeIntentId(key: string, occurredAt: string): string {
  return `owner:${key}:${String(Date.parse(occurredAt))}`;
}

/**
 * 今日推送配额余量。计数器在「达上限那一刻」会多记一次（= 已发收尾推送的标记），所以用量封顶在上限。
 */
export function pushQuotaRemaining(count: number, quota: PushQuota): number {
  return Math.max(0, quota.perDay - count);
}

/**
 * Routine 下单转人审的锁屏原因：自定义端点单独一种（自动下单对它恒不生效，SIGLA-1997），预算用完单独一种（停自动写了）；
 * 其余缺项（授权 / 档位 / 未开 / 污染）统一「待你确认」。两者同在时报端点：预算补上了也照样要确认。
 */
export function routineApprovalPushReason(
  reasons: readonly ApprovalReasonCode[],
): RoutineApprovalPushReason {
  if (reasons.includes("custom_endpoint")) return "custom_endpoint";
  return reasons.includes("routine_budget_exhausted") ? "budget_exhausted" : "needs_review";
}
