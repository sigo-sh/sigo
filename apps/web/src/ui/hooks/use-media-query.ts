import * as React from "react";

const mediaQueryListCache = new Map<string, MediaQueryList>();

function getMediaQueryList(query: string) {
  if (typeof window === "undefined") return undefined;
  let mediaQueryList = mediaQueryListCache.get(query);
  if (!mediaQueryList) {
    mediaQueryList = window.matchMedia(query);
    mediaQueryListCache.set(query, mediaQueryList);
  }
  return mediaQueryList;
}

function subscribe(query: string, onStoreChange: () => void) {
  const mediaQueryList = getMediaQueryList(query);
  if (!mediaQueryList) return () => undefined;

  mediaQueryList.addEventListener("change", onStoreChange);
  return () => mediaQueryList.removeEventListener("change", onStoreChange);
}

function getServerSnapshot() {
  return false;
}

/** 任意 media query 的响应式布尔；SSR 快照恒 false。按 query 字符串缓存 `MediaQueryList`。 */
export function useMediaQuery(query: string): boolean {
  // useSyncExternalStore 的 subscribe 必须是稳定引用，否则每次渲染都会重订阅外部系统。
  const subscribeToQuery = React.useCallback(
    (onStoreChange: () => void) => subscribe(query, onStoreChange),
    [query],
  );
  const getSnapshot = () => getMediaQueryList(query)?.matches ?? false;

  return React.useSyncExternalStore(subscribeToQuery, getSnapshot, getServerSnapshot);
}
