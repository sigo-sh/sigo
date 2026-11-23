import { isoTime } from "@sigla/do-sqlite";

import type {
  ChannelMessageEntry,
  MessageEntry,
  MessageInput,
} from "../../../../domain/value-objects/threadSyncProtocol";
import type { RepositoryContext } from "../context";

/** 外部 Channel（v1 只有 Telegram，ADR-0306 §2）。 */
export type ExternalChannel = Exclude<MessageEntry, "app">;

/** 从 Channel 发起的那一轮（SIGLA-2467）：收尾把 bot 回复发回哪个 topic。 */
export interface ChannelTurn {
  readonly runId: string;
  readonly botId: string;
  readonly messageId: string;
  readonly channel: ExternalChannel;
  readonly messageThreadId: number;
  /** 用户消息怎么输入的（SIGLA-2474）：打字 / 语音转写。 */
  readonly input: MessageInput;
}

/** 发到 Telegram 的一张审批卡（SIGLA-2471）：结算后据此编辑那条消息。 */
export interface TelegramApprovalCardRecord {
  readonly approvalId: string;
  readonly botId: string;
  readonly messageId: number;
  readonly messageThreadId: number | null;
  readonly tier: "inline" | "back_to_app" | "to_phone";
  /** 卡发到 Telegram 的时刻（ISO）：按钮 5 分钟窗口的起点（review S2）。 */
  readonly sentAt: string;
}

/** 入站 update 去重的保留时长（ADR-0306 §8）：Telegram 没送达的 update 最多存 24 h，过了不会再重投。 */
export const CHANNEL_UPDATE_DEDUP_MS = 24 * 60 * 60 * 1000;

/**
 * Channel 的所有者侧记录（schema v74–v78，SIGLA-2467 / SIGLA-2473 / SIGLA-2472 / SIGLA-2474 / SIGLA-2471，ADR-0306 §3 / §4 / §7 / §8 / §12）：
 * Channel 身份（所有者 DO 是权威，可停用）、bot ↔ topic 映射、从 Channel 发起的轮次、入站 update 去重、发到 Telegram 的审批卡。
 */
