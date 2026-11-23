// 群图标的客户端预处理（SIGLA-2333，稿「Square image, at least 256 × 256」）：居中裁成方图、缩到 512px、
// 重编码 WebP（canvas 顺带丢掉 EXIF）。服务端只收方图（`GroupMediaPort.uploadIcon`）。
import type { DmImageUploadInput } from "@sigla/social";

export const GROUP_ICON_MIN_EDGE = 256;
const ICON_EDGE = 512;

export async function prepareGroupIcon(file: File): Promise<DmImageUploadInput | "too-small"> {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    if (side < GROUP_ICON_MIN_EDGE) return "too-small";
    const edge = Math.min(ICON_EDGE, side);
    const canvas = document.createElement("canvas");
    canvas.width = edge;
    canvas.height = edge;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas unavailable");
    const sx = (bitmap.width - side) / 2;
    const sy = (bitmap.height - side) / 2;
    context.drawImage(bitmap, sx, sy, side, side, 0, 0, edge, edge);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (encoded) => (encoded ? resolve(encoded) : reject(new Error("encode failed"))),
        "image/webp",
        0.86,
      );
    });
    return { blob, mime: "image/webp", width: edge, height: edge };
  } finally {
    bitmap.close();
  }
}
