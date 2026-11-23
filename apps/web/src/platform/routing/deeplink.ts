import { isSupportedLocale } from "@sigla/i18n-locales";

const DEEPLINK_SCHEME = "siglaio://";

// 支持 deeplink 的路径模式
const DEEPLINK_PATTERNS = [
  /^\/trade\/.+/,
  /^\/perpetuals\/.+/,
  /^\/spot\/.+/,
  /^\/airdrop\/maru$/,
  /^\/airdrop\/maru-weekly$/,
  /^\/xp$/,
  /^\/points$/,
  /^\/event$/,
  /^\/event\/detail\/.+/,
  /^\/vip$/,
];

/**
 * 去掉路径中的 locale 前缀
 * /en-US/trade/BTCUSD → /trade/BTCUSD
 *
 * 判据走 registry 而非形状正则：曾用的 `/^\/[a-z]{2}-[A-Z]{2}/` 只认两字母语言码，
 * 遇 `fil-PH` 剥不掉前缀 → 整条 deeplink 判定静默失效（ADR-0094 顺带修）。
 */
function stripLocale(pathname: string): string {
  const segments = pathname.split("/");
  if (!isSupportedLocale(segments[1])) return pathname;
  return "/" + segments.slice(2).join("/");
}

/**
 * 判断当前路径是否在 deeplink 支持列表中
 */
export function isDeeplinkSupportedPage(pathname: string): boolean {
  const path = stripLocale(pathname);
  return DEEPLINK_PATTERNS.some((pattern) => pattern.test(path));
}

/**
 * 将 web URL 路径转换为 siglaio:// custom scheme URL
 * /en-US/trade/BTCUSD?from=web → siglaio://trade/BTCUSD?from=web
 * /zh-CN/event/detail/74?code=abc → siglaio://event/detail/74?code=abc
 * 如果不在支持列表中，返回 null
 */
export function getDeeplinkUrl(pathname: string, search = ""): string | null {
  const path = stripLocale(pathname);
  if (!DEEPLINK_PATTERNS.some((pattern) => pattern.test(path))) return null;
  // path 以 / 开头，去掉开头的 /
  return DEEPLINK_SCHEME + path.slice(1) + search;
}

/**
 * 尝试通过 custom scheme 打开 App
 * 使用 window.location.href 赋值，App 未安装时浏览器会静默忽略
 */
export function tryOpenApp(deeplinkUrl: string): void {
  window.location.href = deeplinkUrl;
}
