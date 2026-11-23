import { useEffectEvent, useLayoutEffect, useState, useSyncExternalStore } from "react";

import type { ComputerPairing, ComputerPairingSnapshot } from "@sigla/users";

import { createLoginPairing } from "./pairedPhoneRuntime";

export interface PairingLogin {
  readonly snapshot: ComputerPairingSnapshot;
  /** 换一个码 / 重试。 */
  readonly restart: () => void;
  /** 「不是我扫的」：作废当前配对并换新码。 */
  readonly cancel: () => void;
}

/**
 * 扫码登录面的生命周期 = 弹窗的生命周期：挂载即出码，卸载即作废在途配对（兑换在途的让它跑完）。
 * 出码是同步的（本机生成，ADR-0207 修订 2026-11-06），放在 layout effect 里：快照在绘制前就进入 `showing`，
 * 弹窗第一帧画出来就是二维码，没有占位态。
 * 状态机本体在 `@sigla/users` 的 `createComputerPairing`（React-free）。
 * `onDone`：会话兑换完成时调一次（ADR-0208 §1：壳据此自动关窗 + toast，不出成功页）。
 */
export function usePairingLogin({
  onDone,
}: {
  readonly onDone: (result: { readonly funded: boolean }) => void;
}): PairingLogin {
  const [pairing] = useState<ComputerPairing>(createLoginPairing);
  const done = useEffectEvent(onDone);
  useLayoutEffect(() => {
    // 外部系统订阅：状态机进入 done 即通知壳（不经渲染后的 effect 回传）；只在进入那一下通知一次。
    let wasDone = false;
    const unsubscribe = pairing.subscribe(() => {
      const next = pairing.getSnapshot();
      if (next.status === "done" && !wasDone) done({ funded: next.funded });
      wasDone = next.status === "done";
    });
    pairing.start();
    return () => {
      unsubscribe();
      pairing.dispose();
    };
  }, [pairing]);
  const snapshot = useSyncExternalStore(
    pairing.subscribe,
    pairing.getSnapshot,
    pairing.getSnapshot,
  );
  return { snapshot, restart: pairing.start, cancel: pairing.cancel };
}
