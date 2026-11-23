// 私信图片的客户端预处理（SIGLA-2144）：浏览器解码 → canvas 重编码成 WebP（canvas 天然丢弃 EXIF / GPS），
// 最长边 1600px、编码后 ≤ 2 MB。类型以解码结果为准；HEIC 等浏览器解不了的格式直接报错。
import type { DmImageMime } from "@sigla/social";
import { DM_IMAGE_MAX_BYTES } from "@sigla/social/shell";

const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const DM_IMAGE_ACCEPT = ACCEPTED_TYPES.join(",");
const MAX_EDGE = 1600;
/** 依次降质量，直到 ≤ 2 MB（chart 截图通常第一档就够）。 */
const QUALITIES = [0.82, 0.7, 0.6, 0.5] as const;

export interface PreparedDmImage {
  readonly blob: Blob;
  readonly mime: DmImageMime;
  readonly width: number;
  readonly height: number;
}

export function checkDmImageFile(file: Pick<File, "type" | "size">): "type" | "size" | null {
  if (!ACCEPTED_TYPES.includes(file.type)) return "type";
  // 原图可能很大（手机截图 / 相机原图）：不在这里挡，压缩后再看。
  return file.size === 0 ? "size" : null;
}

export async function prepareDmImage(file: File): Promise<PreparedDmImage> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas unavailable");
    context.drawImage(bitmap, 0, 0, width, height);
    for (const quality of QUALITIES) {
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (encoded) => (encoded ? resolve(encoded) : reject(new Error("encode failed"))),
          "image/webp",
          quality,
        );
      });
      if (blob.size <= DM_IMAGE_MAX_BYTES) return { blob, mime: "image/webp", width, height };
    }
    throw new Error("too large");
  } finally {
    bitmap.close();
  }
}
