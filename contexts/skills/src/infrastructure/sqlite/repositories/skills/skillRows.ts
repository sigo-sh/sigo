import { parseTaintSources, type LoadedSkillVersion, type SkillOrigin } from "@sigla/agent-tooling";
import { fromFlag } from "@sigla/do-sqlite";

import type { SkillPassthrough } from "../../../../domain/skills/content/skillPassthrough";
import {
  officialSkill,
  officialSkillEntryId,
  officialSkillLatest,
  type OfficialSkillVersion,
} from "../../../../domain/skills/official/officialSkills";
import type {
  OfficialSkillEntry,
  SkillInvocation,
  SkillScope,
  SkillSummary,
} from "../../../../domain/skills/skillProtocol";
import type { SkillRequiredConnection } from "../../../../domain/skills/skillRequirements";
import { skillTrustOf } from "../../../../domain/skills/skillTrust";

// Skill 库的行形状、SQL 片段与行 → 视图换算（各 store 共用）。

export type SkillRow = {
  skill_id: string;
  name: string;
  current_version: number;
  enabled: number;
  locked: number;
  invocation: SkillInvocation;
  scope_mode: SkillScope["mode"];
  /** 指定 bot 集合（JSON 数组，按 bot id 排序）；`all_bots` 模式恒 `[]`。 */
  scope_bots_json: string;
  required_connections_json: string;
  passthrough_json: string;
  last_loaded_at: string | null;
  created_at: string;
  updated_at: string;
  title: string | null;
  description: string;
  catalog_description: string | null;
  catalog_description_by_owner: number;
  content_hash: string;
  origin: SkillOrigin;
  taint_sources_json: string;
  derived_from_json: string;
  scan_json: string | null;
};

export type OfficialRow = {
  skill_id: string;
  official_key: string;
  enabled: number;
  invocation: SkillInvocation;
  scope_mode: SkillScope["mode"];
  scope_bots_json: string;
  last_loaded_at: string | null;
  created_at: string;
  updated_at: string;
};

/** 官方引用条目（SIGLA-2494）：只有 key + 库状态，正文现读平台目录。 */
export const OFFICIAL_SELECT = `SELECT s.skill_id, s.official_key, s.enabled, s.invocation, s.scope_mode,
    (SELECT json_group_array(bot_id) FROM (SELECT bot_id FROM skill_bot_scopes b WHERE b.skill_id = s.skill_id ORDER BY bot_id))
      AS scope_bots_json,
    s.last_loaded_at, s.created_at, s.updated_at
  FROM skill_entries s
  WHERE s.kind = 'official'`;

/** 所有者 skill + 当前版本的元数据。 */
export const SKILL_SELECT = `SELECT s.skill_id, s.name, s.current_version, s.enabled, s.locked, s.invocation, s.scope_mode,
    (SELECT json_group_array(bot_id) FROM (SELECT bot_id FROM skill_bot_scopes b WHERE b.skill_id = s.skill_id ORDER BY bot_id))
      AS scope_bots_json,
    s.last_loaded_at, s.created_at, s.updated_at,
    v.title, v.description, s.catalog_description, s.catalog_description_by_owner, v.content_hash, v.origin,
    v.taint_sources_json, v.derived_from_json, v.required_connections_json, v.passthrough_json, v.scan_json
  FROM skill_entries s JOIN skill_versions v ON v.skill_id = s.skill_id AND v.version = s.current_version
  WHERE s.kind = 'owned'`;

/**
 * 模型可见的 SQL 口径（不含需要的连接，那一项在 TS 里按授予判）：启用、可被模型调用、对本 bot 可见（全部 bot，或本 bot 在指定集合里）。
 * 参数：`?1` = bot id。
 */
export const MODEL_VISIBLE = `s.enabled = 1 AND s.invocation = 'model_and_owner'
  AND (s.scope_mode = 'all_bots'
    OR EXISTS (SELECT 1 FROM skill_bot_scopes b WHERE b.skill_id = s.skill_id AND b.bot_id = ?1))`;

