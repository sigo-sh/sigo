import { ThinkChat } from "agents/harness/think";
import type { WebSocketHandlers } from "agents/websockets";
import type { UIMessage } from "ai";

import {
  attachApprovalReceipts,
  attachMessageTimes,
  attachReactions,
  attachReplyRefs,
  attachRunSummaries,
  attachThreadOverrides,
  isThreadOwnerMessage,
  messageEditOpen,
  replyAuthorOf,
  replyExcerptOf,
  type Bot,
  type LoadOlderResult,
} from "@sigla/bot/server";
import {
  desktopConfirmationFrameOf,
  type DesktopConfirmationFrame,
} from "@sigla/execution-target/server";

import { readBotAccess } from "../platform/botConfig";
import { botOfConnection } from "./BotRouter";
import { CHAT_MESSAGES, gateChat, threadConnection, type ChatGateDeps } from "./chatGate";
import type { OwnerKernel } from "./kernel/OwnerKernel";
import { recordReadBoundary, threadFrameFor } from "./threadSync";

/**
 * 线程在 DO 里的出口（ADR-0229 / SIGLA-1896）：Think transcript 挂上审批回执、Run 摘要与 Routine 输入的投影，经增量帧推给该 bot 在连、
 * 会话有效的客户端；每个 bot 的 `ThinkChat` 在这里懒挂、外面包会话复验与接入闸。
 */
export class ThreadBroadcast {
  private readonly k: OwnerKernel;

  constructor(k: OwnerKernel) {
    this.k = k;
  }

  /** 该 bot 的 Think transcript（未投影回执）。 */
  transcriptOf(bot: Bot): Promise<UIMessage[]> {
    return this.k.runtime.harness.session(bot.sessionName).messages();
  }

  /** 发一帧给在连、会话有效的连接；给了 `botId` 只发该 bot 的线程连接。 */
  broadcast(frame: string, botId?: string): void {
    const { webSockets, sessionConnections } = this.k;
    for (const connection of webSockets.getConnections()) {
      if (botId !== undefined && botOfConnection(connection) !== botId) continue;
      if (!sessionConnections.active(connection)) continue;
      connection.send(frame);
    }
  }

  /**
   * 线程变了、ThinkChat 自己不会推的两种时机（审批结算、Run 收尾改了 Run 摘要），推给该 bot 在连（会话有效）的客户端。
   * 一律经 `threadConnection` 改写成 `sigla_thread_delta`（FINDINGS Q1：不再直接 `connection.send`）。
   */
  async pushThread(botId: string): Promise<void> {
    const { db, webSockets, sessionConnections } = this.k;
    const bot = db.bots.get(botId);
    if (bot === null) return;
    const frame = JSON.stringify({ type: CHAT_MESSAGES, messages: await this.transcriptOf(bot) });
    for (const connection of webSockets.getConnections()) {
      if (botOfConnection(connection) !== botId || !sessionConnections.active(connection)) {
        continue;
      }
      this.threadConnection(bot, connection).send(frame);
    }
  }

  /**
   * 动作确认状态（SIGLA-2246，规格 §4.3）：节点报 `confirmation_status` → 这里转成展示帧发给该 bot 在连、会话有效的客户端。
   * 只给人看（线程里把确认卡从「等待确认」切到下一态），不进 transcript / 模型上下文；断线重连不回放，最终态从 tool 结果来。
   */
  desktopConfirmation(frame: DesktopConfirmationFrame & { readonly botId: string }): void {
    if (this.k.db.bots.get(frame.botId) === null) return;
    this.broadcast(
      JSON.stringify(
        desktopConfirmationFrameOf({
          toolCallId: frame.toolCallId,
          nodeId: frame.nodeId,
          nodeName: frame.nodeName,
          state: frame.state,
          by: frame.by,
          byName: frame.byName,
        }),
      ),
      frame.botId,
    );
  }

