import { AVATAR_MAX_BYTES, squareCrop } from "@sigla/users/shell";

/** 上传前的客户端校验失败原因：类型不符 / 超过 2 MB。 */
export type AvatarFileProblem = "type" | "size";

const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const AVATAR_ACCEPT = ACCEPTED_TYPES.join(",");

export function checkAvatarFile(file: Pick<File, "type" | "size">): AvatarFileProblem | null {
  if (!ACCEPTED_TYPES.includes(file.type)) return "type";
  if (file.size > AVATAR_MAX_BYTES) return "size";
  return null;
}

/** 居中方裁 → 512px → WebP。圆形只是 CSS 展示，不在像素里抠圆。 */
export async function prepareAvatarImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const { sx, sy, side, output } = squareCrop(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = output;
    canvas.height = output;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas unavailable");
    context.drawImage(bitmap, sx, sy, side, side, 0, 0, output, output);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("encode failed"))),
        "image/webp",
        0.9,
      );
    });
  } finally {
    bitmap.close();
  }
}
