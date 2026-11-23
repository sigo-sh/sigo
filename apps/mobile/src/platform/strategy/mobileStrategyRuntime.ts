// mobile 壳向 `@sigla/strategy` 注入的平台差异（SIGLA-1978）：strategy Worker origin、users 会话凭据读取与 401 收口（与 Bot
// 共用 `platform/users/userSessionAccess`）。装配根 `MobileRuntimeProvider` 把它绑到 `strategyRuntimeSlot`。
import type { StrategyRuntime } from "@sigla/strategy";

import { siglaStrategyOrigin } from "../api/siglaOrigins";
import { readUserSessionCredential, settleRejectedUserSession } from "../users/userSessionAccess";

export const mobileStrategyRuntime: StrategyRuntime = {
  strategyOrigin: siglaStrategyOrigin,
  readOwnerCredential: readUserSessionCredential,
  settleRejectedSession: settleRejectedUserSession,
};
