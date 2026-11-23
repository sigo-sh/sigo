import { parseTaintSources } from "@sigla/agent-tooling";
import { fromFlag } from "@sigla/do-sqlite";

import { SKILL_BODY_PATH } from "../../../../domain/skills/content/skillContent";
import type { SkillReference } from "../../../../domain/skills/content/skillReferences";
import type { SkillScanResult } from "../../../../domain/skills/content/skillScan";
import {
  officialKeyOfSkillId,
  officialSkill,
} from "../../../../domain/skills/official/officialSkills";
import type {
  SkillAutoDisableReason,
  SkillStateChange,
} from "../../../../domain/skills/skillAudit";
import type { SkillAuditStage, SkillHostPort } from "../../../../domain/skills/skillHostPorts";
import {
  parseSkillDerivations,
  type SkillDerivationView,
} from "../../../../domain/skills/skillLineage";
import type {
  OfficialSkillEntry,
  SkillDetail,
  SkillSummary,
} from "../../../../domain/skills/skillProtocol";
import type { RepositoryContext } from "../context";
import {
  OFFICIAL_SELECT,
  officialEntryOf,
  passthroughOf,
  SKILL_SELECT,
  toSummary,
  type OfficialRow,
  type SkillRow,
} from "./skillRows";

/** Skill 库共用的行读写（ADR-0307 §3）：详情 / 列表 / 显示名、正文与参考文件、审计与停用。各 store 共享同一个 RepositoryContext（同一 `transactionSync`）。 */
export class SkillRecords {
  private readonly ctx: RepositoryContext;

  readonly host: SkillHostPort;

  constructor(ctx: RepositoryContext, host: SkillHostPort) {
    this.ctx = ctx;
    this.host = host;
  }

  /** 库列表：按 name 字典序。 */
  list(): SkillSummary[] {
    return this.ctx.storage.sql
      .exec<SkillRow>(`${SKILL_SELECT} ORDER BY s.name`)
      .toArray()
      .map(toSummary);
  }

  get(skillId: string): SkillDetail | null {
    const [row] = this.ctx.storage.sql
      .exec<SkillRow>(`${SKILL_SELECT} AND s.skill_id = ?`, skillId)
      .toArray();
    if (row === undefined) return null;
    return {
      ...toSummary(row),
      body: this.bodyOf(row.skill_id, row.current_version) ?? "",
      references: this.referencesOf(row.skill_id, row.current_version),
      passthrough: passthroughOf(row.passthrough_json),
      taintSources: parseTaintSources(JSON.parse(row.taint_sources_json)),
      derivedFrom: this.derivationViews(row.derived_from_json),
      scan: row.scan_json === null ? null : (JSON.parse(row.scan_json) as SkillScanResult),
    };
  }

  /** 派生自的展示行（§7.4）：现有 skill 带现在的显示名；已删的只剩快照（label 为 null，hash 是删前补上的）。 */
  private derivationViews(json: string): SkillDerivationView[] {
    const derivations = parseSkillDerivations(JSON.parse(json));
    const labels = this.labels([...new Set(derivations.map((item) => item.skillId))]);
    return derivations.map((item) => {
      const officialKey = officialKeyOfSkillId(item.skillId);
      return {
        skillId: item.skillId,
        version: item.version,
        trust: item.trust,
        origin: item.origin,
        label: officialKey ?? labels.get(item.skillId) ?? null,
        contentHash: item.contentHash ?? null,
        officialKey,
      };
    });
  }

  officialEntry(key: string): OfficialSkillEntry | null {
    const [row] = this.ctx.storage.sql
      .exec<OfficialRow>(`${OFFICIAL_SELECT} AND s.official_key = ?`, key)
      .toArray();
    return row === undefined ? null : officialEntryOf(row);
  }

