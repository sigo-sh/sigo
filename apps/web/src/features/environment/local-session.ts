// 本机工作台页面（ADR-0014）：Companion 托管的 SPA 壳带本机环境标记（`<meta name="sigo-local-environment">`），
// 浏览器据此判定「有本机环境连接」。首次打开的地址带一次性 token：启动时在同源 `/api/local/session`
// 换成 HttpOnly cookie，再用 `history.replaceState` 把 token 从地址栏清掉。只在启动入口调用。

const MARK = "sigo-local-environment";

/** 本机环境标记里的环境 id（未校验）；不是本机工作台页面或构建期预渲染时为 undefined。 */
export function readLocalEnvironmentMark(): string | undefined {
  if (typeof document === "undefined") return undefined;
  return document.querySelector<HTMLMetaElement>(`meta[name="${MARK}"]`)?.content;
}

/**
 * 地址里有一次性 token 时兑换成本机主人 cookie，并把 token 从地址栏清掉（不留在历史和截图里）。
 * 兑换失败（过期、已用过）不抛：页面照常启动，本机接口回 403 时工作台提示用 `sigo open` 重新打开。
 */
export async function redeemLocalToken(): Promise<void> {
  if (readLocalEnvironmentMark() === undefined) return;
  const url = new URL(window.location.href);
  const token = url.searchParams.get("token");
  if (token === null) return;
  url.searchParams.delete("token");
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  await fetch("/api/local/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  }).catch((error: unknown) => console.error(error));
}
