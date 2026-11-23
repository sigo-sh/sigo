import { fromFlag, isoTime, toFlag } from "@sigla/do-sqlite";

import {
  officialKeyOfSkillId,
  officialSkill,
} from "../../../../domain/skills/official/officialSkills";
import type {
  SkillAutoDisableReason,
  SkillStateChange,
} from "../../../../domain/skills/skillAudit";
import type {
  SkillAutoDisabled,
  SkillDetail,
  SkillStateError,
  SkillStateRequest,
} from "../../../../domain/skills/skillProtocol";
import type { RepositoryContext } from "../context";
import type { SkillRecords } from "./SkillRecords";
import { normalizedScope, sameScope } from "./skillRows";
import type { SkillThreadRef } from "./skillStoreTypes";

/** Skill 库状态（ADR-0307 §3.3 / §7.1 / §8）：启停 / 可见范围 / 调用方式 / 目录描述 / 锁定、删 bot 联动、自动停用、bot 自写开关、线程副本索引。 */
export class SkillStateStore {
  private readonly ctx: RepositoryContext;
  private readonly records: SkillRecords;

  constructor(ctx: RepositoryContext, records: SkillRecords) {
    this.ctx = ctx;
    this.records = records;
  }

  /** 所有者级开关「允许 bot 写 skill」（§8）；还没有设置行时按缺省开。 */
  botWritesEnabled(): boolean {
    const [row] = this.ctx.storage.sql
      .exec<{ flag: number }>(`SELECT bot_writes AS flag FROM skill_settings WHERE id = 1`)
      .toArray();
    return row === undefined || fromFlag(row.flag);
  }

