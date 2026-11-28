// 页面所在的 origin，以及「离开 SPA」的整页跳转。应用内导航一律经 router；这里只收 router 做不到的事：
// 读本站 origin（拼账号服务回调、校验中继请求同源）、整页跳到第三方登录或重载到另一个服务的首页，
// 以及 router 起来之前从地址栏取走一次性参数（本机页面的 token）。组件不直接读写 `window.location`，经这里的函数。

/** 本站（Web 或桌面协议）的 origin；只在浏览器端调用。 */
export function pageOrigin(): string {
  return window.location.origin;
}

/** 整页离开 SPA（第三方登录、切换服务后重载）；应用内页面之间的跳转用 router。 */
export function leaveApp(href: string): void {
  window.location.assign(href);
}

/** 整页重新载入（换了本机 core：所有终端流、布局与目录都按新 core 重来）。 */
export function reloadPage(): void {
  window.location.reload();
}

/**
 * 从当前地址取走一个查询参数：返回它的值，并用 `history.replaceState` 从地址栏清掉（不留在历史和截图里）。
 * 只在 router 起来之前的启动入口调用；没有这个参数时返回 null，不改地址。
 */
export function takeSearchParam(name: string): string | null {
  const url = new URL(window.location.href);
  const value = url.searchParams.get(name);
  if (value === null) return null;
  url.searchParams.delete(name);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  return value;
}
