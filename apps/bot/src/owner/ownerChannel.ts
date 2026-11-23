/**
 * 所有者 DO 里的 Channel（ADR-0306，SIGLA-2467 曳光弹）——入站与收尾。按关注点拆成四块（SIGLA-2466 review T4）：
 * - 本文件：入站分发（认人、去重、路由到 bot 的 topic、提交一轮、语音、停止）与 Run 收尾（落定回复、送达即已读）；
 * - `channelOutbox.ts`：一切出站（429 退避、topic 失效重建、403 拉黑）与 topic 生命周期、主聊天 bot 目录；
 * - `channelBinding.ts`：Channel 身份的绑定 / 拉黑 / 解绑（1:1、每网一个账号、陈旧索引按代次释放）；
 * - `channelApprovals.ts`：审批卡（分档出卡、按钮结算、出卡后 5 分钟到点失效、结算后改写）。
 *
 * 入站（ADR-0306 §1 / §4 / §6 / §8 / §10）：
 * - topic 里所有者亲手打的文本 → 进该 bot 唯一的线程（Run 来源仍是 `user`，入口记 `telegram`）；转发 / 外部引用的第三方内容随提交带上
 *  （开局污染，SIGLA-2470）；图片等不支持的媒体回「暂不支持」、不起 Run；
 * - 主聊天 = bot 目录（SIGLA-2468）：主聊天里任意文本、`/help`、不带载荷的 `/start`，以及发进不认识的 topic 的消息，都回 bot 列表；
 * - `update_id` 去重 24 h（本 DO 记，解绑清空）；
 * - webhook 立即回 200（§8，review S3）：RPC 只做认人、去重、落盘提交；首条消息系统通知、目录（含补建 topic）、各种提示话术、语音转写都挂到
 *   DO 后台（`background`），不拖住 webhook 的应答；
 * - 生成中 → `sendMessageDraft` 流式草稿（带停止按钮，`TelegramDraftStream`，SIGLA-2469）；所有者点停止 → 取消这一轮。
 *
 * 收尾（ADR-0306 §5 / §9）：回复按受限 markdown 渲染成 entities、富组件降级成摘要 + 「在 App 中查看」深链，落定在同一个 topic（超 4096 按段落
 * 切多条），审批卡跟在后面。这一轮向 Telegram 送达了任何产出（回复、兜底话术、审批卡）→ 读位置前移到这条回复（不产生 App 未读）、不发 App
 * 推送；什么都没送达（发送失败 / 拉黑 / 已解绑）→ 保持未读、补一条 App 推送（review S6）。
 *
 * 语音（SIGLA-2474，ADR-0306 §10）：≤ 5 分钟的下载（≤ 20 MB，只在内存）→ 转写端口 → 转写稿当所有者的话提交、轮次记 `input = voice`
 * （线程标「语音转写」、不污染）；超时长 / 下载或转写失败 / 听不出字回提示、不起 Run。
 */
import type { UIMessage } from "ai";

import {
  isTelegramDirectoryCommand,
  RunRejectedError,
  TELEGRAM_VOICE_MAX_BYTES,
  TELEGRAM_VOICE_MAX_SECONDS,
  telegramReplyOf,
  type AnswerApprovalResult,
  type Approval,
  type MessageInput,
  type Run,
  type SpeechTranscriber,
  type TelegramAddress,
  type TelegramUntrustedFragment,
} from "@sigla/bot/server";
import type { TelegramBotConfig } from "@sigla/connectors/server";

import type { TelegramIdentity } from "../channel/TelegramIdentity";
import { ChannelApprovals } from "./channelApprovals";
import { ChannelBinding } from "./channelBinding";
import { draftIdOf, TelegramDraftStream, type DraftTiming } from "./channelDraft";
import { ChannelOutbox } from "./channelOutbox";
import type { OwnerStores } from "./ownerStores";
import { OWNER_THREAD_CARDS } from "./threadCards";

export type { ChannelApprovalOutcome } from "./channelApprovals";
export type { ChannelLinkOutcome } from "./channelBinding";

