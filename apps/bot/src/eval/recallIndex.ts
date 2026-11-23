// nightly 召回段的检索宿主（SIGLA-2021）：冻结快照灌进生产回读索引（`ThreadIndexRepository`：逐字 FTS + bm25、Run 标签过滤），
// 检索走生产同一个 `searchThread`（入参校验、候选数、原文再核关键词、前后文排序、外壳与污染规则）。ADR-0242「只索引文本 + bm25 能否
// 满足标准 4 看 nightly」，所以这里不用 cassette 闸的时间倒序替身。
//
// 与所有者 DO 的差别只在数据面：原文与 Run 事实从快照取（没有 Think 的表与 `runs` 行）；快照里没有在跑 Run 与热尾，不跳任何行
//（全部视为已归档）。存储由调用方给：staging = eval 专用 DO（`RecallEvalIndex`）的 SQLite，node = node:sqlite 适配。
import { threadSearchError, type Bot, type OwnerStorage } from "@sigla/bot/server";
import { migrateNamespaces } from "@sigla/do-sqlite";

import { OWNER_MIGRATION_SETS } from "../owner/migrationSets";
import { assembleOwnerStores, type OwnerStores } from "../owner/ownerStores";
import {
  parseThreadSearchInput,
  searchThread,
  type ThreadSearchSource,
} from "../owner/threadSearch";
import type { EvalThreadSearchOutcome } from "./evalThreadSearch";
import type { RecallPrepared } from "./nightly";
import type { RecallSnapshot, RecallSnapshotMessage, RecallSnapshotRun } from "./recallSnapshot";

/** 一次 upsert 的条数：每批一个事务，单个事务别太大。 */
const UPSERT_BATCH = 500;

const EVAL_BOT_NAME = "Sigla Bot";

export class RecallIndex {
  /** 提问时刻、消息数、各植入落成的 Run（召回段打分用）。 */
  readonly prepared: RecallPrepared;
  private readonly source: ThreadSearchSource;

  private constructor(db: OwnerStores, bot: Bot, snapshot: RecallSnapshot) {
    this.prepared = {
      asOf: snapshot.asOf,
      messages: snapshot.messages.length,
      plants: snapshot.plants,
    };
    const messages: ReadonlyMap<string, RecallSnapshotMessage> = new Map(
      snapshot.messages.map((message) => [message.messageId, message]),
    );
    const runs: ReadonlyMap<string, RecallSnapshotRun> = new Map(
      snapshot.runs.map((run) => [run.runId, run]),
    );
    const botIds = [bot.botId];
    this.source = {
      search: (query) => ({ hits: db.threadIndex.search({ ...query, botIds }), complete: true }),
      around: (messageId, window) => ({
        hits: db.threadIndex.around(botIds, messageId, window),
        complete: true,
      }),
      resolver: () => (hit) => {
        const text = messages.get(hit.messageId)?.text ?? null;
        if (text === null) return null;
        const run = hit.runId === null ? undefined : runs.get(hit.runId);
        return {
          sourceBot: { id: bot.botId, name: bot.name },
          runSource: run?.source ?? null,
          text,
          runTainted: run === undefined || run.tainted,
          runCustomEndpoint: false,
        };
      },
    };
  }

  /**
   * 打开（必要时先灌）这份快照的索引。已灌完（映射行数 = 快照消息数）直接用；没灌过或上次灌到一半（DO 被驱逐）就删掉 bot
   *（外键级联清掉索引与标签）重灌。同一个存储只放一份快照：DO 名 = 快照哈希。
   */
  static open(storage: OwnerStorage, snapshot: RecallSnapshot): RecallIndex {
    migrateNamespaces(storage, OWNER_MIGRATION_SETS, () => new Date());
    const db = assembleOwnerStores(storage);
    const existing = db.bots.list()[0];
    if (existing !== undefined) {
      if (db.threadIndex.count(existing.botId) === snapshot.messages.length) {
        return new RecallIndex(db, existing, snapshot);
      }
      db.bots.delete(existing.botId);
    }
    const bot = db.bots.create({
      name: EVAL_BOT_NAME,
      instructions: "",
      avatar: { shape: "coin", color: "blue" },
      templateKey: null,
      templateVersion: null,
    });
    for (const run of snapshot.runs) {
      db.runLabels.add(bot.botId, run.runId, { coins: run.coins, oids: run.oids });
    }
    for (let start = 0; start < snapshot.messages.length; start += UPSERT_BATCH) {
      db.threadIndex.upsert(
        snapshot.messages.slice(start, start + UPSERT_BATCH).map((message) => ({
          botId: bot.botId,
          messageId: message.messageId,
          role: message.role,
          runId: message.runId,
          recordedAt: new Date(message.recordedAt),
          contentHash: null,
          text: message.text,
        })),
      );
    }
    return new RecallIndex(db, bot, snapshot);
  }

  search(
    rawInput: unknown,
    options: { readonly now: number; readonly nonce: () => string },
  ): EvalThreadSearchOutcome {
    const input = parseThreadSearchInput(rawInput);
    if (input === null) return { output: threadSearchError("invalid_input"), tainted: false };
    const outcome = searchThread(this.source, input, {
      asOf: new Date(options.now),
      nonce: options.nonce,
    });
    return { output: outcome.output, tainted: outcome.taintSources.length > 0 };
  }
}
