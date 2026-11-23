/**
 * Channel 的出站（ADR-0306 §4 / §8，从 `ownerChannel.ts` 拆出，SIGLA-2466 review T4）：所有者 DO 里一切发往 Telegram 的调用都经这里——
 * - 同一个 Bot API 实例：429 按 `retry_after` 退避重发（`CHANNEL_RATE_LIMIT_RETRY`，发消息 / 出卡 / 改卡 / topic 建改删 / 目录同一条，review S1）；
 * - 发往 topic 发现它已不在（所有者删了）→ 重建、更新映射、再发一次；
 * - 403（拉黑，草稿或落定都算）→ 交给绑定生命周期停用身份（`onBlocked`）；其余失败只留痕；
 * - topic 生命周期（SIGLA-2468）：App 新建 / 改名 / 删 bot → `createForumTopic` / `editForumTopic` / `deleteForumTopic`，全部串成一条队列；
 * - 主聊天 bot 目录（每项是 topic 链接）。
 */
import { telegramBotDirectory, type TelegramText } from "@sigla/bot/server";
import {
  CHANNEL_RATE_LIMIT_RETRY,
  TelegramBotApi,
  type TelegramBotConfig,
} from "@sigla/connectors/server";

import type { OwnerStores } from "./ownerStores";

export interface ChannelOutboxDeps {
  readonly db: () => OwnerStores;
  readonly ownerId: () => string;
  /** 本环境的 Telegram 平台 bot；没配 → null。 */
  readonly telegram: () => TelegramBotConfig | null;
  /** 这个 chat 上有没有活着的 `telegram` 连接。 */
  readonly linkedChat: (chatId: string) => boolean;
  /** 发送撞上 403：所有者拉黑了平台 bot（ADR-0306 §8）。 */
  readonly onBlocked: (chatId: string) => void;
}

type SendKind = Awaited<ReturnType<TelegramBotApi["sendMessage"]>>["kind"];

/** 一次发送的结局：`outcome` = null 即本环境没配平台 bot；`thread` 是实际用的 topic（重建过就是新的）。 */
export interface ChannelSendResult {
  readonly outcome: SendKind | null;
  readonly thread: number | null;
  /** 发出去的那条消息（`sent` 才有）。 */
  readonly messageId: number | null;
}

/** 本所有者绑着的私聊。 */
export interface LinkedTelegram {
  readonly api: TelegramBotApi;
  readonly chatId: string;
}

export class ChannelOutbox {
  private readonly deps: ChannelOutboxDeps;
  /** topic 的建 / 改 / 删 / 重建串成一条队列：两次建 bot 紧挨着也不会给同一个 bot 建两个 topic。 */
  private topicQueue: Promise<unknown> = Promise.resolve();

  constructor(deps: ChannelOutboxDeps) {
    this.deps = deps;
  }

  api(): TelegramBotApi | null {
    const config = this.deps.telegram();
    return config === null
      ? null
      : new TelegramBotApi(config, (input, init) => fetch(input, init), {
          rateLimitRetry: CHANNEL_RATE_LIMIT_RETRY,
        });
  }

  /**
   * 本所有者绑着的私聊（身份在且未停用、连接活着、平台 bot 配了）；否则 null——未绑定 / 拉黑停用的所有者不触发任何 Telegram 调用。
   */
  linked(): LinkedTelegram | null {
    const db = this.deps.db();
    const chatId = db.channels.identity("telegram");
    if (chatId === null || db.channels.suspended("telegram") || !this.deps.linkedChat(chatId)) {
      return null;
    }
    const api = this.api();
    return api === null ? null : { api, chatId };
  }

  /**
   * 发一条（可带一排回调按钮）；topic 已不在 → 重建并改发进新 topic（一次）；403 → 拉黑处理（topic 不在是 400，不算拉黑）；其余失败只留痕。
   */
  async send(
    chatId: string,
    messageThreadId: number | null,
    content: string | TelegramText,
    options: {
      /** 这个 topic 属于哪个 bot（重建用）；缺省按 thread 反查。 */
      readonly botId?: string | null;
      readonly buttons?: readonly { readonly text: string; readonly callbackData: string }[];
      /** 失败日志的事件名。 */
      readonly failureEvent?: string;
    } = {},
    rebuilt = false,
  ): Promise<ChannelSendResult> {
    const api = this.api();
    if (api === null) return { outcome: null, thread: messageThreadId, messageId: null };
    const message = typeof content === "string" ? { text: content, entities: [] } : content;
    const outcome = await api
      .sendMessage(chatId, message.text, {
        entities: message.entities,
        ...(options.buttons === undefined || options.buttons.length === 0
          ? {}
          : { buttons: options.buttons }),
        ...(messageThreadId === null ? {} : { messageThreadId }),
      })
      .catch(() => ({ kind: "unresolved" as const }));
    if (outcome.kind === "sent") {
      return { outcome: "sent", thread: messageThreadId, messageId: Number(outcome.messageId) };
    }
    if (outcome.kind === "topic_missing" && messageThreadId !== null && !rebuilt) {
      const fresh = await this.rebuildTopic(chatId, messageThreadId, options.botId ?? null);
      if (fresh !== null) return this.send(chatId, fresh, content, options, true);
    }
    if (outcome.kind === "blocked") this.deps.onBlocked(chatId);
    console.warn(
      JSON.stringify({
        event: options.failureEvent ?? "channel_reply_failed",
        result: outcome.kind,
        user_id: this.deps.ownerId(),
      }),
    );
    return { outcome: outcome.kind, thread: messageThreadId, messageId: null };
  }

