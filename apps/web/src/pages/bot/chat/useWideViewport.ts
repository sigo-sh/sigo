// 检查栏的版面判据：视口够宽时与线程并排，否则收成右侧 Sheet（窄屏抽屉导航下的 Bot 页，ADR-0214）。
import { useSyncExternalStore } from "react";

const WIDE_QUERY = "(min-width: 1180px)";

function subscribe(listener: () => void): () => void {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

export function useWideViewport(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => true,
  );
}
