import type { OwnerNoticeKey, OwnerNoticeOutcome, RoutinePushOutcome } from "@sigla/bot/server";
import {
  providerDisplayName,
  slotsUsing,
  type ModelCredential,
  type ModelSlots,
} from "@sigla/model-access/server";
import type { CredentialNoticeTemplate } from "@sigla/notifications/contract";

import type { BotMetrics } from "../platform/metrics";

/**
 * 失效类凭证状态 → 所有者级系统通知，点名服务商和范围（ADR-0241 §2）；恢复 `ok` 不投（SIGLA-1663），没被模型槽引用的 key 失效
 * 不影响任何东西，也不投。
 */
export function credentialNoticeOf(
  credential: Pick<ModelCredential, "id" | "provider" | "status" | "endpoint">,
  slots: ModelSlots | null,
): CredentialNoticeTemplate | null {
  if (credential.status === "ok") return null;
  const using = slotsUsing(credential.id, slots);
  if (using === null) return null;
  const { chat, check } = using;
  return {
    key: credential.status === "invalid_key" ? "credential_invalid" : "credential_out_of_credit",
    provider: providerDisplayName(credential.provider, credential.endpoint?.name ?? null),
    scope: chat && check ? "both" : chat ? "chat" : "check",
  };
}

/**
 * 推送判定的结局：每次都记一条 `push_intent` 指标（kind + 结局，含是否被冷却 / 配额拦）；运营日志只记没投的（冷却 / 配额 /
 * 失败）——投出去的在 server 的 `push_deliveries` 里有据可查，bot 静音是用户本意、不记。不含 bot 名 / 币种 / 条件内容（SIGLA-1646）。
 */
export function recordPushOutcome(
  metrics: BotMetrics,
  outcome: RoutinePushOutcome | OwnerNoticeOutcome | "failed",
  source:
    | "routine_hit"
    | "routine_approval"
    | "desktop_confirmation"
    | "desktop_command_finished"
    | "connection_needs_reauth"
    | "mcp_server_changed"
    | "skill_auto_disabled"
    | "routine_skill_unavailable"
    | "routine_webhook"
    | "webhook_daily_limit"
    | "channel_reply_undelivered"
    | "channel_approval"
    | OwnerNoticeKey,
  userId: string,
): void {
  metrics.pushIntent({ kind: source, outcome });
  // 转了审批的 webhook Run 不推结局是本意（审批推送已叫过人），同静音不记
  if (outcome === "pushed" || outcome === "muted" || outcome === "approval_pushed") return;
  console.warn(JSON.stringify({ event: "push_intent_not_sent", outcome, source, user_id: userId }));
}
