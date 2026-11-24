import { readRelayOrigin } from "@herdbeat/relay/contract";

// 登录页「官方 / 自定义服务」：官方服务地址构建期注入，自建服务由用户填写。
// 当前用的服务只放在地址栏 `?service=`，不另存，刷新和分享链接都指向同一台服务。

/** 官方服务；自建 Web 不设 VITE_HERDBEAT_OFFICIAL_SERVICE 时没有「官方」。 */
export const officialService: URL | undefined = readRelayOrigin(
  import.meta.env.VITE_HERDBEAT_OFFICIAL_SERVICE,
);

export function isOfficial(service: URL): boolean {
  return officialService?.origin === service.origin;
}

/** 某台服务在给定 Web 上的账号首页（登录页或「我的电脑」）。 */
export function serviceHome(service: URL, web: string = window.location.origin): string {
  const url = new URL("/", web);
  url.searchParams.set("service", service.origin);
  return url.href;
}
