// `thread_search` 的执行（SIGLA-2020，ADR-0242 §12）：索引给候选（`ThreadIndexer`，SIGLA-2019）→ 取原文（热尾回 Think，归档回 R2）→ 过滤 → 组装外壳
//（`assembleThreadSearch`，纯函数在 `@sigla/bot/server`）。
//
// - 跳过：两种来源都跳本 Run 自己的行；聊天 Run 另跳本 bot 的热尾（那些行本来就在模型上下文里），Routine 走窄视图看不到热尾，不跳。
// - 假阳性：逐字索引会跨标点命中，拿原文按同一口径再核一遍；映射指向的消息已不存在（取不到原文）就丢掉这条。
// - 污染：Run 的持久污染位；Run 过了 90 天保留期查不到 / 消息没挂 Run → 按污染处理（fail-closed，编排者已拍板）。
//   端点上下文里的回复（`custom_context`），本 Run 不在端点上时同样隔离（ADR-0242 §14）；取回时记端点来源位，不并进污染位。

import type { TaintSource } from "@sigla/agent-tooling";
import {
  assembleThreadSearch,
  recallTextMatches,
  recallTextOf,
  THREAD_SEARCH_DEFAULT_LIMIT,
  threadSearchError,
  ThreadSearchInputSchema,
  type Bot,
  type Run,
  type StoredTranscriptMessage,
  type ThreadIndexHit,
  type ThreadIndexQuery,
  type ThreadSearchCandidate,
  type ThreadSearchInput,
} from "@sigla/bot/server";

import type { ColdArchive } from "./coldArchive";
import type { OwnerStores } from "./ownerStores";
import type { ThreadIndexer } from "./threadIndex";

/** 关键词检索时向索引多要几倍候选：同 Run 限 2 条、跳热尾、假阳性过滤都会丢掉一些。 */
const CANDIDATE_FACTOR = 6;
const MAX_CANDIDATES = 60;

export interface ThreadSearchDeps {
  readonly db: () => OwnerStores;
  readonly archive: ColdArchive;
  readonly indexer: ThreadIndexer;
  readonly now: () => Date;
  readonly nonce: () => string;
}

export interface ThreadSearchOutcome {
  readonly output: unknown;
  readonly errorCode: string | null;
  /** 返回了包装过的污染 Run 文本时那些 Run 的来源（ADR-0292 §1）：非空即本 Run 打污染（写意图转人审）。 */
  readonly taintSources: readonly TaintSource[];
  /** 返回了包装过的端点上下文回复：本 Run 记端点来源位（ADR-0242 §14，不并进污染位）。 */
  readonly customContext: boolean;
}

/** 一条候选回到原文后的事实（原文、来源 bot、Run 的来源与污染位）。 */
export type ResolvedThreadHit = Pick<
  ThreadSearchCandidate,
  "sourceBot" | "runSource" | "text" | "runTainted" | "runTaintSources" | "runCustomEndpoint"
>;

/**
 * 检索的数据面：索引候选 + 「候选 → 原文与 Run 事实」。生产 = 所有者 DO（`ThreadIndexer` + Think 原文 + `runs`）；nightly 召回段
 *（SIGLA-2021）= 冻结快照灌进的同一套索引 + 快照里的原文。入参校验、候选数、假阳性再核、前后文排序、组装外壳都在 `searchThread`，两边共用。
 */
export interface ThreadSearchSource {
  search(query: Omit<ThreadIndexQuery, "botIds">): {
    readonly hits: readonly ThreadIndexHit[];
    readonly complete: boolean;
  };
  around(
    messageId: string,
    window: { readonly before: number; readonly after: number },
  ): { readonly hits: readonly ThreadIndexHit[] | null; readonly complete: boolean };
  /** 一批候选的解析器（可先批量取原文）；返回 null = 丢掉（取不到原文、本 Run、热尾、没有正文）。 */
  resolver(hits: readonly ThreadIndexHit[]): (hit: ThreadIndexHit) => ResolvedThreadHit | null;
}

