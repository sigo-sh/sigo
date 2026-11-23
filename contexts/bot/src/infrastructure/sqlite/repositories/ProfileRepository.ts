import { isoTime } from "@sigla/do-sqlite";

import {
  PROFILE_ENTRY_MAX_LENGTH,
  PROFILE_MAX_INACTIVE_ENTRIES,
  type ProfileEntry,
} from "../../../domain/entities/bot";
import type { ProfileEntrySource } from "../../../domain/value-objects/enums";
import type { RepositoryContext } from "./context";

type ProfileRow = {
  entry_id: string;
  body: string;
  source: ProfileEntrySource;
  source_bot_id: string | null;
  source_run_id: string | null;
  source_message_id: string | null;
  revision: number;
  superseded_by: string | null;
  inactive_at: string | null;
  created_at: string;
  updated_at: string;
};

const COLUMNS = `entry_id, body, source, source_bot_id, source_run_id, source_message_id, revision, superseded_by,
  inactive_at, created_at, updated_at`;

export class ProfileLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileLimitError";
  }
}

/** bot 写的条目来自哪里；用户写的全是 null。 */
export interface ProfileEntryOrigin {
  readonly source: ProfileEntrySource;
  readonly sourceBotId: string | null;
  readonly sourceRunId: string | null;
  readonly sourceMessageId: string | null;
}

/**
 * 画像条目（SIGLA-1648 §1.3，SIGLA-2022 起软失效）：≤ 280 字 DDL 也有 CHECK 兜底；额度（条数 + token）在应用层判。这里每个写方法都是
 * 单条 SQL 或一个事务，「按版本」的写（`expectedRevision`）对不上即不写、回 null / false，由调用方报 `entry_changed`。
 */
