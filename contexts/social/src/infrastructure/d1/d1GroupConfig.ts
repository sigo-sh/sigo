// 运营台自动群配置（ADR-0280 §6、ADR-0282 §2，SIGLA-2314）：模板版本、平台屏蔽词与平台链接白名单。
// 全部是「只追加版本」的配置源——运营台每次保存写一个新版本，读端永远取最新版本；历史版本留给审计与回滚。
// 平台词表 / 白名单在群连接时注入群 DO（发送路径零网络 I/O），在线连接要重连才识别新版本。
import {
  validateAutoGroupTemplateBody,
  type AutoGroupTemplate,
  type AutoGroupTemplateBody,
  type AutoGroupTemplateError,
  type AutoGroupTemplateKind,
} from "../../domain/group/autoGroupTemplate";
import {
  parsePlatformBlockedTermEntries,
  PLATFORM_BLOCKED_TERM_ENTRIES,
  validatePlatformBlockedTerms,
  type PlatformBlockedTermEntry,
  type PlatformBlockedTermListResult,
} from "../../domain/group/groupBlockedTerms";
import { PLATFORM_LINK_HOSTS, validatePlatformLinkHosts } from "../../domain/group/groupLinks";
import type { SocialD1BatchSession } from "./d1BlockRepository";

export interface PlatformBlockedTermSet {
  readonly version: number;
  readonly entries: readonly PlatformBlockedTermEntry[];
}

export interface PlatformLinkAllowlist {
  readonly version: number;
  readonly hosts: readonly string[];
}

/** 版本行的元数据（谁、何时；原因在 D1 `ops_audit`，由壳按版本拼上）。 */
export interface ConfigVersionMeta {
  readonly version: number;
  readonly createdAt: string;
  /** 运营人员 ID；内置播种 = `system`。 */
  readonly createdBy: string;
}

export interface GroupConfigStore {
  /** asset / outcome 各一份最新模板。 */
  latestTemplates(): Promise<readonly AutoGroupTemplate[]>;
  /** 某个 kind 的全部版本（新 → 旧），审计 / 回滚用。 */
  templateVersions(kind: AutoGroupTemplateKind): Promise<readonly AutoGroupTemplate[]>;
  /** 某个 kind 的全部版本 + 谁、何时（新 → 旧；运营台模板页右栏版本历史）。 */
  templateHistory(
    kind: AutoGroupTemplateKind,
  ): Promise<readonly (ConfigVersionMeta & { readonly template: AutoGroupTemplate })[]>;
  /** 活着的自动群各用哪份模板（Used by N groups）。 */
  templateUsage(): Promise<Readonly<Record<AutoGroupTemplateKind, number>>>;
  /** 某个 kind 每个字段被多少个活着的群覆盖（Overridden in）。 */
  overrideCounts(kind: AutoGroupTemplateKind): Promise<Readonly<Record<string, number>>>;
  /** 某个字段被哪些活着的群覆盖（Overridden in 点进去的群清单，至多 200）。 */
  overriddenGroups(kind: AutoGroupTemplateKind, field: string): Promise<readonly string[]>;
  /** 一个群当前投影的覆盖字段（按字段名排序）。 */
  projectedOverrideFields(groupId: string): Promise<readonly string[]>;
  /** 写单群覆盖投影（整群替换：先删后插，一个事务）。 */
  projectOverrides(input: {
    readonly groupId: string;
    readonly templateKind: AutoGroupTemplateKind;
    readonly fields: readonly string[];
    readonly now: string;
  }): Promise<void>;
  platformBlockedTermHistory(): Promise<
    readonly (ConfigVersionMeta & { readonly entries: readonly PlatformBlockedTermEntry[] })[]
  >;
  platformLinkAllowlistHistory(): Promise<
    readonly (ConfigVersionMeta & { readonly hosts: readonly string[] })[]
  >;
  /** 追加一个模板版本；正文不合法整份拒绝。 */
  saveTemplate(input: {
    readonly kind: AutoGroupTemplateKind;
    readonly body: unknown;
    readonly operatorId: string;
    readonly now: string;
  }): Promise<
    | { readonly ok: true; readonly template: AutoGroupTemplate }
    | { readonly ok: false; readonly error: AutoGroupTemplateError }
  >;
  platformBlockedTerms(): Promise<PlatformBlockedTermSet>;
  platformLinkAllowlist(): Promise<PlatformLinkAllowlist>;
  savePlatformBlockedTerms(input: {
    readonly entries: unknown;
    readonly operatorId: string;
    readonly now: string;
  }): Promise<
    | { readonly ok: true; readonly set: PlatformBlockedTermSet }
    | Extract<PlatformBlockedTermListResult, { readonly ok: false }>
  >;
  savePlatformLinkAllowlist(input: {
    readonly hosts: unknown;
    readonly operatorId: string;
    readonly now: string;
  }): Promise<
    | { readonly ok: true; readonly allowlist: PlatformLinkAllowlist }
    | {
        readonly ok: false;
        readonly error: "INVALID_HOST" | "PLATFORM_BLOCKED_HOST" | "TOO_MANY_HOSTS";
      }
  >;
}

