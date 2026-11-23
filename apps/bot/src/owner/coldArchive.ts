// 冷归档（SIGLA-2009，ADR-0242 §1；载体改 R2：SIG-138，ADR-0328）：正文按「代」写 R2 对象，SQLite 只留位置索引
// `bot_archive_messages` 与归档状态 `bot_thread_archive`。
//
// 搬家顺序（ADR-0328 §2）：要搬的行先补齐线程回读索引 → 读出行（附件已水合）→ `put` R2（键由 generation 定，重放覆盖，幂等）→ 一个
// `transactionSync`：删热尾 Think 私有表里这些行、写位置索引、推进 generation、跑压缩记录。第 2、3 步之间崩溃只多一个无人引用的对象，
// 下次重试同 generation 覆盖它；第 3 步失败整体回滚，热尾不变。不存在「SQLite 已删、R2 未写」的状态。
//
// 本文件只编排：切点判定在 `@sigla/bot/server` 的 `planArchiveCut`，什么时候搬归压缩编排（`CompactionOrchestrator`），Think 句柄的读在
// `thinkRuntime.ts`，SQL 在 `@sigla/bot/server` 的仓储里（Think 私有表归 `ThinkTranscriptRepository`）。

import type { UIMessage } from "ai";

import {
  archivedSpanTaintSources,
  storedMessageOf,
  type ArchivedMessage,
  type ArchivedSpan,
  type ArchiveLocation,
  type ArchiveStore,
  type Bot,
  type StoredTranscriptMessage,
} from "@sigla/bot/server";

import type { OwnerStores } from "./ownerStores";

/** 一次删除待办重试至多处理几个 bot。 */
const PURGE_RETRY_BATCH = 20;

/** 搬家读出行之后、进事务之前热尾变了（别的写入插进来）：放弃这次，不留痕成失败。 */
export class ArchiveSpanChangedError extends Error {
  constructor() {
    super("archive span changed");
    this.name = "ArchiveSpanChangedError";
  }
}

export interface ColdArchiveDeps {
  readonly storage: () => DurableObjectStorage;
  readonly db: () => OwnerStores;
  readonly store: () => ArchiveStore;
}

interface MoveInput {
  readonly bot: Bot;
  /** 根 → 叶，要搬的行（切点之前的整段热尾前缀）。 */
  readonly moveIds: readonly string[];
  /** 搬完后热尾的第一行：断开它的父指针，成为热尾的根。 */
  readonly boundaryId: string;
  /** 读出要搬的行（根 → 叶，附件已水合，与 `moveIds` 一一对应）。 */
  readonly read: () => Promise<readonly unknown[]>;
  /** 进事务后的同步复核（切点仍合法、要求空闲时仍空闲）：不过就抛，整体回滚。 */
  readonly guard: () => void;
  /** 与搬家同一个事务里跑（压缩编排落压缩记录，SIGLA-2010）：抛错则整体回滚。 */
  readonly inTransaction?: () => void;
}

export class ColdArchive {
  private readonly deps: ColdArchiveDeps;
  /** 每 bot 的写串行队列：搬家 / 改写 / 删除都是「读 → await R2 → 写」，同一 bot 上交错会让两次写撞同一代对象、互相覆盖。 */
  private readonly writes = new Map<string, Promise<unknown>>();

  constructor(deps: ColdArchiveDeps) {
    this.deps = deps;
  }

  /** 同一 bot 的归档写排队执行（实例内存；DO 单线程，驱逐即清空，无跨实例问题）。 */
  private serialized<T>(botId: string, body: () => Promise<T>): Promise<T> {
    const previous = this.writes.get(botId) ?? Promise.resolve();
    const next = previous.then(body, body);
    const settled = next.catch(() => undefined);
    this.writes.set(botId, settled);
    void settled.then(() => {
      if (this.writes.get(botId) === settled) this.writes.delete(botId);
    });
    return next;
  }

  /**
   * 搬一代。读与 `put` 在事务外（有 await），进事务后复核：代数没被别人推进、要搬的行内容没变（`content_hash`）、`guard` 通过；
   * 任何一步抛错整体回滚，热尾与归档索引都不变（SIGLA-1981 V6.a）。同一 bot 的搬家 / 改写 / 删除串行（{@link serialized}）。
   */
  move(input: MoveInput): Promise<ArchivedSpan> {
    return this.serialized(input.bot.botId, () => this.moveNow(input));
  }

