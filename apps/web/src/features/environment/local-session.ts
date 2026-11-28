// 本机工作台页面（ADR-0014）：Companion 托管的 SPA 壳带本机环境标记（`<meta name="sigo-local-environment">`），
// 浏览器据此判定「有本机环境连接」。首次打开的地址带一次性 token：启动时在同源 `/api/local/session`
// 换成 HttpOnly cookie，再用 `history.replaceState` 把 token 从地址栏清掉。只在启动入口调用。

import { readRelayOrigin } from "@sigo/relay/contract";

const MARK = "sigo-local-environment";
/** Companion 写进壳里的这台电脑所用服务（挂账号的服务或显式配置的中继）；没有时不写。 */
const SERVICE_MARK = "sigo-local-service";

/** 本机环境标记里的环境 id（未校验）；不是本机工作台页面或构建期预渲染时为 undefined。 */
export function readLocalEnvironmentMark(): string | undefined {
  if (typeof document === "undefined") return undefined;
  return document.querySelector<HTMLMetaElement>(`meta[name="${MARK}"]`)?.content;
}

/**
 * 本机工作台页面上这台电脑所用的 Sigo 服务（已校验）：本机页面登录账号、经中继打开其他电脑时，地址没带
 * `?service=` 就用它。不是本机工作台页面、没挂账号或值不合法时为 undefined。
 */
export function readLocalServiceMark(): URL | undefined {
  if (readLocalEnvironmentMark() === undefined) return undefined;
  return readRelayOrigin(
    document.querySelector<HTMLMetaElement>(`meta[name="${SERVICE_MARK}"]`)?.content,
  );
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
