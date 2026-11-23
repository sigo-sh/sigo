// 群图片签名 URL（PRD §E，SIGLA-2294）：群 DO 下发公开群全体成员频道里 visible 消息的视图时，给每张图签一条
// 1–2 小时有效的读路径；Worker 只验签名与过期就直读 R2（不唤醒群 DO）、公开缓存。
// 与分片票据共用 `SOCIAL_GROUP_TICKET_SECRET`：签名原文带域前缀（见 `groupMediaSignaturePayload`），两种凭据互不可伪造。

import {
  groupMediaPath,
  groupMediaSignaturePayload,
  type GroupMediaUrlClaims,
} from "../../domain/group/groupMedia";
import { base64url, fromBase64url, hmacKey } from "./groupTicket";

const encoder = new TextEncoder();

/** 签出一条读路径（相对 API origin）：`/api/social/v1/groups/<g>/media/<m>/<p>?r=<ref>&e=<exp>&s=<sig>`。 */
export async function signGroupMediaUrl(
  secret: string,
  claims: GroupMediaUrlClaims,
): Promise<string> {
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    encoder.encode(groupMediaSignaturePayload(claims)),
  );
  const query = new URLSearchParams({
    r: claims.ref,
    e: String(claims.expiresAt),
    s: base64url(new Uint8Array(signature)),
  });
  return `${groupMediaPath(claims.groupId, claims.messageId, claims.position)}?${query.toString()}`;
}

/** 验签 + 验过期：任一不过 = false。签名比较由 `crypto.subtle.verify` 做（恒时）。 */
export async function verifyGroupMediaUrl(
  secret: string,
  input: {
    readonly groupId: string;
    readonly messageId: string;
    readonly position: number;
    readonly ref: string;
    readonly expiresAt: string;
    readonly signature: string;
    readonly nowMs: number;
  },
): Promise<boolean> {
  if (!/^\d{1,16}$/.test(input.expiresAt)) return false;
  const expiresAt = Number(input.expiresAt);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= input.nowMs) return false;
  const signature = fromBase64url(input.signature);
  if (signature === null || signature.byteLength !== 32) return false;
  return crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    signature,
    encoder.encode(
      groupMediaSignaturePayload({
        groupId: input.groupId,
        messageId: input.messageId,
        position: input.position,
        ref: input.ref,
        expiresAt,
      }),
    ),
  );
}
