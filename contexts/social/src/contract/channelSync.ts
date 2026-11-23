import { z } from "zod";

import { ATTACHMENT_KIND_VALUES, CARD_KIND_VALUES, MESSAGE_KIND_VALUES, timeSchema } from "./base";

/**
 * 频道增量同步（ADR-0235 §协议契约，ADR-0237 决策 2）：私信会话 WS 的同步帧与客户端消息读模型。
 * 语义见 domain `channelSyncProtocol`（常量与纯函数留在那里，形状以这里为准）。
 */

export const CHANNEL_SYNC_FRAME = "sigla_channel_sync";
export const CHANNEL_DELTA_FRAME = "sigla_channel_delta";

export const channelReactionViewSchema = z.object({
  emoji: z.string(),
  userIds: z.array(z.string()),
});

/** 一条消息上的附件（不含对象 key：读取走 `GET …/dm/:conversationId/media/:messageId/:position`）。 */
export const channelAttachmentViewSchema = z.object({
  position: z.number().int(),
  kind: z.enum(ATTACHMENT_KIND_VALUES),
  mime: z.string(),
  size: z.number(),
  width: z.number().nullable(),
  height: z.number().nullable(),
});

/** 提及的对象（ADR-0365 §1，SIG-249）：私信里只可能是人；`all` 留着与 kernel 同形。 */
export const channelMentionTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user"), id: z.string() }),
  z.object({ kind: z.literal("all") }),
]);

/**
 * 私信正文里的 entity（ADR-0365 §6，SIG-249）：UTF-16 下标左闭右开，形状与 `@sigla/chat-kernel` 的 `Entity` 一致。
 * 外链由服务端识别后写入；客户端发送时只带 mention / cashtag。
 */
export const channelEntitySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("mention"),
    start: z.number().int(),
    end: z.number().int(),
    target: channelMentionTargetSchema,
  }),
  z.object({
    kind: z.literal("cashtag"),
    start: z.number().int(),
    end: z.number().int(),
    symbol: z.string(),
  }),
  z.object({
    kind: z.literal("link"),
    start: z.number().int(),
    end: z.number().int(),
    href: z.string(),
  }),
]);

/** 客户端发送时允许带上的 entity：外链服务端算，skill 只属于 bot 线程，都不收。 */
export const dmEntityInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("mention"),
    start: z.number().int(),
    end: z.number().int(),
    target: z.strictObject({ kind: z.literal("user"), id: z.string() }),
  }),
  z.strictObject({
    kind: z.literal("cashtag"),
    start: z.number().int(),
    end: z.number().int(),
    symbol: z.string(),
  }),
]);

/** 客户端看到的一条私信消息（会话 DO `messages` 行的投影）。 */
export const channelMessageViewSchema = z.object({
  id: z.string(),
  seq: z.number().int(),
  version: z.number().int(),
  senderId: z.string(),
  kind: z.enum(MESSAGE_KIND_VALUES),
  body: z.string().nullable(),
  cardKind: z.enum(CARD_KIND_VALUES).nullable(),
  cardRef: z.string().nullable(),
  cardPayloadJson: z.string().nullable(),
  replyToSeq: z.number().int().nullable(),
  createdAt: timeSchema,
  editedAt: timeSchema.nullable(),
  deletedAt: timeSchema.nullable(),
  reactions: z.array(channelReactionViewSchema),
  attachments: z.array(channelAttachmentViewSchema),
  /** 正文 entity（SIG-249）：缺省 = 存量消息，投影时按正文现算外链。 */
  entities: z.exactOptional(z.array(channelEntitySchema)),
  /** 运营处置状态（SIGLA-2344）：缺省 = 正常可见。 */
  moderation: z.exactOptional(z.enum(["held", "removed"])),
});

export const channelSyncFrameSchema = z.discriminatedUnion("mode", [
  z.object({
    type: z.literal(CHANNEL_SYNC_FRAME),
    mode: z.literal("delta"),
    messages: z.array(channelMessageViewSchema),
    version: z.number().int(),
    readBoundary: z.number().int(),
  }),
  z.object({
    type: z.literal(CHANNEL_SYNC_FRAME),
    mode: z.literal("reset"),
    messages: z.array(channelMessageViewSchema),
    version: z.number().int(),
    hasOlder: z.boolean(),
    readBoundary: z.number().int(),
  }),
]);

export const channelDeltaFrameSchema = z.object({
  type: z.literal(CHANNEL_DELTA_FRAME),
  messages: z.array(channelMessageViewSchema),
  version: z.number().int(),
});

export const channelLoadOlderResultSchema = z.object({
  messages: z.array(channelMessageViewSchema),
  hasOlder: z.boolean(),
});

export const EXAMPLE_CHANNEL_MESSAGE: z.input<typeof channelMessageViewSchema> = {
  id: "01JD8Z6Q4M2N7P9R3S5T7V9X1Y",
  seq: 12,
  version: 40,
  senderId: "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c",
  kind: "text",
  body: "gm",
  cardKind: null,
  cardRef: null,
  cardPayloadJson: null,
  replyToSeq: null,
  createdAt: "2026-11-20T08:00:00.000Z",
  editedAt: null,
  deletedAt: null,
  reactions: [{ emoji: "🔥", userIds: ["0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b"] }],
  attachments: [],
};
