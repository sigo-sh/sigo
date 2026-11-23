// 群图片 / 图标的存储与扫描端口（SIG-42）：群管理（图标）与群内容（消息图片）共用，壳装配 R2 与 CSAM 扫描。
import type { DmImageMime } from "../../domain/dm/dmMedia";

/** 图片字节存储（群图标 / 群图片同一个私有 R2 桶）。`put` 失败上抛，用例回 SERVICE_UNAVAILABLE。 */
export interface GroupObjectStore {
  put(objectKey: string, bytes: Uint8Array, mime: DmImageMime, cacheControl: string): Promise<void>;
  delete(objectKey: string): Promise<void>;
}

export type GroupImageScanRejection = "IMAGE_REJECTED" | "CSAM_SCAN_UNAVAILABLE";

/** 上传前的 CSAM 扫描（生产 fail closed）。 */
export type GroupImageScan = (
  bytes: Uint8Array,
  mime: DmImageMime,
  context: { readonly groupId: string; readonly channelId: string | null; readonly userId: string },
) => Promise<
  { readonly ok: true } | { readonly ok: false; readonly error: GroupImageScanRejection }
>;

/** 图片字节在用例里被拒（嗅探 / 大小 / 扫描 / 存储），与群 DO 的拒绝码并列。 */
export type GroupImageRejection =
  "UNSUPPORTED_IMAGE_TYPE" | "PAYLOAD_TOO_LARGE" | GroupImageScanRejection | "SERVICE_UNAVAILABLE";
