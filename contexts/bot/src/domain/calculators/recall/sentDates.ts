import type { UIMessage } from "ai";

// 把 UTC 日期告诉模型、又不破前缀缓存（SIGLA-2020，ADR-0242 §12「旧数字」）：日期不进 system（每天一变，整段历史全部未命中），
// 而是在模型投影里给每条 user 消息前挂一段「这条是哪天发的」。日期取自消息落盘时间，一条消息的戳永远不变，前缀逐字节稳定；
// 最新一条 user 消息的戳就是今天。只在投影里，不落线程、不进索引 / 摘要输入。

/** 戳的形状：`[2026-11-07 UTC]`。测试替身据此把戳从「用户原话」里剥掉。 */
export const SENT_DATE_STAMP_PATTERN = /^\[\d{4}-\d{2}-\d{2} UTC\]\n?/;

export function sentDateStamp(sentAt: Date): string {
  return `[${sentAt.toISOString().slice(0, 10)} UTC]`;
}

/**
 * 每条有落盘时间的 user 消息前插一段日期 text part；合成消息（摘要前置块 / Routine 上下文块）没有落盘时间，不挂。
 * 一条都没挂 → null（不替换上游的投影）。
 */
export function historyWithSentDates(
  messages: readonly UIMessage[],
  sentAt: ReadonlyMap<string, Date>,
): UIMessage[] | null {
  let stamped = false;
  const history = messages.map((message) => {
    if (message.role !== "user") return message;
    const at = sentAt.get(message.id);
    if (at === undefined) return message;
    stamped = true;
    return {
      ...message,
      parts: [{ type: "text" as const, text: sentDateStamp(at) }, ...message.parts],
    };
  });
  return stamped ? history : null;
}
