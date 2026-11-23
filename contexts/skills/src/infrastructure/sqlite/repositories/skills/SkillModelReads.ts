import {
  parseTaintSources,
  skillVersionKey,
  type LoadedSkillVersion,
  type SkillOrigin,
  type TaintSource,
} from "@sigla/agent-tooling";
import { fromFlag } from "@sigla/do-sqlite";

import {
  officialKeyOfSkillId,
  officialPlatformVersion,
  officialSkill,
  officialSkillVersion,
  type OfficialSkillVersion,
} from "../../../../domain/skills/official/officialSkills";
import type { SkillCatalogEntry } from "../../../../domain/skills/skillCatalog";
import type { SkillVersionContent } from "../../../../domain/skills/skillProtocol";
import {
  skillRequirementsMet,
  type SkillRequiredConnection,
} from "../../../../domain/skills/skillRequirements";
import { skillTrustOf } from "../../../../domain/skills/skillTrust";
import type { RepositoryContext } from "../context";
import type { SkillRecords } from "./SkillRecords";
import {
  catalogDescriptionOf,
  loadedOf,
  MODEL_VISIBLE,
  OFFICIAL_SELECT,
  officialLoaded,
  requiredOf,
  SKILL_SELECT,
  type OfficialRow,
  type SkillRow,
} from "./skillRows";
import type { SkillModelView, SkillReadResult, SkillReferenceReadResult } from "./skillStoreTypes";

/** 模型侧的读（ADR-0307 §4 / §9）：目录、`read_skill`、点名、Routine 引用状态、钉住版本内容与已加载项。 */
export class SkillModelReads {
  private readonly ctx: RepositoryContext;
  private readonly records: SkillRecords;

  constructor(ctx: RepositoryContext, records: SkillRecords) {
    this.ctx = ctx;
    this.records = records;
  }

