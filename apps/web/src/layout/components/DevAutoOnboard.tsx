import { useEffect } from "react";

import { useHyperliquidAuth } from "@/platform/auth";

/**
 * DEV-only：监听 onboarding 状态，自动连签（NeedsApproval.missing）直到可交易。
 * 仅在组合根声明了 DEV AgentSource 时挂载（见 AppAuthProviders）。出错即止，不重试刷屏。
 */
export function DevAutoOnboard() {
  const { state, enable, enableTrading } = useHyperliquidAuth();

  useEffect(() => {
    if (state.kind === "NeedsApproval" && !enable.pending && !enable.error) {
      void enableTrading();
    }
  }, [state, enable.pending, enable.error, enableTrading]);

  return null;
}
