// 私信图片存相册（SIGLA-2148 定稿 / SIGLA-2150，稿 `mobile-dm-photo`）：原图走 Worker 读、需要会话 Bearer，
// 故先下载到沙箱临时文件，再交给 MediaLibrary 的 write-only 权限写入。iOS 相册对 WebP 支持不稳，
// 统一经 expo-image-manipulator 转 JPEG 再存；临时产物无论成败都删。
import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as MediaLibrary from "expo-media-library";

export type DmPhotoSaveOutcome = "saved" | "denied" | "failed";

function discard(file: File): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // 沙箱临时目录由系统回收兜底：删不掉不能把一次成功的保存报成失败。
  }
}

export async function saveDmPhotoToLibrary(input: {
  readonly uri: string;
  readonly headers: Readonly<Record<string, string>> | null;
  readonly messageId: string | null;
  readonly position: number;
}): Promise<DmPhotoSaveOutcome> {
  let permission;
  try {
    permission = await MediaLibrary.requestPermissionsAsync(true);
  } catch {
    return "denied";
  }
  if (!permission.granted) return "denied";

  const suffix = `${input.messageId ?? "pending"}-${String(input.position)}`;
  const downloaded = new File(Paths.cache, `sigla-dm-${suffix}`);
  let encoded: File | null = null;
  try {
    await File.downloadFileAsync(input.uri, downloaded, {
      headers: input.headers === null ? {} : { ...input.headers },
      idempotent: true,
    });
    const rendered = await ImageManipulator.manipulate(downloaded.uri).renderAsync();
    const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
    encoded = new File(saved.uri);
    await MediaLibrary.Asset.create(saved.uri);
    return "saved";
  } catch {
    return "failed";
  } finally {
    discard(downloaded);
    if (encoded !== null) discard(encoded);
  }
}
