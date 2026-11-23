// 私信外链的展示辅助（ADR-0252 §7，SIGLA-2146）：只认 http(s) 绝对 URL，点开先经中转页。
// 正文切分（客户端 / 服务端）统一在 `dmEntities.ts` 产出 entity（SIG-249）；这里只剩中转页要显示的真实域名。

/** 中转页显示用的真实域名（含端口；非法 URL → null）。 */
export function dmLinkHostOf(href: string): string | null {
  const match = /^https?:\/\/([^/?#\s]+)/i.exec(href);
  if (match?.[1] === undefined) return null;
  // userinfo（`https://evil.com@real.com`）取 @ 之后的主机，展示真实落点。
  return match[1].slice(match[1].lastIndexOf("@") + 1);
}
