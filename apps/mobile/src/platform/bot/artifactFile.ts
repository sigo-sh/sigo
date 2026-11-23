// 云电脑产物（SIGLA-2210，ADR-0257 §8）：mobile 侧把产物 Blob 交给系统。图片预览用 data URL（`Image` 直接吃），
// 下载用 app 缓存目录临时文件 + 系统分享面板（与 CSV 导出同一套 expo-file-system / expo-sharing 约定）。
// 原生边界各自能失败，结果按判别式返回而不是抛；临时文件每条路径都清，删不掉静默（缓存目录由系统回收兜底）。
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

/** `shared` 含用户自己关掉面板（`expo-sharing` 不区分取消）——两者 UX 一致，都不出反馈。 */
export type ArtifactSaveOutcome =
  | { readonly kind: "shared" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "readFailed" }
  | { readonly kind: "writeFailed" }
  | { readonly kind: "shareFailed" };

/** 独立子目录：文件名要与 web 下载时一致，同名文件只会是上一次本功能的残留。 */
const ARTIFACT_DIR_NAME = "bot-artifacts";

/** 文件名只留最后一段，防服务端给的展示名带路径分隔符。 */
function safeFileName(fileName: string): string {
  const base = fileName.replace(/\\/g, "/").split("/").at(-1) ?? "artifact";
  return base === "" || base === "." || base === ".." ? "artifact" : base;
}

/** RN 的 Blob 没有 `arrayBuffer()`，只能走 FileReader（原生侧读）。 */
function readAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (result instanceof ArrayBuffer) resolve(result);
      else reject(new Error("artifact_not_binary"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("artifact_read_failed"));
    reader.readAsArrayBuffer(blob);
  });
}

/** RN 的 `Image` 收 URI；Blob 走 data URL（预览图上限 25 MB，一次性内存可接受）。 */
export function artifactPreviewUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === "string" && result.startsWith("data:")) resolve(result);
      else reject(new Error("artifact_preview_failed"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("artifact_preview_failed"));
    reader.readAsDataURL(blob);
  });
}

function discardArtifact(file: File): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // 缓存目录由系统回收兜底：删不掉不能把一次成功的保存报成失败。
  }
}

/** 产物字节 → 系统分享面板（保存到「文件」/ 发送给其它 App 由面板决定）。 */
export async function shareArtifactBlob(
  blob: Blob,
  fileName: string,
  mimeType: string,
): Promise<ArtifactSaveOutcome> {
  let available: boolean;
  try {
    available = await Sharing.isAvailableAsync();
  } catch {
    available = false;
  }
  if (!available) return { kind: "unavailable" };

  let bytes: ArrayBuffer;
  try {
    bytes = await readAsArrayBuffer(blob);
  } catch {
    return { kind: "readFailed" };
  }

  const name = safeFileName(fileName);
  let file: File;
  try {
    file = new File(new Directory(Paths.cache, ARTIFACT_DIR_NAME), name);
    file.create({ intermediates: true, overwrite: true });
    await file.write(bytes);
  } catch {
    return { kind: "writeFailed" };
  }

  try {
    await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
    return { kind: "shared" };
  } catch {
    return { kind: "shareFailed" };
  } finally {
    discardArtifact(file);
  }
}
