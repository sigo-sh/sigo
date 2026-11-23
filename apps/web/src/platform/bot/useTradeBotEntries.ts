import { useEffect } from "react";

import type { MarketKind } from "@sigla/shared-kernel";

import { useTradeLayoutMode } from "@/platform/trade/useTradeLayoutMode";

import { useTradeBotDock } from "./tradeBotDock";
import { useBotOwnerSession } from "./useBotOwnerSession";

/**
 * 交易页挂载的 Bot 入口接线（SIGLA-1816，ADR-0201 §1/§2）——只挂在 TradePage，别的页面没挂载 ⇒ 无入口、⌘J 无效果：
 * - ⌘J / Ctrl+J 切到下单栏 `Bot` tab（`preventDefault` 抢掉浏览器自带的「下载」面板）；
 * - 有 Bot 所有者会话且非 compact 时放开持仓 / 挂单行的「问 Bot」入口（行组件在共享的账户面板里，不认路由，读 store 标志）。
 * 窗口级订阅与 store 标志都是外部系统同步，故用 effect。
 */
export function useTradeBotEntries(kind: MarketKind): void {
  const openBot = useTradeBotDock((state) => state.openBot);
  const setEntriesEnabled = useTradeBotDock((state) => state.setEntriesEnabled);
  const { session } = useBotOwnerSession();
  // compact 下单栏没有页头（Bot tab 不可达，稿如此）：入口一并关掉，侧栏头像退回进 Bot 页
  const layoutMode = useTradeLayoutMode(kind);
  const enabled = session != null && layoutMode !== "compact";

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "j" || !(event.metaKey || event.ctrlKey)) return;
      if (!useTradeBotDock.getState().entriesEnabled) return;
      if (event.altKey || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      openBot();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openBot]);

  useEffect(() => {
    setEntriesEnabled(enabled);
    return () => setEntriesEnabled(false);
  }, [enabled, setEntriesEnabled]);
}
