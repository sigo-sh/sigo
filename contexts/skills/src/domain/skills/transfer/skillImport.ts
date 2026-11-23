import { parseFrontmatterYaml, type YamlValue } from "../content/skillFrontmatter";
import { isSkillPlatformMetadataKey } from "../content/skillPassthrough";
import { SKILL_REQUIRED_LEVELS, type SkillRequiredConnection } from "../skillRequirements";
import { normalizeSkillText, type SkillDraft, type SkillTextIssue } from "../skillRules";

// SKILL.md 导入的解析与规范化（ADR-0307 §2，SIGLA-2486）：纯函数，两壳即时预览与所有者 DO 落库前复验共用同一份，服务端为准。
// 只从文件里取**版本内容**：`name` / `description` / 正文 / `metadata.sigla-title` / `metadata.sigla-requires`，以及规范透传字段
// `license` / `compatibility` / 其余 `metadata`（字符串值，SIGLA-2487 起原样存储与导出）。库状态（启停、可见范围、
// 调用方式、锁定、来源、信任、版本号）永不从文件读——文件里写什么（`metadata.sigla-trust`、`source: official`…）都抬不高自己的来源或信任，
// 只会进「已忽略」。`allowed-tools` 与其他厂商扩展、未知顶层键导入即丢，预览里逐项列出。

/** 整份粘贴文本的上限（UTF-8 字节）：与上传解压后上限同口径，挡超大填充；字段上限另由 `validateSkillDraft` 判。 */
export const SKILL_IMPORT_MAX_BYTES = 1_000_000;
/** frontmatter 上限（UTF-8 字节，不含 `---` 分隔行）。 */
export const SKILL_FRONTMATTER_MAX_BYTES = 4 * 1024;

/** 只认这两个平台键（导出时写出的那两个）；其余 `sigla-` / 旧品牌前缀键导入即丢（`isSkillPlatformMetadataKey`）。 */
const TITLE_KEY = "sigla-title";
const REQUIRES_KEY = "sigla-requires";

/** 整份硬拒的原因（预览里一句话说明，不出字段级问题）。 */
export type SkillImportIssue =
  | SkillTextIssue
  | "too_large"
  | "missing_frontmatter"
  | "frontmatter_too_large"
  | "frontmatter_invalid";

/**
 * 已忽略的一项（预览逐项列）：
 * - `allowed_tools`：`allowed-tools`（skill 永不授予能力，§6；原样导出会被别的客户端当成预批准）；
 * - `platform_metadata`：`metadata` 里 `sigla-title` / `sigla-requires` 以外的 `sigla-` 键（伪造的信任、来源都落在这里）；
 * - `unknown_field`：其余顶层键（厂商扩展、`source` / `trust` / `version` 一类自报库状态）；
 * - `invalid_value`：认识的键但值形状不对（如 `name` 是列表、`sigla-requires` 不是 `[{ connector, level }]`、`license` /
 *   `compatibility` / 其余 `metadata` 值不是字符串——规范要求字符串）。
 */
export type SkillImportIgnoredReason =
  "allowed_tools" | "platform_metadata" | "unknown_field" | "invalid_value";

export interface SkillImportIgnored {
  /** 顶层键名，或 `metadata.<键>`。 */
  readonly key: string;
  readonly reason: SkillImportIgnoredReason;
}

export interface SkillImportParsed {
  /** 文件里的版本内容，尚未过 `validateSkillDraft`（字段级问题由它给）。参考资料只有上传入口有，粘贴恒空。 */
  readonly draft: SkillDraft;
  readonly ignored: readonly SkillImportIgnored[];
}

export type SkillImportParse =
  | { readonly ok: true; readonly parsed: SkillImportParsed }
  | { readonly ok: false; readonly issue: SkillImportIssue };

const FRONTMATTER_FENCE = /^---[ \t]*$/;
const FRONTMATTER_END = /^(?:---|\.\.\.)[ \t]*$/;

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/**
 * 上传入口的字节解码：严格 UTF-8（非法序列硬拒），去掉 BOM。粘贴入口拿到的已是 JS 字符串，不经这里（孤立代理项由文本卫生按非 UTF-8 拒）。
 */
export function decodeSkillBytes(
  bytes: Uint8Array,
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly issue: SkillImportIssue } {
  if (bytes.byteLength > SKILL_IMPORT_MAX_BYTES) return { ok: false, issue: "too_large" };
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    return { ok: true, text };
  } catch {
    return { ok: false, issue: "invalid_utf8" };
  }
}

/** 解析一份 SKILL.md 文本：文本卫生 → 切出 frontmatter（≤ 4 KB）→ 安全 YAML 子集 → 只取版本内容字段。 */
export function parseSkillMarkdown(raw: string): SkillImportParse {
  if (utf8Bytes(raw) > SKILL_IMPORT_MAX_BYTES) return { ok: false, issue: "too_large" };
  const hygiene = normalizeSkillText(raw.startsWith("\uFEFF") ? raw.slice(1) : raw);
  if (!hygiene.ok) return { ok: false, issue: hygiene.issue };
  const lines = hygiene.text.split("\n");
  // 允许 frontmatter 前有空行（粘贴时常带），之后第一行必须是 `---`
  let start = 0;
  while (start < lines.length && lines[start]!.trim() === "") start += 1;
  if (!FRONTMATTER_FENCE.test(lines[start] ?? ""))
    return { ok: false, issue: "missing_frontmatter" };
  const end = lines.findIndex((line, index) => index > start && FRONTMATTER_END.test(line));
  if (end === -1) return { ok: false, issue: "missing_frontmatter" };
  const yaml = lines.slice(start + 1, end).join("\n");
  if (utf8Bytes(yaml) > SKILL_FRONTMATTER_MAX_BYTES) {
    return { ok: false, issue: "frontmatter_too_large" };
  }
  const frontmatter = parseFrontmatterYaml(yaml);
  if (frontmatter === null) return { ok: false, issue: "frontmatter_invalid" };
  // 正文：分隔行之后的全部，去开头空行（规范渲染在分隔行后留一个空行）与尾部空白
  const body = lines
    .slice(end + 1)
    .join("\n")
    .replace(/^\n+/, "")
    .replace(/\s+$/u, "");
  return { ok: true, parsed: fieldsOf(frontmatter, body) };
}