  /**
   * WS 连上 = 客户端带有效会话连上（ticket 由会话换来）：同 `/me`，休眠即唤醒；打开线程 = 该 bot 已读。新协议连接先记下 markRead 之前的
   * `last_read_at`（[[未读分界]]），由 connect 那帧带给客户端。
   */
  connected(botId: string, connection: Parameters<typeof recordReadBoundary>[0]): void {
    const { k } = this;
    if (k.purger.purged) return;
    recordReadBoundary(connection, k.db.bots.get(botId)?.lastReadAt ?? null);
    k.db.bots.markRead(botId);
    void k.computers.sendStatus(connection).catch(() => {
      console.error(JSON.stringify({ event: "computer_status_read_failed", user_id: k.ownerId() }));
    });
    void k.owners.connected().catch(() => {
      console.error(JSON.stringify({ event: "owner_wake_failed", user_id: k.ownerId() }));
    });
    // 线程打开 / 重连：该 bot 未终结的交易审批投影向执行环境对账（ADR-0320 §5）
    void k.execution.reconcile(botId);
  }

  /**
   * 某 bot 的聊天 handler：该 bot 一个 `ThinkChat`（只看见本 bot 的连接，见 SIGLA-1615「ThinkChat 抢答」），外面包会话复验 + 凭证闸。
   */
  chatHandlerFor(botId: string): WebSocketHandlers {
    const { k } = this;
    const bot = k.db.bots.get(botId);
    // 升级时已核过 bot 存在；连接存活期间 bot 被删会先断开，走到这里只可能是竞态，给空 handler。
    if (bot === null) return {};
    let handlers: WebSocketHandlers = {};
    const chat = new ThinkChat({
      harness: k.runtime.harness,
      session: bot.sessionName,
      webSockets: {
        getConnections: () =>
          [...k.webSockets.getConnections()]
            .filter((connection) => k.sessionConnections.active(connection))
            .filter((connection) => botOfConnection(connection) === botId)
            .map((connection) => this.threadConnection(bot, connection)),
        use: (installed) => {
          handlers = installed;
        },
      },
    });
    // ThinkChat 在构造函数里同步 `webSockets.use()`（agents@0.30.0）；没装上就别静默吞掉全部帧。
    if (Object.keys(handlers).length === 0)
      throw new Error("ThinkChat did not install its handlers");
    k.chats.set(botId, chat);
    return gateChat(handlers, {
      verifySession: (token) => k.verifySession(token),
      access: () => readBotAccess(k.env.BOT_CONFIG),
      // 存储越过硬上限（ADR-0328 §4）先于模型接入：越线时接了 key 也不受理
      accessReject: async () =>
        (await k.housekeeping.storageFull())
          ? { reason: "owner_storage_full", resetsAt: null }
          : k.allowance.rejection("chat"),
      wrap: (connection) => this.threadConnection(bot, connection),
      transcript: async () => this.projectThread(botId, await this.transcriptOf(bot)),
      loadOlder: (beforeId, limit) => this.loadOlder(bot, beforeId, limit),
      isArchived: (messageId) => k.runtime.isArchivedMessage(bot, messageId),
      resolveSkillMentions: (skillIds) => {
        const loaded = k.skills.resolveMentions(skillIds, botId);
        return loaded === null
          ? null
          : loaded.map((item) => ({ skillId: item.skillId, version: item.version }));
      },
      // 回复引用（SIG-250）：发送时拍快照（热尾或冷归档里的那一条）
      replyTarget: async (targetId) => {
        const message = await k.runtime.message(bot, targetId);
        return message === null
          ? null
          : { author: replyAuthorOf(message), excerpt: replyExcerptOf(message) };
      },
      recordReply: (input) => {
        k.db.threadReplies.save(botId, input);
      },
      react: (messageId, emoji) => this.react(bot, messageId, emoji),
      edit: (messageId, text) => this.editMessage(bot, messageId, text),
      remove: (messageId) => this.removeMessage(bot, messageId),
    });
  }