  private async moveNow(input: MoveInput): Promise<ArchivedSpan> {
    const { bot, moveIds, boundaryId, guard, inTransaction } = input;
    const db = this.deps.db();
    const session = bot.sessionName;
    const leafId = moveIds.at(-1);
    if (leafId === undefined) throw new Error("empty archive span");
    const metas = db.thinkTranscript.rowMeta(session, moveIds);
    const bodies = await input.read();
    if (metas.length !== moveIds.length || bodies.length !== moveIds.length) {
      throw new ArchiveSpanChangedError();
    }
    const state = db.threadArchive.get(bot.botId);
    const generation = (state?.generations ?? 0) + 1;
    // 本代首行接上一代叶子（热尾根的父指针已断开）：归档链跨代连续，同搬家前的线程
    const previousLeaf = state?.leafId ?? null;
    const archived: ArchivedMessage[] = metas.map((meta, index) => {
      const message = bodies[index];
      if ((message as { id?: unknown } | undefined)?.id !== meta.id) {
        throw new ArchiveSpanChangedError();
      }
      return { ...meta, parentId: index === 0 ? previousLeaf : meta.parentId, message };
    });
    await this.deps.store().writeGeneration(bot.botId, generation, archived);
    return this.deps.storage().transactionSync(() => {
      if ((db.threadArchive.get(bot.botId)?.generations ?? 0) + 1 !== generation) {
        throw new ArchiveSpanChangedError();
      }
      guard();
      const current = db.thinkTranscript.rowMeta(session, moveIds);
      if (
        current.length !== metas.length ||
        current.some((row, index) => row.contentHash !== metas[index]?.contentHash)
      ) {
        throw new ArchiveSpanChangedError();
      }
      const customOriginIds = db.runs.listCustomOriginMessageIds(bot.botId, moveIds);
      // 搬走的行里的污染来源（ADR-0292 §1）：污染 Run 的产出 → 它的来源；还有 untrusted 包装却追不到出处 → 兜底项
      const span: ArchivedSpan = {
        leafId,
        rows: moveIds.length,
        taintSources: archivedSpanTaintSources(
          db.runs.listTaintSourcesByOutputMessageIds(bot.botId, moveIds).values(),
          () => db.thinkTranscript.hasUntrustedContent(session, moveIds),
        ),
        customOrigin: moveIds.some((id) => customOriginIds.has(id)),
      };
      db.archiveIndex.insert(
        bot.botId,
        generation,
        archived.map((row) => ({
          messageId: row.id,
          parentId: row.parentId,
          role: row.role,
          recordedAt: row.recordedAt,
        })),
      );
      db.thinkTranscript.deleteRows(session, moveIds);
      db.thinkTranscript.detachRoot(session, boundaryId);
      db.threadArchive.recordArchived(bot.botId, span);
      inTransaction?.();
      return span;
    });
  }

  /** 这条消息 id 已在归档里（入口按「已落过」处理，不变量 5）。主键查询。 */
  isArchived(bot: Bot, messageId: string): boolean {
    return this.deps.db().archiveIndex.has(bot.botId, messageId);
  }

  /** `messageIds` 里已在归档里的那些（模型投影按它过滤：硬上限搬家当次的调用自己滤掉搬走的行，ADR-0242 §7）。 */
  archivedAmong(bot: Bot, messageIds: readonly string[]): Set<string> {
    return this.deps.db().archiveIndex.among(bot.botId, messageIds);
  }

  /** 归档里某条消息的位置；不在归档 → null。 */
  locationOf(bot: Bot, messageId: string): ArchiveLocation | null {
    return this.deps.db().archiveIndex.locate(bot.botId, [messageId])[0] ?? null;
  }

  /** `before`（不含；null = 从归档叶子起）往前至多 `limit` 条，新的在前。 */
  async older(bot: Bot, before: ArchiveLocation | null, limit: number): Promise<UIMessage[]> {
    const locations = this.deps.db().archiveIndex.olderThan(bot.botId, before, limit);
    return this.bodies(bot, locations);
  }

  /** 归档里 `afterMessageId`（不含）之后的全部，根 → 叶；null = 整个归档。`afterMessageId` 不在归档里也按整个归档。 */
  async after(bot: Bot, afterMessageId: string | null): Promise<UIMessage[]> {
    const after = afterMessageId === null ? null : this.locationOf(bot, afterMessageId);
    return this.bodies(bot, this.deps.db().archiveIndex.newerThan(bot.botId, after));
  }

  /** 按 id 读一条归档消息；不在归档 → null。 */
  async message(bot: Bot, messageId: string): Promise<UIMessage | null> {
    const location = this.locationOf(bot, messageId);
    if (location === null) return null;
    return (await this.bodies(bot, [location]))[0] ?? null;
  }

