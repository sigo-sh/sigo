import { fromCanonicalBase64Url, kekMaterial, toBase64Url } from "@sigla/shared-kernel/server";

// WS ticket 的 Worker 侧签名（SIGLA-1666）。ticket = `<user_id>.<原文>.<mac>`：WS 升级不带 Bearer，Worker 靠前缀路由到
// 所有者 DO；`getByName` 会实例化（并在构造期跑迁移落存储）任意名字的 DO，所以 Worker 必须先能自证前缀是自己签发的——
// 以前靠白名单挡伪造前缀，白名单取消后由这枚 HMAC 挡。DO 仍只存原文的 SHA-256 并原子消费（一次性、≤ 60 s）。
//
// 密钥 = HKDF-SHA256(token MAC 根, info = 用途标签) 派生的 HMAC-SHA256 key：与桌面节点 / OAuth state 同根、按用途隔离，与凭证
// 信封、委托 KEK 不同根（SIG-82，ADR-0320 §9）。根轮换（Secrets Store 改值）只让轮换前 60 s 内签出、尚未兑换的 ticket 失效，
// 客户端重连即换新票。

const TICKET_PATTERN = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;
const HKDF_INFO = new TextEncoder().encode("sigla-bot/ws-ticket-mac/v1");

export async function deriveWsTicketKey(kekSecret: string): Promise<CryptoKey> {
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

/** 给 DO 铸出的原文加上前缀与 MAC，交给客户端。 */
export async function sealWsTicket(key: CryptoKey, userId: string, raw: string): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", key, signed(userId, raw));
  return `${userId}.${raw}.${toBase64Url(new Uint8Array(mac))}`;
}

/** 验 MAC（WebCrypto verify，常数时间）；形状不对 / MAC 不符 → null。 */
export async function openWsTicket(
  key: CryptoKey,
  ticket: string,
): Promise<{ readonly userId: string; readonly raw: string } | null> {
  const match = TICKET_PATTERN.exec(ticket);
  if (!match) return null;
  const [, userId, raw, mac] = match as unknown as [string, string, string, string];
  // MAC 只认规范编码（SIGLA-2510）：否则末字符填充位翻一下就是同一枚凭据的另一种能过校验的写法。原文已被 MAC 按字符串覆盖，
  // 改写原文 MAC 必不符，不另验。
  const macBytes = fromCanonicalBase64Url(mac);
  if (macBytes === null) return null;
  const ok = await crypto.subtle.verify("HMAC", key, macBytes, signed(userId, raw));
  return ok ? { userId, raw } : null;
}

function signed(userId: string, raw: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${userId}.${raw}`);
}