  /**
   * 加 / 取消一条消息上的表情（SIG-250）：写 owner DB → bump 那条消息的版本 → 推增量帧（所有连着的设备同步）。
   * 消息只认本 bot 线程里的（热尾或冷归档；后者本次没有增量可推，下次翻页读出）。不产生 Run、不碰模型上下文。
   */
  async react(
    bot: Bot,
    messageId: string,
    emoji: string,
  ): Promise<Awaited<ReturnType<ChatGateDeps["react"]>>> {
    const { db } = this.k;
    const hot = await this.transcriptOf(bot);
    const exists =
      hot.some((message) => message.id === messageId) || db.archiveIndex.has(bot.botId, messageId);
    if (!exists) return { ok: false, error: "message_not_found" };
    const result = db.threadReactions.toggle(bot.botId, messageId, emoji);
    if (!result.ok) return result;
    db.threadVersions.bump(bot.botId, [messageId], "projection");
    await this.pushThread(bot.botId);
    return { ok: true, active: result.active };
  }

  /**
   * 编辑自己的一条消息（SIG-256）：消息本体不动，覆写按 message id 落库 → bump 那条消息的版本 → 推增量帧。
   * 只认本 bot 线程里所有者自己发的消息（不是 bot 产出 / Routine / 后台命令）；15 分钟内、墓碑不可编辑。
   */
  async editMessage(
    bot: Bot,
    messageId: string,
    text: string,
  ): Promise<Awaited<ReturnType<ChatGateDeps["edit"]>>> {
    const { db } = this.k;
    const message = await this.k.runtime.message(bot, messageId);
    if (message === null) return { ok: false, error: "message_not_found" };
    if (!isThreadOwnerMessage(message)) return { ok: false, error: "not_own_message" };
    const existing = db.threadOverrides.of(bot.botId, [messageId]).get(messageId);
    if (existing?.removedAt != null) return { ok: false, error: "already_removed" };
    const createdAt = db.threadVersions.createdAtOf(bot.botId, [messageId]).get(messageId) ?? null;
    if (!messageEditOpen(createdAt, Date.now())) return { ok: false, error: "edit_window_closed" };
    const result = db.threadOverrides.edit(bot.botId, messageId, text);
    if (!result.ok) return result;
    db.threadVersions.bump(bot.botId, [messageId], "projection");
    await this.pushThread(bot.botId);
    return { ok: true };
  }

  /**
   * 撤回自己的一条消息（SIG-256）：覆写记墓碑 → bump 版本 → 推增量帧；消息行仍留在 Think session 里，
   * 读出时投影成墓碑。已撤回 → `already_removed`（墓碑不可逆）。
   */
  async removeMessage(
    bot: Bot,
    messageId: string,
  ): Promise<Awaited<ReturnType<ChatGateDeps["remove"]>>> {
    const { db } = this.k;
    const message = await this.k.runtime.message(bot, messageId);
    if (message === null) return { ok: false, error: "message_not_found" };
    if (!isThreadOwnerMessage(message)) return { ok: false, error: "not_own_message" };
    const result = db.threadOverrides.remove(bot.botId, messageId);
    if (!result.ok) return result;
    db.threadVersions.bump(bot.botId, [messageId], "projection");
    await this.pushThread(bot.botId);
    return { ok: true };
  }

  /** `loadOlder` RPC：分页读 Think session、投影同增量帧。 */
  async loadOlder(bot: Bot, beforeId: string, limit: number): Promise<LoadOlderResult | null> {
    const page = await this.k.runtime.olderMessages(bot, beforeId, limit);
    return page === null
      ? null
      : { messages: this.projectThreadMessages(bot.botId, page.messages), hasOlder: page.hasOlder };
  }

  /** 给客户端的线程：Think transcript 挂上该 bot 已结算审批的回执（`attachApprovalReceipts`）。 */
  private projectThread(botId: string, messages: unknown[]): unknown[] {
    const thread = messages as UIMessage[];
    return attachApprovalReceipts(
      thread,
      this.k.db.approvals.listResolved(
        botId,
        thread.map((message) => message.id),
      ),
    );
  }

