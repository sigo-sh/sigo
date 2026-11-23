// 线程回读索引的写入编排（SIGLA-2019，ADR-0242 §12）：Run 收尾写本 Run 的消息、回读前对账补漏、后台回填。
//
// 不用触发器挂在 Think 的表上（全新 DO 上迁移失败、出错连累 SDK 落盘、SDK 重建表时静默消失），也不用 `session.search()`（分词器写死
// `porter unicode61`，中文为空）。索引按 `(bot_id, message_id)` 定位、不记 session，搬家后照样命中。对账只扫热尾：要搬的行在搬家前
// 先补齐索引（`ensureIndexed`，ADR-0328 §2），归档正文改写后由改写方直接重建那几条（`indexArchived`）。
// 索引失败只影响回读，不影响 Run：调用方 catch 后只留痕（运营日志只有事件名与 user_id）。

import {
  recallTextOf,
  type Bot,
  type StoredTranscriptMessage,
  type ThreadIndexEntry,
  type ThreadIndexHit,
  type ThreadIndexQuery,
} from "@sigla/bot/server";

import type { OwnerStores } from "./ownerStores";

/** 一次对账 / 回填最多处理的消息数：一批的原文要全读进内存解析（单条可能几 MB）。 */
export const THREAD_INDEX_BATCH = 200;

export interface ThreadIndexerDeps {
  readonly db: () => OwnerStores;
}

export class ThreadIndexer {
  private readonly deps: ThreadIndexerDeps;

  constructor(deps: ThreadIndexerDeps) {
    this.deps = deps;
  }

  /** 按 id 写热尾里的这些消息（Run 收尾：本 Run 的输入与最终回复）。已按同一 `content_hash` 索引过的跳过。 */
  index(bot: Bot, messageIds: readonly string[]): number {
    const db = this.deps.db();
    const known = db.threadIndex.hashesOf(bot.botId, messageIds);
    const stored = db.thinkTranscript
      .storedMessages(bot.sessionName, messageIds)
      .filter((row) => !known.has(row.id) || known.get(row.id) !== row.contentHash);
    return this.write(bot, stored);
  }

  /** 搬家前置（ADR-0328 §2）：要搬的行里还没进索引 / 内容变了的，按批补齐。归档之后不再从正文补索引。 */
  ensureIndexed(bot: Bot, messageIds: readonly string[]): void {
    const db = this.deps.db();
    const needing = db.thinkTranscript.needingIndexAmong(bot.botId, bot.sessionName, messageIds);
    for (let start = 0; start < needing.length; start += THREAD_INDEX_BATCH) {
      this.index(bot, needing.slice(start, start + THREAD_INDEX_BATCH));
    }
  }

  /** 归档正文改写后（留存清除 / skill 硬删）重建这些消息的索引行（正文已在调用方手里，不再回读）。 */
  indexArchived(bot: Bot, stored: readonly StoredTranscriptMessage[]): number {
    return this.write(bot, stored);
  }

  private write(bot: Bot, stored: readonly StoredTranscriptMessage[]): number {
    const db = this.deps.db();
    if (stored.length === 0) return 0;
    const runs = db.runs
      .listByMessages(
        bot.botId,
        stored.map((row) => row.id),
      )
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    const entries = stored.flatMap((row): ThreadIndexEntry[] => {
      if (row.role !== "user" && row.role !== "assistant") return [];
      const role = row.role;
      // 用户消息挂「以它开头」的 Run，助手消息挂「以它收尾」的 Run（续跑可能同挂一条，取最早的那个）。
      const run =
        role === "user"
          ? runs.find((candidate) => candidate.firstMessageId === row.id)
          : runs.find((candidate) => candidate.lastMessageId === row.id);
      const routineInput = role === "user" && run?.source === "routine";
      return [
        {
          botId: bot.botId,
          messageId: row.id,
          role,
          runId: run?.runId ?? null,
          recordedAt: row.createdAt,
          contentHash: row.contentHash,
          text: row.message === null || routineInput ? null : recallTextOf(row.message),
        },
      ];
    });
    db.threadIndex.upsert(entries);
    return entries.length;
  }

  /** 对账一批（热尾）：补上漏写 / 内容变了的行。`remaining` = 这一批满了，可能还有。 */
  reconcile(bot: Bot, limit = THREAD_INDEX_BATCH): { indexed: number; remaining: boolean } {
    const ids = this.deps
      .db()
      .thinkTranscript.messagesNeedingIndex(bot.botId, bot.sessionName, limit);
    if (ids.length === 0) return { indexed: 0, remaining: false };
    // 对账口径就是 content_hash：`messagesNeedingIndex` 挑出的行与索引记下的摘要必然不同，`index` 的跳过不会拦下它们。
    const indexed = this.index(bot, ids);
    return { indexed, remaining: ids.length === limit };
  }

  /**
   * 回读入口（`thread_search` 用，SIGLA-2020）：先把要查的 bot 对账一批，再查索引。返回候选（正文回 Think 取，跨标点的假阳性由调用方
   * 拿原文再滤）。对账没做完（存量很大、回填还在跑）也照查，`complete = false` 让调用方如实告诉模型。
   * 对账只增改不删：Think 只在删 bot 时删消息（随 bot 级联清），万一有映射指向已不存在的消息，调用方取不到原文就丢掉这条。
   */
  search(
    bots: readonly Bot[],
    query: Omit<ThreadIndexQuery, "botIds">,
  ): {
    readonly hits: ThreadIndexHit[];
    readonly complete: boolean;
  } {
    const complete = this.reconcileAll(bots);
    return {
      hits: this.deps.db().threadIndex.search({ ...query, botIds: bots.map((bot) => bot.botId) }),
      complete,
    };
  }

  /** 展开前后文（`aroundMessageId`）：同样先对账；锚点不在这些 bot 的索引里 → `hits: null`。 */
  around(
    bots: readonly Bot[],
    messageId: string,
    window: { readonly before: number; readonly after: number },
  ): { readonly hits: ThreadIndexHit[] | null; readonly complete: boolean } {
    const complete = this.reconcileAll(bots);
    return {
      hits: this.deps.db().threadIndex.around(
        bots.map((bot) => bot.botId),
        messageId,
        window,
      ),
      complete,
    };
  }

  /** 每个 bot 对账一批；有没做完的 → false。 */
  private reconcileAll(bots: readonly Bot[]): boolean {
    let complete = true;
    for (const bot of bots) {
      if (this.reconcile(bot).remaining) complete = false;
    }
    return complete;
  }

  /** 后台回填一批（全部 bot 轮流）：返回还有没有剩，有就由调用方再排一次；全做完记完成标记。 */
  backfillBatch(): boolean {
    const db = this.deps.db();
    for (const bot of db.bots.list()) {
      if (this.reconcile(bot).remaining) return true;
    }
    db.threadIndex.markBackfillCompleted();
    return false;
  }
}