/** 入参校验：不过契约、或前后文与过滤一起给 → null（回 `invalid_input`）。 */
export function parseThreadSearchInput(rawInput: unknown): ThreadSearchInput | null {
  const parsed = ThreadSearchInputSchema.safeParse(rawInput);
  if (!parsed.success) return null;
  const input = parsed.data;
  return input.aroundMessageId !== undefined && hasFilters(input) ? null : input;
}

/** 已校验的入参 → 外壳（同步数据面：候选与原文都在手边）。 */
export function searchThread(
  source: ThreadSearchSource,
  input: ThreadSearchInput,
  options: { readonly asOf: Date; readonly nonce: () => string },
): ThreadSearchOutcome {
  const found = collectHits(source, input);
  if (found.hits === null) return failed("message_not_found");
  return assembleHits(found.hits, found.complete, source.resolver(found.hits), input, options);
}

/** 第一步：按入参向索引要候选（关键词多要几倍，前后文按窗口）。`hits` = null → 锚点不在索引里。 */
function collectHits(
  source: Pick<ThreadSearchSource, "search" | "around">,
  input: ThreadSearchInput,
): { readonly hits: readonly ThreadIndexHit[] | null; readonly complete: boolean } {
  const limit = input.limit ?? THREAD_SEARCH_DEFAULT_LIMIT;
  const around = input.aroundMessageId;
  return around === undefined
    ? source.search({
        ...(input.keywords === undefined ? {} : { keywords: input.keywords }),
        ...(input.coin === undefined ? {} : { coin: input.coin }),
        ...(input.oid === undefined ? {} : { oid: input.oid }),
        ...(input.since === undefined ? {} : { since: new Date(input.since) }),
        ...(input.until === undefined ? {} : { until: new Date(input.until) }),
        limit: Math.min(limit * CANDIDATE_FACTOR, MAX_CANDIDATES),
      })
    : source.around(around, { before: limit, after: limit });
}

/** 第二步：候选回到原文 → 假阳性再核 → 前后文排序 → 组装外壳。 */
function assembleHits(
  hits: readonly ThreadIndexHit[],
  complete: boolean,
  resolve: (hit: ThreadIndexHit) => ResolvedThreadHit | null,
  input: ThreadSearchInput,
  options: { readonly asOf: Date; readonly nonce: () => string },
): ThreadSearchOutcome {
  const limit = input.limit ?? THREAD_SEARCH_DEFAULT_LIMIT;
  const around = input.aroundMessageId;
  const candidates = hits.flatMap((hit): ThreadSearchCandidate[] => {
    const resolved = resolve(hit);
    if (resolved === null) return [];
    if (around === undefined && !recallTextMatches(resolved.text, input.keywords)) return [];
    return [
      {
        messageId: hit.messageId,
        runId: hit.runId,
        recordedAt: hit.recordedAt,
        role: hit.role,
        ...resolved,
      },
    ];
  });
  const assembled = assembleThreadSearch(
    around === undefined ? candidates : nearest(candidates, around, hits, limit),
    {
      asOf: options.asOf,
      limit,
      includeUntrusted: input.includeUntrusted === true,
      nonce: options.nonce,
      complete,
      around: around !== undefined,
    },
  );
  return {
    output: assembled.output,
    errorCode: null,
    taintSources: assembled.taintSources,
    customContext: assembled.customContext,
  };
}

/**
 * 生产入口（所有者 DO）：`run` = 这次调用所属的 Run；找不到时按聊天来源、不跳本 Run（只会多给热尾里本来就看得到的行）。归档里的
 * 候选原文在 R2（ADR-0328 §3），取候选之后、组装之前按 bot 批量取回。
 */