export interface OwnerChannelDeps {
  readonly db: () => OwnerStores;
  readonly ownerId: () => string;
  /** 本环境的 Telegram 平台 bot；没配 → null。 */
  readonly telegram: () => TelegramBotConfig | null;
  readonly identities: DurableObjectNamespace<TelegramIdentity>;
  /** 这个 chat 上有没有活着的 `telegram` 连接（connector 与 Channel 同一次绑定、同一次解绑，ADR-0306 §3 / §12）。 */
  readonly linkedChat: (chatId: string) => boolean;
  /** 别的所有者是不是真持有这个 Telegram 身份（问它的所有者 DO——权威；身份索引可能陈旧）。 */
  readonly heldElsewhere: (ownerId: string, fromId: string) => Promise<boolean>;
  /** 把这个 chat 上的 `telegram` 连接转 `needs_reauth`（拉黑）。 */
  readonly markNeedsReauth: (chatId: string) => void;
  /**
   * 走用户发消息的提交路径（来源 `user`）：落盘即返回；没有可用模型接入 → 抛 `RunRejectedError`。`untrusted` = 转发 / 外部引用的第三方
   * 内容（非空即开局污染，ADR-0306 §6）。
   */
  readonly submit: (
    botId: string,
    text: string,
    untrusted: {
      readonly messageId: number;
      readonly fragments: readonly TelegramUntrustedFragment[];
    } | null,
  ) => Promise<Run>;
  /** 语音转写端口（SIGLA-2474）；本环境没绑 Workers AI → null（语音回「转写不了」）。 */
  readonly transcriber: () => SpeechTranscriber | null;
  /** 把应答之后还要做完的活挂到 DO 上（webhook 不等它）；出错只留痕，日志事件名 = `event`。 */
  readonly background: (event: string, work: Promise<void>) => void;
  /** 收尾后读这一轮的 bot 回复（整条 assistant 消息：正文 + tool part，渲染卡片摘要要用）。 */
  readonly reply: (run: Run) => Promise<UIMessage | null>;
  /** 取消在跑的这一轮（与 App 停止同一条：Think 中止该 operation，收尾落 `cancelled`）。 */
  readonly abort: (botId: string, runId: string) => Promise<void>;
  /** 线程里某条消息的 universal link（富组件摘要的「在 App 中查看」）。 */
  readonly threadLink: (botId: string, messageId: string) => string;
  /**
   * 绑定后的第一条入站消息（ADR-0306 §12，SIGLA-2472）：给所有者推「Telegram 已开始与你的 bot 对话」（所有者级系统通知，点开进该连接）。
   * 每次绑定至多一次（本 DO 占位）；推送失败只留痕。
   */
  readonly channelStarted: (chatId: string) => Promise<void>;
  /** 这一轮什么都没送达 Telegram（ADR-0306 §5，SIGLA-2472）：照正常规则补一条 App 推送。 */
  readonly replyUndelivered: (run: Run) => Promise<void>;
  /** 草稿节流 / 刷新节奏（测试可缩短）。 */
  readonly draftTiming?: DraftTiming;
  /** Telegram 按钮答卡（结算端 `telegram`，SIGLA-2471）：与 App 答卡同一个用例服务，先结算者胜。 */
  readonly answerApproval: (
    botId: string,
    approvalId: string,
    approved: boolean,
  ) => Promise<AnswerApprovalResult>;
  /** 资金写推到手机（ADR-0306 §7 / ADR-0197）：Telegram 上只显示「已发送到你的手机」。失败只留痕。 */
  readonly pushToPhone: (approval: Approval) => Promise<void>;
  /** 审批卡按钮到点失效的一次性 schedule（review S2）。 */
  readonly armCardExpiry: (approvalId: string, atMs: number) => Promise<void>;
  readonly now: () => Date;
}

/** 停止 update 的结论（只进日志）。 */
export type ChannelStopOutcome = "stopped" | "not_running" | "rejected_identity" | "unbound";

/** topic 里一条入站的结论（只进日志，不含内容）。 */
export type ChannelInboundOutcome =
  | "accepted"
  | "unbound"
  | "main_chat"
  | "unknown_topic"
  | "directory"
  | "rejected"
  | "rejected_identity"
  | "unsupported"
  | "suspended"
  | "duplicate"
  | "voice_accepted"
  | "voice_too_long";

/** 一轮落在哪个 bot 的 topic。 */
interface TurnTarget {
  readonly botId: string;
  readonly thread: number;
  readonly chatId: string;
}

