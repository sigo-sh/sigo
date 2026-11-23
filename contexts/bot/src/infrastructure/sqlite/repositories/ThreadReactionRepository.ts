import { isoTime } from "@sigla/do-sqlite";

import {
  REACTION_KIND_LIMIT,
  type MessageReactionMetadata,
} from "../../../domain/value-objects/threadAnnotations";
import type { RepositoryContext } from "./context";

/** 一次切换的结果：加上了 / 取消了 / 这条消息已有太多表情；加到几种由调用方读回聚合。 */
export type ReactionToggleResult =
  | {
      readonly ok: true;
      readonly active: boolean;
      readonly reactions: readonly MessageReactionMetadata[];
    }
  | { readonly ok: false; readonly error: "reaction_limit" };

type EmojiRow = { emoji: string };

/**
 * `bot_thread_reactions`（SIG-250，schema v2）：所有者对某条消息的表情回应，一人一种一行。单所有者 DO 里聚合就是
 * `{ emoji, count: 1, mine: true }`；加 / 取消同款 = 同一行插入 / 删除。
 */
export class ThreadReactionRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 加 / 取消一个表情；每种一行，超过 {@link REACTION_KIND_LIMIT} 种 → `reaction_limit`。返回切换后的聚合。 */
  toggle(botId: string, messageId: string, emoji: string): ReactionToggleResult {
    return this.ctx.storage.transactionSync((): ReactionToggleResult => {
      const existing = this.emojisOf(botId, messageId);
      if (existing.includes(emoji)) {
        this.ctx.storage.sql.exec(
          "DELETE FROM bot_thread_reactions WHERE bot_id = ? AND message_id = ? AND emoji = ?",
          botId,
          messageId,
          emoji,
        );
        return {
          ok: true,
          active: false,
          reactions: aggregate(existing.filter((e) => e !== emoji)),
        };
      }
      if (existing.length >= REACTION_KIND_LIMIT) return { ok: false, error: "reaction_limit" };
      this.ctx.storage.sql.exec(
        `INSERT INTO bot_thread_reactions (bot_id, message_id, emoji, created_at)
         VALUES (?, ?, ?, ?)`,
        botId,
        messageId,
        emoji,
        isoTime(this.ctx.now()),
      );
      return { ok: true, active: true, reactions: aggregate([...existing, emoji]) };
    });
  }

  /** 这些消息上的表情（每种一行，按首次加上去的先后）；id 列表经 `json_each` 一个绑定参数传入。 */
  of(botId: string, messageIds: readonly string[]): ReadonlyMap<string, readonly string[]> {
    if (messageIds.length === 0) return new Map();
    const rows = this.ctx.storage.sql
      .exec<{ message_id: string; emoji: string }>(
        `SELECT message_id, emoji FROM bot_thread_reactions
         WHERE bot_id = ? AND message_id IN (SELECT value FROM json_each(?))
         ORDER BY created_at, emoji`,
        botId,
        JSON.stringify(messageIds),
      )
      .toArray();
    const byMessage = new Map<string, string[]>();
    for (const row of rows)
      byMessage.set(row.message_id, [...(byMessage.get(row.message_id) ?? []), row.emoji]);
    return byMessage;
  }

  private emojisOf(botId: string, messageId: string): string[] {
    return this.ctx.storage.sql
      .exec<EmojiRow>(
        "SELECT emoji FROM bot_thread_reactions WHERE bot_id = ? AND message_id = ? ORDER BY created_at, emoji",
        botId,
        messageId,
      )
      .toArray()
      .map((row) => row.emoji);
  }
}

function aggregate(emojis: readonly string[]): readonly MessageReactionMetadata[] {
  return emojis.map((emoji) => ({ emoji, count: 1, mine: true }));
}
