// 私信图片的领域规则（ADR-0252 §18，SIGLA-2144）：一条消息最多 4 张、单张编码后 ≤ 2 MB，
// 只收 JPG / PNG / WebP（类型以魔数为准，不信 Content-Type）。客户端压缩去 EXIF 后上传，
// 服务端只做二次校验；图片对象住私有 R2 桶，读取经 Worker 校验会话成员。

/** 一条消息最多带几张图片（ADR-0252 §5）。 */
export const DM_MAX_IMAGES = 4;
/** 单张图片编码后的上限（与头像同档；客户端压缩后的目标）。 */
export const DM_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
/** 上传票据有效期：够一次慢网上传，过时未挂到消息上的对象由 DO 清理。 */
export const DM_MEDIA_UPLOAD_TTL_MS = 10 * 60_000;
/** 缩略图最长边（Image Transformations 的 width）。 */
export const DM_IMAGE_THUMB_WIDTH = 480;

export const DM_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type DmImageMime = (typeof DM_IMAGE_MIME_TYPES)[number];

export type DmImageType = "jpeg" | "png" | "webp";

const MIME_OF: Readonly<Record<DmImageType, DmImageMime>> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/** 按魔数判定图片类型；非 JPG / PNG / WebP → null。 */
export function sniffDmImage(bytes: Uint8Array): DmImageType | null {
  const at = (offset: number, ...expected: number[]) =>
    expected.every((value, index) => bytes[offset + index] === value);
  if (at(0, 0xff, 0xd8, 0xff)) return "jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  return null;
}

export function dmImageMimeOf(type: DmImageType): DmImageMime {
  return MIME_OF[type];
}

/** 客户端报的宽高：只收正整数、上限 10000；缺省 / 非法 → null（不影响展示）。 */
export function normalizeDmImageDimension(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0 || value > 10_000)
    return null;
  return value;
}

/** 图片消息纯图片、没有正文时库里的哨兵正文（schema 要求 text 消息 body 非空；客户端读模型把它折成 null）。 */
export const DM_IMAGE_ONLY_BODY = "\u200b";

export function isDmImageOnlyBody(body: string | null): boolean {
  return body === DM_IMAGE_ONLY_BODY;
}
