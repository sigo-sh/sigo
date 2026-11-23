import type { SqlExecutor } from "@sigla/do-sqlite";

import type { RepositoryContext } from "../context";

// Think（`agents` SDK）私有表的读写（SIGLA-2009 / SIGLA-2019 / SIG-138，ADR-0242 §1 接受此依赖，ADR-0328 改载体）：冷归档搬家从热尾
// 读行与删行、线程回读索引对账读原文、留存按 tool 调用粗筛。表结构由 `apps/bot` 的 `thinkSchema.integration.test.ts` 守（升级 `agents`
// 时一变就红）。🔒 Think 私有表的 SQL 只许写在本文件（ADR-0330 §5：Worker 壳里不写 SQL）。
//
// 热尾 = bot 的 Think session（`bot_bots.session_name`）。归档正文已不在这些表里（R2，ADR-0328），这里的读写只碰热尾。

/** Think 随消息走的两张正文表与各自的消息 id 列（附件引用另算）。 */
const MESSAGE_TABLES = [
  ["cf_agents_session_messages", "id"],
  ["cf_agents_session_message_chunks", "id"],
] as const;
const ATTACHMENT_REFS = "cf_agents_session_attachment_refs";
const ATTACHMENT_META = "cf_agents_session_attachment_meta";
const ATTACHMENT_CHUNKS = "cf_agents_session_attachment_chunks";
/** FTS 表首次 `search` 才建，可能不存在。 */
const FTS_TABLE = "cf_agents_session_fts";

/** untrusted 包装标记的 SQL 粗筛：`<<` … `untrusted` … `content` 依次出现（`MARKER_LIKE` 的超集，只会更严）。 */
const UNTRUSTED_MARKER_LIKE = "%<<%untrusted%content%";

/** 一条 Think 行的元数据（不读正文）。 */
export interface TranscriptRowMeta {
  readonly id: string;
  readonly parentId: string | null;
  readonly role: string;
  /** 落盘时刻（ISO）。 */
  readonly recordedAt: string;
  readonly contentHash: string | null;
}

/** 一条 Think 行的回读视角：原文已拼回（续行分块按 `idx` 接上，> 1.5 MiB 的消息也完整）。 */
export interface StoredTranscriptMessage {
  readonly id: string;
  readonly role: string;
  readonly createdAt: Date;
  readonly contentHash: string | null;
  /** 在冷归档里（不在热尾）。 */
  readonly archived: boolean;
  /** 落盘形态的 UIMessage（附件已抽成引用，text part 原样）；JSON 坏了 → null。 */
  readonly message: {
    readonly role: string;
    readonly parts: readonly unknown[];
    readonly metadata?: unknown;
  } | null;
}

type StoredRow = {
  id: string;
  role: string;
  content: string;
  content_chunks: number;
  created_at: number;
  content_hash: string | null;
};

