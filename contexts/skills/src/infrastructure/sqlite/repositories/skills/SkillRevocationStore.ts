import { parseTaintSources, type SkillOrigin } from "@sigla/agent-tooling";
import { fromFlag, isoTime } from "@sigla/do-sqlite";

import type { SkillDeletedAudit } from "../../../../domain/skills/skillAudit";
import {
  parseSkillDerivations,
  sameSkillRevocation,
  skillCascadeChangeNote,
  skillLineageVersions,
  solveSkillRevocation,
  type SkillLineageSkill,
  type SkillLineageVersion,
  type SkillRevocationAudit,
  type SkillRevocationRoot,
  type SkillRevocationStep,
  type SkillRevocationStepView,
} from "../../../../domain/skills/skillLineage";
import type { SkillHardDeleted } from "../../../../domain/skills/skillProtocol";
import type { RepositoryContext } from "../context";
import type { SkillRecords } from "./SkillRecords";
import type { SkillRevocationOutcome } from "./skillStoreTypes";
import type { SkillVersionStore } from "./SkillVersionStore";

/** 批次中途某步失败：抛出让外层 `transactionSync` 整体回滚。 */
class RevocationRollback extends Error {
  readonly skillId: string;
  constructor(skillId: string) {
    super("skill revocation rolled back");
    this.skillId = skillId;
  }
}

/** 硬删与级联撤销（ADR-0307 §3.3 / §7.4）：一个事务删条目与内容、撤销批次求解与落地，任一步失败整批回滚。 */
export class SkillRevocationStore {
  private readonly ctx: RepositoryContext;
  private readonly records: SkillRecords;
  private readonly versions: SkillVersionStore;

  constructor(ctx: RepositoryContext, records: SkillRecords, versions: SkillVersionStore) {
    this.ctx = ctx;
    this.records = records;
    this.versions = versions;
  }

  /**
   * 硬删（ADR-0307 §3.3）：一个事务删条目、全部版本元数据、清单、无引用 blob（共享 blob 不误删）、可见范围行，写所有者级审计（§7.5，
   * 不记 name 与正文）。配额不挡删除。线程副本索引**留着**：skill 行没了即成待清（{@link removedThreadRefs}），线程里的副本换完占位才
   * {@link forgetThreadRefs}（中途被驱逐由日常节拍接着做）。不存在 → null。
   */
  hardDelete(
    skillId: string,
    options: { readonly cascade?: boolean } = {},
  ): SkillHardDeleted | null | "revocation_failed" {
    try {
      return this.hardDeleteInTransaction(skillId, options);
    } catch (error) {
      if (error instanceof RevocationRollback) return "revocation_failed";
      throw error;
    }
  }

  private hardDeleteInTransaction(
    skillId: string,
    options: { readonly cascade?: boolean },
  ): SkillHardDeleted | null {
    return this.ctx.storage.transactionSync((): SkillHardDeleted | null => {
      const sql = this.ctx.storage.sql;
      const [skill] = sql
        .exec<{ current_version: number | null }>(
          `SELECT current_version FROM skill_entries WHERE skill_id = ? AND kind = 'owned'`,
          skillId,
        )
        .toArray();
      if (skill === undefined) return null;
      // 「同时连带撤销」（§7.4）：同一事务先撤后代（根要删，不再停用），任一步失败连删除一起回滚
      if (options.cascade === true) {
        const outcome = this.revokeInTransaction({ kind: "skill", skillId }, null, {
          rootDeleted: true,
        });
        if (!outcome.ok) {
          throw new RevocationRollback(
            outcome.error === "revocation_failed" ? outcome.skillId : skillId,
          );
        }
      }
      this.snapshotDerivations(skillId);
      const [stats] = sql
        .exec<{ versions: number; last_hash: string | null }>(
          `SELECT COUNT(*) AS versions,
             (SELECT content_hash FROM skill_versions WHERE skill_id = ?1 ORDER BY version DESC LIMIT 1) AS last_hash
           FROM skill_versions WHERE skill_id = ?1`,
          skillId,
        )
        .toArray();
      const blobs = JSON.stringify(
        sql
          .exec<{ blob_hash: string }>(
            `SELECT DISTINCT blob_hash FROM skill_version_files WHERE skill_id = ?`,
            skillId,
          )
          .toArray()
          .map((row) => row.blob_hash),
      );
      // 不依赖外键级联：逐表显式删
      sql.exec(`DELETE FROM skill_version_files WHERE skill_id = ?`, skillId);
      sql.exec(`DELETE FROM skill_versions WHERE skill_id = ?`, skillId);
      sql.exec(`DELETE FROM skill_bot_scopes WHERE skill_id = ?`, skillId);
      sql.exec(`DELETE FROM skill_entries WHERE skill_id = ?`, skillId);
      sql.exec(
        `DELETE FROM skill_blobs WHERE hash IN (SELECT value FROM json_each(?))
           AND NOT EXISTS (SELECT 1 FROM skill_version_files f WHERE f.blob_hash = skill_blobs.hash)`,
        blobs,
      );
      const versions = stats?.versions ?? 0;
      const detail: SkillDeletedAudit = {
        skillId,
        versions,
        lastContentHash: stats?.last_hash ?? null,
        actor: "owner",
      };
      this.records.recordAudit("skill_deleted", detail, isoTime(this.ctx.now()));
      return { skillId, versions };
    });
  }

