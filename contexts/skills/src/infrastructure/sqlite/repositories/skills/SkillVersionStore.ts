import { parseTaintSources, type SkillOrigin, type TaintSource } from "@sigla/agent-tooling";
import { fromFlag, isoTime, toFlag } from "@sigla/do-sqlite";

import { SKILL_BODY_PATH } from "../../../../domain/skills/content/skillContent";
import { EMPTY_SKILL_PASSTHROUGH } from "../../../../domain/skills/content/skillPassthrough";
import { isOfficialSkillName } from "../../../../domain/skills/official/officialSkills";
import { skillVersionsToPrune } from "../../../../domain/skills/skillHistory";
import type { SkillDetail, SkillVersionSummary } from "../../../../domain/skills/skillProtocol";
import {
  skillInitiallyEnabled,
  skillWriteAutoDisables,
} from "../../../../domain/skills/skillRules";
import { skillTrustOf, skillVersionTaint } from "../../../../domain/skills/skillTrust";
import type { RepositoryContext } from "../context";
import type { SkillRecords } from "./SkillRecords";
import { mustHash } from "./skillRows";
import { StorageQuotaRollback, type SkillStorageQuota } from "./SkillStorageQuota";
import type {
  SkillCatalogDescriptionWrite,
  SkillRestoreWrite,
  SkillVersionWrite,
  SkillWriteOutcome,
  SkillWriteRejection,
  VersionPayload,
} from "./skillStoreTypes";

/** Skill 版本写入（ADR-0307 §3.1）：单一写入口（编辑器 / 导入 / 复制 / bot 自写）、恢复与级联撤销的复制版本、History 元数据。 */
export class SkillVersionStore {
  private readonly ctx: RepositoryContext;
  private readonly quota: SkillStorageQuota;
  private readonly records: SkillRecords;

  constructor(ctx: RepositoryContext, quota: SkillStorageQuota, records: SkillRecords) {
    this.ctx = ctx;
    this.quota = quota;
    this.records = records;
  }

  /**
   * 编辑器保存（新建 / 编辑）与导入（新建 / 覆盖同名）：内容没变不出版本。新建时编辑器写的启用，导入的停用（§2「导入一律停用」）。
   */
  writeVersion(input: SkillVersionWrite): SkillWriteOutcome {
    const bodyChars = [...input.draft.body].length;
    const contentChars = input.draft.references.reduce(
      (sum, reference) => sum + [...reference.content].length,
      bodyChars,
    );
    return this.commit(input.skillId ?? null, input.baseVersion, () => ({
      name: input.draft.name,
      title: input.draft.title === "" ? null : input.draft.title,
      description: input.draft.description,
      requiredConnectionsJson: JSON.stringify(input.draft.requiredConnections),
      passthroughJson: JSON.stringify(input.draft.passthrough ?? EMPTY_SKILL_PASSTHROUGH),
      contentHash: input.contentHash,
      contentChars,
      files: [
        { path: SKILL_BODY_PATH, text: input.draft.body, hash: input.bodyHash },
        ...input.draft.references.map((reference) => ({
          path: reference.path,
          text: reference.content,
          hash: mustHash(input.referenceHashes, reference.path),
        })),
      ],
      origin: input.origin,
      actor: input.actor ?? null,
      changeNote: input.changeNote,
      // 信任按通道（§5.1）：编辑器写入不带污染、导入带 `skill_import`；谱系传递——并入父版本（所有者手改不可信 skill 仍不可信）
      taintSources: input.writtenTaint,
      inheritParentTaint: true,
      scanJson: JSON.stringify(input.scan),
      derivedFromJson: JSON.stringify(input.derivedFrom ?? []),
      restoredFrom: null,
      catalogDescription: input.catalogDescription ?? null,
    }));
  }

  /**
   * 恢复（§7.3）：把仍有内容的旧版本复制成新版本（`origin = restore`、`restoredFrom`、父版本 = 当前版本），不移动指针。污染来源与派生自
   * **直接复制目标版本**，不并入父版本——回到旧的可信版本即恢复可信。内容寻址：复用目标版本的 blob，不另写内容。
   */
  restoreVersion(input: SkillRestoreWrite): SkillWriteOutcome {
    return this.copyVersion(input, { origin: "restore", changeNote: null });
  }

