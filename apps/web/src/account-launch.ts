import {
  DEVICE_USER_CODE_PARAM,
  normalizeUserCode,
  readWebHandoff,
  type WebHandoff,
} from "@herdbeat/accounts/contract";
import { readRelayOrigin } from "@herdbeat/relay/contract";

import { savePendingUserCode } from "./account-api.ts";

// 账号路径的启动入口（main.tsx 显式调用一次）：`?service=<服务 origin>` 指向 Herdbeat 服务。
// 地址里的一次性内容读到后立刻从地址栏抹掉，避免留在历史和截图里。

export interface AccountLaunch {
  service: URL | undefined;
  /** 登录完成后服务放在片段里交回的一次性 token（或登录失败）。 */
  handoff: WebHandoff | undefined;
  /** `herdbeat login` 确认链接带的短码；存储不可用时只在本次页面里保留。 */
  userCode: string | undefined;
}

export function readAccountLaunch(): AccountLaunch {
  const location = new URL(window.location.href);
  const service = readRelayOrigin(location.searchParams.get("service"));
  if (!service) return { service, handoff: undefined, userCode: undefined };

  const handoff = readWebHandoff(location.hash);
  // `herdbeat login` 的确认链接带 `&user_code=`。先存进本标签页的 sessionStorage：
  // 未登录时要先跳去第三方登录，回来后仍能接着确认；刷新确认页也不丢。
  const userCode = normalizeUserCode(location.searchParams.get(DEVICE_USER_CODE_PARAM) ?? "");
  if (userCode) savePendingUserCode(service, userCode);
  if (handoff || location.searchParams.has(DEVICE_USER_CODE_PARAM)) {
    location.searchParams.delete(DEVICE_USER_CODE_PARAM);
    history.replaceState(null, "", location.pathname + location.search);
  }
  return { service, handoff, userCode };
}
