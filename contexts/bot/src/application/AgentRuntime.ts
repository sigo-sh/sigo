import type { ModelSlot, RunEntry, RunFailureReason, RunSource } from "@sigla/agent-tooling";

import type { TelegramUntrustedFragment } from "../domain/channel/telegramInbound";
import type { RoutineRunPayload, Run } from "../domain/entities/run";
import type { ChatRejectReason } from "../domain/value-objects/chatProtocol";
import type { SettledRunStatus } from "../domain/value-objects/runStop";

// harness 端口（SIGLA-1615 定稿 / ADR-0188）：contexts/bot 只认这几个方法，Think（主）/ pi（备）是 apps/bot
// 里的 adapter。一 bot 恒一条线程 = 一个 harness session；一次唤起 = 一个 Run。
//
// 用户在线程里发的消息走 harness 自带的聊天协议（Think 的 `ThinkChat`），由 adapter 自己落 Run；本端口是
// 服务端主动派活（Routine）与测试用的那一面。审批（SIGLA-1831）与模型轮次解耦，不经本端口。

export interface RunInput {
  /** 模型看到的输入消息。 */
  readonly text: string;
  /** 非用户来源不得冒充用户发言：线程按来源区分展示。 */
  readonly source: RunSource;
  /** 仅 routine 来源。 */
  readonly routineId?: string | null;
  /** 缺省对话槽；Routine 声明自己的槽。 */
  readonly modelSlot?: ModelSlot;
  /** 仅条件 Routine 的命中（形状归 routines）：落 `runs.hits_json`，线程按命中卡渲染。 */
  readonly hits?: readonly RoutineRunPayload[] | null;
  /** 仅 webhook Routine 的来件记录（ADR-0305 §4 / §5，形状归 routines）：落 `runs.delivery_json`，线程按来件卡渲染。 */
  readonly delivery?: RoutineRunPayload | null;
  /**
   * 仅 Routine 来源：给模型的外部数据块（条件命中照抄、webhook 来件的信号字段 + 用本次 nonce 包成 untrusted 的其余内容），由 routines 渲染、
   * 按序挂在输入消息上，永不渲染成用户发言。
   */
  readonly externalData?: readonly string[];
  /**
   * 仅 Channel（Telegram）来的用户消息（ADR-0306 §6，SIGLA-2470）：转发 / 外部引用里的第三方内容。片段非空时用本次 nonce 包成外部数据块
   * 挂在输入消息上（永不渲染成所有者发言），并让本 Run 开局污染，来源 `channel`、`ref` = 那条 Telegram 消息的 id。
   */
  readonly channelUntrusted?: {
    readonly messageId: number;
    readonly fragments: readonly TelegramUntrustedFragment[];
  } | null;
  /** 所有者从哪个面发起（ADR-0320 §8，SIG-80）：落 `runs.entry`，缺省 `app`；Telegram Channel 来文给 `telegram`（策略闸据此转手机审批）。 */
  readonly entry?: RunEntry;
}

export interface RunOutcome {
  readonly runId: string;
  readonly status: SettledRunStatus;
  readonly failureReason: RunFailureReason | null;
  /** 这次 Run 写下的 bot 消息。 */
  readonly lastMessageId: string | null;
}

/** 线程的 harness 无关视图：只取文本，足够 Routine 编排与测试断言。 */
export interface ThreadMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
}

export interface ThreadView {
  readonly botId: string;
  readonly messages: readonly ThreadMessage[];
}

export interface AgentRuntime {
  /** 落盘即返回（派活走人）。同一 runId 重复提交返回同一个 Run。 */
  submit(botId: string, input: RunInput, runId: string): Promise<Run>;
  /** Run 停下时 resolve。 */
  wait(botId: string, runId: string): Promise<RunOutcome>;
  /** 取消一个 Run；不给 runId 则取消该 bot 全部未完成的。 */
  abort(botId: string, runId?: string): Promise<void>;
  thread(botId: string): Promise<ThreadView>;
}

/**
 * 没有可用凭证时拒绝派活（CONTEXT.md 不变量「没有可用模型凭证 ⇒ 不产生任何 Run」）。`reason` 与聊天协议的
 * 拒绝原因同值。
 */
export class RunRejectedError extends Error {
  readonly reason: Exclude<ChatRejectReason, "service_unavailable">;

  constructor(reason: RunRejectedError["reason"]) {
    super(reason);
    this.name = "RunRejectedError";
    this.reason = reason;
  }
}