function fieldsOf(
  frontmatter: { readonly [key: string]: YamlValue },
  body: string,
): SkillImportParsed {
  const ignored: SkillImportIgnored[] = [];
  let name = "";
  let description = "";
  let title = "";
  let license: string | null = null;
  let compatibility: string | null = null;
  const metadata: Record<string, string> = {};
  let requiredConnections: SkillRequiredConnection[] = [];
  for (const [key, value] of Object.entries(frontmatter)) {
    switch (key) {
      case "name":
        if (typeof value === "string") name = value;
        else ignored.push({ key, reason: "invalid_value" });
        break;
      case "description":
        if (typeof value === "string") description = value;
        else ignored.push({ key, reason: "invalid_value" });
        break;
      case "allowed-tools":
        ignored.push({ key, reason: "allowed_tools" });
        break;
      case "license":
        if (typeof value === "string") license = value;
        else if (value !== null) ignored.push({ key, reason: "invalid_value" });
        break;
      case "compatibility":
        if (typeof value === "string") compatibility = value;
        else if (value !== null) ignored.push({ key, reason: "invalid_value" });
        break;
      case "metadata": {
        if (value === null) break;
        if (typeof value !== "object" || Array.isArray(value)) {
          ignored.push({ key, reason: "invalid_value" });
          break;
        }
        for (const [metaKey, metaValue] of Object.entries(value as Record<string, YamlValue>)) {
          const label = `metadata.${metaKey}`;
          if (metaKey === TITLE_KEY) {
            if (typeof metaValue === "string") title = metaValue;
            else ignored.push({ key: label, reason: "invalid_value" });
          } else if (metaKey === REQUIRES_KEY) {
            const parsed = requiredConnectionsOf(metaValue);
            if (parsed === null) ignored.push({ key: label, reason: "invalid_value" });
            else requiredConnections = parsed;
          } else if (isSkillPlatformMetadataKey(metaKey)) {
            ignored.push({ key: label, reason: "platform_metadata" });
          } else if (typeof metaValue === "string") {
            metadata[metaKey] = metaValue;
          } else {
            ignored.push({ key: label, reason: "invalid_value" });
          }
        }
        break;
      }
      default:
        ignored.push({ key, reason: "unknown_field" });
    }
  }
  return {
    draft: {
      name,
      title,
      description,
      body,
      references: [],
      requiredConnections,
      passthrough: { license, compatibility, metadata },
    },
    ignored,
  };
}

/**
 * `sigla-requires`：`[{ connector, level: read | write }]`——导出写成 JSON 文本的字符串值（规范要求 metadata 值是字符串），手写的 YAML
 * 列表也认；形状不对整项忽略（不猜）。连接是否在官方目录由 DO 判。
 */
function requiredConnectionsOf(value: YamlValue): SkillRequiredConnection[] | null {
  if (typeof value === "string") {
    let decoded: unknown;
    try {
      decoded = JSON.parse(value);
    } catch {
      return null;
    }
    return isYamlValue(decoded) ? requiredConnectionsOf(decoded) : null;
  }
  if (!Array.isArray(value)) return null;
  const out: SkillRequiredConnection[] = [];
  for (const item of value as readonly YamlValue[]) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as Record<string, YamlValue>;
    const connector = record["connector"];
    const level = record["level"];
    if (
      typeof connector !== "string" ||
      typeof level !== "string" ||
      !(SKILL_REQUIRED_LEVELS as readonly string[]).includes(level) ||
      Object.keys(record).some((key) => key !== "connector" && key !== "level")
    ) {
      return null;
    }
    out.push({ connector, level: level as SkillRequiredConnection["level"] });
  }
  return out;
}

/** JSON 解出的值是不是 YAML 子集的形状（数字 / 布尔不是：`sigla-requires` 只有字符串）。 */
function isYamlValue(value: unknown): value is YamlValue {
  if (value === null || typeof value === "string") return true;
  if (Array.isArray(value)) return value.every(isYamlValue);
  if (typeof value === "object") return Object.values(value).every(isYamlValue);
  return false;
}

/**
 * 撞名时的建议名（§2「建议名加 `-2`」）：`name-2`、`name-3`…第一个没被占的；超 64 位时截断前缀。`taken` 按不分大小写比较。
 */
export function suggestSkillName(name: string, taken: (candidate: string) => boolean): string {
  for (let n = 2; n < 1000; n += 1) {
    const suffix = `-${String(n)}`;
    const base = name.slice(0, 64 - suffix.length).replace(/-+$/, "");
    const candidate = `${base}${suffix}`;
    if (!taken(candidate)) return candidate;
  }
  return name;
}
