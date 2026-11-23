import { fromCanonicalBase64Url, kekMaterial, toBase64Url } from "@sigla/shared-kernel/server";

// 桌面节点的 Worker 侧 MAC 与节点签名验签（SIGLA-2245，ADR-0262 §1–§2）。
//
// 节点的三种对外凭据都是 `<user_id>.<原文>.<mac>`：接入码、节点引用（`nodeId`）、一次性 WS ticket。和聊天 ticket 同一个道理
//（`wsTicketSeal.ts`）——这些请求不带 Bearer，Worker 先验 MAC 再按前缀 `getByName`，伪造前缀到不了任意名字的 DO。
// 密钥 = HKDF-SHA256(token MAC 根, info = 本用途标签)，与聊天 ticket 的 key 按用途隔离：一边的 token 拿到另一边 MAC 不过。
// 节点引用不过期、不是凭据：它只用于路由，换 ticket 还要节点私钥签名。

const SEALED_PATTERN = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{36,43})\.([A-Za-z0-9_-]{43})$/;
const HKDF_INFO = new TextEncoder().encode("sigla-bot/desktop-node-mac/v1");

export async function deriveDesktopNodeKey(kekSecret: string): Promise<CryptoKey> {
  const { raw } = kekMaterial(kekSecret);
  const root = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: HKDF_INFO },
    root,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign", "verify"],
  );
}

export async function sealDesktopNodeToken(
  key: CryptoKey,
  userId: string,
  raw: string,
): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", key, signed(userId, raw));
  return `${userId}.${raw}.${toBase64Url(new Uint8Array(mac))}`;
}

/** 验 MAC（常数时间）；形状不对 / MAC 不符 → null。 */
export async function openDesktopNodeToken(
  key: CryptoKey,
  token: string,
): Promise<{ readonly userId: string; readonly raw: string } | null> {
  const match = SEALED_PATTERN.exec(token);
  if (!match) return null;
  const [, userId, raw, mac] = match as unknown as [string, string, string, string];
  // MAC 只认规范编码（SIGLA-2510）：否则末字符填充位翻一下就是同一枚凭据的另一种能过校验的写法。原文已被 MAC 按字符串覆盖，
  // 改写原文 MAC 必不符，不另验。
  const macBytes = fromCanonicalBase64Url(mac);
  if (macBytes === null) return null;
  const ok = await crypto.subtle.verify("HMAC", key, macBytes, signed(userId, raw));
  return ok ? { userId, raw } : null;
}

/** 公钥形状：raw 32 字节的 base64url（43 字符）且能导入为 Ed25519。 */
export async function isDesktopNodePublicKey(publicKey: string): Promise<boolean> {
  return (await importPublicKey(publicKey)) !== null;
}

/** 节点签名验签（Ed25519）：公钥 / 签名形状不对一律 false。 */
export async function verifyDesktopNodeSignature(
  publicKey: string,
  message: Uint8Array<ArrayBuffer>,
  signature: string,
): Promise<boolean> {
  const key = await importPublicKey(publicKey);
  if (key === null || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
  const signatureBytes = fromCanonicalBase64Url(signature);
  if (signatureBytes === null) return false;
  try {
    return await crypto.subtle.verify("Ed25519", key, signatureBytes, message);
  } catch {
    return false;
  }
}

/** 公钥指纹（存连接 attachment，ADR-0262 §6）：SHA-256 前 16 个十六进制字符。 */
export async function desktopNodeKeyFingerprint(publicKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(publicKey));
  return Array.from(new Uint8Array(digest).slice(0, 8), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

async function importPublicKey(publicKey: string): Promise<CryptoKey | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(publicKey)) return null;
  // 公钥只认规范编码：指纹按公钥字符串算，非规范变体会得出另一个指纹。
  const bytes = fromCanonicalBase64Url(publicKey);
  if (bytes?.length !== 32) return null;
  try {
    return await crypto.subtle.importKey("raw", bytes, "Ed25519", false, ["verify"]);
  } catch {
    return null;
  }
}

function signed(userId: string, raw: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${userId}.${raw}`);
}
