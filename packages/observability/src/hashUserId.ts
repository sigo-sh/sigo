import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

/**
 * Sentry `user.id` 用的不可逆用户标识（ADR-0317 §3 / SIG-45 决定 5）：`sha256("sigla-user:" + user_id)` 前 16 hex。
 * 两壳与三个 Worker 同一实现，同一用户在各项目里关联得上；无密钥（客户端存不住密钥），`user_id` 本身已是不透明 id。
 * 同步实现（不用 `crypto.subtle`）：登录回调里当帧可得。
 */
export function hashUserId(userId: string): string {
  return bytesToHex(sha256(utf8ToBytes(`sigla-user:${userId}`))).slice(0, 16);
}