  /** 一组 skill 的现在显示名（标题，没有退回 name）：最近活动按 id 现查，已删的不出现。 */
  labels(skillIds: readonly string[]): Map<string, string> {
    if (skillIds.length === 0) return new Map();
    const rows = this.ctx.storage.sql
      .exec<{ skill_id: string; name: string; title: string | null }>(
        `SELECT s.skill_id, s.name, v.title FROM skill_entries s
         JOIN skill_versions v ON v.skill_id = s.skill_id AND v.version = s.current_version
         WHERE s.skill_id IN (SELECT value FROM json_each(?))`,
        JSON.stringify(skillIds),
      )
      .toArray();
    const labels = new Map(rows.map((row) => [row.skill_id, row.title ?? row.name]));
    // 官方条目（SIGLA-2494）：库里还有这条的显示英文标题
    for (const row of this.ctx.storage.sql
      .exec<{ skill_id: string; official_key: string }>(
        `SELECT skill_id, official_key FROM skill_entries
         WHERE kind = 'official' AND skill_id IN (SELECT value FROM json_each(?))`,
        JSON.stringify(skillIds),
      )
      .toArray()) {
      const skill = officialSkill(row.official_key);
      if (skill !== null) labels.set(row.skill_id, skill.title);
    }
    return labels;
  }

  /** 名字 → 所有者 skill id + 当前版本（不分大小写）。不存在 → null。 */
  idByName(name: string): { readonly skillId: string; readonly currentVersion: number } | null {
    // 所有者 skill 才有 name；官方 key 由调用方另判
    const [row] = this.ctx.storage.sql
      .exec<{ skill_id: string; current_version: number }>(
        `SELECT skill_id, current_version FROM skill_entries WHERE kind = 'owned' AND name = ? COLLATE NOCASE`,
        name,
      )
      .toArray();
    return row === undefined
      ? null
      : { skillId: row.skill_id, currentVersion: row.current_version };
  }

  hasOwnerCatalogDescription(skillId: string): boolean {
    const [row] = this.ctx.storage.sql
      .exec<{ by_owner: number; text: string | null }>(
        `SELECT catalog_description_by_owner AS by_owner, catalog_description AS text FROM skill_entries WHERE skill_id = ?`,
        skillId,
      )
      .toArray();
    return row !== undefined && fromFlag(row.by_owner) && row.text !== null;
  }

  /** 停用一个启用着的 skill 并写系统审计；本就停用 → false（不审计）。须在事务里调。 */
  disable(skillId: string, reason: SkillAutoDisableReason, now: string): boolean {
    const [row] = this.ctx.storage.sql
      .exec<{ enabled: number }>(`SELECT enabled FROM skill_entries WHERE skill_id = ?`, skillId)
      .toArray();
    if (row === undefined || !fromFlag(row.enabled)) return false;
    this.ctx.storage.sql.exec(
      `UPDATE skill_entries SET enabled = 0, updated_at = ? WHERE skill_id = ?`,
      now,
      skillId,
    );
    this.audit({ skillId, field: "enabled", enabled: false, actor: "system", reason }, now);
    return true;
  }

  botsExist(botIds: readonly string[]): boolean {
    return this.host.botsExist(botIds);
  }

  audit(change: SkillStateChange, at: string): void {
    this.host.recordAudit("skill_state_changed", change, at);
  }

  /** 其它所有者级审计（硬删 / 级联撤销）：与调用方同事务落宿主的审计表。 */
  recordAudit(
    stage: Exclude<SkillAuditStage, "skill_state_changed">,
    detail: unknown,
    at: string,
  ): void {
    this.host.recordAudit(stage, detail, at);
  }

  /** 一个版本的参考文件（清单里除正文外的行），按 path 排序。 */
  referencesOf(skillId: string, version: number): SkillReference[] {
    return this.ctx.storage.sql
      .exec<{ path: string; text: string }>(
        `SELECT f.path, b.text FROM skill_version_files f JOIN skill_blobs b ON b.hash = f.blob_hash
         WHERE f.skill_id = ? AND f.version = ? AND f.path != ? ORDER BY f.path`,
        skillId,
        version,
        SKILL_BODY_PATH,
      )
      .toArray()
      .map((row) => ({ path: row.path, content: row.text }));
  }

  bodyOf(skillId: string, version: number): string | null {
    const [row] = this.ctx.storage.sql
      .exec<{ text: string }>(
        `SELECT b.text FROM skill_version_files f JOIN skill_blobs b ON b.hash = f.blob_hash
         WHERE f.skill_id = ? AND f.version = ? AND f.path = ?`,
        skillId,
        version,
        SKILL_BODY_PATH,
      )
      .toArray();
    return row?.text ?? null;
  }
}
