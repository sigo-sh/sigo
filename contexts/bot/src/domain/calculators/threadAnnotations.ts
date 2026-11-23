// 线程消息上的回复引用与表情回应投影（SIG-250，ADR-0365 §8）：增量帧 / reset / loadOlder 同一条投影路径，
// 读出时从 owner DB 挂进 `metadata`，不写进 Think 行。消息上已有的同名 metadata（客户端写进新消息的）一律先剥掉。
import type { UIMessage } from "ai";

import type { ThreadReplyRecord } from "../entities/threadReply";
import {
  MESSAGE_REACTIONS_METADATA_KEY,
  MESSAGE_REPLY_METADATA_KEY,
  type MessageReactionMetadata,
} from "../value-objects/threadAnnotations";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 回复引用挂 `metadata.replyTo`：`{ id, author, excerpt }`；没有记录且没有伪造键 → 原样。 */
export function attachReplyRefs(
  messages: readonly UIMessage[],
  replies: ReadonlyMap<string, ThreadReplyRecord>,
): UIMessage[] {
  return messages.map((message) => {
    const reply = replies.get(message.id);
    const metadata = isRecord(message.metadata) ? message.metadata : {};
    if (reply === undefined && !(MESSAGE_REPLY_METADATA_KEY in metadata)) return message;
    const { [MESSAGE_REPLY_METADATA_KEY]: _forged, ...rest } = metadata;
    return {
      ...message,
      metadata: {
        ...rest,
        ...(reply === undefined
          ? {}
          : {
              [MESSAGE_REPLY_METADATA_KEY]: {
                id: reply.replyToMessageId,
                author: reply.author,
                excerpt: reply.excerpt,
              },
            }),
      },
    };
  });
}

/** 表情回应挂 `metadata.reactions`（这一版只有所有者能回应：每条 `count` 1、`mine` 真）。 */
export function attachReactions(
  messages: readonly UIMessage[],
  reactions: ReadonlyMap<string, readonly string[]>,
): UIMessage[] {
  return messages.map((message) => {
    const emojis = reactions.get(message.id) ?? [];
    const metadata = isRecord(message.metadata) ? message.metadata : {};
    if (emojis.length === 0 && !(MESSAGE_REACTIONS_METADATA_KEY in metadata)) return message;
    const { [MESSAGE_REACTIONS_METADATA_KEY]: _forged, ...rest } = metadata;
    return {
      ...message,
      metadata: {
        ...rest,
        ...(emojis.length === 0
          ? {}
          : {
              [MESSAGE_REACTIONS_METADATA_KEY]: emojis.map((emoji): MessageReactionMetadata => ({
                emoji,
                count: 1,
                mine: true,
              })),
            }),
      },
    };
  });
}
