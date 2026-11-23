// 云电脑 composer 的附件选择（SIGLA-2211，规格 `docs/bot/computer.md` §3.5）：系统文件选择器 → 缓存副本，
// 不申请相册 / 文件权限。结果按判别式返回而不是抛（与 `pickAvatarImage` 同一约定）：调用方只按 kind 映文案。
// 系统选择器给的是 `file://` URI 与元数据；字节由上传侧 `fetch(uri).blob()` 取（RN 的原生 Blob 惰性视图，
// 与头像上传同一条路，`new Blob([ArrayBuffer])` 在 RN 不可用）。
import * as DocumentPicker from "expo-document-picker";

export type ComputerFilePickOutcome =
  | { readonly kind: "canceled" }
  | { readonly kind: "ready"; readonly name: string; readonly uri: string }
  | { readonly kind: "failed" };

export async function pickComputerFile(): Promise<ComputerFilePickOutcome> {
  let result: DocumentPicker.DocumentPickerResult;
  try {
    result = await DocumentPicker.getDocumentAsync({
      type: "*/*",
      copyToCacheDirectory: true,
      multiple: false,
    });
  } catch {
    return { kind: "failed" };
  }
  if (result.canceled) return { kind: "canceled" };
  const asset = result.assets[0];
  if (asset === undefined || asset.name === "") return { kind: "failed" };
  return { kind: "ready", name: asset.name, uri: asset.uri };
}
