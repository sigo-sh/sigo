import { sha256 } from "@noble/hashes/sha2";
import { utf8ToBytes } from "@noble/hashes/utils";

import type { IssuedPairing } from "./computerPairing.types";

/**
 * 扫码配对凭据（ADR-0207 修订 2026-11-06，电脑本机出码）：Web 与 server 共用同一份实现。
 *
 * - Web 密钥：CSPRNG 32 字节，base64url 无填充（43 字符），只留在电脑内存，不进二维码。
 * - 配对编号 = base64url(SHA-256("sigla/pairing-id/v1:" + webSecret))：看到码的人算不出密钥，
 *   就没法抢先登记这个编号劫持登录。
 *
 * 哈希必须同步（当帧出码），故用 `@noble/hashes` 而不是 `crypto.subtle.digest`。
 */

const PAIRING_ID_DOMAIN = "sigla/pairing-id/v1:";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export function generateWebSecret(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export function pairingIdFromWebSecret(webSecret: string): string {
  return base64url(sha256(utf8ToBytes(PAIRING_ID_DOMAIN + webSecret)));
}

/** 编号确实由该密钥推出（server 登记时核对）。两者格式不对一律不匹配。 */
export function isPairingIdOf(pairingId: string, webSecret: string): boolean {
  return (
    TOKEN.test(pairingId) &&
    TOKEN.test(webSecret) &&
    pairingIdFromWebSecret(webSecret) === pairingId
  );
}

/**
 * 出码（同步）：本机新生成 Web 密钥，推出编号，拼二维码链接。`linkOrigin` 是手机认的 Sigla 站点
 *（Web / 桌面构建期注入，按网络各一），不带结尾斜杠。
 */
export function issuePairing(linkOrigin: string): IssuedPairing {
  const webSecret = generateWebSecret();
  const pairingId = pairingIdFromWebSecret(webSecret);
  return { pairingId, pairUrl: `${linkOrigin}/pair/${pairingId}`, webSecret };
}
