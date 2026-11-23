/**
 * 断线横条（ADR-0324 决定 6，SIG-69）——读 `HyperliquidRealtimeRuntime.connection`，壳级挂一次。
 * 仅 `reconnecting`（`--warning`）/ `offline`（`--destructive`）时出现；`online` 不渲染。
 */
import { Trans } from "@lingui/react/macro";

import { cn } from "@sigla/uikit";

import { useHyperliquidConnection } from "./useHyperliquidConnection";

export function ConnectionBanner() {
  const status = useHyperliquidConnection();
  if (status === "online") return null;
  const offline = status === "offline";
  return (
    <div
      role="alert"
      data-testid="connection-banner"
      data-connection={status}
      className={cn(
        "text-label px-4 py-2 text-center",
        offline ? "bg-destructive/10 text-destructive" : "bg-warning/20 text-foreground",
      )}
    >
      {offline ? (
        <Trans>You are offline. Prices and positions are not updating.</Trans>
      ) : (
        <Trans>Reconnecting to market data. Prices and positions may be delayed.</Trans>
      )}
    </div>
  );
}
