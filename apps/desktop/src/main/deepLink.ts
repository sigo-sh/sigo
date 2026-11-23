import { isSupportedLocale, type Locale } from "@sigla/i18n-locales";

/**
 * 一段 HL coin 原文（Trade Locator，ADR-0024）：字母数字与 `@ : . _ ~ -`，外加渲染层转义过的 `#`（`%23`）。
 * 其余百分号转义（`%2F` 之类）一律不认，免得解码后拼出白名单外的路径。
 */
const COIN_SEGMENT = String.raw`(?:[A-Za-z0-9@:._~-]|%23){1,64}`;

/**
 * 深链白名单（ADR-0210 §6）：只开公开的浏览类页面，路由不含 locale 段（渲染层导航时补）。
 * 🔒 配对 / 设置 / 设备这类会动账户的页面不开——深链可由任意网页或本机程序触发。
 * 路径照 `apps/web/src/routes/$locale/` 的路由树手抄：web 改名 / 删路由要同步这里（不同步 = 链接落到 404 页，不会越权）。
 */
const ALLOWED_ROUTES: readonly RegExp[] = [
  new RegExp(`^/trade/${COIN_SEGMENT}(?:/${COIN_SEGMENT})?$`),
  /^\/portfolio$/,
  /^\/vaults$/,
  /^\/vaults\/0x[0-9a-fA-F]{40}$/,
  /^\/staking$/,
  /^\/earn$/,
  /^\/leaderboard$/,
  /^\/referrals$/,
  /^\/funding-comparison$/,
  /^\/markets$/,
  /^\/outcomes$/,
  /^\/join\/[A-Za-z0-9_-]{1,64}$/,
];

/**
 * `<scheme>://trade/BTC` → `/trade/BTC`；scheme 不符、不在白名单、解析失败返回 `null`（忽略该链接）。
 * 两种写法都认：`scheme://trade/BTC`（`trade` 落在 host 位）与 `scheme:///trade/BTC`。query / hash 丢弃。
 */
export function parseDeepLink(url: string, scheme: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${scheme}:`) return null;
  const route = `${parsed.host ? `/${parsed.host}` : ""}${parsed.pathname}`.replace(
    /(?<=.)\/$/,
    "",
  );
  return ALLOWED_ROUTES.some((pattern) => pattern.test(route)) ? route : null;
}

/** 完成码形状（32 字节 base64url，ADR-0302）。 */
const COMPLETION_CODE = /^[A-Za-z0-9_-]{43}$/;

/**
 * 连接授权的回跳（ADR-0295 §5，SIGLA-2392；ADR-0302，SIGLA-2393）：系统浏览器里的「已完成」页打开 `<scheme>://connections/done`，
 * 新账号待确认时带 `?c=<完成码>`。main 把窗口带到前台、把完成码交给渲染层（发起端出示它确认新连接），🔒 不导航、不进上面的白名单。
 * 只认这个确切路径；query 只认单个形状正确的 `c`，其余 query / hash 一律不认。
 * 回：不是回跳链接 → `false`；是、没带码 → `null`；带码 → 码。
 */
export function connectionsDoneCode(url: string, scheme: string): string | null | false {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== `${scheme}:` || parsed.hash !== "") return false;
  const path = `${parsed.host ? `/${parsed.host}` : ""}${parsed.pathname}`.replace(/(?<=.)\/$/, "");
  if (path !== "/connections/done") return false;
  if (parsed.search === "") return null;
  const keys = [...parsed.searchParams.keys()];
  const code = parsed.searchParams.get("c");
  return keys.length === 1 && code !== null && COMPLETION_CODE.test(code) ? code : false;
}

/** argv 里本 scheme 的那个参数（Windows 冷 / 热启动，同 `deepLinkRouteFromArgv`）是回跳链接时的完成码；不是 → `false`。 */
export function connectionsDoneCodeFromArgv(
  argv: readonly string[],
  scheme: string,
): string | null | false {
  const prefix = `${scheme}:`;
  const url = argv.findLast((arg) => arg.toLowerCase().startsWith(prefix));
  return url === undefined ? false : connectionsDoneCode(url, scheme);
}

/**
 * Windows 把链接放在命令行里（冷启动 = 本进程 argv，热启动 = `second-instance` 的 argv）；
 * macOS 走 `open-url` 事件，argv 里没有。取本 scheme 的那一个参数，交 `parseDeepLink` 校验。
 */
export function deepLinkRouteFromArgv(argv: readonly string[], scheme: string): string | null {
  const prefix = `${scheme}:`;
  const url = argv.findLast((arg) => arg.toLowerCase().startsWith(prefix));
  return url === undefined ? null : parseDeepLink(url, scheme);
}

/**
 * 窗口首次加载的路由（ADR-0210 §3 / §6）：深链优先，否则恢复上次路由，首启进 `/<locale>/trade/ETH`。
 * 深链不带 locale：沿用上次路由的 locale（用户在 App 内切过的语言），取不到再用系统 locale。
 */
export function launchRoute(options: {
  lastRoute: string | undefined;
  deepLinkRoute?: string | undefined;
  systemLocale: Locale;
}): string {
  const { lastRoute, deepLinkRoute, systemLocale } = options;
  if (!deepLinkRoute) return lastRoute ?? `/${systemLocale}/trade/ETH`;
  const lastLocale = lastRoute?.split("/")[1];
  const locale = isSupportedLocale(lastLocale) ? lastLocale : systemLocale;
  return `/${locale}${deepLinkRoute}`;
}
