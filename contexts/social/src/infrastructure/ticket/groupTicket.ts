// 群分片连接票据（ADR-0279 §3）：鉴权只在领票时做一次。Worker 问过群 DO（身份 + 分片）后用 HMAC-SHA256 签一张
// 60 秒短票，客户端带着它连分片；分片之后不再逐连接、逐帧鉴权。票据只证「谁、哪个群、哪个分片、当时的角色」，
// 发言权限仍以群 DO 现场判定为准（角色快照只供展示与粗筛）。
//
// 形状：base64url(JSON claims) + "." + base64url(HMAC)。Web Crypto，Worker / Node 通用。

import type { GroupRole } from "../../domain/social.types";

export const GROUP_TICKET_TTL_MS = 60_000;

export interface GroupTicketClaims {
  readonly groupId: string;
  readonly shard: number;
  /** 登录用户；null = 匿名访客（SIGLA-2297 开放，曳光弹恒有值）。 */
  readonly userId: string | null;
  /** 领票时的角色快照；null = 访客。 */
  readonly role: GroupRole | null;
  /** 过期时刻（epoch ms）。 */
  readonly expiresAt: number;
}

const encoder = new TextEncoder();

export function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const standard = text.replace(/-/g, "+").replace(/_/g, "/");
  const padded = standard + "=".repeat((4 - (standard.length % 4)) % 4);
  try {
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signGroupTicket(secret: string, claims: GroupTicketClaims): Promise<string> {
  const payload = base64url(encoder.encode(JSON.stringify(claims)));
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    encoder.encode(payload),
  );
  return `${payload}.${base64url(new Uint8Array(signature))}`;
}

function isClaims(value: unknown): value is GroupTicketClaims {
  if (typeof value !== "object" || value === null) return false;
  const claims = value as Record<string, unknown>;
  return (
    typeof claims["groupId"] === "string" &&
    typeof claims["shard"] === "number" &&
    Number.isSafeInteger(claims["shard"]) &&
    (claims["userId"] === null || typeof claims["userId"] === "string") &&
    (claims["role"] === null || typeof claims["role"] === "string") &&
    typeof claims["expiresAt"] === "number"
  );
}

/** 验签 + 验过期 + 验群 ID；任一不过 = null。签名比较由 `crypto.subtle.verify` 做（恒时）。 */
export async function verifyGroupTicket(
  secret: string,
  ticket: string,
  expected: { readonly groupId: string; readonly nowMs: number },
): Promise<GroupTicketClaims | null> {
  const [payload, signature, extra] = ticket.split(".");
  if (payload === undefined || signature === undefined || extra !== undefined) return null;
  const signatureBytes = fromBase64url(signature);
  const payloadBytes = fromBase64url(payload);
  if (signatureBytes === null || payloadBytes === null) return null;
  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    signatureBytes,
    encoder.encode(payload),
  );
  if (!valid) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return null;
  }
  if (!isClaims(claims)) return null;
  if (claims.groupId !== expected.groupId || claims.expiresAt <= expected.nowMs) return null;
  return claims;
}
