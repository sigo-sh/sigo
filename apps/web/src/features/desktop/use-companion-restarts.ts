import { companionHostStateSchema } from "@sigo/environment/contract";
import { useEffect, useState } from "react";

import { useDesktopBridge } from "./use-desktop-bridge.ts";

/** Companion 在服务（本宿主托管的在运行，或命令行的 Companion 在服务同一个状态目录）。 */
function serving(state: unknown) {
  const parsed = companionHostStateSchema.safeParse(state);
  return (
    parsed.success && (parsed.data.state === "running" || parsed.data.state === "blocked_by_cli")
  );
}

/**
 * 桌面：本机 Companion 从停止或重启中回到服务的次数（ADR-0014）。Companion 意外退出时窗格的终端流随之断开，
 * 宿主重启它后工作台按这个计数重新连上终端流，页面不重载、草稿与布局都在。不在桌面时恒为 0。
 */
export function useCompanionRestarts(): number {
  const desktop = useDesktopBridge();
  const [restarts, setRestarts] = useState(0);
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    let wasServing: boolean | undefined;
    const check = () =>
      void desktop.companion.state().then(
        (state) => {
          if (!active) return;
          const now = serving(state);
          if (wasServing === false && now) setRestarts((count) => count + 1);
          wasServing = now;
        },
        // 读不到状态（主进程正在退出）：等下一次变化。
        () => undefined,
      );
    check();
    const unsubscribe = desktop.onCompanionChange(check);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [desktop]);
  return restarts;
}
