import { useSyncExternalStore } from "react";

import { Toaster } from "@sigla/uikit/ui/sonner";

import { TRADE_COMPACT_MEDIA_QUERY } from "@/platform/trade/useTradeLayoutMode";

let compactMediaQueryList: MediaQueryList | null = null;

function getCompactMediaQueryList(): MediaQueryList {
  compactMediaQueryList ??= window.matchMedia(TRADE_COMPACT_MEDIA_QUERY);
  return compactMediaQueryList;
}

function subscribeToCompactViewport(onStoreChange: () => void): () => void {
  const mediaQueryList = getCompactMediaQueryList();
  mediaQueryList.addEventListener("change", onStoreChange);
  return () => mediaQueryList.removeEventListener("change", onStoreChange);
}

function getCompactViewportSnapshot(): boolean {
  return getCompactMediaQueryList().matches;
}

/**
 * 全局 Toaster 的响应式落位（SIGLA-1074，对齐官方）：桌面右下；交易页切到 compact 布局的宽度及以下
 * 移到左上，不压底部 Buy/Long · Sell/Short 栏。全路由同一断点（官方移动布局亦全站左上），
 * 切路由时 toast 不跳位。
 */
export function AppToaster() {
  const isCompactViewport = useSyncExternalStore(
    subscribeToCompactViewport,
    getCompactViewportSnapshot,
    () => false,
  );

  return <Toaster position={isCompactViewport ? "top-left" : "bottom-right"} />;
}