  /**
   * 被删 skill 在后代派生自里留 id + 版本 + hash 快照（§7.4）：给引用它的每一项补上那一版的 `contentHash`（删后版本行就没了）。须在事务里调。
   */
  private snapshotDerivations(skillId: string): void {
    const sql = this.ctx.storage.sql;
    const hashes = new Map(
      sql
        .exec<{ version: number; content_hash: string }>(
          `SELECT version, content_hash FROM skill_versions WHERE skill_id = ?`,
          skillId,
        )
        .toArray()
        .map((row) => [row.version, row.content_hash]),
    );
    const rows = sql
      .exec<{ skill_id: string; version: number; derived_from_json: string }>(
        `SELECT skill_id, version, derived_from_json FROM skill_versions
         WHERE skill_id != ?1
           AND EXISTS (SELECT 1 FROM json_each(derived_from_json) d WHERE json_extract(d.value, '$.skillId') = ?1)`,
        skillId,
      )
      .toArray();
    for (const row of rows) {
      const derivations = (JSON.parse(row.derived_from_json) as Record<string, unknown>[]).map(
        (item) => {
          const hash =
            item["skillId"] === skillId && typeof item["version"] === "number"
              ? hashes.get(item["version"])
              : undefined;
          return hash === undefined ? item : { ...item, contentHash: hash };
        },
      );
      sql.exec(
        `UPDATE skill_versions SET derived_from_json = ? WHERE skill_id = ? AND version = ?`,
        JSON.stringify(derivations),
        row.skill_id,
        row.version,
      );
    }
  }

  /** 求解要的全库谱系：所有者 skill 的当前版本与全部版本元数据（不读内容）。 */
  private lineage(): { skills: SkillLineageSkill[]; versions: SkillLineageVersion[] } {
    const sql = this.ctx.storage.sql;
    const skills = sql
      .exec<{ skill_id: string; current_version: number }>(
        `SELECT skill_id, current_version FROM skill_entries WHERE kind = 'owned'`,
      )
      .toArray()
      .map((row) => ({ skillId: row.skill_id, currentVersion: row.current_version }));
    const versions = sql
      .exec<{
        skill_id: string;
        version: number;
        parent_version: number | null;
        origin: SkillOrigin;
        restored_from: number | null;
        content_hash: string;
        content_pruned: number;
        taint_sources_json: string;
        derived_from_json: string;
      }>(
        `SELECT skill_id, version, parent_version, origin, restored_from, content_hash, content_pruned,
           taint_sources_json, derived_from_json FROM skill_versions`,
      )
      .toArray()
      .map((row) => ({
        skillId: row.skill_id,
        version: row.version,
        parentVersion: row.parent_version,
        origin: row.origin,
        restoredFrom: row.restored_from,
        contentHash: row.content_hash,
        contentPruned: fromFlag(row.content_pruned),
        taintSources: parseTaintSources(JSON.parse(row.taint_sources_json)),
        derivedFrom: parseSkillDerivations(JSON.parse(row.derived_from_json)),
      }));
    return { skills, versions };
  }

  /** 求解结果配上 skill 现在的显示名与启停（预览与回执同形）。 */
  private stepViews(steps: readonly SkillRevocationStep[]): SkillRevocationStepView[] {
    return steps.flatMap((step) => {
      const skill = this.records.get(step.skillId);
      return skill === null
        ? []
        : [{ ...step, label: skill.title ?? skill.name, enabled: skill.enabled }];
    });
  }

