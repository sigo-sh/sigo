import type { RunSource } from "@sigla/agent-tooling";

// 发起 strategy 调用的 Bot 与对话（SIGLA-2188）：存版本、开部署时带给 strategy 记出处（SIGLA-2187，`bot: { botId, threadId? }`）。
// 一个 Bot 只有一段对话 = 它的 Think 会话；Routine 发起的不在对话里，只带 Bot。

export interface StrategyCallerBot {
  readonly botId: string;
  /** 对话 = Bot 的 Think 会话名；Routine 发起的为 null。 */
  readonly threadId: string | null;
}

/** 这个 Bot 在这类 Run 里发起的调用。 */
export function strategyCallerOf(
  bot: { readonly botId: string; readonly sessionName: string },
  source: RunSource,
): StrategyCallerBot {
  return { botId: bot.botId, threadId: source === "routine" ? null : bot.sessionName };
}

/** 带给 strategy 的 `bot`：没有对话就只带 botId。 */
export function strategyRpcBot(caller: StrategyCallerBot): {
  readonly botId: string;
  readonly threadId?: string;
} {
  return caller.threadId === null
    ? { botId: caller.botId }
    : { botId: caller.botId, threadId: caller.threadId };
}
