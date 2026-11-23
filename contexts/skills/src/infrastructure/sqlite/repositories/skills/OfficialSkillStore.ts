import { isoTime, toFlag } from "@sigla/do-sqlite";

import {
  OFFICIAL_SKILLS,
  officialSkill,
  officialSkillEntryId,
  type OfficialCatalogStatus,
} from "../../../../domain/skills/official/officialSkills";
import type { SkillDeletedAudit, SkillStateChange } from "../../../../domain/skills/skillAudit";
import type {
  OfficialCatalogItem,
  OfficialSkillEntry,
  OfficialSkillStateRequest,
  OfficialSkillWriteError,
  SkillScope,
} from "../../../../domain/skills/skillProtocol";
import type { RepositoryContext } from "../context";
import type { SkillRecords } from "./SkillRecords";
import {
  normalizedScope,
  OFFICIAL_SELECT,
  officialEntryOf,
  sameScope,
  type OfficialRow,
} from "./skillRows";

/** 官方 skill 引用条目（ADR-0307 §10，SIGLA-2494）：库里的条目、官方目录状态、添加 / 移除 / 预置、库状态。 */
export class OfficialSkillStore {
  private readonly ctx: RepositoryContext;
  private readonly records: SkillRecords;

  constructor(ctx: RepositoryContext, records: SkillRecords) {
    this.ctx = ctx;
    this.records = records;
  }

  /** 库里的官方引用条目（SIGLA-2494，ADR-0307 §10），按 key 排序；平台目录里已没有的 key 不出现。 */
  officialEntries(): OfficialSkillEntry[] {
    return this.ctx.storage.sql
      .exec<OfficialRow>(`${OFFICIAL_SELECT} ORDER BY s.official_key`)
      .toArray()
      .flatMap((row) => {
        const entry = officialEntryOf(row);
        return entry === null ? [] : [entry];
      });
  }

  /** 官方目录（库页「官方目录」）：在架的官方 skill + 对本所有者的状态（已添加 / 因重名未添加 / 可添加）。 */
  officialCatalog(): OfficialCatalogItem[] {
    return OFFICIAL_SKILLS.filter((skill) => !skill.retired).flatMap((skill) => {
      const latest = skill.versions.at(-1);
      if (latest === undefined) return [];
      return [
        { key: skill.key, latestVersion: latest.version, status: this.officialStatus(skill.key) },
      ];
    });
  }

  private officialStatus(key: string): OfficialCatalogStatus {
    const entry = this.records.officialEntry(key);
    if (entry !== null) return { kind: "added", skillId: entry.skillId };
    const owned = this.records.idByName(key);
    if (owned !== null) return { kind: "name_in_use", skillId: owned.skillId };
    return { kind: "available" };
  }

  /**
   * 从官方目录添加（§10）：启用、全部 bot、调用方式缺省。已在库里 → 原样返回（幂等）；所有者 skill 占了这个 name → `name_in_use`；已下线 / 没有
   * → 对应错误。
   */
  addOfficial(key: string): OfficialSkillEntry | OfficialSkillWriteError {
    return this.ctx.storage.transactionSync(() => {
      const rejected = this.officialAddRejection(key);
      if (rejected !== null) return rejected;
      const existing = this.records.officialEntry(key);
      if (existing !== null) return existing;
      this.insertOfficial(key, { mode: "all_bots" }, isoTime(this.ctx.now()));
      return this.records.officialEntry(key) ?? "official_skill_not_found";
    });
  }

  /**
   * 模板实例化把引用的官方 skill 加进库（§10）：已在库里且是指定范围 → 把新 bot 加入集合（全部 bot 的不动）；不在 → 新建、范围 = 该 bot。撞名 /
   * 已下线 → 不加（回错误码，实例化照常进行，Routine 的引用因此不可解析、详情给修法）。须在调用方事务里或单独调用。
   */
  addOfficialForBot(key: string, botId: string): OfficialSkillEntry | OfficialSkillWriteError {
    const rejected = this.officialAddRejection(key);
    if (rejected !== null) return rejected;
    const now = isoTime(this.ctx.now());
    const existing = this.records.officialEntry(key);
    if (existing === null) {
      this.insertOfficial(key, { mode: "bots", botIds: [botId] }, now);
    } else if (existing.scope.mode === "bots" && !existing.scope.botIds.includes(botId)) {
      this.ctx.storage.sql.exec(
        `INSERT OR IGNORE INTO skill_bot_scopes (skill_id, bot_id) VALUES (?, ?)`,
        existing.skillId,
        botId,
      );
      this.ctx.storage.sql.exec(
        `UPDATE skill_entries SET updated_at = ? WHERE skill_id = ?`,
        now,
        existing.skillId,
      );
      this.records.audit(
        {
          skillId: existing.skillId,
          field: "scope",
          scope: { mode: "bots", botIds: [...existing.scope.botIds, botId].sort() },
          actor: "owner",
        },
        now,
      );
      // 集合因删 bot 变空而被自动停用的（§3.3）：重新有了 bot 即恢复启用；所有者亲手停用的（集合非空）不动
      if (existing.scope.botIds.length === 0 && !existing.enabled) {
        this.ctx.storage.sql.exec(
          `UPDATE skill_entries SET enabled = 1 WHERE skill_id = ?`,
          existing.skillId,
        );
        this.records.audit(
          { skillId: existing.skillId, field: "enabled", enabled: true, actor: "owner" },
          now,
        );
      }
    }
    return this.records.officialEntry(key) ?? "official_skill_not_found";
  }

