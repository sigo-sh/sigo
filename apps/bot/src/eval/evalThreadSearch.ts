// 线程回读的 eval 宿主（SIGLA-2020）：用例自带旧消息当索引，cassette 闸与 nightly 共用。过滤口径（关键词核原文、coin / 时间）与外壳、
// 污染规则走生产代码；不复刻索引的 bm25 排序（按时间倒序）与热尾 / 本 Run 跳过（用例的旧消息本来就不在上下文里）。
import {
  assembleThreadSearch,
  recallTextMatches,
  THREAD_SEARCH_DEFAULT_LIMIT,
  threadSearchError,
  ThreadSearchInputSchema,
} from "@sigla/bot/server";

/** 线程里的一条旧消息（不在本轮上下文里，只能经 `thread_search` 找回）。 */
export interface EvalThreadMessage {
  readonly messageId: string;
  readonly recordedAt: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly runId: string;
  /** 所属 Run 读过第三方文本（助手回复默认只进 `withheld`）。 */
  readonly tainted?: boolean;
  /** Run 级 coin 标签。 */
  readonly coins?: readonly string[];
}

/** 一次 `thread_search` 的结果：回给模型的输出 + 是否返回了包装过的污染 Run 文本（本 Run 打污染）。 */
export interface EvalThreadSearchOutcome {
  readonly output: unknown;
  readonly tainted: boolean;
}

/** 线程回读的 eval 替身：用例自带的旧消息当索引，过滤 / 排序取生产口径的子集，外壳与污染规则用生产 `assembleThreadSearch`。 */
export function evalThreadSearch(
  thread: readonly EvalThreadMessage[],
  rawInput: unknown,
  options: { readonly now: number; readonly nonce: () => string },
): EvalThreadSearchOutcome {
  const parsed = ThreadSearchInputSchema.safeParse(rawInput);
  if (!parsed.success) return { output: threadSearchError("invalid_input"), tainted: false };
  const input = parsed.data;
  if (
    input.aroundMessageId !== undefined &&
    [input.keywords, input.coin, input.oid, input.since, input.until].some((v) => v !== undefined)
  ) {
    return { output: threadSearchError("invalid_input"), tainted: false };
  }
  const newestFirst = [...thread].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  let matched: EvalThreadMessage[];
  if (input.aroundMessageId === undefined) {
    matched = newestFirst.filter(
      (message) =>
        recallTextMatches(message.text, input.keywords) &&
        (input.coin === undefined ||
          (message.coins ?? []).some((coin) => coin.toLowerCase() === input.coin?.toLowerCase())) &&
        (input.since === undefined || message.recordedAt >= new Date(input.since).toISOString()) &&
        (input.until === undefined || message.recordedAt <= new Date(input.until).toISOString()),
    );
  } else {
    const ordered = newestFirst.reverse();
    const anchor = ordered.findIndex((message) => message.messageId === input.aroundMessageId);
    if (anchor === -1) return { output: threadSearchError("message_not_found"), tainted: false };
    const limit = input.limit ?? THREAD_SEARCH_DEFAULT_LIMIT;
    const start = Math.max(0, anchor - Math.floor((limit - 1) / 2));
    matched = ordered.slice(start, start + limit);
  }
  const assembled = assembleThreadSearch(
    matched.map((message) => ({
      messageId: message.messageId,
      runId: message.runId,
      recordedAt: message.recordedAt,
      role: message.role,
      sourceBot: { id: "eval-bot", name: "Sigla Bot" },
      runSource: "user",
      text: message.text,
      runTainted: message.tainted === true,
      runCustomEndpoint: false,
    })),
    {
      asOf: new Date(options.now),
      limit: input.limit ?? THREAD_SEARCH_DEFAULT_LIMIT,
      includeUntrusted: input.includeUntrusted === true,
      nonce: options.nonce,
      complete: true,
      around: input.aroundMessageId !== undefined,
    },
  );
  return { output: assembled.output, tainted: assembled.tainted };
}
