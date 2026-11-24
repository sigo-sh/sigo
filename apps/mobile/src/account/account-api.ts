import { AccountApi } from "@herdbeat/accounts/client";

import { readBearer } from "./account-client.ts";

export { AccountSessionExpired, GrantRefused, type ServiceProbe } from "@herdbeat/accounts/client";

// 账号服务的 HTTP 接口（与中继同一个 Worker），走 Web、桌面共用的 AccountApi。
// App 统一用 expoClient 存下的会话 token 当 Bearer；没有浏览器 Origin，不涉及 CORS。

/** 一个服务的账号接口；会话缺失或 401 时抛 AccountSessionExpired。 */
export function accountApi(service: URL): AccountApi {
  return new AccountApi(service, { bearer: () => readBearer(service) });
}
