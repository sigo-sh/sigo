import { readRelayOrigin } from "@sigo/relay/contract";

import { readLocalServiceMark } from "../environment/local-session.ts";
import { pageOrigin } from "./page-location.ts";

// 登录页「官方 / 自定义服务」：官方服务地址构建期注入，自建服务由用户填写。
// 当前用的服务只放在地址栏 `?service=`，不另存，刷新和分享链接都指向同一台服务。

/** 官方服务；自建 Web 不设 VITE_SIGO_OFFICIAL_SERVICE 时没有「官方」。 */
export const officialService: URL | undefined = readRelayOrigin(
  import.meta.env.VITE_SIGO_OFFICIAL_SERVICE,
);

/**
 * 地址里选的服务：根路由已校验 `?service=`（非法值丢掉）。没带时，本机工作台页面用这台电脑所用的服务
 *（Companion 写进壳里），其余回落到官方服务。账号路由的守卫、loader 和页面都从这里取，不在模块加载时读地址栏。
 */
export function selectedService(search: { service?: string | undefined }): URL | undefined {
  return readRelayOrigin(search.service) ?? readLocalServiceMark() ?? officialService;
}

export function isOfficial(service: URL): boolean {
  return officialService?.origin === service.origin;
}

/** 某台服务在给定 Web 上的账号首页（登录页或「我的电脑」）。 */
export function serviceHome(service: URL, web: string = pageOrigin()): string {
  const url = new URL("/", web);
  url.searchParams.set("service", service.origin);
  return url.href;
}
