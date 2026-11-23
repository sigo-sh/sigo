import { useSyncExternalStore } from "react";

import type { MarketKind } from "@sigla/shared-kernel";

export type TradeLayoutMode = "compact" | "desktop";

const MOBILE_MAX_WIDTH = 767;
/** 与 perp compact 切换同一断点（ADR 未另定），窄屏布局判据跨页复用，不再写第二个魔数。 */
export const PERP_COMPACT_MAX_WIDTH = 1000;

/**
 * 交易页最宽的 compact 切换点（perp 1000 覆盖 spot 767）：此宽度及以下底部会出现 MobileOrderBar。
 * 全局 Toaster 据此移到顶部避让底栏（SIGLA-1074）。
 */
export const TRADE_COMPACT_MEDIA_QUERY = `(max-width: ${PERP_COMPACT_MAX_WIDTH}px)`;

export function resolveTradeLayoutMode(kind: MarketKind, viewportWidth: number): TradeLayoutMode {
  if (viewportWidth <= MOBILE_MAX_WIDTH) return "compact";
  // outcome 随官方 /trade/<slug> 实测：1000 窄屏、1001 桌面（SIGLA-1387），与 perp 同切换点。
  if ((kind === "perp" || kind === "outcome") && viewportWidth <= PERP_COMPACT_MAX_WIDTH) {
    return "compact";
  }
  return "desktop";
}

function subscribeToViewport(onStoreChange: () => void): () => void {
  window.addEventListener("resize", onStoreChange);
  return () => {
    window.removeEventListener("resize", onStoreChange);
  };
}

export function useTradeLayoutMode(kind: MarketKind): TradeLayoutMode {
  return useSyncExternalStore(
    subscribeToViewport,
    () => resolveTradeLayoutMode(kind, window.innerWidth),
    () => "desktop",
  );
}

/** 非交易页复用同一断点源（SIGLA-1361 Outcomes browse 窄屏 feed），纯视口宽度判据。 */
export function useIsViewportAtMost(maxWidth: number): boolean {
  return useSyncExternalStore(
    subscribeToViewport,
    () => window.innerWidth <= maxWidth,
    () => false,
  );
}