  /**
   * 把仍有内容的旧版本复制成新版本：恢复（`restoredFrom` = 目标）与级联撤销（§7.4，`origin = cascade_revoke`、Change note 自动填）共用。信任
   * 与派生自直接复制目标版本（§7.3）。
   */
  copyVersion(
    input: SkillRestoreWrite,
    as:
      | { readonly origin: "restore"; readonly changeNote: null }
      | { readonly origin: "cascade_revoke"; readonly changeNote: string },
  ): SkillWriteOutcome {
    return this.commit(input.skillId, input.baseVersion, () => {
      const [target] = this.ctx.storage.sql
        .exec<{
          name: string;
          title: string | null;
          description: string;
          required_connections_json: string;
          passthrough_json: string;
          content_hash: string;
          content_chars: number;
          taint_sources_json: string;
          derived_from_json: string;
          scan_json: string | null;
        }>(
          `SELECT name, title, description, required_connections_json, passthrough_json, content_hash, content_chars,
             taint_sources_json, derived_from_json, scan_json
           FROM skill_versions WHERE skill_id = ? AND version = ? AND content_pruned = 0`,
          input.skillId,
          input.version,
        )
        .toArray();
      if (target === undefined) return null;
      return {
        name: target.name,
        title: target.title,
        description: target.description,
        requiredConnectionsJson: target.required_connections_json,
        passthroughJson: target.passthrough_json,
        contentHash: target.content_hash,
        contentChars: target.content_chars,
        files: this.ctx.storage.sql
          .exec<{ path: string; blob_hash: string }>(
            `SELECT path, blob_hash FROM skill_version_files WHERE skill_id = ? AND version = ?`,
            input.skillId,
            input.version,
          )
          .toArray()
          .map((row) => ({ path: row.path, hash: row.blob_hash })),
        origin: as.origin,
        actor: null,
        changeNote: as.changeNote,
        // 恢复版本的污染来源直接复制目标版本、不并入父版本（§7.3）；扫描结论随内容一起复制
        taintSources: parseTaintSources(JSON.parse(target.taint_sources_json)),
        inheritParentTaint: false,
        scanJson: target.scan_json,
        derivedFromJson: target.derived_from_json,
        // 版本表 CHECK：只有 `restore` 记 `restored_from`；撤销出的版本复制的是哪版由 hash 与 Change note 可查
        restoredFrom: as.origin === "restore" ? input.version : null,
        catalogDescription: null,
      };
    });
  }

  /**
   * 单一写入口（ADR-0307 §3.1）：一个 `transactionSync` 里 `baseVersion` 检查 → 配额（数量 / 当前内容）→ 内容寻址写 blob → 版本 + 清单 →
   * 当前版本 → 本 skill 保留裁剪（§7.2）→ 物理存储（超限全库从旧到新裁非保护版本，仍超且本次是增长即整体回滚拒写）。`payload` 在事务里、
   * `baseVersion` 过后才取（恢复要读目标版本）；返回 null = 目标版本没有内容可复制。
   */
  private commit(
    skillId: string | null,
    baseVersion: number | undefined,
    payload: () => VersionPayload | null,
  ): SkillWriteOutcome {
    try {
      return this.ctx.storage.transactionSync((): SkillWriteOutcome =>
        this.commitInTransaction(skillId, baseVersion, payload),
      );
    } catch (error) {
      if (error instanceof StorageQuotaRollback) {
        return { ok: false, error: "skill_quota_exceeded", quota: error.quota };
      }
      throw error;
    }
  }

  private commitInTransaction(
    skillId: string | null,
    baseVersion: number | undefined,
    payload: () => VersionPayload | null,
  ): SkillWriteOutcome {
    const now = isoTime(this.ctx.now());
    const existing = skillId === null ? null : this.records.get(skillId);
    if (skillId !== null && existing === null) return { ok: false, error: "skill_not_found" };
    if (existing !== null && baseVersion !== existing.currentVersion) {
      return {
        ok: false,
        error: "skill_changed",
        currentVersion: existing.currentVersion,
        current: existing,
      };
    }
    const write = payload();
    if (write === null) return { ok: false, error: "skill_version_unavailable" };
    if (existing !== null && this.contentHashOf(existing) === write.contentHash) {
      return { ok: true, skill: existing, versionCreated: false, autoDisabled: false };
    }
    const rejected = this.writeRejection(write, existing);
    if (rejected !== null) return rejected;

    const storageBefore = this.quota.storageBytes();
    const id = existing?.skillId ?? this.ctx.newId();
    const version = existing === null ? 1 : this.maxVersion(id) + 1;
    const taint =
      write.inheritParentTaint && existing !== null
        ? skillVersionTaint(existing.taintSources, write.taintSources)
        : [...write.taintSources];
    const trust = skillTrustOf(taint);
    if (existing === null) this.insertSkill(id, write, trust, now);
    this.insertVersion({
      id,
      version,
      parent: existing?.currentVersion ?? null,
      write,
      taint,
      now,
    });
    this.settleStorage(id, version, existing, write.contentChars, storageBefore);
    if (write.catalogDescription !== null) {
      this.writeCatalogDescription(id, write.catalogDescription, now);
    }
    // §7.6 不变量 1（覆盖导入、恢复到不可信版本、bot 在污染 Run 里改）：同一事务自动停用
    const autoDisabled =
      existing !== null &&
      skillWriteAutoDisables({
        wasEnabled: existing.enabled,
        trust,
        ownerCatalogDescription: this.records.hasOwnerCatalogDescription(id),
      }) &&
      this.records.disable(id, "untrusted_without_catalog_description", now);
    return { ok: true, skill: this.records.get(id)!, versionCreated: true, autoDisabled };
  }

