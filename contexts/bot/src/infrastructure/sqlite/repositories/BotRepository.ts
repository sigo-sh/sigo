import { fromFlag, isoTime, toFlag } from "@sigla/do-sqlite";

import type { Bot } from "../../../domain/entities/bot";
import type {
  BotAvatar,
  BotAvatarColor,
  BotAvatarShape,
} from "../../../domain/value-objects/botAvatar";
import type { TemplateKey } from "../../../domain/value-objects/enums";
import type { RepositoryContext } from "./context";

type BotRow = {
  bot_id: string;
  name: string;
  instructions: string;
  avatar_shape: BotAvatarShape;
  avatar_color: BotAvatarColor;
  template_key: TemplateKey | null;
  template_version: number | null;
  session_name: string;
  notifications_muted: number;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_assistant_message_at: string | null;
  last_read_at: string | null;
  created_at: string;
  updated_at: string;
};

const BOT_COLUMNS =
  "bot_id, name, instructions, avatar_shape, avatar_color, template_key, template_version, session_name, notifications_muted, last_message_at, last_message_preview, last_assistant_message_at, last_read_at, created_at, updated_at";

export interface CreateBotInput {
  readonly name: string;
  readonly instructions: string;
  readonly avatar: BotAvatar;
  readonly templateKey: TemplateKey | null;
  readonly templateVersion: number | null;
}

