/**
 * 私信选图 + 压缩（SIGLA-2144）：系统相册多选 → 应用 EXIF 方向 → 最长边 1600px → WebP（重编码即去掉位置等元数据）。
 * 与头像同一套原生能力（`expo-image-picker` / `expo-image-manipulator`），不申请相册权限。
 * 返回 `localUri` 给乐观气泡预览；上传字节用 `blob`。
 */
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

import type { DmImageMime } from "@sigla/social";
import { DM_IMAGE_MAX_BYTES, DM_MAX_IMAGES } from "@sigla/social/shell";

const WEBP_TYPE: DmImageMime = "image/webp";
const MAX_EDGE = 1600;
const QUALITIES = [0.82, 0.65, 0.5] as const;

export interface PickedDmImage {
  readonly blob: Blob;
  readonly mime: DmImageMime;
  readonly width: number;
  readonly height: number;
  readonly localUri: string;
}

export type DmImagePickOutcome =
  | { readonly kind: "canceled" }
  | { readonly kind: "ready"; readonly images: readonly PickedDmImage[] }
  | { readonly kind: "tooLarge" }
  | { readonly kind: "failed" };

async function encode(uri: string): Promise<PickedDmImage | null> {
  const oriented = await ImageManipulator.manipulate(uri).renderAsync();
  const scale = Math.min(1, MAX_EDGE / Math.max(oriented.width, oriented.height));
  const width = Math.max(1, Math.round(oriented.width * scale));
  const height = Math.max(1, Math.round(oriented.height * scale));
  let rendered = ImageManipulator.manipulate(oriented);
  if (scale < 1) rendered = rendered.resize({ width, height });
  const resized = await rendered.renderAsync();
  for (const quality of QUALITIES) {
    const saved = await resized.saveAsync({ format: SaveFormat.WEBP, compress: quality });
    // RN 不支持 `new Blob([ArrayBuffer])`；让 fetch 从文件 URI 取原生 Blob（同头像上传）。
    const fetched = await (await fetch(saved.uri)).blob();
    if (fetched.size > DM_IMAGE_MAX_BYTES) continue;
    return {
      blob: new Blob([fetched], { type: WEBP_TYPE }),
      mime: WEBP_TYPE,
      width,
      height,
      localUri: saved.uri,
    };
  }
  return null;
}

export async function pickDmImages(remaining: number): Promise<DmImagePickOutcome> {
  let uris: string[];
  try {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: Math.max(1, Math.min(remaining, DM_MAX_IMAGES)),
      allowsEditing: false,
      quality: 1,
    });
    if (picked.canceled) return { kind: "canceled" };
    uris = picked.assets.flatMap((asset) => (asset.uri ? [asset.uri] : []));
  } catch {
    return { kind: "failed" };
  }
  try {
    const images: PickedDmImage[] = [];
    for (const uri of uris) {
      const image = await encode(uri);
      if (image === null) return { kind: "tooLarge" };
      images.push(image);
    }
    return { kind: "ready", images };
  } catch {
    return { kind: "failed" };
  }
}
