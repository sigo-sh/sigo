import { relaySocketUrl } from "@sigo/relay/contract";

const BASE_POLICY =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'self'";

/**
 * 桌面工作台协议（`sigo-local://workbench/`）每个响应都带的安全头：页面、静态文件、拒绝与本机接口一律带上。
 * 内容与原来本机私有监听下发的一致（ADR-0011）。
 */
export const WORKBENCH_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": BASE_POLICY,
};

/**
 * 工作台页面的安全头：渲染进程自己经中继打开账号下其他电脑（SIGO-167），`connect-src` 只多放行所配账号服务的
 * 中继 WebSocket 来源（`wss://` 或本地开发的 `ws://`）；账号接口仍由主进程代办，不放行 https 抓取。
 * 没配服务时与 `WORKBENCH_HEADERS` 相同。
 */
export function workbenchHeaders(service: URL | undefined): Readonly<Record<string, string>> {
  if (!service) return WORKBENCH_HEADERS;
  return {
    ...WORKBENCH_HEADERS,
    "Content-Security-Policy": `${BASE_POLICY}; connect-src 'self' ${relayConnectSource(service)};`,
  };
}

/** 账号服务的中继 WebSocket 来源（`wss://<主机>`，本地开发服务为 `ws://`），给 `connect-src` 用。 */
export function relayConnectSource(service: URL): string {
  const relay = relaySocketUrl(service, "/");
  return `${relay.protocol}//${relay.host}`;
}
