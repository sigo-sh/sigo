import { publicUserIdFromProfileLink, traderAddressFromProfileLink } from "@sigla/users/shell";

import { connectionsReturnPath } from "./connectionsReturnIntent";

/**
 * Expo Router 对冷启动与运行中收到的 URL 均调用此门；不申请会话或切换当前网络。
 * 连接授权的回跳交给 `connectionsReturnPath`（SIGLA-2392）。
 * `/users/<id>` 与 `/traders/<address>` 对称解析：合法进对应页，非法进各自的链接错误页。
 * `/bot/<bot_id>?m=&u=`（Telegram 回复里的「Open in Sigla」，SIGLA-2469）改写成 Bot tab 的深链参数，与推送深链同一套处理
 *（`planBotDeepLink`：按 `u` 切账户、选中 bot、定位到 `m` 那条消息；参数合法性在那里判）。
 */
/** bot 线程链接只认两网站点（与关联域名同一对，ADR-0303 §4）。 */
const SITE_ORIGINS: ReadonlySet<string> = new Set([
  "https://sigla.pro",
  "https://testnet.sigla.pro",
]);

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  const connectionsReturn = connectionsReturnPath(path, initial);
  if (connectionsReturn !== null) return connectionsReturn;
  try {
    const url = new URL(path);
    if (!/^https?:$/.test(url.protocol)) return path;
    if (/^\/users(?:\/|$)/.test(url.pathname)) {
      const userId = publicUserIdFromProfileLink(path);
      return userId ? `/users/${userId}` : "/users/link-error";
    }
    const bot = /^\/bot\/([^/]+)$/.exec(url.pathname)?.[1];
    if (bot !== undefined && SITE_ORIGINS.has(url.origin)) {
      const params = new URLSearchParams({ bot: decodeURIComponent(bot) });
      for (const key of ["m", "u"] as const) {
        const value = url.searchParams.get(key);
        if (value !== null) params.set(key, value);
      }
      return `/bot?${params.toString()}`;
    }
    if (/^\/traders(?:\/|$)/.test(url.pathname)) {
      const address = traderAddressFromProfileLink(path);
      return address ? `/traders/${address}` : "/traders/link-error";
    }
    return path;
  } catch {
    return path;
  }
}
