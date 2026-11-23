// 群外链的抽取与白名单（ADR-0282 §2 R7，SIGLA-2303）：服务端认定链接，客户端只把 entity 区间渲染成可点。
// 纯函数住在 domain：两壳共用同一份正则，群 DO 与读模型都不各自解析 URL。
//
// 三条边界：
//  * 只认 http(s) 绝对 URL；`evil.com`、`evil[.]com`、`tg://` 一律是普通文字（不可点，也不进 R7 判定）；
//  * 规范化只动 scheme + 主机（小写、去默认端口），路径 / 查询原样保留——展示与判定看同一个 URL；
//  * 白名单追加域名永远不能放行平台黑名单（短链 / 邀请链接）里的域名：追加时拒，判定时也再挡一次。

export interface GroupLinkEntity {
  /** UTF-16 下标，左闭右开（与提及 entity 同一套口径）。 */
  readonly start: number;
  readonly end: number;
  /** 规范化后的 http(s) URL。 */
  readonly href: string;
}

/** 平台链接白名单 v1（迁移 0015 播种；运营台改后以 D1 的版本为准）。 */
export const PLATFORM_LINK_WHITELIST_VERSION = 1;

/** 平台链接白名单（ADR-0282 §2：Sigla 自有 + Hyperliquid + 主流区块浏览器）。`sigla.pro` 含 testnet 子域。 */
export const PLATFORM_LINK_HOSTS: readonly string[] = [
  "sigla.pro",
  "hyperliquid.xyz",
  "hyperliquid.gitbook.io",
  "hypurrscan.io",
  "etherscan.io",
  "arbiscan.io",
  "basescan.org",
  "solscan.io",
  "mempool.space",
];

/** 平台黑名单：短链与邀请链接的域名。群白名单永远不能把它们放进来（ADR-0282 §2 R7）。 */
export const PLATFORM_BLOCKED_LINK_HOSTS: readonly string[] = [
  "t.me",
  "telegram.me",
  "telegram.dog",
  "discord.com",
  "discord.gg",
  "discordapp.com",
  "bit.ly",
  "tinyurl.com",
  "goo.gl",
  "ow.ly",
  "buff.ly",
  "is.gd",
  "t.co",
  "rebrand.ly",
  "cutt.ly",
  "shorturl.at",
  "s.id",
  "lnkd.in",
  "linktr.ee",
  "beacons.ai",
  "linkin.bio",
];

/** URL 末尾的标点通常属于句子，不属于链接（与私信同一套裁剪）。 */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>'"”’]+$/;
const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PORT_SUFFIX = /:([0-9]{1,5})$/;

/** 主机（含端口）→ 规范化的 host；形状不合法 = null。不做 punycode 转换，`xn--` 本身就是合法标签。 */
export function normalizeGroupLinkHost(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let value = raw.trim().toLowerCase();
  if (value === "" || value.length > 253) return null;
  // 允许运营粘贴「团队给的域名」时带上的通配前缀。
  if (value.startsWith("*.")) value = value.slice(2);
  if (value.includes("/") || value.includes("?") || value.includes("#") || value.includes("@"))
    return null;
  value = value.replace(PORT_SUFFIX, "");
  const labels = value.split(".");
  // 至少要有一个点（`localhost` 不是可白名单的站点域名），每段都合法。
  if (labels.length < 2 || labels.some((label) => !HOST_LABEL.test(label))) return null;
  return value;
}

/** 平台白名单的条数上限（防御线，不是产品上限）。 */
export const PLATFORM_LINK_HOST_LIMIT = 200;

export type PlatformLinkHostListResult =
  | { readonly ok: true; readonly hosts: readonly string[] }
  | {
      readonly ok: false;
      readonly error: "INVALID_HOST" | "PLATFORM_BLOCKED_HOST" | "TOO_MANY_HOSTS";
    };

/** 运营台保存平台链接白名单：逐条规范化、去重、拒绝平台黑名单；坏值整份拒绝。 */
export function validatePlatformLinkHosts(raw: unknown): PlatformLinkHostListResult {
  if (!Array.isArray(raw)) return { ok: false, error: "INVALID_HOST" };
  if (raw.length > PLATFORM_LINK_HOST_LIMIT) return { ok: false, error: "TOO_MANY_HOSTS" };
  const hosts: string[] = [];
  for (const item of raw) {
    const host = normalizeGroupLinkHost(item);
    if (host === null) return { ok: false, error: "INVALID_HOST" };
    if (isPlatformBlockedLinkHost(host)) return { ok: false, error: "PLATFORM_BLOCKED_HOST" };
    if (!hosts.includes(host)) hosts.push(host);
  }
  return { ok: true, hosts };
}

/** 平台黑名单命中（含子域：`sub.t.me` 同样拒）。 */
export function isPlatformBlockedLinkHost(host: string): boolean {
  return PLATFORM_BLOCKED_LINK_HOSTS.some(
    (blocked) => host === blocked || host.endsWith(`.${blocked}`),
  );
}