  /** 撞名（含官方 key 命名空间，ADR-0307 §2 / §10）与配额（§3.2）：本就叫这个名字的存量 skill 原名照常改内容。 */
  private writeRejection(
    write: VersionPayload,
    existing: SkillDetail | null,
  ): SkillWriteRejection | null {
    if (this.nameTaken(write.name, existing?.skillId ?? null)) {
      return { ok: false, error: "name_taken" };
    }
    if (
      isOfficialSkillName(write.name) &&
      existing?.name.toLowerCase() !== write.name.toLowerCase()
    ) {
      return { ok: false, error: "name_taken" };
    }
    return this.quota.quotaRejection(existing, write.contentChars);
  }

  /**
   * 新建的 skill 行：初始启停按 {@link skillInitiallyEnabled}（编辑器 / 复制可信即启用，导入一律停用，不可信停用——除非确认卡上补了目录描述）。
   * 目录描述缺省为空（§5.3）。bot 自写新建（§8）：可见范围 = 仅写它的 bot。
   */
  private insertSkill(
    id: string,
    write: VersionPayload,
    trust: "trusted" | "untrusted",
    now: string,
  ): void {
    const sql = this.ctx.storage.sql;
    // 复制版本（恢复 / 级联撤销）只发生在已有 skill 上：新建只来自单一写入口的四种通道
    const origin =
      write.origin === "restore" || write.origin === "cascade_revoke" ? null : write.origin;
    if (origin === null) throw new Error(`cannot create a skill from ${write.origin}`);
    sql.exec(
      `INSERT INTO skill_entries (skill_id, kind, name, current_version, enabled, scope_mode, created_at, updated_at)
       VALUES (?, 'owned', ?, 1, ?, ?, ?, ?)`,
      id,
      write.name,
      toFlag(
        skillInitiallyEnabled({
          origin,
          trust,
          catalogDescriptionGiven: write.catalogDescription !== null,
        }),
      ),
      write.actor === null ? "all_bots" : "bots",
      now,
      now,
    );
    if (write.actor !== null) {
      sql.exec(
        `INSERT INTO skill_bot_scopes (skill_id, bot_id) VALUES (?, ?)`,
        id,
        write.actor.botId,
      );
    }
  }

