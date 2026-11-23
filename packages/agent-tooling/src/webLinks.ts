// 网页链接的零依赖工具（SIGLA-1659）：服务端 `fetch_url` 来源白名单与 mobile 外链白名单共用一份判定。
// 本文件经 `.` 门进 mobile；不用 WHATWG `URL`——RN（Hermes）的 URL polyfill 不实现 hostname 等访问器。

/** 只认 http(s)、有主机名的绝对 URL；其余（javascript: / data: / 相对路径…）一律不是网页链接。 */
const WEB_URL_PATTERN = /^(https?):\/\/([^/?#\s]+)([^?#\s]*)(\?[^#\s]*)?(#\S*)?$/i;
/** 主机：域名 / IPv4，或方括号 IPv6；可带端口。 */
const HOST_PATTERN = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::(\d{1,5}))?$/;

interface WebUrlParts {
  readonly scheme: "http" | "https";
  /** 小写、去掉默认端口（保留非默认端口）。 */
  readonly host: string;
  readonly path: string;
  readonly query: string;
}

function parseWebUrl(raw: string): WebUrlParts | null {
  const match = WEB_URL_PATTERN.exec(raw.trim());
  if (match === null) return null;
  const scheme = match[1]!.toLowerCase() as "http" | "https";
  const authority = match[2]!;
  // 去掉 userinfo（`user:pass@host`）：展示与比对都只看主机。
  const hostPort = authority.slice(authority.lastIndexOf("@") + 1).toLowerCase();
  const host = HOST_PATTERN.exec(hostPort);
  if (host === null) return null;
  const defaultPort = scheme === "https" ? "443" : "80";
  return {
    scheme,
    host: host[1] === defaultPort ? hostPort.slice(0, -(defaultPort.length + 1)) : hostPort,
    path: match[3] ?? "",
    query: match[4] ?? "",
  };
}

/** 是不是可放行的网页链接（http / https 绝对 URL）。 */
export function isWebUrl(raw: string): boolean {
  return parseWebUrl(raw) !== null;
}

/**
 * 比对用的规范形：协议与主机小写、去默认端口、去 fragment、路径末尾 `/` 不计。模型转述 URL 时常见的这几种差异
 * 不该让白名单失效；查询串原样保留（不同查询 = 不同页面）。非网页链接 → null。
 */
export function normalizeWebUrl(raw: string): string | null {
  const parts = parseWebUrl(raw);
  if (parts === null) return null;
  const path = parts.path.replace(/\/+$/, "");
  return `${parts.scheme}://${parts.host}${path === "" ? "/" : path}${parts.query}`;
}

/** 展示用域名：小写、去端口、去 `www.`。非网页链接 → null。 */
export function webDomainOf(raw: string): string | null {
  const parts = parseWebUrl(raw);
  if (parts === null) return null;
  return parts.host.replace(/:\d+$/, "").replace(/^www\./, "");
}

/** 文本里的一处网页链接。 */
export interface WebUrlMatch {
  readonly url: string;
  readonly index: number;
}

/** 链接末尾常跟着的句读（中英文）不算进 URL。 */
const TRAILING_PUNCTUATION = /[.,;:!?'"。，、；：！？…]+$/;

/** 去掉末尾不配对的 `)`（`(see https://a.com/x)`、markdown 的 `[t](url)`），保留配对的（`…/Foo_(bar)`）。 */
function trimUrlTail(raw: string): string {
  let url = raw.replace(TRAILING_PUNCTUATION, "");
  while (url.endsWith(")") && url.split("(").length < url.split(")").length) {
    url = url.slice(0, -1).replace(TRAILING_PUNCTUATION, "");
  }
  return url;
}

/**
 * 找出文本里出现的网页链接（按出现顺序）。方括号 / 花括号 / 引号 / 空白 / 全角标点是边界，末尾不配对的 `)` 与句读不算——
 * markdown 的 `[t](url)`、`![](url)` 能切出干净的 URL，带配对括号的 URL（维基百科）保持完整。
 */
export function extractWebUrls(text: string): WebUrlMatch[] {
  const matches: WebUrlMatch[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`[\]{}，。、；：！？「」（）【】]+/gi)) {
    const url = trimUrlTail(match[0]);
    if (isWebUrl(url)) matches.push({ url, index: match.index });
  }
  return matches;
}