/** 官方平台版本 → 已加载项（`origin = official`，恒可信，SIGLA-2494）。 */
export function officialLoaded(content: OfficialSkillVersion): LoadedSkillVersion {
  return {
    skillId: officialSkillEntryId(content.key),
    version: content.version,
    trust: "trusted",
    origin: "official",
  };
}

export function officialEntryOf(row: OfficialRow): OfficialSkillEntry | null {
  const skill = officialSkill(row.official_key);
  const latest = officialSkillLatest(row.official_key);
  if (skill === null || latest === null) return null;
  return {
    skillId: row.skill_id,
    key: row.official_key,
    enabled: fromFlag(row.enabled),
    retired: skill.retired,
    invocation: row.invocation,
    scope:
      row.scope_mode === "all_bots"
        ? { mode: "all_bots" }
        : { mode: "bots", botIds: JSON.parse(row.scope_bots_json) as string[] },
    latestVersion: latest.version,
    lastLoadedAt: row.last_loaded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function loadedOf(row: SkillRow): LoadedSkillVersion {
  return {
    skillId: row.skill_id,
    version: row.current_version,
    trust: skillTrustOf(parseTaintSources(JSON.parse(row.taint_sources_json))),
    origin: row.origin,
  };
}

/**
 * 模型侧看到的目录描述（§5.3）：所有者亲写的优先；可信版本没写时用 description；不可信版本没写 → null（不进目录、`query`、`read_skill`）。
 */
export function catalogDescriptionOf(row: SkillRow): string | null {
  const owner = fromFlag(row.catalog_description_by_owner) ? row.catalog_description : null;
  if (owner !== null) return owner;
  return row.taint_sources_json === "[]" ? (row.catalog_description ?? row.description) : null;
}

export function mustHash(hashes: ReadonlyMap<string, string>, path: string): string {
  const hash = hashes.get(path);
  if (hash === undefined) throw new Error(`missing content hash for ${path}`);
  return hash;
}

/** 指定集合去重、按 id 排序（与读出时同序，比较与审计稳定）。 */
export function normalizedScope(scope: SkillScope): SkillScope {
  return scope.mode === "all_bots"
    ? { mode: "all_bots" }
    : { mode: "bots", botIds: [...new Set(scope.botIds)].sort() };
}

export function sameScope(a: SkillScope, b: SkillScope): boolean {
  if (a.mode !== b.mode) return false;
  if (a.mode === "all_bots" || b.mode === "all_bots") return true;
  return a.botIds.length === b.botIds.length && a.botIds.every((id, i) => id === b.botIds[i]);
}

/** v69 透传字段：存量 `{}` 即没有。 */
export function passthroughOf(json: string): SkillPassthrough {
  const value = JSON.parse(json) as Partial<SkillPassthrough>;
  return {
    license: value.license ?? null,
    compatibility: value.compatibility ?? null,
    metadata: value.metadata ?? {},
  };
}

export function requiredOf(row: SkillRow): SkillRequiredConnection[] {
  return JSON.parse(row.required_connections_json) as SkillRequiredConnection[];
}

export function scopeOf(row: SkillRow): SkillScope {
  return row.scope_mode === "all_bots"
    ? { mode: "all_bots" }
    : { mode: "bots", botIds: JSON.parse(row.scope_bots_json) as string[] };
}

export function toSummary(row: SkillRow): SkillSummary {
  return {
    skillId: row.skill_id,
    name: row.name,
    title: row.title,
    description: row.description,
    enabled: fromFlag(row.enabled),
    locked: fromFlag(row.locked),
    invocation: row.invocation,
    scope: scopeOf(row),
    requiredConnections: requiredOf(row),
    trust: skillTrustOf(parseTaintSources(JSON.parse(row.taint_sources_json))),
    origin: row.origin,
    catalogDescription: fromFlag(row.catalog_description_by_owner) ? row.catalog_description : null,
    currentVersion: row.current_version,
    lastLoadedAt: row.last_loaded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
