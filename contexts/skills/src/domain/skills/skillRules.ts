// Skill 字段规则（ADR-0307 §1 / §2）：name 规则、字段上限、文本卫生。纯函数、零运行时依赖，两壳即时校验与所有者 DO 落库前复验共用同一份，
// 服务端为准。与官方 key 共用命名空间的检查留给官方 skill 票（SIGLA-2479 子票）。
import {
  normalizeSkillPassthrough,
  type SkillPassthrough,
  type SkillPassthroughIssueCode,
} from "./content/skillPassthrough";
import {
  SKILL_REFERENCE_MAX_CHARS,
  SKILL_REFERENCE_MAX_FILES,
  SKILL_TOTAL_MAX_CHARS,
  skillReferencePathIssue,
  type SkillReference,
} from "./content/skillReferences";
import { normalizeSkillText, skillTextLength, type SkillTextIssue } from "./content/skillText";
import {
  normalizeSkillRequiredConnections,
  type SkillRequiredConnection,
  type SkillRequiredConnectionIssue,
} from "./skillRequirements";

/** name：1–64 位小写字母 / 数字 / 连字符，首尾非连字符、无 `--`（Agent Skills 规范同口径）。 */
export const SKILL_NAME_MAX_CHARS = 64;
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** 显示标题：可选，≤ 60 字符；不进模型。 */
export const SKILL_TITLE_MAX_CHARS = 60;
/** description：必填，1–1024 字符。 */
export const SKILL_DESCRIPTION_MAX_CHARS = 1024;
/** 正文：Markdown，≤ 16,000 字符。 */
export const SKILL_BODY_MAX_CHARS = 16_000;
/** 正文超过约这么多 token 只提示不阻断（编辑器提示拆分）。 */
export const SKILL_BODY_SOFT_TOKENS = 5_000;
/** `read_skill` 单次结果上限（约 token，ADR-0307 §4.2）：只会截到大参考文件上，编辑器据此提示拆分。 */
export const SKILL_READ_MAX_TOKENS = 8_000;

export { normalizeSkillText, skillTextLength, type SkillTextIssue } from "./content/skillText";

export function isValidSkillName(name: string): boolean {
  return name.length <= SKILL_NAME_MAX_CHARS && SKILL_NAME_PATTERN.test(name);
}

/** 所有者在编辑器里提交的版本内容：name / 标题 / description / 正文 / 参考资料 / 需要的连接。 */
export interface SkillDraft {
  readonly name: string;
  /** 空串 = 不设标题。 */
  readonly title: string;
  readonly description: string;
  readonly body: string;
  /** 参考资料（§2），按提交顺序；落库与 hash 按 path 排序。 */
  readonly references: readonly SkillReference[];
  /** 需要的连接（§6.1），按 connector 排序落库；空 = 不门控。 */
  readonly requiredConnections: readonly SkillRequiredConnection[];
  /**
   * 规范透传字段（`license` / `compatibility` / 其余 `metadata`，SIGLA-2487）：导入原样存、导出原样写；编辑器不改，原样带回。缺省 = 没有。
   */
  readonly passthrough?: SkillPassthrough | undefined;
}

export type SkillDraftField = keyof SkillDraft;
type SkillTextField = Exclude<
  SkillDraftField,
  "references" | "requiredConnections" | "passthrough"
>;

export type SkillDraftIssueCode =
  | SkillTextIssue
  | SkillRequiredConnectionIssue
  | SkillPassthroughIssueCode
  | "unknown_connector"
  | "required"
  | "too_long"
  | "invalid_name"
  | "invalid_path"
  | "unsupported_extension"
  | "duplicate_path"
  | "too_many"
  | "skill_too_large";

export interface SkillDraftIssue {
  readonly field: SkillDraftField;
  readonly code: SkillDraftIssueCode;
  /** `references` 的单文件问题带它的 path；整组问题（数量、整份超限）不带。 */
  readonly path?: string;
  /** `requiredConnections` 的单项问题带它的 connector。 */
  readonly connector?: string;
  /** `passthrough` 的问题带它的键（`license` / `compatibility` / `metadata.<键>`）。 */
  readonly key?: string;
}

export type SkillDraftValidation =
  | {
      readonly ok: true;
      /** 规范化后的草稿：`passthrough` 恒在（没有即空）。 */
      readonly draft: SkillDraft & { readonly passthrough: SkillPassthrough };
      readonly bodyOverSoftLimit: boolean;
      /** 超过 `read_skill` 单次上限、读时会被截断的参考文件（编辑器提示拆分）。 */
      readonly oversizedReferences: readonly string[];
    }
  | { readonly ok: false; readonly issues: readonly SkillDraftIssue[] };

const FIELD_LIMITS: Readonly<Record<SkillTextField, number>> = {
  name: SKILL_NAME_MAX_CHARS,
  title: SKILL_TITLE_MAX_CHARS,
  description: SKILL_DESCRIPTION_MAX_CHARS,
  body: SKILL_BODY_MAX_CHARS,
};

const DRAFT_FIELDS = ["name", "title", "description", "body"] as const;

/**
 * 校验并规范化一份草稿：各字段先过文本卫生；name / title / description 去首尾空白（单行字段），正文只去尾部空白；
 * 必填：name / description / 正文；上限按 {@link FIELD_LIMITS}。全部问题一次给齐（编辑器逐字段标红）。
 */
