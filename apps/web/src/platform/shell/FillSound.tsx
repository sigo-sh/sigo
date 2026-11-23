import { useEffect, type JSX } from "react";

import { useMasterAddress } from "@sigla/account";
import { subscribeHyperliquidNewFills, type HyperliquidRealtime } from "@sigla/shared-kernel";
import { useSoundEnabled } from "@sigla/trade-settings";

import { playNotificationSound } from "@/platform/shell/notificationSound";

interface FillSoundProps {
  readonly realtime: HyperliquidRealtime;
}

/**
 * 成交提示音：由本账户 userFills 新成交驱动（对齐官方 Play Sound for Fills），与 toast /
 * notification 通道解耦——任意下单端、主动或被动成交都响，同帧多笔只响一次。
 * userFills 不含 TWAP 切片成交（切片走独立 userTwapSliceFills），故切片不发声，与官方一致。
 */
export function FillSound({ realtime }: FillSoundProps): JSX.Element | null {
  const masterAddress = useMasterAddress();
  const enabled = useSoundEnabled();

  useEffect(() => {
    if (!masterAddress || !enabled) return;
    return subscribeHyperliquidNewFills(realtime, masterAddress, playNotificationSound);
  }, [enabled, masterAddress, realtime]);

  return null;
}