  /** 官方条目的库状态（§10：只有启停 / 可见范围 / 调用方式），变了的项各写一条审计。已下线的不能启用。 */
  setOfficialState(
    key: string,
    patch: OfficialSkillStateRequest,
  ): OfficialSkillEntry | OfficialSkillWriteError {
    return this.ctx.storage.transactionSync((): OfficialSkillEntry | OfficialSkillWriteError => {
      const current = this.records.officialEntry(key);
      if (current === null) return "official_skill_not_found";
      if (patch.enabled === true && current.retired && !current.enabled) {
        return "official_skill_retired";
      }
      const scope = patch.scope === undefined ? undefined : normalizedScope(patch.scope);
      if (scope?.mode === "bots" && !this.records.botsExist(scope.botIds)) return "invalid_scope";
      const now = isoTime(this.ctx.now());
      const sql = this.ctx.storage.sql;
      const skillId = current.skillId;
      const changes: SkillStateChange[] = [];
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
      return this.records.officialEntry(key) ?? "official_skill_not_found";
    });
  }

  /**
   * 从库里移除官方条目（§10「Remove from library」）：删条目与可见范围行，写一条删除审计（版本数 0）。线程里读到的官方正文不清（平台公开文字）。
   * 不在库里 → false。可从官方目录重新添加（id 不变）。
   */
  removeOfficial(key: string): boolean {
    return this.ctx.storage.transactionSync(() => {
      const entry = this.records.officialEntry(key);
      if (entry === null) return false;
      const sql = this.ctx.storage.sql;
      sql.exec(`DELETE FROM skill_bot_scopes WHERE skill_id = ?`, entry.skillId);
      sql.exec(`DELETE FROM skill_entries WHERE skill_id = ?`, entry.skillId);
      const detail: SkillDeletedAudit = {
        skillId: entry.skillId,
        versions: 0,
        lastContentHash: null,
        actor: "owner",
      };
      this.records.recordAudit("skill_deleted", detail, isoTime(this.ctx.now()));
      return true;
    });
  }

  /**
   * 全员预置（§10）：每个 key 对本所有者只处理一次（记进 `skill_official_preinstalls`）——没记过的：所有者 skill 占了这个 name → 跳过（官方目录显示
   * 「因重名未添加」）；否则加一条启用、全部 bot 的引用条目（已在库里就只记账）。幂等：新所有者开库与存量所有者开库同一入口，所有者之后移除不会被加回。
   * 返回本次新加的 key。
   */
  preinstallOfficial(keys: readonly string[]): string[] {
    if (keys.length === 0) return [];
    return this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      const done = new Set(
        sql
          .exec<{ official_key: string }>(`SELECT official_key FROM skill_official_preinstalls`)
          .toArray()
          .map((row) => row.official_key),
      );
      const now = isoTime(this.ctx.now());
      const added: string[] = [];
      for (const key of keys) {
        if (done.has(key) || officialSkill(key) === null) continue;
        const inUse = this.records.idByName(key) !== null;
        if (!inUse && this.records.officialEntry(key) === null) {
          this.insertOfficial(key, { mode: "all_bots" }, now);
          added.push(key);
        }
        sql.exec(
          `INSERT INTO skill_official_preinstalls (official_key, outcome, at) VALUES (?, ?, ?)`,
          key,
          inUse ? "name_in_use" : "added",
          now,
        );
      }
      return added;
    });
  }

  private officialAddRejection(key: string): OfficialSkillWriteError | null {
    const skill = officialSkill(key);
    if (skill === null) return "official_skill_not_found";
    if (skill.retired) return "official_skill_retired";
    if (this.records.officialEntry(key) === null && this.records.idByName(key) !== null)
      return "name_in_use";
    return null;
  }

  private insertOfficial(key: string, scope: SkillScope, now: string): void {
    const skillId = officialSkillEntryId(key);
    this.ctx.storage.sql.exec(
      `INSERT INTO skill_entries (skill_id, kind, official_key, name, current_version, enabled, scope_mode, created_at, updated_at)
       VALUES (?, 'official', ?, NULL, NULL, 1, ?, ?, ?)`,
      skillId,
      key,
      scope.mode,
      now,
      now,
    );
    if (scope.mode === "bots") {
      for (const botId of scope.botIds) {
        this.ctx.storage.sql.exec(
          `INSERT INTO skill_bot_scopes (skill_id, bot_id) VALUES (?, ?)`,
          skillId,
          botId,
        );
      }
    }
  }
}