export async function runThreadSearch(
  deps: ThreadSearchDeps,
  rawInput: unknown,
  context: { readonly bot: Bot; readonly run: Run | null },
): Promise<ThreadSearchOutcome> {
  const input = parseThreadSearchInput(rawInput);
  if (input === null) return failed("invalid_input");

  const db = deps.db();
  const bots = input.scope === "all_bots" ? db.bots.list() : [context.bot];
  const runs = new Map<string, Run | null>();
  const runOf = (runId: string): Run | null => {
    if (!runs.has(runId)) runs.set(runId, db.runs.get(runId));
    return runs.get(runId) ?? null;
  };
  const current = context.run;
  const found = collectHits(
    {
      search: (query) => deps.indexer.search(bots, query),
      around: (messageId, window) => deps.indexer.around(bots, messageId, window),
    },
    input,
  );
  if (found.hits === null) return failed("message_not_found");
  const stored = await originals(deps, bots, found.hits);
  const resolve = (hit: ThreadIndexHit): ResolvedThreadHit | null => {
    const message = stored.get(key(hit.botId, hit.messageId));
    if (message?.message == null) return null;
    if (
      current !== null &&
      (hit.runId === current.runId || hit.messageId === current.firstMessageId)
    ) {
      return null;
    }
    const skipHot = (current?.source ?? "user") === "user" && hit.botId === context.bot.botId;
    if (skipHot && !message.archived) return null;
    const text = recallTextOf(message.message);
    if (text === null) return null;
    const run = hit.runId === null ? null : runOf(hit.runId);
    const bot = bots.find((candidate) => candidate.botId === hit.botId);
    return {
      sourceBot: { id: hit.botId, name: bot?.name ?? "" },
      runSource: run?.source ?? null,
      text,
      runTainted: run === null || run.tainted,
      runTaintSources: run?.taintSources ?? [],
      runCustomEndpoint: endpointQuarantined(run, current),
    };
  };
  return assembleHits(found.hits, found.complete, resolve, input, {
    asOf: deps.now(),
    nonce: deps.nonce,
  });
}

function failed(code: Parameters<typeof threadSearchError>[0]): ThreadSearchOutcome {
  return {
    output: threadSearchError(code),
    errorCode: code,
    taintSources: [],
    customContext: false,
  };
}

function hasFilters(input: ThreadSearchInput): boolean {
  return (
    input.keywords !== undefined ||
    input.coin !== undefined ||
    input.oid !== undefined ||
    input.since !== undefined ||
    input.until !== undefined
  );
}

/**
 * 端点上下文里的回复（Run 的端点来源位，ADR-0242 §14）：本 Run 仍在端点上照常用，切离后隔离。查不到 Run 已按污染隔离，这里不再重复。
 */
function endpointQuarantined(run: Run | null, current: Run | null): boolean {
  return run !== null && run.customContext && current?.modelOrigin !== "custom";
}

function key(botId: string, messageId: string): string {
  return `${botId}\u0000${messageId}`;
}

/** 候选的原文：按 bot 分批读（热尾读 Think 行，归档读 R2），键 = bot + 消息 id。 */
async function originals(
  deps: ThreadSearchDeps,
  bots: readonly Bot[],
  hits: readonly ThreadIndexHit[],
): Promise<Map<string, StoredTranscriptMessage>> {
  const out = new Map<string, StoredTranscriptMessage>();
  const db = deps.db();
  for (const bot of bots) {
    const ids = hits.filter((hit) => hit.botId === bot.botId).map((hit) => hit.messageId);
    if (ids.length === 0) continue;
    const hot = db.thinkTranscript.storedMessages(bot.sessionName, ids);
    for (const message of hot) out.set(key(bot.botId, message.id), message);
    const missing = ids.filter((id) => !out.has(key(bot.botId, id)));
    for (const message of await deps.archive.storedMessages(bot, missing)) {
      out.set(key(bot.botId, message.id), message);
    }
  }
  return out;
}

/** 展开前后文：过滤后离锚点最近的 `limit` 条，仍按时间正序。 */
function nearest(
  candidates: readonly ThreadSearchCandidate[],
  anchorId: string,
  window: readonly ThreadIndexHit[],
  limit: number,
): ThreadSearchCandidate[] {
  const position = new Map(window.map((hit, index) => [hit.messageId, index]));
  const anchor = position.get(anchorId) ?? 0;
  const distance = (candidate: ThreadSearchCandidate) =>
    Math.abs((position.get(candidate.messageId) ?? 0) - anchor);
  const kept = new Set([...candidates].sort((a, b) => distance(a) - distance(b)).slice(0, limit));
  return candidates.filter((candidate) => kept.has(candidate));
}
