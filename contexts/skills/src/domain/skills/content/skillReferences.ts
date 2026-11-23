// Skill 参考资料（ADR-0307 §2）：`references/` 下一层的文本文件，按需经 `read_skill` 的 `path` 读。纯函数，两壳即时预览与所有者 DO 落库前
// 复验共用同一份，服务端为准。

/** 参考资料都在这个目录下一层（Agent Skills 交换格式的 `references/`）。 */
export const SKILL_REFERENCES_DIR = "references/";
/** 允许的扩展名（小写比较）。 */
export const SKILL_REFERENCE_EXTENSIONS = [".md", ".txt", ".csv", ".json"] as const;
/** 一份 skill 至多几个参考文件。 */
export const SKILL_REFERENCE_MAX_FILES = 8;
/** 单个参考文件上限（码点）。 */
export const SKILL_REFERENCE_MAX_CHARS = 50_000;
/** 整份 skill（正文 + 全部参考资料）上限（码点）。 */
export const SKILL_TOTAL_MAX_CHARS = 200_000;
/** 文件名（不含目录）上限：`skill_version_files.path` ≤ 200，留足 `references/` 前缀。 */
export const SKILL_REFERENCE_NAME_MAX_CHARS = 100;

// 文件名：首字符字母数字，其余字母数字 / 点 / 连字符 / 下划线；不含路径分隔符（只认一层）、不以点开头（无隐藏文件）
const REFERENCE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** 一个参考文件：`path` 恒为 `references/<文件名>`。 */
export interface SkillReference {
  readonly path: string;
  readonly content: string;
}

export type SkillReferencePathIssue = "invalid_path" | "unsupported_extension";

/** `references/<文件名>` 的文件名部分；不是这个形状 → null。 */
export function skillReferenceFileName(path: string): string | null {
  if (!path.startsWith(SKILL_REFERENCES_DIR)) return null;
  const name = path.slice(SKILL_REFERENCES_DIR.length);
  return name.length > 0 &&
    name.length <= SKILL_REFERENCE_NAME_MAX_CHARS &&
    REFERENCE_NAME_PATTERN.test(name)
    ? name
    : null;
}

/** 文件名 → 存储路径（编辑器新建 / 上传时用）。 */
export function skillReferencePath(fileName: string): string {
  return `${SKILL_REFERENCES_DIR}${fileName.trim()}`;
}

/** 路径合不合规：一层、文件名字符集、扩展名白名单。 */
export function skillReferencePathIssue(path: string): SkillReferencePathIssue | null {
  const name = skillReferenceFileName(path);
  if (name === null) return "invalid_path";
  const lower = name.toLowerCase();
  return SKILL_REFERENCE_EXTENSIONS.some((extension) => lower.endsWith(extension))
    ? null
    : "unsupported_extension";
}
