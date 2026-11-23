import { sha256Hex, sha256HexBytes } from "../../domain/skills/content/skillContent";
import type { SkillImportRequest } from "../../domain/skills/skillProtocol";
import { SKILL_IMPORT_PASTE_LABEL } from "../../domain/skills/skillTaintSource";
import { parseSkillMarkdown } from "../../domain/skills/transfer/skillImport";
import {
  parseSkillUpload,
  type SkillUploadIssue,
  type SkillUploadParsed,
} from "../../domain/skills/transfer/skillUpload";

// 导入请求 → 解析结果 + 污染来源的标签与 SHA-256（ADR-0307 §2，SIGLA-2486 / SIGLA-2487）。

/** 污染来源里记的文件名：只留文件名本身（去目录、控制字符），截到上限（`ref` 还要放 SHA-256）。 */
const IMPORT_FILE_LABEL_MAX_CHARS = 120;

function importFileLabel(fileName: string): string {
  const base = fileName.split(/[/\\]/).at(-1) ?? "";
  // eslint-disable-next-line no-control-regex -- 去掉文件名里的控制字符
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  const chars = [...clean];
  return chars.length === 0 ? "upload" : chars.slice(0, IMPORT_FILE_LABEL_MAX_CHARS).join("");
}

function decodeBase64(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

/** 导入请求 → 解析结果 + 污染来源的标签与 SHA-256（粘贴：「paste」+ 原文；上传：原文件名 + 包的原始字节）。 */
export async function importSourceOf(request: SkillImportRequest): Promise<
  | {
      readonly ok: true;
      readonly parsed: Pick<SkillUploadParsed, "draft">;
      readonly label: string;
      readonly sha256: string;
    }
  | { readonly ok: false; readonly issue: SkillUploadIssue }
> {
  if ("text" in request) {
    const parsed = parseSkillMarkdown(request.text);
    if (!parsed.ok) return parsed;
    return {
      ok: true,
      parsed: parsed.parsed,
      label: SKILL_IMPORT_PASTE_LABEL,
      sha256: await sha256Hex(request.text),
    };
  }
  const bytes = decodeBase64(request.file.base64);
  if (bytes === null) return { ok: false, issue: "corrupt" };
  const parsed = parseSkillUpload(request.file.name, bytes);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    parsed: parsed.parsed,
    label: importFileLabel(request.file.name),
    sha256: await sha256HexBytes(bytes),
  };
}
