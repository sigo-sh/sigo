import type {
  DmPushIntent,
  DmReadSyncMessage,
  GroupDigestPushIntent,
  GroupPushIntent,
} from "@sigla/notifications/contract";
import type { DmPushKind, GroupDigestDelivery, GroupMentionDelivery } from "@sigla/social/server";

// SocialInbox 入 outbox 的推送意图形状（`@sigla/notifications/contract` 的私信 / 群意图）：只带不透明 ID 与 seq，
// 名字与预览在投递那一刻回查收件箱现取（正文不进 Queue、不落库）。

/** 推送意图的有效期：延迟 10 秒 + 投递重试余量；过期即丢（旧消息不再上锁屏）。 */
const DM_PUSH_TTL_MS = 5 * 60_000;

/** 收件箱 outbox `social_push` topic 的载荷。 */
export type InboxPushPayload =
  DmPushIntent | GroupPushIntent | GroupDigestPushIntent | DmReadSyncMessage;

function expiresAt(nowMs: number): string {
  return new Date(nowMs + DM_PUSH_TTL_MS).toISOString();
}

export function dmPushIntent(
  userId: string,
  conversationId: string,
  push: { readonly kind: DmPushKind; readonly seq: number },
  nowMs: number,
): DmPushIntent {
  return {
    v: 1,
    kind: push.kind,
    intentId: `${push.kind}:${conversationId}:${push.seq}`,
    userId,
    conversationId,
    seq: push.seq,
    expiresAt: expiresAt(nowMs),
  };
}

export function groupMentionPushIntent(
  userId: string,
  delivery: GroupMentionDelivery,
  nowMs: number,
): GroupPushIntent {
  const kind = delivery.kind === "reply" ? "group_reply" : "group_mention";
  return {
    v: 1,
    kind,
    intentId: `${kind}:${delivery.groupId}:${delivery.messageId}`,
    userId,
    groupId: delivery.groupId,
    messageId: delivery.messageId,
    expiresAt: expiresAt(nowMs),
  };
}

export function groupDigestPushIntent(
  userId: string,
  delivery: GroupDigestDelivery,
  nowMs: number,
): GroupDigestPushIntent {
  return {
    v: 1,
    kind: "group_digest",
    intentId: `group_digest:${delivery.groupId}:${delivery.messageId}`,
    userId,
    groupId: delivery.groupId,
    messageId: delivery.messageId,
    expiresAt: expiresAt(nowMs),
  };
}
