/**
 * 扫码配对二维码 / 深链解析（ADR-0207 §3）：二维码内容是 `https://<Sigla 站点>/pair/<pairingId>`，装了 App 的经
 * universal / app link 拉起，App 内落成 `sigla://pair/<pairingId>`。
 *
 * 只认本构建已知的 Sigla 站点 origin（调用方注入），伪装子域 / http / 别的码一律不是 Sigla 登录码；
 * 站点对了但路径或编号形状不对 = 无效码（就地提示，不发请求）。
 */

/** `pairingId` 与 server `PAIRING_ID` 同形：43 位 base64url（32 字节随机）。 */
const PAIRING_ID = /^[A-Za-z0-9_-]{43}$/;
const APP_SCHEME_PREFIX = "sigla://pair/";

export type PairingLinkParse =
  | { readonly kind: "pairing"; readonly pairingId: string }
  /** Sigla 站点但不是可用的配对链接。 */
  | { readonly kind: "invalid" }
  | { readonly kind: "not-sigla" };

function fromId(id: string): PairingLinkParse {
  return PAIRING_ID.test(id) ? { kind: "pairing", pairingId: id } : { kind: "invalid" };
}

export function parsePairingLink(raw: string, siteOrigins: readonly string[]): PairingLinkParse {
  const value = raw.trim();
  if (value.startsWith(APP_SCHEME_PREFIX)) return fromId(value.slice(APP_SCHEME_PREFIX.length));
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { kind: "not-sigla" };
  }
  if (url.protocol !== "https:" || !siteOrigins.includes(url.origin)) return { kind: "not-sigla" };
  if (url.search !== "" || url.hash !== "") return { kind: "invalid" };
  const match = /^\/pair\/([^/]+)$/.exec(url.pathname);
  return match?.[1] === undefined ? { kind: "invalid" } : fromId(match[1]);
}