export class ChannelRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 本所有者在该 Channel 的身份（Telegram = 数字 user id 十进制串）；没绑 → null。 */
  identity(channel: ExternalChannel): string | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        external_id: string;
      }>("SELECT external_id FROM bot_channel_identities WHERE channel = ?", channel)
      .toArray();
    return row?.external_id ?? null;
  }

  /** 身份已停用（所有者拉黑了平台 bot，SIGLA-2473）；没绑也算 false。 */
  suspended(channel: ExternalChannel): boolean {
    const [row] = this.ctx.storage.sql
      .exec<{
        suspended_at: string | null;
      }>("SELECT suspended_at FROM bot_channel_identities WHERE channel = ?", channel)
      .toArray();
    return row !== undefined && row.suspended_at !== null;
  }

  /**
   * 写入 / 换绑身份（每种 Channel 至多一个）；同一账号重新绑定即恢复在用（停用清掉，topic 映射不动，首条消息通知不再发）；换到另一个账号
   * 算新的一次绑定，首条消息通知重置（SIGLA-2472）。
   */
  setIdentity(channel: ExternalChannel, externalId: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_channel_identities (channel, external_id, created_at, suspended_at) VALUES (?, ?, ?, NULL)
       ON CONFLICT (channel) DO UPDATE SET
         first_message_noticed_at = CASE WHEN bot_channel_identities.external_id = excluded.external_id
           THEN bot_channel_identities.first_message_noticed_at ELSE NULL END,
         external_id = excluded.external_id, created_at = excluded.created_at, suspended_at = NULL`,
      channel,
      externalId,
      isoTime(this.ctx.now()),
    );
  }

  /**
   * 绑定后的第一条入站消息（ADR-0306 §12，SIGLA-2472）：这次绑定还没通知过 → 记下时刻并回 true（调用方发所有者级通知）；通知过 / 没绑 →
   * false。单条条件 UPDATE，并发入站也只有一条拿到。
   */
  claimFirstMessageNotice(channel: ExternalChannel): boolean {
    const claimed = this.ctx.storage.sql
      .exec(
        `UPDATE bot_channel_identities SET first_message_noticed_at = ?
         WHERE channel = ? AND first_message_noticed_at IS NULL RETURNING channel`,
        isoTime(this.ctx.now()),
        channel,
      )
      .toArray();
    return claimed.length > 0;
  }

  /** 停用身份（拉黑）：入站一律拒、出站不再发；行与 topic 映射都留着，等同一账号重新绑定。 */
  suspendIdentity(channel: ExternalChannel): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_channel_identities SET suspended_at = ? WHERE channel = ? AND suspended_at IS NULL",
      isoTime(this.ctx.now()),
      channel,
    );
  }

  /**
   * 解绑（ADR-0306 §12）：删身份、topic 映射与去重记录（一个事务）。`channel_turns` 随线程留存，不动。v1 只有 Telegram，topic 表即
   * Telegram 的。
   */
  clearIdentity(channel: ExternalChannel): void {
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec("DELETE FROM bot_channel_identities WHERE channel = ?", channel);
      this.ctx.storage.sql.exec("DELETE FROM bot_telegram_topics");
      this.ctx.storage.sql.exec("DELETE FROM bot_channel_updates WHERE channel = ?", channel);
      // 审批卡在旧私聊里：解绑后不再编辑它们（SIGLA-2471）
      this.ctx.storage.sql.exec("DELETE FROM bot_telegram_approval_cards");
    });
  }

  /**
   * 入站 update 第一次见（ADR-0306 §8）：记下并回 true；24 h 内见过 → false（重投，丢弃）。顺手清掉过了保留期的记录。
   */
  firstSeenUpdate(channel: ExternalChannel, updateId: number): boolean {
    const now = this.ctx.now();
    this.ctx.storage.sql.exec(
      "DELETE FROM bot_channel_updates WHERE received_at < ?",
      isoTime(new Date(now.getTime() - CHANNEL_UPDATE_DEDUP_MS)),
    );
    const inserted = this.ctx.storage.sql
      .exec(
        `INSERT INTO bot_channel_updates (channel, update_id, received_at) VALUES (?, ?, ?)
         ON CONFLICT (channel, update_id) DO NOTHING RETURNING update_id`,
        channel,
        updateId,
        isoTime(now),
      )
      .toArray();
    return inserted.length > 0;
  }

  /** 记下发到 Telegram 的审批卡（schema v78，SIGLA-2471）；同一张审批只记第一次。 */
  recordApprovalCard(card: Omit<TelegramApprovalCardRecord, "sentAt">): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_telegram_approval_cards (approval_id, bot_id, message_id, message_thread_id, tier, created_at)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (approval_id) DO NOTHING`,
      card.approvalId,
      card.botId,
      card.messageId,
      card.messageThreadId,
      card.tier,
      isoTime(this.ctx.now()),
    );
  }

  /** 这张审批发到 Telegram 的卡；没发过（不是 Telegram 发起的那一轮）→ null。 */
  approvalCardOf(approvalId: string): TelegramApprovalCardRecord | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        approval_id: string;
        bot_id: string;
        message_id: number;
        message_thread_id: number | null;
        tier: TelegramApprovalCardRecord["tier"];
        created_at: string;
      }>(
        `SELECT approval_id, bot_id, message_id, message_thread_id, tier, created_at FROM bot_telegram_approval_cards
         WHERE approval_id = ?`,
        approvalId,
      )
      .toArray();
    return row === undefined
      ? null
      : {
          approvalId: row.approval_id,
          botId: row.bot_id,
          messageId: row.message_id,
          messageThreadId: row.message_thread_id,
          tier: row.tier,
          sentAt: row.created_at,
        };
  }

  /** bot 在私聊里的 topic；没建过 → null。 */
  topicOf(botId: string): number | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        message_thread_id: number;
      }>("SELECT message_thread_id FROM bot_telegram_topics WHERE bot_id = ?", botId)
      .toArray();
    return row?.message_thread_id ?? null;
  }

  /** topic 对应的 bot；不认识 → null。 */
  botOfTopic(messageThreadId: number): string | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        bot_id: string;
      }>("SELECT bot_id FROM bot_telegram_topics WHERE message_thread_id = ?", messageThreadId)
      .toArray();
    return row?.bot_id ?? null;
  }

  setTopic(botId: string, messageThreadId: number): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_telegram_topics (bot_id, message_thread_id, created_at) VALUES (?, ?, ?)
       ON CONFLICT (bot_id) DO UPDATE SET message_thread_id = excluded.message_thread_id, created_at = excluded.created_at`,
      botId,
      messageThreadId,
      isoTime(this.ctx.now()),
    );
  }

  recordTurn(turn: ChannelTurn): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_channel_turns (run_id, bot_id, message_id, channel, message_thread_id, input, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (run_id) DO NOTHING`,
      turn.runId,
      turn.botId,
      turn.messageId,
      turn.channel,
      turn.messageThreadId,
      turn.input,
      isoTime(this.ctx.now()),
    );
  }

  turnOf(runId: string): ChannelTurn | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        run_id: string;
        bot_id: string;
        message_id: string;
        channel: ExternalChannel;
        message_thread_id: number;
        input: MessageInput;
      }>(
        "SELECT run_id, bot_id, message_id, channel, message_thread_id, input FROM bot_channel_turns WHERE run_id = ?",
        runId,
      )
      .toArray();
    return row === undefined
      ? null
      : {
          runId: row.run_id,
          botId: row.bot_id,
          messageId: row.message_id,
          channel: row.channel,
          messageThreadId: row.message_thread_id,
          input: row.input,
        };
  }

  /** 该 bot 还在跑的 Channel 轮次（Run id，SIGLA-2469 停止用：DO 被驱逐过、内存里没有草稿时按它找）。 */
  runningTurnsOf(botId: string): string[] {
    return this.ctx.storage.sql
      .exec<{ run_id: string }>(
        `SELECT bot_channel_turns.run_id AS run_id FROM bot_channel_turns
         JOIN bot_runs ON bot_runs.run_id = bot_channel_turns.run_id
         WHERE bot_channel_turns.bot_id = ? AND bot_runs.status = 'running'`,
        botId,
      )
      .toArray()
      .map((row) => row.run_id);
  }

  /** 线程投影：这几条消息里哪些是从外部 Channel 进来的（消息 id → 入口与输入方式）。 */
  entriesOf(botId: string, messageIds: readonly string[]): Map<string, ChannelMessageEntry> {
    if (messageIds.length === 0) return new Map();
    const rows = this.ctx.storage.sql
      .exec<{ message_id: string; channel: ExternalChannel; input: MessageInput }>(
        `SELECT message_id, channel, input FROM bot_channel_turns
         WHERE bot_id = ? AND message_id IN (SELECT value FROM json_each(?))`,
        botId,
        JSON.stringify(messageIds),
      )
      .toArray();
    return new Map(rows.map((row) => [row.message_id, { entry: row.channel, input: row.input }]));
  }
}
