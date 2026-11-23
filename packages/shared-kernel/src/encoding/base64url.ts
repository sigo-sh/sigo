// 规范 base64url（RFC 4648 §5，无填充）的编解码，各 seal 共用（SIGLA-2438 review 第 7 条；
// desktopNodeSeal / wsTicketSeal 于 SIGLA-2510 接入；SIG-136 Q2 下沉 shared-kernel）。
//
// 令牌 / MAC 一类凭据要用 `fromCanonicalBase64Url`：atob 会丢弃末字符的填充位，同一串字节因此有多种写法都能解出来，
// 只认 `toBase64Url` 产出的那一种，免得同一把令牌有多个能过校验的变体。

const ALPHABET = /^[A-Za-z0-9_-]*$/;

export function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** 宽松解码：接受末字符填充位非零的写法；非法输入照 atob 抛错。 */
export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** 规范解码：只认无填充、填充位全零的规范编码；其余（含非法字符 / 非法长度）→ null。 */
export function fromCanonicalBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!ALPHABET.test(text) || text.length % 4 === 1) return null;
  const bytes = fromBase64Url(text);
  return toBase64Url(bytes) === text ? bytes : null;
}
