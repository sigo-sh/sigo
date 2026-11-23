import type { UserId } from "../social.types";

// 私信会话标识（ADR-0252 §11）：`dm_` + base32(sha256(lo + ":" + hi))，lo / hi 为两人 user_id 按字节序排序。
// 同一对用户无论谁先发起都得到同一个 ID，它同时是 SocialDirectConversation DO 名；路由不查 D1。

export const DIRECT_CONVERSATION_PREFIX = "dm_";
/** sha256 = 32 字节 → RFC 4648 base32（小写、无填充）52 字符。 */
const DIGEST_BASE32_LENGTH = 52;
const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

export const DIRECT_CONVERSATION_ID_PATTERN = new RegExp(
  `^${DIRECT_CONVERSATION_PREFIX}[a-z2-7]{${DIGEST_BASE32_LENGTH}}$`,
);

export function isDirectConversationId(value: string): boolean {
  return DIRECT_CONVERSATION_ID_PATTERN.test(value);
}

/** 两人按字节序排好的一对（SOCIAL_DB `channels.dm_user_lo / dm_user_hi`，`CHECK lo < hi`）。 */
export interface DirectPair {
  readonly lo: UserId;
  readonly hi: UserId;
}

/**
 * 比较口径 = SQLite `BINARY`（逐字节）；user_id 是 ASCII（uuid v4），JS 码元比较与之一致。
 */
export function directPairOf(a: UserId, b: UserId): DirectPair {
  if (a === b) throw new Error("direct conversation needs two distinct users");
  return a < b ? { lo: a, hi: b } : { lo: b, hi: a };
}

function base32(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

/** 会话 ID（Web Crypto，Worker / Node 通用；客户端不需要算，open 接口直接返回）。 */
export async function directConversationIdOf(a: UserId, b: UserId): Promise<string> {
  const { lo, hi } = directPairOf(a, b);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${lo}:${hi}`));
  return DIRECT_CONVERSATION_PREFIX + base32(new Uint8Array(digest));
}

/** 会话里的「对方」。 */
export function directPeerOf(pair: DirectPair, self: UserId): UserId {
  if (pair.lo === self) return pair.hi;
  if (pair.hi === self) return pair.lo;
  throw new Error("user is not a member of this direct conversation");
}
