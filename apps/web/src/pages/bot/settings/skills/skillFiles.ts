// Skill 上传与导出的浏览器侧文件操作（SIGLA-2487，ADR-0307 §2）：读选中 / 拖入的文件、转 base64 上行、把导出物存成下载。解析与安全检查
// 不在这里——两壳与 DO 共用 `@sigla/bot` 的 `parseSkillUpload`，服务端为准。
import { SKILL_ARCHIVE_MAX_BYTES, SKILL_UPLOAD_EXTENSIONS } from "@sigla/skills/shell";

/** 读到的上传文件：超上限的不读进内存，只记文件名（预览直接报「太大」）。 */
export type SkillUploadSource =
  | { readonly name: string; readonly bytes: Uint8Array }
  | { readonly name: string; readonly bytes: null };

/** `<input type="file" accept>` 的值。 */
export const SKILL_UPLOAD_ACCEPT = SKILL_UPLOAD_EXTENSIONS.join(",");

export async function readSkillUpload(file: File): Promise<SkillUploadSource> {
  if (file.size > SKILL_ARCHIVE_MAX_BYTES) return { name: file.name, bytes: null };
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

/** 拖放事件里的第一个文件（拖的不是文件 → null）。 */
export function droppedFile(transfer: DataTransfer): File | null {
  return transfer.files.item(0);
}

export function isFileDrag(transfer: DataTransfer): boolean {
  return transfer.types.includes("Files");
}

/** 原始字节 → base64（≤ 1 MB，分块拼避免 `String.fromCharCode` 参数过多）。 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/** 存成下载（同 `downloadCsv`：revoke 推到下一个任务，同一 task 内撤销会静默掐掉 Firefox / Safari 的下载）。 */
export function saveDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