// Telegram 侧话术是英文：ADR-0306 没定 Channel v1 的语言，bot Worker 也没有 i18n（同绑定回执、审批卡）。按 Telegram
// `from.language_code` 本地化另开票（review T7）。
const REJECTED_HINT =
  "Your bot can't reply right now. Open Sigla to check your model access or plan.";
const NO_REPLY = "Your bot couldn't finish this reply. Open Sigla to see what happened.";
const STOPPED = "Stopped.";
const UNSUPPORTED_HINT =
  "Sigla doesn't support photos, files, stickers, locations or contacts here yet. Send your message as text.";
const VOICE_TOO_LONG_HINT =
  "Voice messages can be up to 5 minutes long here. Send a shorter one, or type your message.";
const VOICE_FAILED_HINT =
  "Sigla couldn't transcribe this voice message. Try again, or type your message.";
const VOICE_EMPTY_HINT =
  "Sigla couldn't make out any words in this voice message. Try again, or type your message.";

export class OwnerChannel {
  private readonly deps: OwnerChannelDeps;
  readonly outbox: ChannelOutbox;
  readonly binding: ChannelBinding;
  readonly approvals: ChannelApprovals;
  /** 在途的流式草稿（Run id → 草稿）；DO 被驱逐就丢，落定照常按 `channel_turns` 发。 */
  private readonly drafts = new Map<string, TelegramDraftStream>();

  constructor(deps: OwnerChannelDeps) {
    this.deps = deps;
    this.outbox = new ChannelOutbox({
      db: deps.db,
      ownerId: deps.ownerId,
      telegram: deps.telegram,
      linkedChat: deps.linkedChat,
      // 403：所有者拉黑了 bot（ADR-0306 §8）
      onBlocked: (chatId) => this.binding.blocked(chatId),
    });
    this.binding = new ChannelBinding(deps, this.outbox);
    this.approvals = new ChannelApprovals(deps, this.outbox);
  }

  /** 应答之后再发的一句（webhook 不等）。 */
  private sendLater(target: TurnTarget, text: string): void {
    this.deps.background(
      "channel_reply_failed",
      this.outbox
        .send(target.chatId, target.thread, text, { botId: target.botId })
        .then(() => undefined),
    );
  }

  /**
   * 认人并找到该 topic 的 bot：本 DO 是权威，索引陈旧（已解绑 / 换绑）不放人进来。主聊天 / 不认识的 topic（已删 bot 的旧 topic）→ 在主聊天
   * 回 bot 列表；bot 的 topic 里发 `/help` / `/start` → 就地回列表。找到 → 落点；否则 → 结论。
   */
  private route(
    input: TelegramAddress,
    options: { readonly command: boolean } = { command: false },
  ): TurnTarget | ChannelInboundOutcome {
    const db = this.deps.db();
    if (db.channels.identity("telegram") !== input.fromId) return "rejected_identity";
    if (db.channels.suspended("telegram")) return "suspended";
    if (!this.deps.linkedChat(input.chatId)) return "unbound";
    // 先记后处理（至多一次）：中途失败 Telegram 重投也不会让同一条再起一轮——丢一条比重复执行代价小
    if (!db.channels.firstSeenUpdate("telegram", input.updateId)) return "duplicate";
    // 绑定后的第一条（ADR-0306 §12）：主聊天 / 未知 topic / 不支持的媒体也算——都是这个账号在跟 bot 说话
    if (db.channels.claimFirstMessageNotice("telegram")) {
      this.deps.background("channel_started_failed", this.deps.channelStarted(input.chatId));
    }
    const thread = input.messageThreadId;
    const botId = thread === null ? null : db.channels.botOfTopic(thread);
    if (thread === null || botId === null || db.bots.get(botId) === null) {
      this.directoryLater(input.chatId, null);
      return thread === null ? "main_chat" : "unknown_topic";
    }
    if (options.command) {
      this.directoryLater(input.chatId, thread);
      return "directory";
    }
    return { botId, thread, chatId: input.chatId };
  }

  /** 目录要先补建缺的 topic（可能好几次 `createForumTopic`）：挂后台。 */
  private directoryLater(chatId: string, thread: number | null): void {
    this.deps.background("channel_directory_failed", this.outbox.sendDirectory(chatId, thread));
  }