  /**
   * 目录（ADR-0307 §4.1）：启用、可被模型调用、对本 bot 可见、需要的连接在本 bot 上都满足的所有者 skill；目录描述缺省即当前版本
   * description。
   */
  catalog(view: SkillModelView): SkillCatalogEntry[] {
    const owned = this.ctx.storage.sql
      .exec<SkillRow>(`${SKILL_SELECT} AND ${MODEL_VISIBLE} ORDER BY s.name`, view.botId)
      .toArray()
      .filter((row) => skillRequirementsMet(requiredOf(row), view.grants))
      .flatMap((row) => {
        const description = catalogDescriptionOf(row);
        return description === null ? [] : [{ name: row.name, description }];
      });
    // 官方引用条目（SIGLA-2494）：同目录口径（启用、可被模型调用、可见），未下线；name = key，description 现读平台最新版（恒可信）
    const official = this.modelVisibleOfficial(view).map((item) => ({
      name: item.key,
      description: item.description,
    }));
    return [...owned, ...official].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  /** 对本 bot 模型可见的官方条目（启用、可被模型调用、可见、未下线）+ 平台最新版。 */
  private modelVisibleOfficial(view: SkillModelView): OfficialSkillVersion[] {
    return this.ctx.storage.sql
      .exec<OfficialRow>(`${OFFICIAL_SELECT} AND ${MODEL_VISIBLE}`, view.botId)
      .toArray()
      .flatMap((row) => {
        const latest = officialPlatformVersion(row.official_key);
        const content = latest === null ? null : officialSkillVersion(row.official_key, latest);
        return content === null ? [] : [content];
      });
  }

  /** 官方条目当前版本的模型读（同目录口径）：不在 → null。 */
  private officialForModel(name: string, view: SkillModelView): OfficialSkillVersion | null {
    const key = name.toLowerCase();
    return this.modelVisibleOfficial(view).find((item) => item.key === key) ?? null;
  }

  /** `read_skill(name)`：目录里的那份（同目录口径），当前版本正文 + 参考文件路径。不在目录里 → null。 */
  readForModel(name: string, view: SkillModelView): SkillReadResult | null {
    const row = this.modelReadable(name, view);
    if (row === null) {
      const official = this.officialForModel(name, view);
      return official === null
        ? null
        : {
            ...officialLoaded(official),
            taintSources: [],
            name: official.key,
            description: official.description,
            body: official.body,
            references: official.references.map((reference) => reference.path),
          };
    }
    const body = this.records.bodyOf(row.skill_id, row.current_version);
    if (body === null) return null;
    // 不可信版本的原文 description 永不进模型（§5.3）：结果里换成所有者亲写的目录描述
    const description = catalogDescriptionOf(row);
    if (description === null) return null;
    return {
      ...loadedOf(row),
      taintSources: parseTaintSources(JSON.parse(row.taint_sources_json)),
      name: row.name,
      description,
      body,
      references: this.records
        .referencesOf(row.skill_id, row.current_version)
        .map((reference) => reference.path),
    };
  }

  /**
   * `read_skill(name, path)`：目录里那份当前版本的一个参考文件。skill 不在目录里 → `skill_not_found`；没有这个 path（正文 `SKILL.md` 不算
   * 参考文件）→ `reference_not_found`。
   */
  readReferenceForModel(
    name: string,
    path: string,
    view: SkillModelView,
  ): SkillReferenceReadResult | "skill_not_found" | "reference_not_found" {
    const row = this.modelReadable(name, view);
    if (row === null) {
      const official = this.officialForModel(name, view);
      if (official === null) return "skill_not_found";
      const reference = official.references.find((item) => item.path === path);
      if (reference === undefined) return "reference_not_found";
      return {
        ...officialLoaded(official),
        taintSources: [],
        name: official.key,
        path,
        content: reference.content,
      };
    }
    const reference = this.records
      .referencesOf(row.skill_id, row.current_version)
      .find((item) => item.path === path);
    if (reference === undefined) return "reference_not_found";
    return {
      ...loadedOf(row),
      taintSources: parseTaintSources(JSON.parse(row.taint_sources_json)),
      name: row.name,
      path,
      content: reference.content,
    };
  }

  /**
   * `/` 点名的可点名口径（ADR-0307 §4.4）：启用、对本 bot 可见（全部 bot，或本 bot 在指定集合）、需要的连接满足；**含**仅点名的 skill
   * （不看调用方式）。点名那一刻钉住当前版本。
   */
  mentionable(skillId: string, view: SkillModelView): LoadedSkillVersion | null {
    const officialKey = officialKeyOfSkillId(skillId);
    if (officialKey !== null) {
      // 官方条目（SIGLA-2494）：启用、可见、未下线；钉住此刻的平台版本
      const [entry] = this.ctx.storage.sql
        .exec<OfficialRow>(
          `${OFFICIAL_SELECT} AND s.skill_id = ?2 AND s.enabled = 1
           AND (s.scope_mode = 'all_bots'
             OR EXISTS (SELECT 1 FROM skill_bot_scopes b WHERE b.skill_id = s.skill_id AND b.bot_id = ?1))`,
          view.botId,
          skillId,
        )
        .toArray();
      const latest = entry === undefined ? null : officialPlatformVersion(officialKey);
      const content = latest === null ? null : officialSkillVersion(officialKey, latest);
      return content === null ? null : officialLoaded(content);
    }
    const [row] = this.ctx.storage.sql
      .exec<SkillRow>(
        `${SKILL_SELECT} AND s.skill_id = ?2 AND s.enabled = 1
         AND (s.scope_mode = 'all_bots'
           OR EXISTS (SELECT 1 FROM skill_bot_scopes b WHERE b.skill_id = s.skill_id AND b.bot_id = ?1))`,
        view.botId,
        skillId,
      )
      .toArray();
    return row !== undefined && skillRequirementsMet(requiredOf(row), view.grants)
      ? loadedOf(row)
      : null;
  }

  /**
   * 钉住版本的溯源项（Run 的已加载 skill 版本集合用）+ 该版本的污染来源（加载即污染，§5.1）：版本行不存在 → null。
   */
  loadedVersion(
    skillId: string,
    version: number,
  ): (LoadedSkillVersion & { readonly taintSources: readonly TaintSource[] }) | null {
    const officialKey = officialKeyOfSkillId(skillId);
    if (officialKey !== null) {
      // 官方平台版本（SIGLA-2494）：已发布版本永久保留、恒可信
      const content = officialSkillVersion(officialKey, version);
      return content === null ? null : { ...officialLoaded(content), taintSources: [] };
    }
    const [row] = this.ctx.storage.sql
      .exec<{ origin: SkillOrigin; taint_sources_json: string }>(
        `SELECT origin, taint_sources_json FROM skill_versions WHERE skill_id = ? AND version = ?`,
        skillId,
        version,
      )
      .toArray();
    if (row === undefined) return null;
    const taintSources = parseTaintSources(JSON.parse(row.taint_sources_json));
    return {
      skillId,
      version,
      trust: skillTrustOf(taintSources),
      origin: row.origin,
      taintSources,
    };
  }

  /**
   * 一个版本的全部内容（点名投影 / 只读视图 / History 的 View、Compare）：不看启停、可见范围，只看版本还在不在；skill 被硬删、版本内容被
   * 保留策略裁掉 → null。
   */
  versionContent(skillId: string, version: number): SkillVersionContent | null {
    const officialKey = officialKeyOfSkillId(skillId);
    if (officialKey !== null) {
      const content = officialSkillVersion(officialKey, version);
      return content === null
        ? null
        : {
            name: content.key,
            title: officialSkill(officialKey)?.title ?? null,
            version,
            description: content.description,
            body: content.body,
            references: content.references,
          };
    }
    const [row] = this.ctx.storage.sql
      .exec<{ name: string; title: string | null; description: string }>(
        `SELECT name, title, description FROM skill_versions
         WHERE skill_id = ? AND version = ? AND content_pruned = 0`,
        skillId,
        version,
      )
      .toArray();
    if (row === undefined) return null;
    const body = this.records.bodyOf(skillId, version);
    return body === null
      ? null
      : {
          name: row.name,
          title: row.title,
          version,
          description: row.description,
          body,
          references: this.records.referencesOf(skillId, version),
        };
  }

  /**
   * 该 bot 的线程最近用过的 skill 的当前 name（压缩前置块，ADR-0307 §4.3）：按 Run 的已加载 skill 版本集合，最近一次加载的在前；已删的不出现。
   */
  recentlyUsedNames(botId: string, limit: number): string[] {
    const loaded = this.records.host.recentlyLoadedSkills(botId);
    if (loaded.length === 0) return [];
    const names = new Map(
      this.ctx.storage.sql
        .exec<{ skill_id: string; name: string }>(
          `SELECT skill_id, COALESCE(name, official_key) AS name FROM skill_entries
           WHERE skill_id IN (SELECT value FROM json_each(?))`,
          JSON.stringify(loaded.map((item) => item.skillId)),
        )
        .toArray()
        .map((row) => [row.skill_id, row.name]),
    );
    return loaded
      .flatMap((item) => {
        const name = names.get(item.skillId);
        return name === undefined ? [] : [{ name, lastAt: item.lastAt }];
      })
      .sort((a, b) =>
        a.lastAt === b.lastAt ? (a.name < b.name ? -1 : 1) : a.lastAt < b.lastAt ? 1 : -1,
      )
      .slice(0, limit)
      .map((item) => item.name);
  }

  /** 一组 skill 版本的显示名（回复末尾「Used skills」行）：用那个版本的标题，没有退回 name；版本已不存在的不出现。 */
  versionLabels(
    items: readonly { readonly skillId: string; readonly version: number }[],
  ): Map<string, string> {
    if (items.length === 0) return new Map();
    const rows = this.ctx.storage.sql
      .exec<{ skill_id: string; version: number; name: string; title: string | null }>(
        `SELECT v.skill_id, v.version, v.name, v.title FROM skill_versions v
         JOIN json_each(?) j ON v.skill_id = json_extract(j.value, '$[0]') AND v.version = json_extract(j.value, '$[1]')`,
        JSON.stringify(items.map((item) => [item.skillId, item.version])),
      )
      .toArray();
    const labels = new Map(
      rows.map((row) => [skillVersionKey(row.skill_id, row.version), row.title ?? row.name]),
    );
    // 官方平台版本（SIGLA-2494）：英文标题（壳按 key 另做本地化）
    for (const item of items) {
      const key = officialKeyOfSkillId(item.skillId);
      const skill = key === null ? null : officialSkill(key);
      if (skill !== null && officialSkillVersion(skill.key, item.version) !== null) {
        labels.set(skillVersionKey(item.skillId, item.version), skill.title);
      }
    }
    return labels;
  }

  /** 同目录口径：启用、可被模型调用、对本 bot 可见、需要的连接满足。 */
  private modelReadable(name: string, view: SkillModelView): SkillRow | null {
    const [row] = this.ctx.storage.sql
      .exec<SkillRow>(`${SKILL_SELECT} AND ${MODEL_VISIBLE} AND s.name = ?2`, view.botId, name)
      .toArray();
    return row !== undefined && skillRequirementsMet(requiredOf(row), view.grants) ? row : null;
  }
}
