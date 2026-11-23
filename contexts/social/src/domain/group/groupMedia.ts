// 群图片的领域规则（PRD §E，SIGLA-2294）：格式与上限沿用私信（≤ 4 张、JPG / PNG / WebP 按魔数、单张 ≤ 2 MB、
// 上传票据 10 分钟），差异只在可见性与存储：每网一个私有 R2 桶，三类对象按前缀分；
// 公开群全体成员频道里 visible 消息的图片下发 HMAC 签名 URL（Worker 只验签、不唤醒群 DO），
// 私密群与 staff 频道走会话鉴权、由群 DO 校验成员与受众后读。

import { isUlid } from "@sigla/shared-kernel";

import type { ChannelAudience, GroupVisibility } from "../social.types";
import { CHANNEL_ID_PATTERN, GROUP_ID_PATTERN } from "./groupIdentity";

/** 群桶里的三类对象前缀（PRD §E）：图片 / 归档段（SIGLA-2296）/ 举报证据副本（SIGLA-2306）。 */
export const GROUP_MEDIA_PREFIX = "group-media/";
export const GROUP_ARCHIVE_PREFIX = "group-archive/";
export const GROUP_EVIDENCE_PREFIX = "group-evidence/";

/** 签名 URL 的有效期（PRD §E：1 小时）。 */
export const GROUP_MEDIA_URL_TTL_MS = 60 * 60_000;
/** 签名过期时刻的对齐窗口：同一窗口内签出的 URL 相同（缓存命中），有效期因此多出至多一个窗口。 */
export const GROUP_MEDIA_URL_ALIGN_MS = 10 * 60_000;

/** 消息的审核状态（ADR-0282 §4）：只有 visible 的图片对他人可读；held / removed 的视图不带附件 URL。 */
export type GroupMessageModeration = "visible" | "held" | "removed";

/** 图片对象 key：`group-media/<groupId>/<channelId>/<uploadId>`（群删除时整前缀删）。 */
export function groupMediaObjectKey(groupId: string, channelId: string, uploadId: string): string {
  return `${GROUP_MEDIA_PREFIX}${groupId}/${channelId}/${uploadId}`;
}

/**
 * 签名 URL 里携带的对象引用（`<channelId>/<uploadId>`）→ 对象 key。Worker 验签后用它直读 R2，不问群 DO；
 * 形状不对 = null（引用被签名覆盖，篡改过不了验签，这里只挡畸形输入）。
 */
export function groupMediaObjectKeyOfRef(groupId: string, ref: string): string | null {
  const [channelId, uploadId, extra] = ref.split("/");
  if (
    extra !== undefined ||
    !GROUP_ID_PATTERN.test(groupId) ||
    channelId === undefined ||
    !CHANNEL_ID_PATTERN.test(channelId) ||
    !isUlid(uploadId)
  )
    return null;
  return groupMediaObjectKey(groupId, channelId, uploadId);
}

/** 对象 key → 签名 URL 里的引用；不是本群的图片 key = null。 */
export function groupMediaRefOf(groupId: string, objectKey: string): string | null {
  const prefix = `${GROUP_MEDIA_PREFIX}${groupId}/`;
  if (!objectKey.startsWith(prefix)) return null;
  const ref = objectKey.slice(prefix.length);
  return groupMediaObjectKeyOfRef(groupId, ref) === null ? null : ref;
}

/**
 * 签名过期时刻：向上对齐到 10 分钟再加 1 小时。同一窗口内签出的 URL 完全相同（边缘缓存与浏览器缓存命中），
 * 有效期落在 (60, 70] 分钟——至少 1 小时，删除后旧 URL 的可用尾巴也只多出一个对齐窗口。
 */
export function groupMediaUrlExpiry(nowMs: number): number {
  return (
    nowMs - (nowMs % GROUP_MEDIA_URL_ALIGN_MS) + GROUP_MEDIA_URL_ALIGN_MS + GROUP_MEDIA_URL_TTL_MS
  );
}

/**
 * 签名读响应的公开缓存秒数：PRD 定 `max-age=3600`，但不超过签名剩余有效期——过期的签名在边缘与浏览器里
 * 也不再命中，删除 / 抹除后的旧图尾巴不超过签名本身。
 */
export function groupMediaPublicMaxAgeSeconds(expiresAt: number, nowMs: number): number {
  return Math.max(0, Math.min(3600, Math.trunc((expiresAt - nowMs) / 1000)));
}

/** 这条消息的图片能不能走签名公开读：公开群 + 全体成员频道 + visible + 未删。 */
export function groupMediaSignable(input: {
  readonly visibility: GroupVisibility;
  readonly audience: ChannelAudience;
  readonly moderation: GroupMessageModeration;
  readonly deleted: boolean;
}): boolean {
  return (
    input.visibility === "public" &&
    input.audience === "members" &&
    input.moderation === "visible" &&
    !input.deleted
  );
}

/** 签名覆盖的内容。 */
export interface GroupMediaUrlClaims {
  readonly groupId: string;
  readonly messageId: string;
  readonly position: number;
  /** `<channelId>/<uploadId>` */
  readonly ref: string;
  readonly expiresAt: number;
}

/** 签名原文（带域前缀：与分片票据共用一把密钥也不会互相伪造——票据原文是 base64url，不含换行）。 */
export function groupMediaSignaturePayload(claims: GroupMediaUrlClaims): string {
  return [
    "sigla-group-media-v1",
    claims.groupId,
    claims.messageId,
    String(claims.position),
    claims.ref,
    String(claims.expiresAt),
  ].join("\n");
}

/** 群图片的读路径（相对 API origin）。签名 URL 在它后面挂 `?r=<ref>&e=<expiresAt>&s=<sig>`。 */
export function groupMediaPath(groupId: string, messageId: string, position: number): string {
  return `/api/social/v1/groups/${groupId}/media/${messageId}/${position}`;
}
