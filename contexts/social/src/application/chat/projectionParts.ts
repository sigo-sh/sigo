// 私信 / 群频道投影共用的归一（ADR-0365 §2）：表情、引用、附件、审核态、待发送状态只写一遍。
// 两边只在「这个字段从哪来」上不同，投影出来的 `ChatMessageView` 形状一致。
import type { ChatAttachment, ChatMessageStatus, ChatMessageView } from "@sigla/chat-kernel";

import { DM_IMAGE_MIME_TYPES, type DmImageMime } from "../../domain/dm/dmMedia";

export function isDmImageMime(mime: string): mime is DmImageMime {
  return (DM_IMAGE_MIME_TYPES as readonly string[]).includes(mime);
}

/** 服务端 / 待发送的附件 → kernel 附件块（两边字段同形，`localUri` 缺省 null）。 */
export function chatAttachmentOf(attachment: {
  readonly position: number;
  readonly mime: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly localUri?: string | null;
}): ChatAttachment {
  return {
    position: attachment.position,
    mime: attachment.mime,
    width: attachment.width,
    height: attachment.height,
    localUri: attachment.localUri ?? null,
  };
}

const OUTBOX_STATUS: Record<string, ChatMessageStatus> = {
  pending: "sending",
  confirmed: "sent",
  failed: "failed",
  rejected: "rejected",
};

/** 待发送队列的条目状态 → 统一视图状态（认不出的按已送达，与旧实现同）。 */
export function outboxStatusOf(status: string): ChatMessageStatus {
  return OUTBOX_STATUS[status] ?? "sent";
}

/**
 * 审核 / 软删 → 墓碑：运营删除按 moderator，作者删除按 author。
 * 入参只取两边的公共字段，私信与群的 moderation 值域不同（群多一个 `visible`）。
 */
export function removedOf(message: {
  readonly deletedAt: string | null;
  readonly moderation?: "visible" | "held" | "removed";
}): ChatMessageView["removed"] {
  if (message.deletedAt === null && message.moderation !== "removed") return null;
  return message.moderation === "removed" ? "moderator" : "author";
}

/** 待审消息：作者看 `own`，别人看 `hidden`；已删除不标。 */
export function underReviewOf(
  message: { readonly senderId: string; readonly moderation?: "visible" | "held" | "removed" },
  selfId: string,
  removed: ChatMessageView["removed"],
): ChatMessageView["underReview"] {
  if (removed !== null || message.moderation !== "held") return null;
  return message.senderId === selfId ? "own" : "hidden";
}

/** 表情归一：人数 + 本人是否加过。 */
export function reactionsOf(
  reactions: readonly { readonly emoji: string; readonly userIds: readonly string[] }[],
  selfId: string,
): ChatMessageView["reactions"] {
  return reactions.map((reaction) => ({
    emoji: reaction.emoji,
    count: reaction.userIds.length,
    mine: reaction.userIds.includes(selfId),
  }));
}

/** 引用目标（快照）→ kernel 的回复引用；`undefined` = 原消息已不在本地，按「已删除」画。 */
export function chatReplyRefOf(
  target:
    | {
        readonly id: string | null;
        readonly senderId: string;
        readonly body: string | null;
        readonly deleted: boolean;
      }
    | undefined,
): ChatMessageView["replyTo"] {
  if (target === undefined) return { id: null, authorId: "", excerpt: null, removed: true };
  return {
    id: target.id,
    authorId: target.senderId,
    excerpt: target.deleted ? null : target.body,
    removed: target.deleted,
  };
}
