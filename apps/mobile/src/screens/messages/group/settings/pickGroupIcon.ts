/**
 * 群图标选图（SIGLA-2334，稿「Square image, at least 256 × 256」）：系统相册 → 应用 EXIF 方向 → 居中方裁 → 缩到 512 → WebP。
 * 与头像同一套原生能力（`expo-image-picker` / `expo-image-manipulator`，同 web `prepareGroupIcon` 口径），不申请相册权限。
 */
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

import type { DmImageUploadInput } from "@sigla/social";
import { squareCrop } from "@sigla/users/shell";

/** 短边下限（稿：至少 256 × 256）。 */
const GROUP_ICON_MIN_EDGE = 256;
const WEBP_QUALITY = 0.86;

export type GroupIconPickOutcome =
  | { readonly kind: "canceled" }
  | { readonly kind: "ready"; readonly icon: DmImageUploadInput }
  | { readonly kind: "too-small" }
  | { readonly kind: "failed" };

async function encodeIcon(uri: string): Promise<GroupIconPickOutcome> {
  const oriented = await ImageManipulator.manipulate(uri).renderAsync();
  const { sx, sy, side, output } = squareCrop(oriented.width, oriented.height);
  if (side < GROUP_ICON_MIN_EDGE) return { kind: "too-small" };
  const square = await ImageManipulator.manipulate(oriented)
    .crop({ originX: sx, originY: sy, width: side, height: side })
    .resize({ width: output })
    .renderAsync();
  const saved = await square.saveAsync({ format: SaveFormat.WEBP, compress: WEBP_QUALITY });
  // RN 不支持 `new Blob([ArrayBuffer])`：让 fetch 从文件 URI 取原生 Blob（同头像上传）。
  const fetched = await (await fetch(saved.uri)).blob();
  return {
    kind: "ready",
    icon: {
      blob: new Blob([fetched], { type: "image/webp" }),
      mime: "image/webp",
      width: output,
      height: output,
    },
  };
}

export async function pickGroupIcon(): Promise<GroupIconPickOutcome> {
  let uri: string;
  try {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: false,
      allowsEditing: false,
      quality: 1,
    });
    if (picked.canceled) return { kind: "canceled" };
    const asset = picked.assets[0];
    if (asset === undefined) return { kind: "failed" };
    uri = asset.uri;
  } catch {
    return { kind: "failed" };
  }
  try {
    return await encodeIcon(uri);
  } catch {
    return { kind: "failed" };
  }
}