  /** 私聊里一条所有者文本（可带转发 / 外部引用的第三方内容）。 */
  async receive(
    input: TelegramAddress & {
      readonly messageId: number;
      readonly text: string;
      readonly untrusted: readonly TelegramUntrustedFragment[];
    },
  ): Promise<ChannelInboundOutcome> {
    const routed = this.route(input, {
      command: input.untrusted.length === 0 && isTelegramDirectoryCommand(input.text),
    });
    if (typeof routed === "string") return routed;
    return this.submitTurn(
      routed,
      input.text,
      input.untrusted.length === 0
        ? null
        : { messageId: input.messageId, fragments: input.untrusted },
      "text",
    );
  }

  /** 提交一轮、记 Channel 轮次（入口 telegram、输入方式 `input`）并开流式草稿。没有可用模型接入 → 回提示。 */
  private async submitTurn(
    target: TurnTarget,
    text: string,
    untrusted: Parameters<OwnerChannelDeps["submit"]>[2],
    input: MessageInput,
  ): Promise<ChannelInboundOutcome> {
    const { botId, thread, chatId } = target;
    let run: Run;
    try {
      run = await this.deps.submit(botId, text, untrusted);
    } catch (error) {
      if (!(error instanceof RunRejectedError)) throw error;
      this.sendLater(target, REJECTED_HINT);
      return "rejected";
    }
    if (run.firstMessageId !== null) {
      this.deps.db().channels.recordTurn({
        runId: run.runId,
        botId,
        messageId: run.firstMessageId,
        channel: "telegram",
        messageThreadId: thread,
        input,
      });
      const api = this.outbox.api();
      if (api !== null && run.status === "running") {
        const draft = new TelegramDraftStream({
          api,
          chatId,
          messageThreadId: thread,
          runId: run.runId,
          botId,
          ...(this.deps.draftTiming === undefined ? {} : { timing: this.deps.draftTiming }),
          // 403：所有者拉黑了 bot（ADR-0306 §8）——停用身份，收尾时不再落定
          onBlocked: () => this.binding.blocked(chatId),
        });
        this.drafts.set(run.runId, draft);
        draft.start();
      }
    }
    return "accepted";
  }

  /**
   * 所有者本人的一条语音（ADR-0306 §10）：认人、核时长后先应答（`voice_accepted`），下载 + 转写 + 提交挂到后台；失败都回同一 topic。
   */
  voice(
    input: TelegramAddress & { readonly fileId: string; readonly durationSeconds: number },
  ): ChannelInboundOutcome {
    const routed = this.route(input);
    if (typeof routed === "string") return routed;
    if (input.durationSeconds > TELEGRAM_VOICE_MAX_SECONDS) {
      this.sendLater(routed, VOICE_TOO_LONG_HINT);
      return "voice_too_long";
    }
    this.deps.background("channel_voice_failed", this.transcribeAndSubmit(routed, input.fileId));
    return "voice_accepted";
  }

  private async transcribeAndSubmit(target: TurnTarget, fileId: string): Promise<void> {
    const started = Date.now();
    const api = this.outbox.api();
    const transcriber = this.deps.transcriber();
    const downloaded =
      api === null || transcriber === null
        ? ({ kind: "failed" } as const)
        : await api.downloadFile(fileId, TELEGRAM_VOICE_MAX_BYTES);
    const transcription =
      downloaded.kind === "downloaded" && transcriber !== null
        ? await transcriber.transcribe(downloaded.bytes)
        : null;
    // 只记结局与耗时，不记音频 / 转写内容
    // eslint-disable-next-line no-console -- 运营元数据是正常事件（转写结局与耗时），不是告警。
    console.log(
      JSON.stringify({
        event: "channel_voice_transcribed",
        result: transcription?.kind ?? `download_${downloaded.kind}`,
        duration_ms: Date.now() - started,
        user_id: this.deps.ownerId(),
      }),
    );
    if (transcription?.kind === "transcribed") {
      await this.submitTurn(target, transcription.text, null, "voice");
      return;
    }
    const hint =
      downloaded.kind === "too_large"
        ? VOICE_TOO_LONG_HINT
        : transcription?.kind === "empty"
          ? VOICE_EMPTY_HINT
          : VOICE_FAILED_HINT;
    await this.outbox.send(target.chatId, target.thread, hint, { botId: target.botId });
  }

