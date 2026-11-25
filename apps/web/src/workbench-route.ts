import { useSyncExternalStore } from "react";

// 工作台内的导航（Inbox 打开终端、⌘J、侧栏选 Space）只改地址栏，不重新载入页面：
// 经中继的连接、侧栏折叠状态和焦点都保留。前进后退经 popstate 同步。

const NAVIGATE = "sigo:navigate";

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener(NAVIGATE, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(NAVIGATE, listener);
  };
}

/** 当前地址的查询串。 */
export function useLocationSearch(): string {
  return useSyncExternalStore(subscribe, () => window.location.search);
}

export function navigate(href: string) {
  const url = new URL(href, window.location.href);
  if (url.pathname + url.search === window.location.pathname + window.location.search) return;
  window.history.pushState(null, "", url);
  window.dispatchEvent(new Event(NAVIGATE));
}

/** 侧栏选中的 Space：`?space=<id>&layout-core=<coreId>`（`core` 留给终端链接）。 */
export function readSpaceSelection(
  search: string,
): { coreId: string; spaceId: string } | undefined {
  const query = new URLSearchParams(search);
  const spaceId = query.get("space");
  const coreId = query.get("layout-core");
  return spaceId && coreId ? { coreId, spaceId } : undefined;
}

export function spaceHref(coreId: string, spaceId: string) {
  return `/?${new URLSearchParams({ space: spaceId, "layout-core": coreId }).toString()}`;
}
