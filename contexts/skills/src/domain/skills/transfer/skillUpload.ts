import { SKILL_BODY_PATH } from "../content/skillContent";
import { skillReferencePathIssue, type SkillReference } from "../content/skillReferences";
import { readSkillArchive, type SkillArchiveFile, type SkillArchiveIssue } from "./skillArchive";
import {
  decodeSkillBytes,
  parseSkillMarkdown,
  type SkillImportIssue,
  type SkillImportParsed,
} from "./skillImport";

// 上传导入（ADR-0307 §2，SIGLA-2487）：`.md` 直接当 SKILL.md；`.zip` / `.skill` 先过压缩包安全读取，再认根（包根就是 SKILL.md，或包里恰好
// 一个 `<文件夹>/SKILL.md`），收 SKILL.md 与 `references/` 下一层白名单扩展名的文本文件；其余文件不入库、列进「已丢弃」，正文提到了被丢弃
// 的文件时单独提示（bot 照正文去找会找不到）。纯函数，两壳即时预览与所有者 DO 落库前复验共用同一份，服务端为准。

/** 上传入口认的扩展名（小写比较）；`.skill` 即 zip。 */
export const SKILL_UPLOAD_EXTENSIONS = [".md", ".zip", ".skill"] as const;

export type SkillUploadIssue =
  | SkillImportIssue
  | SkillArchiveIssue
  /** 扩展名不是 `.md` / `.zip` / `.skill`。 */
  | "unsupported_file"
  /** 压缩包里找不到 SKILL.md（包根没有，也不是恰好一个文件夹里有）。 */
  | "missing_skill_md";

export interface SkillUploadParsed extends SkillImportParsed {
  /** 不入库的文件（包内相对 skill 根的路径；根外的文件给包内原路径），按路径排序。 */
  readonly dropped: readonly string[];
  /** `dropped` 里被正文提到的那些（按路径或文件名出现）。 */
  readonly droppedReferenced: readonly string[];
}

export type SkillUploadParse =
  | { readonly ok: true; readonly parsed: SkillUploadParsed }
  | { readonly ok: false; readonly issue: SkillUploadIssue };

/** macOS 打包时塞进来的元数据，不算 skill 的文件，也不列进「已丢弃」（仍计入条目数与解压量）。 */
function isPlatformJunk(path: string): boolean {
  return path.startsWith("__MACOSX/") || path.split("/").at(-1) === ".DS_Store";
}

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? "" : fileName.slice(dot).toLowerCase();
}

export function parseSkillUpload(fileName: string, bytes: Uint8Array): SkillUploadParse {
  const extension = extensionOf(fileName);
  if (extension === ".md") {
    const decoded = decodeSkillBytes(bytes);
    if (!decoded.ok) return decoded;
    const parsed = parseSkillMarkdown(decoded.text);
    if (!parsed.ok) return parsed;
    return { ok: true, parsed: { ...parsed.parsed, dropped: [], droppedReferenced: [] } };
  }
  if (extension !== ".zip" && extension !== ".skill")
    return { ok: false, issue: "unsupported_file" };
  const archive = readSkillArchive(bytes);
  if (!archive.ok) return archive;
  return parseArchiveFiles(archive.files.filter((file) => !isPlatformJunk(file.path)));
}

function parseArchiveFiles(files: readonly SkillArchiveFile[]): SkillUploadParse {
  const root = skillRootOf(files);
  if (root === null) return { ok: false, issue: "missing_skill_md" };
  let skillMd: Uint8Array | null = null;
  const references: SkillReference[] = [];
  const dropped: string[] = [];
  for (const file of files) {
    if (!file.path.startsWith(root)) {
      dropped.push(file.path);
      continue;
    }
    const path = file.path.slice(root.length);
    if (path === SKILL_BODY_PATH) {
      skillMd = file.bytes;
      continue;
    }
    if (skillReferencePathIssue(path) !== null) {
      dropped.push(path);
      continue;
    }
    // 参考资料同 SKILL.md 的严格 UTF-8：非 UTF-8 整包拒（§2 硬拒）
    const decoded = decodeSkillBytes(file.bytes);
    if (!decoded.ok) return decoded;
    references.push({ path, content: decoded.text });
  }
  if (skillMd === null) return { ok: false, issue: "missing_skill_md" };
  const decoded = decodeSkillBytes(skillMd);
  if (!decoded.ok) return decoded;
  const parsed = parseSkillMarkdown(decoded.text);
  if (!parsed.ok) return parsed;
  const draft = parsed.parsed.draft;
  dropped.sort();
  return {
    ok: true,
    parsed: {
      draft: { ...draft, references },
      ignored: parsed.parsed.ignored,
      dropped,
      droppedReferenced: dropped.filter((path) => mentions(draft.body, path)),
    },
  };
}

/** skill 根：包根有 SKILL.md → ""；否则恰好一个 `<文件夹>/SKILL.md` → `<文件夹>/`；都不是 → null。 */
function skillRootOf(files: readonly SkillArchiveFile[]): string | null {
  if (files.some((file) => file.path === SKILL_BODY_PATH)) return "";
  const nested = files.filter((file) => {
    const parts = file.path.split("/");
    return parts.length === 2 && parts[1] === SKILL_BODY_PATH;
  });
  return nested.length === 1 ? `${nested[0]!.path.split("/")[0]!}/` : null;
}

/** 正文提到了这个文件吗：完整路径，或文件名（至少 3 个字符，免得 `a` 一类误报）。 */
function mentions(body: string, path: string): boolean {
  if (body.includes(path)) return true;
  const name = path.split("/").at(-1) ?? "";
  return name.length >= 3 && body.includes(name);
}