  /** 在途回复的流式文字（Think 事件，按 operation id = Run id）：只有本 DO 里开着草稿的那一轮才有动作。 */
  streamed(runId: string, update: { readonly kind: "persisted" | "delta"; readonly text: string }) {
    this.drafts.get(runId)?.update(update);
  }

  /**
   * 所有者点了草稿上的停止（`stopped_message_generation`）：按 topic 找 bot，按 `draft_id` 找那一轮（内存里的草稿，或按 Run id 重算——
   * DO 驱逐过也找得到），取消它。收尾照常走 `runSettled`（已流出的半截回复落定成消息）。
   */
  async stop(input: {
    readonly chatId: string;
    readonly messageThreadId: number | null;
    readonly draftId: number;
  }): Promise<ChannelStopOutcome> {
    const db = this.deps.db();
    if (db.channels.identity("telegram") !== input.chatId) return "rejected_identity";
    if (!this.deps.linkedChat(input.chatId)) return "unbound";
    const botId =
      input.messageThreadId === null ? null : db.channels.botOfTopic(input.messageThreadId);
    if (botId === null) return "not_running";
    const runId =
      [...this.drafts.entries()].find(
        ([, draft]) => draft.botId === botId && draft.draftId === input.draftId,
      )?.[0] ?? db.channels.runningTurnsOf(botId).find((id) => draftIdOf(id) === input.draftId);
    if (runId === undefined) return "not_running";
    await this.drafts.get(runId)?.close();
    await this.deps.abort(botId, runId);
    return "stopped";
  }

  /** 图片 / 文件 / 贴纸 / 位置 / 联系人等（ADR-0306 §6）：v1 不收，回「暂不支持」，不起 Run。 */
  unsupported(input: TelegramAddress): ChannelInboundOutcome {
    const routed = this.route(input);
    if (typeof routed === "string") return routed;
    this.sendLater(routed, UNSUPPORTED_HINT);
    return "unsupported";
  }

  /**
   * Run 收尾：从 Channel 发起的那一轮，把最终回复发回同一个 topic。送达了任何产出 → 读位置前移到这条回复（送达即已读，不发 App 推送）；
   * 有回复却什么都没送达（发送失败 / 拉黑 / 已解绑）→ 保持未读、补一条 App 推送（ADR-0306 §5）。
   */
  async runSettled(run: Run): Promise<void> {
    const draft = this.drafts.get(run.runId);
    this.drafts.delete(run.runId);
    await draft?.close();
    const db = this.deps.db();
    const turn = db.channels.turnOf(run.runId);
    if (turn === null) return;
    const message = await this.deps.reply(run);
    // 收尾时（recordReply 已在 settle 同步段写完）这条回复的落库时刻：送达后读位置只推到这里
    const repliedAt = db.bots.get(turn.botId)?.lastAssistantMessageAt ?? null;
    const delivered = await this.deliver(run, turn, message);
    if (message === null) return;
    if (delivered) {
      if (repliedAt !== null) db.bots.markReadThrough(turn.botId, repliedAt);
      return;
    }
    await this.deps.replyUndelivered(run);
  }

  /** 把这一轮的产出发回 topic：回复（没有正文就发兜底话术）+ 审批卡。回有没有任何一条送达（review S6）。 */
  private async deliver(
    run: Run,
    turn: { readonly botId: string; readonly messageThreadId: number },
    message: UIMessage | null,
  ): Promise<boolean> {
    const linked = this.outbox.linked();
    if (linked === null) return false;
    const { chatId } = linked;
    const parts =
      message === null
        ? []
        : telegramReplyOf(message, {
            threadLink: this.deps.threadLink(turn.botId, message.id),
            cards: OWNER_THREAD_CARDS,
          });
    const contents = parts.length === 0 ? [run.status === "cancelled" ? STOPPED : NO_REPLY] : parts;
    // 第一段若撞上 topic 失效会重建，后面几段跟着发进新 topic；403（拉黑）后面不必再发
    let thread: number | null = turn.messageThreadId;
    let delivered = false;
    for (const content of contents) {
      const sent = await this.outbox.send(chatId, thread, content, { botId: turn.botId });
      if (sent.outcome === "blocked") return delivered;
      if (sent.outcome === "sent") delivered = true;
      thread = sent.thread;
    }
    // 审批卡跟在回复之后（同一 topic）
    const cards = await this.approvals.sendCards(run, chatId, thread);
    return delivered || cards;
  }
}
