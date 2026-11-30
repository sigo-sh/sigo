import { useEffect, useEffectEvent } from "react";
import { BackHandler } from "react-native";

// 手机 Android 硬件返回（SIGO-202 A1）：终端的返回处理不能放在终端页里——手机打开终端后，首页
// Inbox / Spaces 只是盖在终端上，终端页一直挂载，它注册的返回处理会在首页盖层上把返回吃掉。
// 这里放在知道盖层的首页外壳，按最上层可见页决定：扫码页 > 盖层退回终端 > 终端回 Inbox > 交系统。
// Spaces 详情和设置页自己注册返回处理；它们后挂载，React Native 会先交给它们，这里不再重复判断。

export type MobileBackTarget = "close-pairing" | "close-overlay" | "open-inbox" | "system";

export interface MobileBackState {
  /** 扫码确认页打开。 */
  pairing: boolean;
  /** 有打开着的终端；首页可能盖在它上面，也可能没有终端（冷启动直接进首页）。 */
  hasTerminal: boolean;
  /** 首页（Inbox / Spaces）盖在终端上。 */
  overlay: boolean;
}

/** 一次硬件返回该去哪；`system` 表示不消费，交给系统退出 App。 */
export function mobileBackTarget({
  pairing,
  hasTerminal,
  overlay,
}: MobileBackState): MobileBackTarget {
  if (pairing) return "close-pairing";
  if (!hasTerminal) return "system";
  if (overlay) return "close-overlay";
  return "open-inbox";
}

/**
 * 注册手机硬件返回。`enabled=false`（iPad 双栏）时不注册，与原行为一致。
 * 返回处理只注册一次，读最新的盖层 / 终端状态；这样盖层变化不会把它重新排到后挂载的
 * Spaces 详情、设置页之后，那些页面的返回仍优先。
 */
export function useMobileBack({
  enabled,
  pairing,
  hasTerminal,
  overlay,
  onClosePairing,
  onCloseOverlay,
  onOpenInbox,
}: {
  enabled: boolean;
  pairing: boolean;
  hasTerminal: boolean;
  overlay: boolean;
  onClosePairing: () => void;
  onCloseOverlay: () => void;
  onOpenInbox: () => void;
}): void {
  const handleBack = useEffectEvent(() => {
    const target = mobileBackTarget({ pairing, hasTerminal, overlay });
    if (target === "close-pairing") {
      onClosePairing();
      return true;
    }
    if (target === "close-overlay") {
      onCloseOverlay();
      return true;
    }
    if (target === "open-inbox") {
      onOpenInbox();
      return true;
    }
    return false;
  });
  useEffect(() => {
    if (!enabled) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", handleBack);
    return () => subscription.remove();
  }, [enabled]);
}