  /**
   * 新协议的线程投影（SIGLA-1896）：回执 + Run 摘要 / Routine 输入（`attachRunSummaries`）。只投影要发出的那几条：Run 按这些
   * 消息 id 查，成本随帧大小、不随线程长度。
   */
  projectThreadMessages(botId: string, messages: UIMessage[]): UIMessage[] {
    const { db } = this.k;
    const ids = messages.map((message) => message.id);
    const runs = db.runs.listByMessages(botId, ids);
    // 只给读过网页的用户来源 Run 读 tool 明细（确认卡警示的来源域名，SIGLA-1897）：极少数，不随帧大小放大
    const sourceUrls = new Map(
      runs
        .filter((run) => run.source === "user" && run.readUntrusted)
        .map((run) => [
          run.runId,
          db.runs.listToolCalls(run.runId).flatMap((call) => call.sourceUrls ?? []),
        ]),
    );
    // 后台命令唤起的 Run（SIGLA-2256）：输入消息按非用户来源展示，挂上是哪条命令、什么终态。
    const desktopCommands = new Map(
      db.desktopCommands
        .byWakeRun(runs.filter((run) => run.source === "desktop_command").map((run) => run.runId))
        .flatMap((record) =>
          record.wakeRunId === null || record.state === "running"
            ? []
            : [
                [
                  record.wakeRunId,
                  {
                    commandId: record.commandId,
                    nodeId: record.nodeId,
                    summary: record.summary,
                    state: record.state,
                    exitCode: record.exitCode,
                    killedReason: record.killedReason,
                  },
                ] as const,
              ],
        ),
    );
    return attachThreadOverrides(
      attachReactions(
        attachReplyRefs(
          attachMessageTimes(
            attachRunSummaries(
              attachApprovalReceipts(messages, db.approvals.listResolved(botId, ids)),
              runs,
              sourceUrls,
              desktopCommands,
              db.skills.versionLabels(runs.flatMap((run) => run.loadedSkills)),
              // 入口（SIGLA-2467，ADR-0306 §1）：从 Telegram 进来的用户消息
              db.channels.entriesOf(botId, ids),
            ),
            db.threadVersions.createdAtOf(botId, ids),
          ),
          // 回复引用与表情回应（SIG-250）：读出时从 owner DB 投影，不写进 Think 行
          db.threadReplies.of(botId, ids),
        ),
        db.threadReactions.of(botId, ids),
      ),
      // 编辑 / 撤回（SIG-256）：覆写按 message id 读出时套上
      db.threadOverrides.of(botId, ids),
    );
  }

  /** ThinkChat 写给这条连接的线程快照（`threadConnection`）换成增量帧（`threadFrameFor`，ADR-0229）。 */
  private threadConnection<T extends Parameters<typeof threadConnection>[0]>(
    bot: Bot,
    connection: T,
  ): T {
    const { db } = this.k;
    return threadConnection(connection, {
      threadFrame: (frame, messages) =>
        threadFrameFor(
          connection,
          bot.botId,
          { messages: messages as UIMessage[], connect: frame["connect"] === true },
          {
            head: (botId) => db.threadVersions.head(botId),
            archived: (botId) => (db.threadArchive.get(botId)?.leafId ?? null) !== null,
            changedSince: (botId, since, limit) =>
              db.threadVersions.changedSince(botId, since, limit),
            project: (botId, selected) => this.projectThreadMessages(botId, selected),
            // 运营日志只有度量与 user_id（SIGLA-1646，不含消息内容）
            onSyncSent: (stats) => {
              console.warn(
                JSON.stringify({
                  event: "thread_sync_sent",
                  mode: stats.mode,
                  messages: stats.messages,
                  bytes: stats.bytes,
                  thread_length: stats.threadLength,
                  user_id: this.k.ownerId(),
                }),
              );
            },
          },
        ),
    }) as T;
  }
}
