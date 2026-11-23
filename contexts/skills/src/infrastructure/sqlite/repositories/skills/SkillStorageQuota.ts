import { fromFlag } from "@sigla/do-sqlite";

import {
  skillProtectedVersions,
  type SkillRetentionVersion,
} from "../../../../domain/skills/skillHistory";
import {
  SKILL_CONTENT_CHARS_LIMIT,
  SKILL_COUNT_LIMIT,
  type SkillDetail,
  type SkillLibraryUsage,
  type SkillQuotaExceeded,
} from "../../../../domain/skills/skillProtocol";
import type { RepositoryContext } from "../context";
import type { SkillWriteRejection } from "./skillStoreTypes";

/** 物理存储裁完仍超限：抛出让 `transactionSync` 整体回滚（写、裁剪一起撤销），外层转成拒写。 */
export class StorageQuotaRollback extends Error {
  readonly quota: SkillQuotaExceeded;

  constructor(quota: SkillQuotaExceeded) {
    super("skill storage quota exceeded");
    this.quota = quota;
  }
}

/** Skill 库容量（ADR-0307 §3.2 / §7.2）：数量与当前内容配额、物理存储裁剪与回滚、保留裁剪。须在调用方事务里调。 */
export class SkillStorageQuota {
  private readonly ctx: RepositoryContext;
  private readonly storageBytesLimit: number;

  constructor(ctx: RepositoryContext, storageBytesLimit: number) {
    this.ctx = ctx;
    this.storageBytesLimit = storageBytesLimit;
  }

  /** 库页容量行（§3.2）：所有者 skill 数量与当前内容总量（物理存储不对所有者显示）。 */
  usage(): SkillLibraryUsage {
    return {
      count: this.ownedCount(),
      countLimit: SKILL_COUNT_LIMIT,
      contentChars: this.currentContentChars(),
      contentCharsLimit: SKILL_CONTENT_CHARS_LIMIT,
    };
  }

  contentCharsOf(skill: SkillDetail): number {
    const [row] = this.ctx.storage.sql
      .exec<{ content_chars: number }>(
        `SELECT content_chars FROM skill_versions WHERE skill_id = ? AND version = ?`,
        skill.skillId,
        skill.currentVersion,
      )
      .toArray();
    return row?.content_chars ?? 0;
  }

  /** 配额（§3.2）：超额一律拒写，不自动删 / 停用任何 skill；改小永远允许。 */
  quotaRejection(existing: SkillDetail | null, contentChars: number): SkillWriteRejection | null {
    if (existing === null) {
      const used = this.ownedCount();
      if (used + 1 > SKILL_COUNT_LIMIT) {
        return {
          ok: false,
          error: "skill_quota_exceeded",
          quota: { kind: "count", limit: SKILL_COUNT_LIMIT, used, needed: 1 },
        };
      }
    }
    const used = this.currentContentChars();
    const previous = existing === null ? 0 : this.contentCharsOf(existing);
    if (contentChars > previous && used - previous + contentChars > SKILL_CONTENT_CHARS_LIMIT) {
      return {
        ok: false,
        error: "skill_quota_exceeded",
        quota: {
          kind: "content_chars",
          limit: SKILL_CONTENT_CHARS_LIMIT,
          used,
          needed: contentChars - previous,
        },
      };
    }
    return null;
  }

  private ownedCount(): number {
    const [row] = this.ctx.storage.sql
      .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM skill_entries WHERE kind = 'owned'`)
      .toArray();
    return row?.n ?? 0;
  }

  private currentContentChars(): number {
    const [row] = this.ctx.storage.sql
      .exec<{ chars: number | null }>(
        `SELECT SUM(v.content_chars) AS chars FROM skill_entries s
         JOIN skill_versions v ON v.skill_id = s.skill_id AND v.version = s.current_version
         WHERE s.kind = 'owned'`,
      )
      .toArray();
    return row?.chars ?? 0;
  }

  storageBytes(): number {
    const [row] = this.ctx.storage.sql
      .exec<{ bytes: number | null }>(`SELECT SUM(bytes) AS bytes FROM skill_blobs`)
      .toArray();
    return row?.bytes ?? 0;
  }

  retentionOf(skillId: string): SkillRetentionVersion[] {
    return this.ctx.storage.sql
      .exec<{ version: number; taint_sources_json: string; content_pruned: number }>(
        `SELECT version, taint_sources_json, content_pruned FROM skill_versions WHERE skill_id = ?`,
        skillId,
      )
      .toArray()
      .map((row) => ({
        version: row.version,
        trusted: row.taint_sources_json === "[]",
        pruned: fromFlag(row.content_pruned),
      }));
  }

  /**
   * 裁一个版本（§7.2 / §3.3）：只删内容——清单行删掉、置 `content_pruned`，元数据留到 skill 硬删；清单删后不再被任何版本引用的 blob 同事务
   * 回收（共享 blob 不误删）。
   */
  pruneVersion(skillId: string, version: number): void {
    const sql = this.ctx.storage.sql;
    const hashes = sql
      .exec<{ blob_hash: string }>(
        `SELECT blob_hash FROM skill_version_files WHERE skill_id = ? AND version = ?`,
        skillId,
        version,
      )
      .toArray()
      .map((row) => row.blob_hash);
    sql.exec(
      `DELETE FROM skill_version_files WHERE skill_id = ? AND version = ?`,
      skillId,
      version,
    );
    sql.exec(
      `UPDATE skill_versions SET content_pruned = 1 WHERE skill_id = ? AND version = ?`,
      skillId,
      version,
    );
    sql.exec(
      `DELETE FROM skill_blobs WHERE hash IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (SELECT 1 FROM skill_version_files f WHERE f.blob_hash = skill_blobs.hash)`,
      JSON.stringify(hashes),
    );
  }

  /**
   * 物理存储（§3.2）：超限时全库按时间从旧到新裁非保护版本的内容（低于每 skill 20 版也照裁），直到回到线内。裁完仍超、且本次写入让内容变多
   * → 抛出回滚整个事务；改小永远允许（只裁，不拒）。
   */
  enforceStorage(write: { readonly grows: boolean; readonly usedBefore: number }): void {
    let total = this.storageBytes();
    if (total <= this.storageBytesLimit) return;
    const protectedBySkill = new Map<string, Set<number>>();
    const protectedOf = (skillId: string, current: number) => {
      let set = protectedBySkill.get(skillId);
      if (set === undefined) {
        set = skillProtectedVersions(this.retentionOf(skillId), current);
        protectedBySkill.set(skillId, set);
      }
      return set;
    };
    const candidates = this.ctx.storage.sql
      .exec<{ skill_id: string; version: number; current_version: number }>(
        `SELECT v.skill_id, v.version, s.current_version FROM skill_versions v
         JOIN skill_entries s ON s.skill_id = v.skill_id
         WHERE v.content_pruned = 0 AND s.kind = 'owned'
         ORDER BY v.created_at, v.skill_id, v.version`,
      )
      .toArray()
      .filter((row) => !protectedOf(row.skill_id, row.current_version).has(row.version));
    for (const row of candidates) {
      if (total <= this.storageBytesLimit) return;
      this.pruneVersion(row.skill_id, row.version);
      total = this.storageBytes();
    }
    if (total > this.storageBytesLimit && write.grows) {
      throw new StorageQuotaRollback({
        kind: "storage_bytes",
        limit: this.storageBytesLimit,
        used: write.usedBefore,
        needed: Math.max(0, total - write.usedBefore),
      });
    }
  }
}