/** `bots`（SIGLA-1648 §1.4）。名字 / 职能说明长度由 DDL CHECK 兜底。 */
export class BotRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  list(): Bot[] {
    return this.ctx.storage.sql
      .exec<BotRow>(`SELECT ${BOT_COLUMNS} FROM bot_bots ORDER BY bot_id`)
      .toArray()
      .map(toBot);
  }

  get(botId: string): Bot | null {
    const [row] = this.ctx.storage.sql
      .exec<BotRow>(`SELECT ${BOT_COLUMNS} FROM bot_bots WHERE bot_id = ?`, botId)
      .toArray();
    return row ? toBot(row) : null;
  }

  /** 这些 bot id 是否都还在（能力 context 的可见范围只能指向本所有者的 bot）。 */
  allExist(botIds: readonly string[]): boolean {
    const [row] = this.ctx.storage.sql
      .exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM bot_bots WHERE bot_id IN (SELECT value FROM json_each(?))`,
        JSON.stringify(botIds),
      )
      .toArray();
    return (row?.n ?? 0) === botIds.length;
  }

  /** 该 bot 还在、且 `threadId` 是它现在的线程（null = 只按 bot 在不在判）。 */
  conversationAlive(botId: string, threadId: string | null): boolean {
    const [row] = this.ctx.storage.sql
      .exec<{ alive: number }>(
        `SELECT EXISTS (SELECT 1 FROM bot_bots b WHERE b.bot_id = ?1 AND (?2 IS NULL OR b.session_name = ?2)) AS alive`,
        botId,
        threadId,
      )
      .toArray();
    return (row?.alive ?? 0) === 1;
  }

  /** 由 Think session 名反查 bot（harness hook 只给 session）。 */
  getBySession(sessionName: string): Bot | null {
    const [row] = this.ctx.storage.sql
      .exec<BotRow>(`SELECT ${BOT_COLUMNS} FROM bot_bots WHERE session_name = ?`, sessionName)
      .toArray();
    return row ? toBot(row) : null;
  }

  create(input: CreateBotInput): Bot {
    const at = isoTime(this.ctx.now());
    const botId = this.ctx.newId();
    const bot: Bot = {
      botId,
      name: input.name,
      instructions: input.instructions,
      avatar: input.avatar,
      templateKey: input.templateKey,
      templateVersion: input.templateVersion,
      // 一 bot 恒一条线程 = 一个 Think session，名字由 bot_id 确定性派生。
      sessionName: `bot-${botId}`,
      notificationsMuted: false,
      lastMessageAt: null,
      lastMessagePreview: null,
      lastAssistantMessageAt: null,
      lastReadAt: null,
      createdAt: at,
      updatedAt: at,
    };
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_bots (${BOT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bot.botId,
      bot.name,
      bot.instructions,
      bot.avatar.shape,
      bot.avatar.color,
      bot.templateKey,
      bot.templateVersion,
      bot.sessionName,
      toFlag(bot.notificationsMuted),
      bot.lastMessageAt,
      bot.lastMessagePreview,
      bot.lastAssistantMessageAt,
      bot.lastReadAt,
      bot.createdAt,
      bot.updatedAt,
    );
    return bot;
  }

  update(
    botId: string,
    patch: {
      readonly name?: string;
      readonly instructions?: string;
      readonly avatar?: BotAvatar;
      readonly notificationsMuted?: boolean;
    },
  ): void {
    this.ctx.storage.sql.exec(
      `UPDATE bot_bots SET name = COALESCE(?, name), instructions = COALESCE(?, instructions),
         avatar_shape = COALESCE(?, avatar_shape), avatar_color = COALESCE(?, avatar_color),
         notifications_muted = COALESCE(?, notifications_muted), updated_at = ?
       WHERE bot_id = ?`,
      patch.name ?? null,
      patch.instructions ?? null,
      patch.avatar?.shape ?? null,
      patch.avatar?.color ?? null,
      patch.notificationsMuted === undefined ? null : toFlag(patch.notificationsMuted),
      isoTime(this.ctx.now()),
      botId,
    );
  }

  /**
   * 一条消息落进线程（SIGLA-1674）：刷新最后消息时间；`preview` 为 null（没有文字）时保留上一条的预览。assistant 消息另记
   * 时间判未读；`seen` = 落库时有客户端正看着这条线程，已读游标同步推到这一刻。不动 `updated_at`（那是 bot 配置的变更时间）。
   */
  recordMessage(
    botId: string,
    message: {
      readonly role: "user" | "assistant";
      readonly preview: string | null;
      readonly seen: boolean;
    },
  ): void {
    const at = isoTime(this.ctx.now());
    const assistant = message.role === "assistant";
    this.ctx.storage.sql.exec(
      `UPDATE bot_bots SET last_message_at = ?, last_message_preview = COALESCE(?, last_message_preview),
         last_assistant_message_at = COALESCE(?, last_assistant_message_at),
         last_read_at = COALESCE(?, last_read_at)
       WHERE bot_id = ?`,
      at,
      message.preview,
      assistant ? at : null,
      assistant && message.seen ? at : null,
      botId,
    );
  }

  /**
   * 读位置前移到 `at`（只进不退）：外部 Channel 发起的那一轮回复送达该 Channel 即算已读（ADR-0306 §5，SIGLA-2472）。`at` 取送达前那一刻的
   * `last_assistant_message_at`，送达期间新落的产出照样算未读。
   */
  markReadThrough(botId: string, at: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_bots SET last_read_at = ? WHERE bot_id = ? AND (last_read_at IS NULL OR last_read_at < ?)",
      at,
      botId,
      at,
    );
  }

  /** 打开线程 = 已读（账户级，多设备一致）。 */
  markRead(botId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_bots SET last_read_at = ? WHERE bot_id = ?",
      isoTime(this.ctx.now()),
      botId,
    );
  }

  /**
   * 硬删 bot：routines / condition_states / runs / run_tool_calls 经外键级联；画像条目保留、只断开
   * 来源 bot（连同来源 Run 与原话消息：线程随 bot 一起没了，跳不回去）。Think session（线程本体）不在本表，由调用方经 SDK API 删除。
   */
  delete(botId: string): void {
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `UPDATE bot_profile_entries SET source_bot_id = NULL, source_run_id = NULL, source_message_id = NULL
         WHERE source_bot_id = ?`,
        botId,
      );
      this.ctx.storage.sql.exec("DELETE FROM bot_bots WHERE bot_id = ?", botId);
    });
  }
}

function toBot(row: BotRow): Bot {
  return {
    botId: row.bot_id,
    name: row.name,
    instructions: row.instructions,
    avatar: { shape: row.avatar_shape, color: row.avatar_color },
    templateKey: row.template_key,
    templateVersion: row.template_version,
    sessionName: row.session_name,
    notificationsMuted: fromFlag(row.notifications_muted),
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    lastAssistantMessageAt: row.last_assistant_message_at,
    lastReadAt: row.last_read_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
