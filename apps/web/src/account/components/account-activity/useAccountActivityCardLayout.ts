import { useSyncExternalStore } from "react";

import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";

/**
 * 官方 HL 前端 `isMobileOrTablet = window.innerWidth <= 1000`（bundle `{mobile:480,tablet:1e3,desktop:1200}`），
 * 账户活动表在此以下整体切成可折叠卡片；证据见 `docs/spikes/hl-account-panel-columns/FINDINGS.md`「卡片断点」。
 */
const CARD_LAYOUT_MAX_WIDTH = 1000;
const CARD_LAYOUT_QUERY = `(max-width: ${CARD_LAYOUT_MAX_WIDTH}px)`;

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => undefined;
  }
  const list = window.matchMedia(CARD_LAYOUT_QUERY);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}

function getSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(CARD_LAYOUT_QUERY).matches;
}

/** 账户活动表走卡片分支吗：视口 ≤1000px（对齐官方），或 uikit 的移动端判据成立。 */
export function useAccountActivityCardLayout(): boolean {
  const isMobile = useIsMobile();
  const isNarrow = useSyncExternalStore(subscribe, getSnapshot, () => false);
  return isMobile || isNarrow;
}
