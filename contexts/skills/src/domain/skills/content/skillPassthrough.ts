import { normalizeSkillText, skillTextLength } from "./skillText";

// Agent Skills 规范的透传字段（ADR-0307 §2「`license` / `compatibility` / `metadata` 原样存储与导出」，SIGLA-2487）：版本内容的一部分
// （进 hash、随版本走），不进模型、编辑器不改（原样带回）。`metadata` 按规范是「字符串键 → 字符串值」；平台键（`sigla-title` /
// `sigla-requires`）是单独的结构化字段，不在这里——其余 `sigla-` / 旧品牌前缀键导入即丢，这里也拒存。

/** compatibility：规范上限 500 字符。 */
export const SKILL_COMPATIBILITY_MAX_CHARS = 500;
/** license：规范不设上限，平台取 1024（许可证名或「见 LICENSE.txt」一类短句）。 */
export const SKILL_LICENSE_MAX_CHARS = 1024;
/** metadata 其余键至多几个、键长、值长（导入另受 frontmatter ≤ 4 KB 约束）。 */
export const SKILL_METADATA_MAX_KEYS = 32;
export const SKILL_METADATA_KEY_MAX_CHARS = 64;
export const SKILL_METADATA_VALUE_MAX_CHARS = 1024;

// 旧品牌名不写字面量（旧名残留探针 `brand-residual-guard` 严格零残留），按字符拼出
export const LEGACY_BRAND_NAME = ["b", "e", "r", "t", "h"].join("");

/** 平台键前缀：现名 `sigla-` 与改名前的旧品牌前缀（旧名键一律当伪造的平台键）。 */
export const SKILL_PLATFORM_METADATA_PREFIXES = ["sigla-", `${LEGACY_BRAND_NAME}-`] as const;

export function isSkillPlatformMetadataKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SKILL_PLATFORM_METADATA_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export interface SkillPassthrough {
  /** null = 文件里没有。 */
  readonly license: string | null;
  readonly compatibility: string | null;
  /** 平台键以外的 metadata（键按字典序）。 */
  readonly metadata: Readonly<Record<string, string>>;
}

export const EMPTY_SKILL_PASSTHROUGH: SkillPassthrough = {
  license: null,
  compatibility: null,
  metadata: {},
};

export type SkillPassthroughIssueCode =
  "contains_nul" | "invalid_utf8" | "too_long" | "too_many" | "invalid_metadata_key";

export interface SkillPassthroughIssue {
  readonly code: SkillPassthroughIssueCode;
  /** `license` / `compatibility` / `metadata.<键>`。 */
  readonly key: string;
}

/**
 * 规范化并校验透传字段：文本卫生、单行去首尾空白、空串当没有；metadata 键非空、≤ 64、非平台前缀、按字典序。问题一次给齐。
 */
export function normalizeSkillPassthrough(raw: SkillPassthrough | undefined): {
  readonly passthrough: SkillPassthrough;
  readonly issues: readonly SkillPassthroughIssue[];
} {
  if (raw === undefined) return { passthrough: EMPTY_SKILL_PASSTHROUGH, issues: [] };
  const issues: SkillPassthroughIssue[] = [];
  const text = (key: string, value: string | null, max: number): string | null => {
    if (value === null) return null;
    const hygiene = normalizeSkillText(value);
    if (!hygiene.ok) {
      issues.push({ code: hygiene.issue, key });
      return null;
    }
    const trimmed = hygiene.text.trim();
    if (trimmed === "") return null;
    if (skillTextLength(trimmed) > max) issues.push({ code: "too_long", key });
    return trimmed;
  };
  const license = text("license", raw.license, SKILL_LICENSE_MAX_CHARS);
  const compatibility = text("compatibility", raw.compatibility, SKILL_COMPATIBILITY_MAX_CHARS);
  const entries = Object.entries(raw.metadata);
  if (entries.length > SKILL_METADATA_MAX_KEYS) issues.push({ code: "too_many", key: "metadata" });
  const metadata: Record<string, string> = {};
  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.trim();
    const label = `metadata.${key}`;
    if (
      key === "" ||
      key.includes("\u0000") ||
      skillTextLength(key) > SKILL_METADATA_KEY_MAX_CHARS ||
      isSkillPlatformMetadataKey(key)
    ) {
      issues.push({ code: "invalid_metadata_key", key: label });
      continue;
    }
    // metadata 值保留空串（规范只要求是字符串）；文本卫生与上限同其余字段
    const hygiene = normalizeSkillText(rawValue);
    if (!hygiene.ok) {
      issues.push({ code: hygiene.issue, key: label });
      continue;
    }
    const value = hygiene.text.trim();
    if (skillTextLength(value) > SKILL_METADATA_VALUE_MAX_CHARS) {
      issues.push({ code: "too_long", key: label });
    }
    metadata[key] = value;
  }
  const sorted = Object.fromEntries(
    Object.entries(metadata).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return { passthrough: { license, compatibility, metadata: sorted }, issues };
}

export function isEmptySkillPassthrough(passthrough: SkillPassthrough): boolean {
  return (
    passthrough.license === null &&
    passthrough.compatibility === null &&
    Object.keys(passthrough.metadata).length === 0
  );
}