  /** 回读视角（`thread_search` 取原文）：只回在归档里的那些 id（user / assistant）。 */
  async storedMessages(
    bot: Bot,
    messageIds: readonly string[],
  ): Promise<StoredTranscriptMessage[]> {
    const locations = this.deps.db().archiveIndex.locate(bot.botId, messageIds);
    if (locations.length === 0) return [];
    const found = await this.deps.store().messagesAt(bot.botId, locations);
    return locations.flatMap((location) => {
      const row = found.get(location.messageId);
      const stored = row === undefined ? null : archivedStoredMessage(row);
      return stored === null ? [] : [stored];
    });
  }

  /**
   * 原地改写归档里的消息（connector 留存清除 / skill 硬删清副本）：按代读 → `edit` 返回新消息（不改回 null）→ 有改动的代整代覆盖、
   * 失效缓存。回改过的消息（调用方据此重建这些行的回读索引）。
   */
  rewrite(
    bot: Bot,
    locations: readonly ArchiveLocation[],
    edit: (message: UIMessage) => UIMessage | null,
  ): Promise<ArchivedMessage[]> {
    if (locations.length === 0) return Promise.resolve([]);
    return this.serialized(bot.botId, () => this.rewriteNow(bot, locations, edit));
  }

  private async rewriteNow(
    bot: Bot,
    locations: readonly ArchiveLocation[],
    edit: (message: UIMessage) => UIMessage | null,
  ): Promise<ArchivedMessage[]> {
    const store = this.deps.store();
    const changed: ArchivedMessage[] = [];
    for (const generation of new Set(locations.map((location) => location.generation))) {
      const messages = await store.readGeneration(bot.botId, generation);
      if (messages === null) continue;
      const wanted = new Set(
        locations
          .filter((location) => location.generation === generation)
          .map((location) => location.messageId),
      );
      let dirty = false;
      const next = messages.map((row) => {
        if (!wanted.has(row.id)) return row;
        const edited = edit(row.message as UIMessage);
        if (edited === null) return row;
        dirty = true;
        const updated: ArchivedMessage = {
          ...row,
          message: edited,
          contentHash: contentHashOf(edited),
        };
        changed.push(updated);
        return updated;
      });
      if (dirty) await store.rewriteGeneration(bot.botId, generation, next);
    }
    return changed;
  }

  /**
   * 删 bot（ADR-0242 不变量 7）：删它的 R2 前缀；位置索引随 bot 行级联删。删除失败记待办，生命周期节拍重试（ADR-0328 §3）。
   */
  destroy(bot: Bot): Promise<void> {
    return this.serialized(bot.botId, async () => {
      try {
        await this.deps.store().deleteBot(bot.botId);
      } catch (error) {
        this.deps.db().archiveIndex.recordPurgePending(bot.botId);
        // 运营日志只有事件名与异常类名（SIGLA-1646）
        console.error(
          JSON.stringify({
            event: "archive_purge_failed",
            error: error instanceof Error ? error.name : "unknown",
          }),
        );
      }
    });
  }

  /** 重试删 bot 时没删成的 R2 前缀；回还剩几个没删成。 */
  async retryPendingPurges(): Promise<number> {
    const db = this.deps.db();
    let failed = 0;
    for (const botId of db.archiveIndex.pendingPurges(PURGE_RETRY_BATCH)) {
      try {
        await this.deps.store().deleteBot(botId);
        db.archiveIndex.clearPurgePending(botId);
      } catch {
        db.archiveIndex.recordPurgePending(botId);
        failed += 1;
      }
    }
    return failed;
  }

  private async bodies(bot: Bot, locations: readonly ArchiveLocation[]): Promise<UIMessage[]> {
    if (locations.length === 0) return [];
    const found = await this.deps.store().messagesAt(bot.botId, locations);
    return locations.flatMap((location) => {
      const row = found.get(location.messageId);
      // Think 落盘的就是 UIMessage（`history` 交出的同一形态）
      return row === undefined ? [] : [row.message as UIMessage];
    });
  }
}

/** 归档消息的回读视角（user / assistant 之外 → null）：`thread_search` 取原文、改写后重建索引共用。 */
export function archivedStoredMessage(row: ArchivedMessage): StoredTranscriptMessage | null {
  if (row.role !== "user" && row.role !== "assistant") return null;
  return {
    id: row.id,
    role: row.role,
    createdAt: new Date(row.recordedAt),
    contentHash: row.contentHash,
    archived: true,
    message: storedMessageOf(row.message),
  };
}

/** 改写后的内容摘要：只给回读索引判「内容变了」用（归档行不再对账，与 Think 的摘要口径无关）。 */
function contentHashOf(message: UIMessage): string {
  return `rewritten:${fnv1a(JSON.stringify(message))}`;
}

/** 32 位 FNV-1a（同步、无依赖；只用于判「变没变」，不做安全用途）。 */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