export class ThinkTranscriptRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  private get sql(): SqlExecutor {
    return this.ctx.storage.sql;
  }

  /** 这些行的元数据，按传入顺序；找不到的不在结果里。 */
  rowMeta(session: string, ids: readonly string[]): TranscriptRowMeta[] {
    if (ids.length === 0) return [];
    const byId = new Map(
      this.sql
        .exec<{
          id: string;
          parent_id: string | null;
          role: string;
          created_at: number;
          content_hash: string | null;
        }>(
          `SELECT id, parent_id, role, created_at, content_hash FROM cf_agents_session_messages
           WHERE session_id = ? AND id IN (SELECT value FROM json_each(?))`,
          session,
          JSON.stringify(ids),
        )
        .toArray()
        .map((row) => [
          row.id,
          {
            id: row.id,
            parentId: row.parent_id,
            role: row.role,
            recordedAt: new Date(row.created_at).toISOString(),
            contentHash: row.content_hash,
          },
        ]),
    );
    return ids.flatMap((id) => {
      const meta = byId.get(id);
      return meta === undefined ? [] : [meta];
    });
  }

  /**
   * 这些行内容里有没有 untrusted 包装（含续行分块）。连同「污染 Run 的产出」（传递）一起决定归档状态的污染位：搬走后这些行不在模型
   * 输入里了，污染位接住它，下一个 Run 的污染判定与搬家前一致。
   */
  hasUntrustedContent(session: string, ids: readonly string[]): boolean {
    const json = JSON.stringify(ids);
    const [hit] = this.sql
      .exec(
        `SELECT 1 FROM cf_agents_session_messages m
         WHERE m.session_id = ? AND m.id IN (SELECT value FROM json_each(?))
           AND (m.content LIKE ? OR EXISTS (
             SELECT 1 FROM cf_agents_session_message_chunks c
             WHERE c.session_id = m.session_id AND c.id = m.id AND c.content LIKE ?))
         LIMIT 1`,
        session,
        json,
        UNTRUSTED_MARKER_LIKE,
        UNTRUSTED_MARKER_LIKE,
      )
      .toArray();
    if (hit !== undefined) return true;
    // 标记跨分块边界：把分块行拼起来再判（只有超大行才分块，少见）。
    const [split] = this.sql
      .exec(
        `SELECT 1 FROM cf_agents_session_messages m
         WHERE m.session_id = ? AND m.id IN (SELECT value FROM json_each(?)) AND m.content_chunks > 0
           AND (m.content || COALESCE((SELECT group_concat(content, '') FROM (
             SELECT c.content FROM cf_agents_session_message_chunks c
             WHERE c.session_id = m.session_id AND c.id = m.id ORDER BY c.idx)), '')) LIKE ?
         LIMIT 1`,
        session,
        json,
        UNTRUSTED_MARKER_LIKE,
      )
      .toArray();
    return split !== undefined;
  }

  /**
   * 从热尾删掉这些行（搬家事务内）：消息行、续行分块、FTS 行、附件引用；引用删光的附件负载一并回收（同 SDK 的 `releaseMessages`）。
   * 不经 Think 的写入口，所以不发事件，在连客户端收到 0 帧。
   */
  deleteRows(session: string, ids: readonly string[]): void {
    const json = JSON.stringify(ids);
    for (const [table, column] of MESSAGE_TABLES) {
      this.sql.exec(
        `DELETE FROM ${table} WHERE session_id = ? AND ${column} IN (SELECT value FROM json_each(?))`,
        session,
        json,
      );
    }
    if (this.tableExists(FTS_TABLE)) {
      this.sql.exec(
        `DELETE FROM ${FTS_TABLE} WHERE session_id = ? AND id IN (SELECT value FROM json_each(?))`,
        session,
        json,
      );
    }
    if (!this.tableExists(ATTACHMENT_REFS)) return;
    const hashes = this.sql
      .exec<{ hash: string }>(
        `SELECT DISTINCT hash FROM ${ATTACHMENT_REFS}
         WHERE session_id = ? AND message_id IN (SELECT value FROM json_each(?))`,
        session,
        json,
      )
      .toArray()
      .map((row) => row.hash);
    if (hashes.length === 0) return;
    this.sql.exec(
      `DELETE FROM ${ATTACHMENT_REFS} WHERE session_id = ? AND message_id IN (SELECT value FROM json_each(?))`,
      session,
      json,
    );
    const orphans = JSON.stringify(hashes);
    const unreferenced = `hash IN (SELECT value FROM json_each(?))
      AND hash NOT IN (SELECT hash FROM ${ATTACHMENT_REFS})`;
    if (this.tableExists(ATTACHMENT_CHUNKS)) {
      this.sql.exec(`DELETE FROM ${ATTACHMENT_CHUNKS} WHERE ${unreferenced}`, orphans);
    }
    if (this.tableExists(ATTACHMENT_META)) {
      this.sql.exec(`DELETE FROM ${ATTACHMENT_META} WHERE ${unreferenced}`, orphans);
    }
  }

  /** 搬家后热尾的第一行断开父指针，成为热尾的根。 */
  detachRoot(session: string, rootId: string): void {
    this.sql.exec(
      "UPDATE cf_agents_session_messages SET parent_id = NULL WHERE session_id = ? AND id = ?",
      session,
      rootId,
    );
  }

  /** 热尾路径首行的父指针还在 = 路径被 SDK 的 `MAX_PATH_DEPTH` 截断了，前面还有行没读到。 */
  hotPathTruncated(session: string, rootId: string): boolean {
    const [row] = this.sql
      .exec<{ parent_id: string | null }>(
        "SELECT parent_id FROM cf_agents_session_messages WHERE session_id = ? AND id = ?",
        session,
        rootId,
      )
      .toArray();
    return row !== undefined && row.parent_id !== null;
  }

  /** 某 session 在 Think 消息表里的行数（staging 探针报告用）。 */
  rowCount(session: string): number {
    return this.sql
      .exec<{
        n: number;
      }>("SELECT COUNT(*) AS n FROM cf_agents_session_messages WHERE session_id = ?", session)
      .one().n;
  }

  /** 这些消息的落盘时间（按 id；找不到的不在结果里）：模型投影给 user 消息挂发送日期用（SIGLA-2020），只读 id 与时间。 */
  sentAtOf(session: string, messageIds: readonly string[]): Map<string, Date> {
    if (messageIds.length === 0) return new Map();
    return new Map(
      this.sql
        .exec<{ id: string; created_at: number }>(
          `SELECT id, created_at FROM cf_agents_session_messages
           WHERE session_id = ? AND id IN (SELECT value FROM json_each(?))`,
          session,
          JSON.stringify(messageIds),
        )
        .toArray()
        .map((row) => [row.id, new Date(row.created_at)]),
    );
  }

  /** 这些 id 里在热尾的那些（skill 硬删清线程副本，ADR-0307 §3.3）。 */
  existingIds(session: string, ids: readonly string[]): string[] {
    if (ids.length === 0) return [];
    return this.sql
      .exec<{ id: string }>(
        `SELECT id FROM cf_agents_session_messages
         WHERE session_id = ? AND id IN (SELECT value FROM json_each(?))`,
        session,
        JSON.stringify(ids),
      )
      .toArray()
      .map((row) => row.id);
  }

  /**
   * 按 id 读热尾的行（user / assistant），主键查询。找不到的 id 不在结果里。续行分块逐行读、在 JS 里拼：DO SQLite 的单个字符串
   * 上限约 2 MB（`SQLITE_TOOBIG`），在 SQL 里 `||` / `group_concat` 拼大消息会失败。
   */
  storedMessages(session: string, messageIds: readonly string[]): StoredTranscriptMessage[] {
    if (messageIds.length === 0) return [];
    return this.sql
      .exec<StoredRow>(
        `SELECT id, role, content, content_chunks, created_at, content_hash
         FROM cf_agents_session_messages
         WHERE session_id = ? AND id IN (SELECT value FROM json_each(?))
           AND role IN ('user', 'assistant')`,
        session,
        JSON.stringify(messageIds),
      )
      .toArray()
      .map((row) => ({
        id: row.id,
        role: row.role,
        createdAt: new Date(row.created_at),
        contentHash: row.content_hash,
        archived: false,
        message: parseStoredMessage(
          row.content_chunks > 0 ? row.content + this.continuationOf(session, row.id) : row.content,
        ),
      }));
  }

  /**
   * 对账：热尾里还没进回读索引、或 `content_hash` 与索引记下的不同的行（user / assistant），至多 `limit` 条，旧的在前。只读 id，原文由
   * `storedMessages` 按批取。归档里的行在搬家前已补齐索引（ADR-0328 §2），不再对账。
   */
  messagesNeedingIndex(botId: string, session: string, limit: number): string[] {
    return this.sql
      .exec<{ id: string }>(
        `SELECT m.id FROM cf_agents_session_messages m
         LEFT JOIN bot_thread_index i ON i.bot_id = ? AND i.message_id = m.id
         WHERE m.session_id = ? AND m.role IN ('user', 'assistant')
           AND (i.rid IS NULL OR i.content_hash IS NOT m.content_hash)
         ORDER BY m.created_at, m.seq LIMIT ?`,
        botId,
        session,
        limit,
      )
      .toArray()
      .map((row) => row.id);
  }

  /** `ids` 里还没进回读索引、或内容变了的行（搬家前置：要搬的行先补齐索引，ADR-0328 §2）。 */
  needingIndexAmong(botId: string, session: string, ids: readonly string[]): string[] {
    if (ids.length === 0) return [];
    return this.sql
      .exec<{ id: string }>(
        `SELECT m.id FROM cf_agents_session_messages m
         LEFT JOIN bot_thread_index i ON i.bot_id = ? AND i.message_id = m.id
         WHERE m.session_id = ? AND m.id IN (SELECT value FROM json_each(?))
           AND m.role IN ('user', 'assistant')
           AND (i.rid IS NULL OR i.content_hash IS NOT m.content_hash)`,
        botId,
        session,
        JSON.stringify(ids),
      )
      .toArray()
      .map((row) => row.id);
  }

  /**
   * connector 内容留存（SIGLA-2398，ADR-0299 §2 §3）：热尾里含这些 tool 调用的 assistant 行（按 `toolCallId` 在原文里粗筛，含续行分块；
   * 调用方拿到整条消息后再按 tool part 精确比对）。`windows` = 每个调用的落盘时刻窗口（毫秒）：调用 id 由服务商生成、不保证唯一，相隔更远
   * 的轮次里同 id 的 tool part 不受牵连。
   */
  messagesWithToolCalls(
    session: string,
    windows: readonly { readonly id: string; readonly from: number; readonly to: number }[],
  ): string[] {
    if (windows.length === 0) return [];
    return this.sql
      .exec<{ id: string }>(
        `SELECT DISTINCT m.id FROM cf_agents_session_messages m, json_each(?) t
         WHERE m.session_id = ? AND m.role = 'assistant'
           AND m.created_at BETWEEN json_extract(t.value, '$.from') AND json_extract(t.value, '$.to')
           AND (instr(m.content, json_extract(t.value, '$.id')) > 0 OR EXISTS (
             SELECT 1 FROM cf_agents_session_message_chunks c
             WHERE c.session_id = m.session_id AND c.id = m.id
               AND instr(c.content, json_extract(t.value, '$.id')) > 0))`,
        JSON.stringify(windows),
        session,
      )
      .toArray()
      .map((row) => row.id);
  }

  private continuationOf(session: string, id: string): string {
    return this.sql
      .exec<{ content: string }>(
        "SELECT content FROM cf_agents_session_message_chunks WHERE session_id = ? AND id = ? ORDER BY idx",
        session,
        id,
      )
      .toArray()
      .map((row) => row.content)
      .join("");
  }

  private tableExists(name: string): boolean {
    return this.sql.exec("SELECT 1 FROM sqlite_master WHERE name = ?", name).toArray().length > 0;
  }
}

/** 落盘 JSON → 回读视角的消息；形状不对 / JSON 坏了 → null。 */
export function parseStoredMessage(json: string): StoredTranscriptMessage["message"] {
  try {
    return storedMessageOf(JSON.parse(json));
  } catch {
    return null;
  }
}

/** 已解析的消息对象 → 回读视角；形状不对 → null（归档正文读回来也走它）。 */
export function storedMessageOf(value: unknown): StoredTranscriptMessage["message"] {
  if (typeof value !== "object" || value === null) return null;
  const { role, parts, metadata } = value as {
    role?: unknown;
    parts?: unknown;
    metadata?: unknown;
  };
  if (typeof role !== "string" || !Array.isArray(parts)) return null;
  return { role, parts, metadata };
}
