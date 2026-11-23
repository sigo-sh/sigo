import { useEffect } from "react";

import { bindSentryUser } from "../observability/sentry";
import { mobileUserSession } from "./mobileUserSession";
import { bindActiveUserSession } from "./userSessionBinding";

/**
 * 活跃账户 → 用户会话的桥（SIGLA-1631）——挂载即绑定，卸载即退订；渲染 `null`。
 * 绑定逻辑住 `userSessionBinding.ts`（非组件导出不进 Fast Refresh 的纯度判据）。
 * 同一生命周期里把登录态喂给错误上报（ADR-0317 §3）：只上报哈希后的 user id，登出清空。
 */
export function UserSessionBridge() {
  useEffect(() => {
    const unbindSession = bindActiveUserSession();
    const unbindSentryUser = bindSentryUser(mobileUserSession);
    return () => {
      unbindSentryUser();
      unbindSession();
    };
  }, []);
  return null;
}
