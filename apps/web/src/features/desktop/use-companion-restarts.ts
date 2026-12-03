import { useEffect, useState } from "react";

import { useDesktopBridge } from "./use-desktop-bridge.ts";

/**
 * 桌面：跟踪本机 Companion 的存活状态与从停止/重启中回到服务的次数（ADR-0014 / SIGO-262）。
 * - `serving` 为 false 时表示桌面与 Companion 的连接中断，此时原生 TerminalHost 窗格仍可继续工作；
 * - `restarts` 在 `false -> true` 时递增，用于通知工作台重新对齐 Companion 控制流。
 * 不在桌面时恒为 `{ serving: true, restarts: 0 }`。
 */
export function useCompanionPresence(): { serving: boolean; restarts: number } {
  const desktop = useDesktopBridge();
  const [state, setState] = useState({ serving: true, restarts: 0 });
  useEffect(() => {
    if (!desktop) return;
    let wasServing: boolean | undefined;
    return desktop.onCompanionChange((serving) => {
      const now = serving === true;
      const restarted = wasServing === false && now;
      wasServing = now;
      setState((current) => ({
        serving: now,
        restarts: restarted ? current.restarts + 1 : current.restarts,
      }));
    });
  }, [desktop]);
  return state;
}

export function useCompanionRestarts(): number {
  return useCompanionPresence().restarts;
}