  setBotWritesEnabled(enabled: boolean): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO skill_settings (id, bot_writes) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET bot_writes = excluded.bot_writes`,
      toFlag(enabled),
    );
  }

  /**
   * 库状态（不出版本，ADR-0307 §7.1）：启停 / 可见范围 / 调用方式 / 目录描述，一个事务里只写变了的项，每项一条所有者级审计（§7.5，目录描述
   * 只记 SHA-256）。指定 bot 集合里有本所有者没有的 bot → `invalid_scope`；改完后「启用 ∧ 当前版本不可信 ∧ 没有所有者亲写的目录描述」→
   * `catalog_description_required`（§5.3，整体不写）。`catalogDescription` 已由调用方规范化（`normalizeCatalogDescription`），
   * `catalogDescriptionSha256` 是它的 hash（事务外算好）。
   */
  setState(
    skillId: string,
    patch: Omit<SkillStateRequest, "catalogDescription"> & {
      readonly catalogDescription?: string | null;
      readonly catalogDescriptionSha256?: string | null;
    },
  ): SkillDetail | SkillStateError {
    return this.ctx.storage.transactionSync((): SkillDetail | SkillStateError => {
      const current = this.records.get(skillId);
      if (current === null) return "skill_not_found";
      const scope = patch.scope === undefined ? undefined : normalizedScope(patch.scope);
      if (scope?.mode === "bots" && !this.records.botsExist(scope.botIds)) return "invalid_scope";
      const nextCatalog =
        patch.catalogDescription === undefined
          ? current.catalogDescription
          : patch.catalogDescription;
      const nextEnabled = patch.enabled ?? current.enabled;
      if (nextEnabled && current.trust === "untrusted" && nextCatalog === null) {
        return "catalog_description_required";
      }
      const now = isoTime(this.ctx.now());
      const sql = this.ctx.storage.sql;
      const changes: SkillStateChange[] = [];
      if (
        patch.catalogDescription !== undefined &&
        patch.catalogDescription !== current.catalogDescription
      ) {
        sql.exec(
          `UPDATE skill_entries SET catalog_description = ?, catalog_description_by_owner = ? WHERE skill_id = ?`,
          patch.catalogDescription,
          toFlag(patch.catalogDescription !== null),
          skillId,
        );
        changes.push({
          skillId,
          field: "catalog_description",
          catalogDescriptionSha256: patch.catalogDescriptionSha256 ?? null,
          actor: "owner",
        });
      }
      if (scope !== undefined && !sameScope(current.scope, scope)) {
        sql.exec(`UPDATE skill_entries SET scope_mode = ? WHERE skill_id = ?`, scope.mode, skillId);
        sql.exec(`DELETE FROM skill_bot_scopes WHERE skill_id = ?`, skillId);
        if (scope.mode === "bots") {
          for (const botId of scope.botIds) {
            sql.exec(
              `INSERT INTO skill_bot_scopes (skill_id, bot_id) VALUES (?, ?)`,
              skillId,
              botId,
            );
          }
        }
        changes.push({ skillId, field: "scope", scope, actor: "owner" });
      }
      if (patch.invocation !== undefined && patch.invocation !== current.invocation) {
        sql.exec(
          `UPDATE skill_entries SET invocation = ? WHERE skill_id = ?`,
          patch.invocation,
          skillId,
        );
        changes.push({
          skillId,
          field: "invocation",
          invocation: patch.invocation,
          actor: "owner",
        });
      }
      if (patch.locked !== undefined && patch.locked !== current.locked) {
        sql.exec(
          `UPDATE skill_entries SET locked = ? WHERE skill_id = ?`,
          toFlag(patch.locked),
          skillId,
        );
        changes.push({ skillId, field: "locked", locked: patch.locked, actor: "owner" });
      }
      if (patch.enabled !== undefined && patch.enabled !== current.enabled) {
        sql.exec(
          `UPDATE skill_entries SET enabled = ? WHERE skill_id = ?`,
          toFlag(patch.enabled),
          skillId,
        );
        changes.push({ skillId, field: "enabled", enabled: patch.enabled, actor: "owner" });
      }
      if (changes.length === 0) return current;
      sql.exec(`UPDATE skill_entries SET updated_at = ? WHERE skill_id = ?`, now, skillId);
      for (const change of changes) this.records.audit(change, now);
      return this.records.get(skillId) ?? "skill_not_found";
    });
  }

  /**
   * 删 bot 的可见范围联动（ADR-0307 §3.3）：从所有指定集合里移除该 bot；集合因此变空的 skill **自动停用**（集合留空、不退回全部 bot）并写
   * 审计。调用方在删 bot 行之前同步调（范围行本就不靠外键级联删（那样分不出谁「因此变空」））。返回被自动停用的 skill（原本就停用的不算）。
   */
  removeBotFromScopes(botId: string): SkillAutoDisabled[] {
    return this.ctx.storage.transactionSync((): SkillAutoDisabled[] => {
      const sql = this.ctx.storage.sql;
      const emptied = sql
        .exec<{ skill_id: string; enabled: number }>(
          `SELECT s.skill_id, s.enabled FROM skill_entries s
           WHERE s.scope_mode = 'bots'
             AND EXISTS (SELECT 1 FROM skill_bot_scopes b WHERE b.skill_id = s.skill_id AND b.bot_id = ?1)
             AND NOT EXISTS (SELECT 1 FROM skill_bot_scopes b WHERE b.skill_id = s.skill_id AND b.bot_id != ?1)`,
          botId,
        )
        .toArray();
      sql.exec(`DELETE FROM skill_bot_scopes WHERE bot_id = ?`, botId);
      // 该 bot 的线程副本索引随 bot 一起作废（原先靠外键级联，跨命名空间后由这里显式清）
      sql.exec(`DELETE FROM skill_thread_refs WHERE bot_id = ?`, botId);
      const now = isoTime(this.ctx.now());
      const disabled: SkillAutoDisabled[] = [];
      for (const row of emptied) {
        if (!fromFlag(row.enabled)) continue;
        sql.exec(
          `UPDATE skill_entries SET enabled = 0, updated_at = ? WHERE skill_id = ?`,
          now,
          row.skill_id,
        );
        this.records.audit(
          {
            skillId: row.skill_id,
            field: "enabled",
            enabled: false,
            actor: "system",
            reason: "bot_deleted",
            botId,
          },
          now,
        );
        const skill = this.records.get(row.skill_id);
        const officialKey = officialKeyOfSkillId(row.skill_id);
        if (skill !== null) {
          disabled.push({ skillId: skill.skillId, name: skill.name, title: skill.title });
        } else if (officialKey !== null) {
          disabled.push({
            skillId: row.skill_id,
            name: officialKey,
            title: officialSkill(officialKey)?.title ?? null,
          });
        }
      }
      return disabled;
    });
  }

  /**
   * 平台自动停用（加载时扫描命中拒收档，§5.5）：启用着的才停、写审计；返回是否真的停了（已停用的不重复审计、不重复通知）。
   */
  autoDisable(skillId: string, reason: Exclude<SkillAutoDisableReason, "bot_deleted">): boolean {
    return this.ctx.storage.transactionSync(() =>
      this.records.disable(skillId, reason, isoTime(this.ctx.now())),
    );
  }

  /** 待清的线程副本索引（skill 已硬删、线程里的副本还没换占位），按（bot, 消息）排序。 */
  removedThreadRefs(limit: number): SkillThreadRef[] {
    return this.ctx.storage.sql
      .exec<{ skill_id: string; bot_id: string; message_id: string; kind: SkillThreadRef["kind"] }>(
        `SELECT r.skill_id, r.bot_id, r.message_id, r.kind FROM skill_thread_refs r
         WHERE NOT EXISTS (SELECT 1 FROM skill_entries s WHERE s.skill_id = r.skill_id)
         ORDER BY r.bot_id, r.message_id, r.skill_id, r.kind LIMIT ?`,
        limit,
      )
      .toArray()
      .map((row) => ({
        skillId: row.skill_id,
        botId: row.bot_id,
        messageId: row.message_id,
        kind: row.kind,
      }));
  }

  /** 线程副本已换完占位：删这些索引行。 */
  forgetThreadRefs(refs: readonly SkillThreadRef[]): void {
    for (const ref of refs) {
      this.ctx.storage.sql.exec(
        `DELETE FROM skill_thread_refs WHERE skill_id = ? AND bot_id = ? AND message_id = ? AND kind = ?`,
        ref.skillId,
        ref.botId,
        ref.messageId,
        ref.kind,
      );
    }
  }

  /** 已加载的 skill 刷新 `lastLoadedAt`（Run 溯源驱动，ADR-0307 §5.2）。 */
  markLoaded(skillIds: readonly string[], at: Date): void {
    if (skillIds.length === 0) return;
    this.ctx.storage.sql.exec(
      `UPDATE skill_entries SET last_loaded_at = ? WHERE skill_id IN (SELECT value FROM json_each(?))`,
      isoTime(at),
      JSON.stringify(skillIds),
    );
  }

  /** 线程副本索引（ADR-0307 §3.1）：同一条消息同一 skill 同一种类只记一行。 */
  addThreadRefs(refs: readonly SkillThreadRef[]): void {
    for (const ref of refs) {
      // 官方 skill 是平台公开文字：移除条目不清线程副本，不记索引（SIGLA-2494）
      if (officialKeyOfSkillId(ref.skillId) !== null) continue;
      this.ctx.storage.sql.exec(
        `INSERT OR IGNORE INTO skill_thread_refs (skill_id, bot_id, message_id, kind) VALUES (?, ?, ?, ?)`,
        ref.skillId,
        ref.botId,
        ref.messageId,
        ref.kind,
      );
    }
  }
}
