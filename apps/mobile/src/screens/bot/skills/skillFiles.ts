// Skill 导入导出的原生侧文件操作（SIGLA-2495，ADR-0307 §2 / §11）：系统文件选择器 → 字节（`.md` / `.zip` / `.skill`），导出物 → 缓存目录临时文件 → 系统分享面板。
// 解析与安全检查不在这里——两壳与 DO 共用 `@sigla/bot` 的 `parseSkillUpload`，服务端为准。结果按判别式返回而不是抛（同 `pickComputerFile` / `shareCsvFile`）。
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { SKILL_ARCHIVE_MAX_BYTES } from "@sigla/skills/shell";

/** 读到的上传文件：超上限的不读进内存，只记文件名（预览直接报「太大」）。 */
export type SkillUploadSource =
  | { readonly name: string; readonly bytes: Uint8Array }
  | { readonly name: string; readonly bytes: null };

export type SkillPickOutcome =
  | { readonly kind: "canceled" }
  | { readonly kind: "ready"; readonly source: SkillUploadSource }
  | { readonly kind: "failed" };

export async function pickSkillFile(): Promise<SkillPickOutcome> {
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: "*/*",
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled) return { kind: "canceled" };
    const asset = result.assets[0];
    if (asset === undefined || asset.name === "") return { kind: "failed" };
    if (asset.size !== undefined && asset.size > SKILL_ARCHIVE_MAX_BYTES) {
      return { kind: "ready", source: { name: asset.name, bytes: null } };
    }
    const buffer = await (await fetch(asset.uri)).arrayBuffer();
    return { kind: "ready", source: { name: asset.name, bytes: new Uint8Array(buffer) } };
  } catch {
    return { kind: "failed" };
  }
}

/** 原始字节 → base64（≤ 1 MB，分块拼避免 `String.fromCharCode` 参数过多）。 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export type SkillShareOutcome =
  { readonly kind: "shared" } | { readonly kind: "unavailable" } | { readonly kind: "failed" };

const EXPORT_DIR_NAME = "skill-export";

/** 导出物交给系统分享面板（存到「文件」/ 邮件附件等）；临时文件用完即删，删不掉静默。 */
export async function shareSkillExport(blob: Blob, fileName: string): Promise<SkillShareOutcome> {
  let available: boolean;
  try {
    available = await Sharing.isAvailableAsync();
  } catch {
    available = false;
  }
  if (!available) return { kind: "unavailable" };
  let file: File | null = null;
  try {
    const bytes = new Uint8Array(await new Response(blob).arrayBuffer());
    file = new File(new Directory(Paths.cache, EXPORT_DIR_NAME), fileName);
    file.create({ intermediates: true, overwrite: true });
    file.writeSync(bytes);
    await Sharing.shareAsync(file.uri, {
      mimeType: fileName.endsWith(".zip") ? "application/zip" : "text/markdown",
      dialogTitle: fileName,
    });
    return { kind: "shared" };
  } catch {
    return { kind: "failed" };
  } finally {
    try {
      if (file?.exists === true) file.delete();
    } catch {
      // 缓存目录由系统回收兜底
    }
  }
}