export class ProfileRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 在效条目，按 `updated_at` 排：注入 system prompt 时照此顺序全量拼接。 */
  listActive(): ProfileEntry[] {
    return this.ctx.storage.sql
      .exec<ProfileRow>(
        `SELECT ${COLUMNS} FROM bot_profile_entries WHERE inactive_at IS NULL ORDER BY updated_at, entry_id`,
      )
      .toArray()
      .map(toEntry);
  }

  /** 含失效条目。 */
  get(entryId: string): ProfileEntry | null {
    const [row] = this.ctx.storage.sql
      .exec<ProfileRow>(`SELECT ${COLUMNS} FROM bot_profile_entries WHERE entry_id = ?`, entryId)
      .toArray();
    return row === undefined ? null : toEntry(row);
  }

  add(body: string, origin: ProfileEntryOrigin): ProfileEntry {
    assertBody(body);
    const at = isoTime(this.ctx.now());
    const entryId = this.ctx.newId();
    const user = origin.source === "user";
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_profile_entries (entry_id, body, source, source_bot_id, source_run_id, source_message_id, created_at,
         updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      entryId,
      body,
      origin.source,
      user ? null : origin.sourceBotId,
      user ? null : origin.sourceRunId,
      user ? null : origin.sourceMessageId,
      at,
      at,
    );
    this.pruneInactive();
    return this.get(entryId)!;
  }

  /**
   * 替换：新条目落库，旧条目（须仍在效、仍是 `expectedRevision` 那一版）软失效并记 `superseded_by`。旧条目对不上 → null，什么都不写。
   */
  replace(
    entryId: string,
    expectedRevision: number,
    body: string,
    origin: ProfileEntryOrigin,
  ): ProfileEntry | null {
    assertBody(body);
    return this.ctx.storage.transactionSync(() => {
      if (!this.isActiveAt(entryId, expectedRevision)) return null;
      const added = this.add(body, origin);
      this.ctx.storage.sql.exec(
        `UPDATE bot_profile_entries SET inactive_at = ?, superseded_by = ? WHERE entry_id = ?`,
        isoTime(this.ctx.now()),
        added.entryId,
        entryId,
      );
      this.pruneInactive();
      return added;
    });
  }

  /** 让一条在效且仍是 `expectedRevision` 那一版的条目失效（退役 / 撤销新增）。对不上 → false。 */
  deactivate(entryId: string, expectedRevision: number): boolean {
    const changed =
      this.ctx.storage.sql
        .exec<{ entry_id: string }>(
          `UPDATE bot_profile_entries SET inactive_at = ?
           WHERE entry_id = ? AND revision = ? AND inactive_at IS NULL
           RETURNING entry_id`,
          isoTime(this.ctx.now()),
          entryId,
          expectedRevision,
        )
        .toArray().length > 0;
    if (changed) this.pruneInactive();
    return changed;
  }

  /**
   * 撤销替换：新条目（仍在效、仍是 `newRevision`）失效，旧条目（仍是被它替换的那一版失效态）恢复在效。任一对不上 → false，什么都不写。
   */
  revertReplace(newEntryId: string, newRevision: number, oldEntryId: string): boolean {
    return this.ctx.storage.transactionSync(() => {
      const old = this.get(oldEntryId);
      if (old === null || old.supersededBy !== newEntryId) return false;
      if (!this.isActiveAt(newEntryId, newRevision)) return false;
      // 先恢复旧条目再让新条目失效：反过来的话，失效时的清理可能正好删掉还处在失效态的旧条目
      this.restore(oldEntryId, old.revision);
      return this.deactivate(newEntryId, newRevision);
    });
  }

  /** 把一条失效、仍是 `expectedRevision` 那一版的条目恢复在效（撤销退役）。对不上 → false。 */
  restore(entryId: string, expectedRevision: number): boolean {
    return (
      this.ctx.storage.sql
        .exec<{ entry_id: string }>(
          `UPDATE bot_profile_entries SET inactive_at = NULL, superseded_by = NULL
           WHERE entry_id = ? AND revision = ? AND inactive_at IS NOT NULL
           RETURNING entry_id`,
          entryId,
          expectedRevision,
        )
        .toArray().length > 0
    );
  }

  /**
   * 用户手动改写（SIGLA-1658）：改过的条目归用户——`source` 改为 `user`、来源清空，`revision` +1。只改在效条目。
   * 返回改后的条目；不存在 / 已失效 → null。
   */
  update(entryId: string, body: string): ProfileEntry | null {
    assertBody(body);
    const [row] = this.ctx.storage.sql
      .exec<ProfileRow>(
        `UPDATE bot_profile_entries SET body = ?, source = 'user', source_bot_id = NULL, source_run_id = NULL,
           source_message_id = NULL, revision = revision + 1, updated_at = ?
         WHERE entry_id = ? AND inactive_at IS NULL
         RETURNING ${COLUMNS}`,
        body,
        isoTime(this.ctx.now()),
        entryId,
      )
      .toArray();
    return row === undefined ? null : toEntry(row);
  }

  /**
   * 硬删一条在效条目，连同它的失效链（被它替换掉的旧版本，逐级往前）：不留墓碑（ADR-0242 §13）。删掉返回 true；不存在 / 已失效 → false。
   */
  remove(entryId: string): boolean {
    if (this.get(entryId)?.inactiveAt !== null) return false;
    this.ctx.storage.sql.exec(
      `WITH RECURSIVE chain(id) AS (
         SELECT ?
         UNION
         SELECT p.entry_id FROM bot_profile_entries p JOIN chain c ON p.superseded_by = c.id
       )
       DELETE FROM bot_profile_entries WHERE entry_id IN (SELECT id FROM chain)`,
      entryId,
    );
    return true;
  }

  private isActiveAt(entryId: string, revision: number): boolean {
    const entry = this.get(entryId);
    return entry !== null && entry.inactiveAt === null && entry.revision === revision;
  }

  /** 失效条目只留最近 {@link PROFILE_MAX_INACTIVE_ENTRIES} 条（写入时清理）。 */
  private pruneInactive(): void {
    this.ctx.storage.sql.exec(
      `DELETE FROM bot_profile_entries WHERE entry_id IN (
         SELECT entry_id FROM bot_profile_entries WHERE inactive_at IS NOT NULL
         ORDER BY inactive_at DESC, entry_id DESC LIMIT -1 OFFSET ?
       )`,
      PROFILE_MAX_INACTIVE_ENTRIES,
    );
  }
}

function assertBody(body: string): void {
  // 按码点计长，与 SQLite `length(TEXT)` 同口径（emoji 算 1 字，不按 UTF-16 码元算 2）。
  const length = [...body].length;
  if (length < 1 || length > PROFILE_ENTRY_MAX_LENGTH) {
    throw new ProfileLimitError(`profile entry must be 1~${PROFILE_ENTRY_MAX_LENGTH} chars`);
  }
}

function toEntry(row: ProfileRow): ProfileEntry {
  return {
    entryId: row.entry_id,
    body: row.body,
    source: row.source,
    sourceBotId: row.source_bot_id,
    sourceRunId: row.source_run_id,
    sourceMessageId: row.source_message_id,
    revision: row.revision,
    supersededBy: row.superseded_by,
    inactiveAt: row.inactive_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
