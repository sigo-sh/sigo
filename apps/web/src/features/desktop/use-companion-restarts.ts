import { useEffect, useState } from "react";

import { useDesktopBridge } from "./use-desktop-bridge.ts";

/**
 * 桌面：本机 Companion 从停止或重启中回到服务的次数（ADR-0014）。Companion 意外退出时窗格的终端流随之断开，
 * 宿主重启它后工作台按这个计数重新连上终端流，页面不重载、草稿与布局都在。不在桌面时恒为 0。
 * 生命周期是 Host 能力：宿主在服务与否变化时推来 `serving`。
 */
export function useCompanionRestarts(): number {
  const desktop = useDesktopBridge();
  const [restarts, setRestarts] = useState(0);
  useEffect(() => {
    if (!desktop) return;
    let wasServing: boolean | undefined;
    return desktop.onCompanionChange((serving) => {
      const now = serving === true;
      if (wasServing === false && now) setRestarts((count) => count + 1);
      wasServing = now;
    });
  }, [desktop]);
  return restarts;
}