  /** 内容寻址写 blob → 版本行 + 清单 → 当前版本指针（新建的指针已在 1）。 */
  private insertVersion(input: {
    readonly id: string;
    readonly version: number;
    readonly parent: number | null;
    readonly write: VersionPayload;
    readonly taint: readonly TaintSource[];
    readonly now: string;
  }): void {
    const { id, version, parent, write, taint, now } = input;
    const sql = this.ctx.storage.sql;
    for (const file of write.files) {
      if (file.text === undefined) continue;
      sql.exec(
        `INSERT OR IGNORE INTO skill_blobs (hash, text, chars, bytes) VALUES (?, ?, ?, ?)`,
        file.hash,
        file.text,
        [...file.text].length,
        new TextEncoder().encode(file.text).byteLength,
      );
    }
    sql.exec(
      `INSERT INTO skill_versions (skill_id, version, parent_version, origin, actor_kind, actor_bot_id, actor_bot_name,
         actor_run_id, actor_thread_id, name, title, description, content_hash, content_chars, required_connections_json,
         passthrough_json, taint_sources_json, derived_from_json, restored_from, change_note, scan_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      version,
      parent,
      write.origin,
      write.actor === null ? "owner" : "bot",
      write.actor?.botId ?? null,
      write.actor?.botName ?? null,
      write.actor?.runId ?? null,
      write.actor?.threadId ?? null,
      write.name,
      write.title,
      write.description,
      write.contentHash,
      write.contentChars,
      write.requiredConnectionsJson,
      write.passthroughJson,
      JSON.stringify(taint),
      write.derivedFromJson,
      write.restoredFrom,
      write.changeNote,
      write.scanJson,
      now,
    );
    for (const file of write.files) {
      sql.exec(
        `INSERT INTO skill_version_files (skill_id, version, path, blob_hash) VALUES (?, ?, ?, ?)`,
        id,
        version,
        file.path,
        file.hash,
      );
    }
    if (parent !== null) {
      sql.exec(
        `UPDATE skill_entries SET name = ?, current_version = ?, updated_at = ? WHERE skill_id = ?`,
        write.name,
        version,
        now,
        id,
      );
    }
  }

  /** 本 skill 保留裁剪（§7.2）+ 物理存储（§3.2，仍超且本次增长即抛回滚）。 */
  private settleStorage(
    id: string,
    version: number,
    existing: SkillDetail | null,
    contentChars: number,
    storageBefore: number,
  ): void {
    for (const pruned of skillVersionsToPrune(this.quota.retentionOf(id), version)) {
      this.quota.pruneVersion(id, pruned);
    }
    const previousChars = existing === null ? 0 : this.quota.contentCharsOf(existing);
    this.quota.enforceStorage({
      grows: existing === null || contentChars > previousChars,
      usedBefore: storageBefore,
    });
  }

  /** 确认卡上补的目录描述（SIGLA-2490）：先于不变量 1 落下，填了即保持启用；记一条所有者级审计（只记 SHA-256，§7.5）。 */
  private writeCatalogDescription(
    id: string,
    description: SkillCatalogDescriptionWrite,
    now: string,
  ): void {
    this.ctx.storage.sql.exec(
      `UPDATE skill_entries SET catalog_description = ?, catalog_description_by_owner = 1 WHERE skill_id = ?`,
      description.text,
      id,
    );
    this.records.audit(
      {
        skillId: id,
        field: "catalog_description",
        catalogDescriptionSha256: description.sha256,
        actor: "owner",
      },
      now,
    );
  }

  /** History tab（§7.1）：全部版本元数据，新的在前（被裁的也在，标「内容已清理」）。skill 不存在 → null。 */
  versions(skillId: string): SkillVersionSummary[] | null {
    if (this.records.get(skillId) === null) return null;
    return this.ctx.storage.sql
      .exec<{
        version: number;
        parent_version: number | null;
        origin: SkillOrigin;
        actor_kind: "owner" | "bot";
        actor_bot_id: string | null;
        actor_bot_name: string | null;
        actor_thread_id: string | null;
        created_at: string;
        change_note: string | null;
        taint_sources_json: string;
        restored_from: number | null;
        content_pruned: number;
      }>(
        `SELECT v.version, v.parent_version, v.origin, v.actor_kind, v.actor_bot_id, v.actor_bot_name, v.actor_thread_id, v.created_at,
           v.change_note, v.taint_sources_json, v.restored_from, v.content_pruned
         FROM skill_versions v WHERE v.skill_id = ? ORDER BY v.version DESC`,
        skillId,
      )
      .toArray()
      .map((row) => ({
        version: row.version,
        parentVersion: row.parent_version,
        origin: row.origin,
        actor:
          row.actor_kind === "bot" && row.actor_bot_id !== null
            ? {
                kind: "bot",
                botId: row.actor_bot_id,
                botName: row.actor_bot_name,
                // 写它的线程还在 = 该 bot 还在且线程 id 是它现在的线程（没记线程 id 的按 bot 在不在判）
                conversationDeleted: !this.records.host.conversationAlive(
                  row.actor_bot_id,
                  row.actor_thread_id,
                ),
              }
            : { kind: "owner" },
        createdAt: row.created_at,
        changeNote: row.change_note,
        trust: skillTrustOf(parseTaintSources(JSON.parse(row.taint_sources_json))),
        restoredFrom: row.restored_from,
        contentPruned: fromFlag(row.content_pruned),
      }));
  }

  /** 本所有者自 `since`（ISO）以来 bot 自写出的版本数（§8 频率：滚动 24 h 自动写计数）。 */
  botWritesSince(since: string): number {
    return this.ctx.storage.sql
      .exec<{ n: number }>(
        `SELECT COUNT(*) AS n FROM skill_versions WHERE origin = 'bot_write' AND created_at >= ?`,
        since,
      )
      .one().n;
  }

  private contentHashOf(skill: SkillDetail): string | null {
    const [row] = this.ctx.storage.sql
      .exec<{ content_hash: string }>(
        `SELECT content_hash FROM skill_versions WHERE skill_id = ? AND version = ?`,
        skill.skillId,
        skill.currentVersion,
      )
      .toArray();
    return row?.content_hash ?? null;
  }

  private nameTaken(name: string, exceptSkillId: string | null): boolean {
    // `name` 列 COLLATE NOCASE：比较不分大小写
    return this.ctx.storage.sql
      .exec<{ skill_id: string }>(`SELECT skill_id FROM skill_entries WHERE name = ?`, name)
      .toArray()
      .some((row) => row.skill_id !== exceptSkillId);
  }

  private maxVersion(skillId: string): number {
    const [row] = this.ctx.storage.sql
      .exec<{ version: number | null }>(
        `SELECT MAX(version) AS version FROM skill_versions WHERE skill_id = ?`,
        skillId,
      )
      .toArray();
    return row?.version ?? 0;
  }
}
