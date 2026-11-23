import { z } from "zod";

// `thread_search`（SIGLA-2020，ADR-0242 §12）：线程回读的入参契约、上限与错误码。核心层、只读、两种来源都挂；默认只查本 bot，
// `scope: "all_bots"` 显式才跨。不暴露 FTS 语法：关键词 OR，模型自带同义词。出参外壳与组装在 `calculators/recall/threadSearch.ts`。

export { THREAD_SEARCH_TOOL } from "../../value-objects/threadSearchProtocol";

/** 每 Run 至多 4 次（同时计入 12 次 tool 预算）；第 5 次起不执行，回 {@link THREAD_SEARCH_LIMIT_EXCEEDED_RESULT}。 */
export const RUN_THREAD_SEARCH_BUDGET = 4;
/** 单次默认 5 条、最多 10 条（命中 + 隐去的污染 Run 合计）。 */
export const THREAD_SEARCH_DEFAULT_LIMIT = 5;
export const THREAD_SEARCH_MAX_LIMIT = 10;
/** 单条正文上限（码点数，不含 untrusted 标记）。 */
export const THREAD_SEARCH_ITEM_MAX_CHARS = 800;
/** 单次输出上限（CJK 感知估算的 token）：放不下的命中丢掉，外壳标 `truncated`。单 Run 最坏 4 × 4K = 16K。 */
export const THREAD_SEARCH_MAX_TOKENS = 4_000;
/** 同一 Run 至多返回几条（`aroundMessageId` 展开前后文时不限）。 */
export const THREAD_SEARCH_PER_RUN = 2;

const IsoTime = z.iso
  .datetime({ offset: true })
  .describe("ISO 8601 time, e.g. 2026-08-01T00:00:00Z.");

export const ThreadSearchInputSchema = z.strictObject({
  keywords: z.array(z.string().trim().min(1).max(60)).min(1).max(5).optional().describe(
    // eslint-disable-next-line no-restricted-syntax -- 给模型的 tool 入参说明（不是用户可见文案）：中文同义词示例让模型对中文用户补全两种语言
    '1-5 words or short phrases, any of which may match (OR). Add synonyms and both languages the user may have used, e.g. ["开空", "做空", "short"]. Omit to list the latest messages.',
  ),
  coin: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe("Only runs whose tool calls or orders involved this coin, e.g. BTC."),
  oid: z
    .string()
    .regex(/^[1-9]\d{0,19}$/)
    .optional()
    .describe("Only the run that placed or changed this Hyperliquid order id."),
  since: IsoTime.optional(),
  until: IsoTime.optional(),
  scope: z
    .enum(["bot", "all_bots"])
    .optional()
    .describe(
      '"bot" (default) searches this bot\'s conversation; "all_bots" also searches the user\'s other bots.',
    ),
  aroundMessageId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe(
      "Show the messages just before and after this messageId from an earlier result. Cannot be combined with the other filters.",
    ),
  includeUntrusted: z
    .boolean()
    .optional()
    .describe(
      "Also return the text of replies from runs that read untrusted third-party content (listed in `withheld`). Their text comes back wrapped as untrusted, and orders in this run will need the user's confirmation.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(THREAD_SEARCH_MAX_LIMIT)
    .optional()
    .describe(`How many messages to return (default ${String(THREAD_SEARCH_DEFAULT_LIMIT)}).`),
});

export type ThreadSearchInput = z.output<typeof ThreadSearchInputSchema>;

export const THREAD_SEARCH_DESCRIPTION = `Search this conversation's earlier messages, including ones from months ago that are no longer in your context: what the user said and what you replied. Use it when the user refers to an earlier discussion ("why did we go short in August", "what stop did I set last time") or when you need the reason behind an old decision. Only the user's words and your final replies are searchable (not tool outputs). Old prices and positions in results are historical: cite them with their date, and use the Hyperliquid tools for current values. At most ${String(RUN_THREAD_SEARCH_BUDGET)} searches per reply.`;

export type ThreadSearchErrorCode =
  "thread_search_limit_exceeded" | "invalid_input" | "message_not_found";

export interface ThreadSearchErrorResult {
  readonly error: ThreadSearchErrorCode;
  readonly message: string;
}

const ERROR_MESSAGES: Readonly<Record<ThreadSearchErrorCode, string>> = {
  thread_search_limit_exceeded: `thread_search can be used at most ${String(RUN_THREAD_SEARCH_BUDGET)} times per reply and that limit is reached. Answer with what you already found, and say if something could not be checked.`,
  invalid_input:
    "aroundMessageId cannot be combined with keywords, coin, oid, since or until. Call again with only aroundMessageId (and scope), or without it.",
  message_not_found:
    "No message with this messageId was found in the searched conversations. Use a messageId from an earlier thread_search result.",
};

export function threadSearchError(code: ThreadSearchErrorCode): ThreadSearchErrorResult {
  return { error: code, message: ERROR_MESSAGES[code] };
}

export const THREAD_SEARCH_LIMIT_EXCEEDED_RESULT = threadSearchError(
  "thread_search_limit_exceeded",
);
