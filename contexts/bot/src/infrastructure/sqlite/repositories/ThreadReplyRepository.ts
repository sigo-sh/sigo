import { isoTime } from "@sigla/do-sqlite";

import type { ThreadReplyRecord } from "../../../domain/entities/threadReply";
import type { ReplyAuthorKind } from "../../../domain/value-objects/threadAnnotations";
import type { RepositoryContext } from "./context";

type ReplyRow = {
  message_id: string;
  reply_to_message_id: string;
  author: string;
  excerpt: string;
  nonce: string;
  created_at: string;
};

const toRecord = (row: ReplyRow): ThreadReplyRecord => ({
  messageId: row.message_id,
  replyToMessageId: row.reply_to_message_id,
  author: row.author === "bot" ? "bot" : "human",
  excerpt: row.excerpt,
  nonce: row.nonce,
  createdAt: row.created_at,
});

/**
 * `bot_thread_replies`（SIG-250，schema v2）：用户消息 → 被引用消息的快照。发送时写一次（同一条消息 id 重复发送按
 * 首次写入，客户端重发同一个 id 幂等）；回放 / 模型上下文都读出这一份。
 */
export class ThreadReplyRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 记下一条回复引用；同一条消息已有记录 → 保留首次那份（重发同一个 id 不换快照）。 */
  save(
    botId: string,
    input: {
      readonly messageId: string;
      readonly replyToMessageId: string;
      readonly author: ReplyAuthorKind;
      readonly excerpt: string;
    },
  ): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_thread_replies
         (bot_id, message_id, reply_to_message_id, author, excerpt, nonce, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (bot_id, message_id) DO NOTHING`,
      botId,
      input.messageId,
      input.replyToMessageId,
      input.author,
      input.excerpt,
      this.ctx.newId(),
      isoTime(this.ctx.now()),
    );
  }

  /** 这些消息的回复引用（id 列表经 `json_each` 一个绑定参数传入，DO SQLite 绑定参数上限 100）。 */
  of(botId: string, messageIds: readonly string[]): ReadonlyMap<string, ThreadReplyRecord> {
    if (messageIds.length === 0) return new Map();
    const rows = this.ctx.storage.sql
      .exec<ReplyRow>(
        `SELECT message_id, reply_to_message_id, author, excerpt, nonce, created_at
         FROM bot_thread_replies
         WHERE bot_id = ? AND message_id IN (SELECT value FROM json_each(?))`,
        botId,
        JSON.stringify(messageIds),
      )
      .toArray();
    return new Map(rows.map((row) => [row.message_id, toRecord(row)]));
  }
}