/** 平台配置在 isolate 内的缓存时长（保存时本地立即失效；跨 isolate 最迟这么久）。 */
export const GROUP_CONFIG_CACHE_TTL_MS = 5_000;

interface CacheEntry<T> {
  readonly value: T;
  readonly fetchedAtMs: number;
}

const blockedTermsCache = new Map<string, CacheEntry<PlatformBlockedTermSet>>();
const linkAllowlistCache = new Map<string, CacheEntry<PlatformLinkAllowlist>>();

/** 测试 / 配置写入后清缓存（写入方与读取方同 isolate 时立即生效）。 */
export function clearGroupConfigCache(): void {
  blockedTermsCache.clear();
  linkAllowlistCache.clear();
}

function parseEntries(json: string): readonly PlatformBlockedTermEntry[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed)
      ? parsePlatformBlockedTermEntries(parsed)
      : PLATFORM_BLOCKED_TERM_ENTRIES;
  } catch {
    return PLATFORM_BLOCKED_TERM_ENTRIES;
  }
}

function parseHosts(json: string): readonly string[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((host) => typeof host === "string")
      : PLATFORM_LINK_HOSTS;
  } catch {
    return PLATFORM_LINK_HOSTS;
  }
}

export function createD1GroupConfig(
  db: SocialD1BatchSession,
  nowMs: () => number,
): GroupConfigStore {
  const cacheKey = "social";
  const cached = <T>(entry: CacheEntry<T> | undefined, read: () => Promise<T>): Promise<T> =>
    entry !== undefined && nowMs() - entry.fetchedAtMs < GROUP_CONFIG_CACHE_TTL_MS
      ? Promise.resolve(entry.value)
      : read();

  const readBlockedTerms = async (): Promise<PlatformBlockedTermSet> => {
    const row = await db
      .prepare(
        "SELECT version, entries_json FROM platform_blocked_term_sets ORDER BY version DESC LIMIT 1",
      )
      .first<{ version: number; entries_json: string }>();
    const set =
      row === null
        ? { version: 0, entries: PLATFORM_BLOCKED_TERM_ENTRIES }
        : { version: row.version, entries: parseEntries(row.entries_json) };
    blockedTermsCache.set(cacheKey, { value: set, fetchedAtMs: nowMs() });
    return set;
  };

  const readLinkAllowlist = async (): Promise<PlatformLinkAllowlist> => {
    const row = await db
      .prepare(
        "SELECT version, hosts_json FROM platform_link_allowlist_versions ORDER BY version DESC LIMIT 1",
      )
      .first<{ version: number; hosts_json: string }>();
    const allowlist =
      row === null
        ? { version: 0, hosts: PLATFORM_LINK_HOSTS }
        : { version: row.version, hosts: parseHosts(row.hosts_json) };
    linkAllowlistCache.set(cacheKey, { value: allowlist, fetchedAtMs: nowMs() });
    return allowlist;
  };

  return {
    async latestTemplates() {
      const rows = await db
        .prepare(
          `SELECT t.kind, t.version, t.body_json
           FROM auto_group_templates t
           JOIN (SELECT kind, MAX(version) AS version FROM auto_group_templates GROUP BY kind) latest
             ON latest.kind = t.kind AND latest.version = t.version
           ORDER BY t.kind`,
        )
        .all<{ kind: AutoGroupTemplateKind; version: number; body_json: string }>();
      return rows.results.flatMap((row) => {
        const validated = validateAutoGroupTemplateBody(row.kind, JSON.parse(row.body_json));
        return validated.ok ? [{ ...validated.template, version: row.version }] : [];
      });
    },

    async templateVersions(kind) {
      const rows = await db
        .prepare(
          "SELECT version, body_json FROM auto_group_templates WHERE kind = ? ORDER BY version DESC",
        )
        .bind(kind)
        .all<{ version: number; body_json: string }>();
      return rows.results.flatMap((row) => {
        const validated = validateAutoGroupTemplateBody(kind, JSON.parse(row.body_json));
        return validated.ok ? [{ ...validated.template, version: row.version }] : [];
      });
    },

    async saveTemplate({ kind, body, operatorId, now }) {
      const validated = validateAutoGroupTemplateBody(kind, body);
      if (!validated.ok) return validated;
      const row = await db
        .prepare(
          "SELECT COALESCE(MAX(version), 0) + 1 AS version FROM auto_group_templates WHERE kind = ?",
        )
        .bind(kind)
        .first<{ version: number }>();
      const version = row?.version ?? 1;
      const template: AutoGroupTemplateBody & {
        readonly moderation: AutoGroupTemplate["moderation"];
      } = {
        defaultChannelName: validated.template.defaultChannelName,
        staffChannelName: validated.template.staffChannelName,
        rules: validated.template.rules,
        moderation: validated.template.moderation,
        linkHosts: validated.template.linkHosts,
        blockedTerms: validated.template.blockedTerms,
      };
      // 版本行与配置审计一个事务：并发保存撞同一版本号 = 主键冲突，整批回滚（不留没审计的版本）。
      await db.batch([
        db
          .prepare(
            "INSERT INTO auto_group_templates (kind, version, body_json, created_at, created_by) VALUES (?, ?, ?, ?, ?)",
          )
          .bind(kind, version, JSON.stringify(template), now, operatorId),
        db
          .prepare(
            `INSERT INTO group_config_audit (audit_id, action, target, detail_json, operator_id, created_at)
             VALUES (?, 'template_save', ?, ?, ?, ?)`,
          )
          .bind(
            `cfg_${kind}_${version}_${now}`,
            `${kind}:v${version}`,
            JSON.stringify({ kind, version }),
            operatorId,
            now,
          ),
      ]);
      return { ok: true, template: { ...validated.template, version } };
    },

    async templateHistory(kind) {
      const rows = await db
        .prepare(
          "SELECT version, body_json, created_at, created_by FROM auto_group_templates WHERE kind = ? ORDER BY version DESC",
        )
        .bind(kind)
        .all<{
          version: number;
          body_json: string;
          created_at: string;
          created_by: string | null;
        }>();
      return rows.results.flatMap((row) => {
        const validated = validateAutoGroupTemplateBody(kind, JSON.parse(row.body_json));
        return validated.ok
          ? [
              {
                version: row.version,
                createdAt: row.created_at,
                createdBy: row.created_by ?? "system",
                template: { ...validated.template, version: row.version },
              },
            ]
          : [];
      });
    },

    async templateUsage() {
      const rows = await db
        .prepare(
          "SELECT template_kind, COUNT(*) AS n FROM auto_groups WHERE retired_at IS NULL GROUP BY template_kind",
        )
        .all<{ template_kind: AutoGroupTemplateKind; n: number }>();
      const usage: Record<AutoGroupTemplateKind, number> = { asset: 0, outcome: 0 };
      for (const row of rows.results) usage[row.template_kind] = row.n;
      return usage;
    },

    async overrideCounts(kind) {
      const rows = await db
        .prepare(
          `SELECT o.field, COUNT(*) AS n FROM group_template_overrides o
           JOIN auto_groups a ON a.group_id = o.group_id AND a.retired_at IS NULL
           WHERE o.template_kind = ? GROUP BY o.field`,
        )
        .bind(kind)
        .all<{ field: string; n: number }>();
      return Object.fromEntries(rows.results.map((row) => [row.field, row.n]));
    },

    async overriddenGroups(kind, field) {
      const rows = await db
        .prepare(
          `SELECT o.group_id FROM group_template_overrides o
           JOIN auto_groups a ON a.group_id = o.group_id AND a.retired_at IS NULL
           WHERE o.template_kind = ? AND o.field = ? ORDER BY o.updated_at DESC LIMIT 200`,
        )
        .bind(kind, field)
        .all<{ group_id: string }>();
      return rows.results.map((row) => row.group_id);
    },

    async projectedOverrideFields(groupId) {
      const rows = await db
        .prepare("SELECT field FROM group_template_overrides WHERE group_id = ? ORDER BY field")
        .bind(groupId)
        .all<{ field: string }>();
      return rows.results.map((row) => row.field);
    },

    async projectOverrides({ groupId, templateKind, fields, now }) {
      // 整群替换在一个事务里：并发 PATCH 不会交错撞主键，读端也看不到删了一半的字段集。
      await db.batch([
        db.prepare("DELETE FROM group_template_overrides WHERE group_id = ?").bind(groupId),
        db
          .prepare(
            `INSERT INTO group_template_overrides (group_id, field, template_kind, updated_at)
             SELECT ?, value, ?, ? FROM json_each(?)`,
          )
          .bind(groupId, templateKind, now, JSON.stringify(fields)),
      ]);
    },

    async platformBlockedTermHistory() {
      const rows = await db
        .prepare(
          "SELECT version, entries_json, created_at, created_by FROM platform_blocked_term_sets ORDER BY version DESC",
        )
        .all<{ version: number; entries_json: string; created_at: string; created_by: string }>();
      return rows.results.map((row) => ({
        version: row.version,
        createdAt: row.created_at,
        createdBy: row.created_by,
        entries: parseEntries(row.entries_json),
      }));
    },

    async platformLinkAllowlistHistory() {
      const rows = await db
        .prepare(
          "SELECT version, hosts_json, created_at, created_by FROM platform_link_allowlist_versions ORDER BY version DESC",
        )
        .all<{ version: number; hosts_json: string; created_at: string; created_by: string }>();
      return rows.results.map((row) => ({
        version: row.version,
        createdAt: row.created_at,
        createdBy: row.created_by,
        hosts: parseHosts(row.hosts_json),
      }));
    },

    platformBlockedTerms() {
      return cached(blockedTermsCache.get(cacheKey), readBlockedTerms);
    },

    platformLinkAllowlist() {
      return cached(linkAllowlistCache.get(cacheKey), readLinkAllowlist);
    },

    async savePlatformBlockedTerms({ entries, operatorId, now }) {
      // 上一版本已有的词条原样沿用（加入者与时刻不变），新词条逐条严格校验。
      const previous = await readBlockedTerms();
      const validated = validatePlatformBlockedTerms(entries, {
        previous: previous.entries,
        operatorId,
        now,
      });
      if (!validated.ok) return validated;
      const row = await db
        .prepare("SELECT COALESCE(MAX(version), 0) + 1 AS version FROM platform_blocked_term_sets")
        .first<{ version: number }>();
      const version = row?.version ?? 1;
      await db.batch([
        db
          .prepare(
            "INSERT INTO platform_blocked_term_sets (version, entries_json, created_at, created_by) VALUES (?, ?, ?, ?)",
          )
          .bind(version, JSON.stringify(validated.entries), now, operatorId),
        db
          .prepare(
            `INSERT INTO group_config_audit (audit_id, action, target, detail_json, operator_id, created_at)
             VALUES (?, 'platform_terms_save', 'platform_blocked_terms', ?, ?, ?)`,
          )
          .bind(`cfg_terms_${version}_${now}`, JSON.stringify({ version }), operatorId, now),
      ]);
      clearGroupConfigCache();
      return { ok: true, set: { version, entries: validated.entries } };
    },

    async savePlatformLinkAllowlist({ hosts, operatorId, now }) {
      const validated = validatePlatformLinkHosts(hosts);
      if (!validated.ok) return validated;
      const row = await db
        .prepare(
          "SELECT COALESCE(MAX(version), 0) + 1 AS version FROM platform_link_allowlist_versions",
        )
        .first<{ version: number }>();
      const version = row?.version ?? 1;
      await db.batch([
        db
          .prepare(
            "INSERT INTO platform_link_allowlist_versions (version, hosts_json, created_at, created_by) VALUES (?, ?, ?, ?)",
          )
          .bind(version, JSON.stringify(validated.hosts), now, operatorId),
        db
          .prepare(
            `INSERT INTO group_config_audit (audit_id, action, target, detail_json, operator_id, created_at)
             VALUES (?, 'platform_links_save', 'platform_link_allowlist', ?, ?, ?)`,
          )
          .bind(`cfg_links_${version}_${now}`, JSON.stringify({ version }), operatorId, now),
      ]);
      clearGroupConfigCache();
      return { ok: true, allowlist: { version, hosts: validated.hosts } };
    },
  };
}
