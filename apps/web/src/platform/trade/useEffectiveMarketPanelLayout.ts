import { useSyncExternalStore } from "react";

import { useMarketPanelLayout, type MarketPanelLayout } from "@sigla/trade-settings";

/** 稿 / ADR-0199 §4：窗口宽度 < 1440 时盘口与成交合并为 tab，Stacked / Large 不可选。 */
export const MARKET_PANEL_WIDE_MIN_WIDTH = 1440;

export interface EffectiveMarketPanelLayout {
  /** 实际渲染的版式；窄窗恒为 `tab`，存储值不动（拉宽后恢复用户选择）。 */
  readonly layout: MarketPanelLayout;
  /** 窄窗：版式菜单据此禁用 Stacked / Large。 */
  readonly isNarrow: boolean;
}

export function resolveMarketPanelLayout(
  stored: MarketPanelLayout,
  viewportWidth: number,
): EffectiveMarketPanelLayout {
  const isNarrow = viewportWidth < MARKET_PANEL_WIDE_MIN_WIDTH;
  return { layout: isNarrow ? "tab" : stored, isNarrow };
}

function subscribeToViewport(onStoreChange: () => void): () => void {
  window.addEventListener("resize", onStoreChange);
  return () => {
    window.removeEventListener("resize", onStoreChange);
  };
}

export function useEffectiveMarketPanelLayout(): EffectiveMarketPanelLayout {
  const stored = useMarketPanelLayout();
  // 水合：按宽屏起算，客户端首帧由 getSnapshot 纠正。
  const isNarrow = useSyncExternalStore(
    subscribeToViewport,
    () => window.innerWidth < MARKET_PANEL_WIDE_MIN_WIDTH,
    () => false,
  );
  // 解析归 resolveMarketPanelLayout 一处；以断点边界宽度回推，保持 isNarrow 与订阅值一致。
  return resolveMarketPanelLayout(
    stored,
    isNarrow ? MARKET_PANEL_WIDE_MIN_WIDTH - 1 : MARKET_PANEL_WIDE_MIN_WIDTH,
  );
}