export function validateSkillDraft(raw: SkillDraft): SkillDraftValidation {
  const issues: SkillDraftIssue[] = [];
  const normalized: Record<SkillTextField, string> = {
    name: "",
    title: "",
    description: "",
    body: "",
  };
  for (const field of DRAFT_FIELDS) {
    const hygiene = normalizeSkillText(raw[field]);
    if (!hygiene.ok) {
      issues.push({ field, code: hygiene.issue });
      continue;
    }
    const text = field === "body" ? hygiene.text.replace(/\s+$/u, "") : hygiene.text.trim();
    normalized[field] = text;
    if (text === "" && field !== "title") {
      issues.push({ field, code: "required" });
      continue;
    }
    if (skillTextLength(text) > FIELD_LIMITS[field]) {
      issues.push({ field, code: "too_long" });
      continue;
    }
    if (field === "name" && !isValidSkillName(text)) issues.push({ field, code: "invalid_name" });
  }
  const references = validateReferences(raw.references, issues);
  const totalChars =
    skillTextLength(normalized.body) +
    references.reduce((sum, reference) => sum + skillTextLength(reference.content), 0);
  if (totalChars > SKILL_TOTAL_MAX_CHARS) {
    issues.push({ field: "references", code: "skill_too_large" });
  }
  const required = normalizeSkillRequiredConnections(raw.requiredConnections);
  for (const issue of required.issues) issues.push({ field: "requiredConnections", ...issue });
  const passthrough = normalizeSkillPassthrough(raw.passthrough);
  for (const issue of passthrough.issues) issues.push({ field: "passthrough", ...issue });
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    draft: {
      ...normalized,
      references,
      requiredConnections: required.connections,
      passthrough: passthrough.passthrough,
    },
    bodyOverSoftLimit: estimateSkillTokens(normalized.body) > SKILL_BODY_SOFT_TOKENS,
    oversizedReferences: references
      .filter((reference) => estimateSkillTokens(reference.content) > SKILL_READ_MAX_TOKENS)
      .map((reference) => reference.path),
  };
}

/**
 * 参考资料（§2）：`references/` 下一层、扩展名白名单、path 不分大小写唯一、≤ 8 个、单个 ≤ 50,000 字符，内容过文本卫生、去尾部空白、
 * 不许空。问题追加进 `issues`；返回规范化后、按 path 排序的列表（有问题的条目也保留，只用于算整份总量）。
 */
function validateReferences(
  raw: readonly SkillReference[],
  issues: SkillDraftIssue[],
): SkillReference[] {
  if (raw.length > SKILL_REFERENCE_MAX_FILES)
    issues.push({ field: "references", code: "too_many" });
  const seen = new Set<string>();
  const out: SkillReference[] = [];
  for (const reference of raw) {
    const path = reference.path.trim();
    const issue = (code: SkillDraftIssueCode) => issues.push({ field: "references", code, path });
    const pathIssue = skillReferencePathIssue(path);
    if (pathIssue !== null) issue(pathIssue);
    else if (seen.has(path.toLowerCase())) issue("duplicate_path");
    seen.add(path.toLowerCase());
    const hygiene = normalizeSkillText(reference.content);
    if (!hygiene.ok) {
      issue(hygiene.issue);
      continue;
    }
    const content = hygiene.text.replace(/\s+$/u, "");
    if (content === "") issue("required");
    else if (skillTextLength(content) > SKILL_REFERENCE_MAX_CHARS) issue("too_long");
    out.push({ path, content });
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

const CJK_CHAR = /[\u3000-\u9fff\uac00-\ud7af\uf900-\ufaff]/u;

/** 粗估 token（CJK 一字一 token，其余约 4 字符一 token）：只用于「超约 5,000 token」提示，不做任何闸。 */
export function estimateSkillTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if (CJK_CHAR.test(char)) cjk += 1;
    else other += 1;
  }
  return cjk + Math.trunc((other + 3) / 4);
}

/**
 * 新建 skill 的初始启停（ADR-0307 §2 / §5.3 / §8）：导入一律停用；其余通道写出可信版本即启用；不可信版本停用——除非 bot 自写确认卡上所有者补了
 * 目录描述（SIGLA-2490）。
 */
export function skillInitiallyEnabled(write: {
  readonly origin: "owner_edit" | "import" | "bot_write" | "copy_official";
  readonly trust: "trusted" | "untrusted";
  readonly catalogDescriptionGiven: boolean;
}): boolean {
  if (write.origin === "import") return false;
  return write.trust === "trusted" || write.catalogDescriptionGiven;
}

/**
 * §7.6 不变量 1：写出新当前版本后，启用着、新版本不可信、没有所有者亲写的目录描述 ⇒ 同一事务自动停用（覆盖导入、恢复到不可信版本、bot 在污染
 * Run 里改）。
 */
export function skillWriteAutoDisables(state: {
  readonly wasEnabled: boolean;
  readonly trust: "trusted" | "untrusted";
  readonly ownerCatalogDescription: boolean;
}): boolean {
  return state.wasEnabled && state.trust === "untrusted" && !state.ownerCatalogDescription;
}