  /** 级联撤销预览（§7.4）：只读求解，不落任何东西。 */
  previewRevocation(root: SkillRevocationRoot): SkillRevocationStepView[] {
    const { skills, versions } = this.lineage();
    return this.stepViews(solveSkillRevocation(root, skills, versions));
  }

  /**
   * 级联撤销落地（§7.4）：**一个事务**里重解（与 `expected` 不同即拒 `revocation_changed`）→ 根停用 → 各后代出 `cascade_revoke` 版本（信任复制
   * 目标，Change note 自动填）或停用 → 一条撤销批次审计。任一步失败整批回滚。
   */
  revoke(
    root: SkillRevocationRoot,
    expected: readonly SkillRevocationStep[],
  ): SkillRevocationOutcome {
    try {
      return this.ctx.storage.transactionSync(() => this.revokeInTransaction(root, expected));
    } catch (error) {
      if (error instanceof RevocationRollback) {
        return { ok: false, error: "revocation_failed", skillId: error.skillId };
      }
      throw error;
    }
  }

  /** `expected` 为 null = 不比对（删除时连带撤销，确认框里列的是同一份求解）。失败步抛 {@link RevocationRollback}。 */
  private revokeInTransaction(
    root: SkillRevocationRoot,
    expected: readonly SkillRevocationStep[] | null,
    options: { readonly rootDeleted?: boolean } = {},
  ): SkillRevocationOutcome {
    const { skills, versions } = this.lineage();
    const solved = solveSkillRevocation(root, skills, versions);
    // 根随后同一事务硬删：不再单独停用它（审计里删除另有一条）
    const steps =
      options.rootDeleted === true
        ? solved.filter((step) => !(step.action === "disable" && step.root))
        : solved;
    if (expected !== null && !sameSkillRevocation(steps, expected)) {
      return { ok: false, error: "revocation_changed", steps: this.stepViews(steps) };
    }
    const views = this.stepViews(steps);
    const revocationId = this.ctx.newId();
    // 被波及的版本记批次 id（SIGLA-2492，ADR-0307 §9.4）：Routine 钉住这样的版本即不可解析，须所有者改引用。已记过的不覆盖（最早那一批）。
    for (const key of skillLineageVersions(root, versions)) {
      const at = key.lastIndexOf("@");
      this.ctx.storage.sql.exec(
        `UPDATE skill_versions SET revocation_id = ? WHERE skill_id = ? AND version = ? AND revocation_id IS NULL`,
        revocationId,
        key.slice(0, at),
        Number(key.slice(at + 1)),
      );
    }
    if (steps.length === 0) return { ok: true, revocationId, steps: [], autoDisabled: [] };
    const now = isoTime(this.ctx.now());
    const autoDisabled: string[] = [];
    for (const step of steps) {
      if (step.action === "revert") {
        const outcome = this.versions.copyVersion(
          { skillId: step.skillId, version: step.toVersion, baseVersion: step.fromVersion },
          {
            origin: "cascade_revoke",
            changeNote: skillCascadeChangeNote({ toVersion: step.toVersion, revocationId }),
          },
        );
        if (!outcome.ok) throw new RevocationRollback(step.skillId);
        if (outcome.autoDisabled) autoDisabled.push(step.skillId);
        // 目标与当前内容相同（只有派生不同）：出不了新版本，退回停用
        if (!outcome.versionCreated) this.disableByOwner(step.skillId, now);
      } else {
        this.disableByOwner(step.skillId, now);
      }
    }
    const detail: SkillRevocationAudit = { revocationId, root, steps, actor: "owner" };
    this.records.recordAudit("skill_revoked", detail, now);
    return { ok: true, revocationId, steps: views, autoDisabled };
  }

  /** 所有者发起的停用（级联撤销）：启用着的才停、写一条启停审计。须在事务里调。 */
  private disableByOwner(skillId: string, now: string): void {
    const [row] = this.ctx.storage.sql
      .exec<{ enabled: number }>(`SELECT enabled FROM skill_entries WHERE skill_id = ?`, skillId)
      .toArray();
    if (row === undefined || !fromFlag(row.enabled)) return;
    this.ctx.storage.sql.exec(
      `UPDATE skill_entries SET enabled = 0, updated_at = ? WHERE skill_id = ?`,
      now,
      skillId,
    );
    this.records.audit({ skillId, field: "enabled", enabled: false, actor: "owner" }, now);
  }
}