  /** 改一条 bot 发过的消息（审批卡结算 / 过期），撤掉按钮；403 → 拉黑处理。 */
  async edit(linked: LinkedTelegram, messageId: number, text: TelegramText): Promise<void> {
    const outcome = await linked.api
      .editMessageText(linked.chatId, messageId, text.text, { entities: text.entities })
      .catch(() => "failed" as const);
    if (outcome === "blocked") this.deps.onBlocked(linked.chatId);
    if (outcome !== "done") {
      console.warn(
        JSON.stringify({
          event: "channel_approval_edit_failed",
          result: outcome,
          user_id: this.deps.ownerId(),
        }),
      );
    }
  }

  /** topic 操作排队执行（前一个失败不影响后一个）。 */
  serialTopics<T>(task: () => Promise<T>): Promise<T> {
    const next = this.topicQueue.then(task, task);
    this.topicQueue = next.catch(() => undefined);
    return next;
  }

  /** 给还没有 topic 的 bot 各建一个（名字 = bot 名）；建不出来的下次需要时再建。须在 {@link serialTopics} 里跑。 */
  async ensureTopics(chatId: string): Promise<void> {
    const db = this.deps.db();
    for (const bot of db.bots.list()) {
      if (db.channels.topicOf(bot.botId) !== null) continue;
      await this.createTopic(chatId, bot.botId);
    }
  }

  /** 为 bot 建（或重建）topic 并写映射；建不出来 → null。须在 {@link serialTopics} 里跑。 */
  private async createTopic(chatId: string, botId: string): Promise<number | null> {
    const api = this.api();
    const bot = this.deps.db().bots.get(botId);
    if (api === null || bot === null) return null;
    const thread = await api.createForumTopic(chatId, bot.name);
    if (thread === null) {
      console.warn(
        JSON.stringify({ event: "telegram_topic_create_failed", user_id: this.deps.ownerId() }),
      );
      return null;
    }
    this.deps.db().channels.setTopic(botId, thread);
    return thread;
  }

  /**
   * 发往 `messageThreadId` 时 topic 已不在：该 topic 的 bot 还在 → 重建、更新映射，回新 thread id（并发的另一轮已重建过就用现成的）；
   * bot 已删 / 建不出来 → null。`botId` 缺省按旧 thread 反查。
   */
  private rebuildTopic(
    chatId: string,
    messageThreadId: number,
    botId: string | null,
  ): Promise<number | null> {
    return this.serialTopics(async () => {
      const db = this.deps.db();
      const owner = botId ?? db.channels.botOfTopic(messageThreadId);
      if (owner === null || db.bots.get(owner) === null) return null;
      const current = db.channels.topicOf(owner);
      if (current !== null && current !== messageThreadId) return current;
      return this.createTopic(chatId, owner);
    });
  }

  /** App 新建了 bot（自建或模板实例化）：给它建 topic。 */
  async botCreated(): Promise<void> {
    const linked = this.linked();
    if (linked === null) return;
    await this.serialTopics(() => this.ensureTopics(linked.chatId));
  }

  /** App 改了 bot 名：topic 跟着改名；topic 已不在 / 从没建成 → 用新名字建。 */
  async botRenamed(botId: string): Promise<void> {
    const linked = this.linked();
    if (linked === null) return;
    await this.serialTopics(async () => {
      const db = this.deps.db();
      const bot = db.bots.get(botId);
      if (bot === null) return;
      const thread = db.channels.topicOf(botId);
      const outcome =
        thread === null
          ? "topic_missing"
          : await linked.api.editForumTopic(linked.chatId, thread, bot.name);
      if (outcome === "topic_missing") await this.createTopic(linked.chatId, botId);
      else if (outcome === "failed") {
        console.warn(
          JSON.stringify({ event: "telegram_topic_edit_failed", user_id: this.deps.ownerId() }),
        );
      }
    });
  }

  /**
   * App 删了 bot：删它的 topic（连同其中的消息）。映射行已随 bots 外键级联删掉，所以 thread id 由调用方在删 bot 之前取好传进来。
   */
  async botDeleted(messageThreadId: number | null): Promise<void> {
    if (messageThreadId === null) return;
    const linked = this.linked();
    if (linked === null) return;
    const outcome = await this.serialTopics(() =>
      linked.api.deleteForumTopic(linked.chatId, messageThreadId),
    );
    if (outcome === "failed") {
      console.warn(
        JSON.stringify({ event: "telegram_topic_delete_failed", user_id: this.deps.ownerId() }),
      );
    }
  }

  /** 主聊天的 bot 目录：先补建缺的 topic，再列出每个 bot 的 topic 链接。 */
  async sendDirectory(chatId: string, messageThreadId: number | null): Promise<void> {
    const config = this.deps.telegram();
    if (config === null) return;
    await this.serialTopics(() => this.ensureTopics(chatId));
    const db = this.deps.db();
    const directory = telegramBotDirectory(
      config.username,
      db.bots.list().map((bot) => ({
        name: bot.name,
        messageThreadId: db.channels.topicOf(bot.botId),
      })),
    );
    await this.send(chatId, messageThreadId, directory);
  }
}
