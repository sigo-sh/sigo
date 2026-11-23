import { useEffect, type JSX } from "react";

import { useMasterAddress } from "@sigla/account";
import { subscribeHyperliquidNotifications, type HyperliquidRealtime } from "@sigla/shared-kernel";
import { useBackgroundFillNotificationsEnabled } from "@sigla/trade-settings";
import { toastCompat } from "@sigla/uikit/ui/sonner";

interface BackgroundFillNotificationsProps {
  readonly realtime: HyperliquidRealtime;
}

/**
 * 账户级 HL notification feed → 全局 success toast；前后台使用同一路径。
 * 不发声：成交提示音由 `FillSound` 按 userFills 驱动，避免同一 fill 经两通道双响。
 */
export function BackgroundFillNotifications({
  realtime,
}: BackgroundFillNotificationsProps): JSX.Element | null {
  const masterAddress = useMasterAddress();
  const enabled = useBackgroundFillNotificationsEnabled();

  useEffect(() => {
    if (!masterAddress || !enabled) return;
    return subscribeHyperliquidNotifications(realtime, masterAddress, ({ notification }) => {
      toastCompat.show(notification, { type: "success" });
    });
  }, [enabled, masterAddress, realtime]);

  return null;
}
