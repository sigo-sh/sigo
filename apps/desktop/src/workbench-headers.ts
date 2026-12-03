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
 * 跨源隔离（ADR-0028）：终端屏幕经 SharedArrayBuffer 在解析 worker 与渲染之间共享，页面必须 crossOriginIsolated。
 * 与 Companion 回环页面、托管 Web 同一组值（统一 require-corp，SIGO-295）；CSP 只放行同源资源，require-corp 不挡
 * 任何现有加载。
 */
export const CROSS_ORIGIN_ISOLATION_HEADERS: Readonly<Record<string, string>> = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

/**
 * 数据通道的回环 WebSocket 来源（SIGO-289）：Companion 不由桌面托管（命令行先起、开发模式）时，页面的数据通道
 * worker 直连它的本机监听 `ws://127.0.0.1:<端口>/api/terminal/records`。端口随 Companion 重启而变，按主机放行；
 * 本机主人 cookie 由主进程在握手时补上，页面拿不到（见 `terminal-records.ts`）。
 */
export const RECORDS_CONNECT_SOURCE = "ws://127.0.0.1:*";

/**
 * 工作台页面与静态文件（含 worker 脚本）的安全头：跨源隔离；`connect-src` 放行数据通道的回环 WebSocket，
 * 配了账号服务时另放行它的中继 WebSocket 来源（`wss://` 或本地开发的 `ws://`，SIGO-167：渲染进程自己经中继打开
 * 账号下其他电脑）；账号接口仍由主进程代办，不放行 https 抓取。
 */
export function workbenchHeaders(service: URL | undefined): Readonly<Record<string, string>> {
  const relay = service ? ` ${relayConnectSource(service)}` : "";
  return {
    ...WORKBENCH_HEADERS,
    ...CROSS_ORIGIN_ISOLATION_HEADERS,
    "Content-Security-Policy": `${BASE_POLICY}; connect-src 'self' ${RECORDS_CONNECT_SOURCE}${relay};`,
  };
}

/** 账号服务的中继 WebSocket 来源（`wss://<主机>`，本地开发服务为 `ws://`），给 `connect-src` 用。 */
export function relayConnectSource(service: URL): string {
  const relay = relaySocketUrl(service, "/");
  return `${relay.protocol}//${relay.host}`;
}