/** host 是否被白名单放行：同域或子域（`docs.hyperliquid.xyz` 命中 `hyperliquid.xyz`）；黑名单恒拒。 */
export function groupLinkHostAllowed(host: string, whitelist: readonly string[]): boolean {
  const normalized = normalizeGroupLinkHost(host);
  if (normalized === null || isPlatformBlockedLinkHost(normalized)) return false;
  return whitelist.some((entry) => normalized === entry || normalized.endsWith(`.${entry}`));
}

/** 从规范化 URL 取主机（含 userinfo 时取 `@` 之后；非法 → null）。 */
export function groupLinkHostOf(href: string): string | null {
  const match = /^https?:\/\/([^/?#\s]+)/i.exec(href);
  if (match?.[1] === undefined) return null;
  const authority = match[1].slice(match[1].lastIndexOf("@") + 1);
  const withoutPort = authority.replace(PORT_SUFFIX, "");
  const host = withoutPort.toLowerCase();
  return normalizeGroupLinkHost(host) === host ? host : null;
}

/** 把 URL 规范化；主机不合法 = null（这种 URL 不进 entity，正文里原样当文字）。 */
export function normalizeGroupLinkHref(raw: string): string | null {
  const trimmed = raw.replace(TRAILING_PUNCTUATION, "");
  const match = /^(https?):\/\/([^/?#\s]+)([^\s]*)$/i.exec(trimmed);
  if (match === null) return null;
  const scheme = match[1]!.toLowerCase();
  const authority = match[2]!;
  const rest = match[3]!;
  const userinfoEnd = authority.lastIndexOf("@");
  const userinfo = userinfoEnd === -1 ? "" : `${authority.slice(0, userinfoEnd + 1)}`;
  const hostWithPort = authority.slice(userinfoEnd + 1);
  const portMatch = PORT_SUFFIX.exec(hostWithPort);
  const host = (
    portMatch === null ? hostWithPort : hostWithPort.slice(0, -portMatch[0].length)
  ).toLowerCase();
  if (normalizeGroupLinkHost(host) !== host) return null;
  const port = portMatch === null ? "" : portMatch[0];
  const defaultPort =
    (scheme === "http" && port === ":80") || (scheme === "https" && port === ":443");
  return `${scheme}://${userinfo}${host}${defaultPort ? "" : port}${rest}`;
}

/**
 * 正文 → 链接 entity（按起点排序）。被裁掉的尾随标点留在文字段里；主机非法的 URL 整段当文字。
 * 注释里用 `text.matchAll`（与私信一致），Hermes 不用 `new URL`。
 */
export function groupLinkEntitiesOf(text: string): GroupLinkEntity[] {
  const entities: GroupLinkEntity[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = match[0];
    const href = normalizeGroupLinkHref(raw);
    if (href === null) continue;
    const start = match.index ?? 0;
    const end = start + raw.replace(TRAILING_PUNCTUATION, "").length;
    entities.push({ start, end, href });
  }
  return entities;
}

/** 把 entity 区间换成空格，得到「链接之外」的正文（R6 密钥扫描用：白名单链接里的交易哈希不算私钥）。 */
export function groupTextOutsideLinks(text: string, links: readonly GroupLinkEntity[]): string {
  if (links.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const link of [...links].sort((a, b) => a.start - b.start)) {
    if (link.start < cursor) continue;
    out += text.slice(cursor, link.start) + " ".repeat(link.end - link.start);
    cursor = link.end;
  }
  return out + text.slice(cursor);
}

/** 群白名单追加项上限（SIGLA-2329：设计稿「100 of 100 · Remove one to add another」）。平台项不计入。 */
export const GROUP_LINK_HOST_LIMIT = 100;

export type GroupLinkHostAppendResult =
  | { readonly ok: true; readonly hosts: readonly string[]; readonly added: boolean }
  | {
      readonly ok: false;
      readonly error: "INVALID_HOST" | "PLATFORM_BLOCKED_HOST" | "TOO_MANY_HOSTS";
    };

/**
 * 群白名单只能追加域名（ADR-0282 §2 R7）：平台白名单已含的不重复加；平台黑名单（短链 / 邀请链接）一律拒。
 * 返回新列表（不做原地修改），便于群 DO 在同一事务里落库。
 */
export function appendGroupLinkHost(
  existing: readonly string[],
  rawHost: unknown,
): GroupLinkHostAppendResult {
  const host = normalizeGroupLinkHost(rawHost);
  if (host === null) return { ok: false, error: "INVALID_HOST" };
  if (isPlatformBlockedLinkHost(host)) return { ok: false, error: "PLATFORM_BLOCKED_HOST" };
  if (existing.includes(host) || PLATFORM_LINK_HOSTS.some((platform) => host === platform))
    return { ok: true, hosts: existing, added: false };
  if (existing.length >= GROUP_LINK_HOST_LIMIT) return { ok: false, error: "TOO_MANY_HOSTS" };
  return { ok: true, hosts: [...existing, host], added: true };
}
