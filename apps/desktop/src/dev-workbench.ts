import { isAbsolute } from "node:path";

import { isLoopbackOrigin } from "@sigo/accounts/contract";

import { loopbackFetch } from "./companion-client.ts";
import {
  CROSS_ORIGIN_ISOLATION_HEADERS,
  RECORDS_CONNECT_SOURCE,
  relayConnectSource,
  WORKBENCH_HEADERS,
} from "./workbench-headers.ts";

// `pnpm dev:desktop`（SIGO-168）：工作台窗口仍是 `sigo-local://workbench/`（窗口身份、IPC 核对、`/api` 转发
// 都不变），只有页面和静态文件改从 Vite 开发服务器取，Vite 的 HMR WebSocket 直连 Vite。
// 开发模式只由 `tooling/dev` 经环境变量打开，打包产物（`app.isPackaged`）一律忽略，仍从 web 产物目录托管。

/** Vite 开发服务器的地址（回环 http origin，带端口）。 */
const WEB_ORIGIN_VARIABLE = "SIGO_DEV_WEB_ORIGIN";
/** 开发实例自己的 Electron userData（单实例锁、session 分区与日常 Sigo 分开）。 */
const USER_DATA_VARIABLE = "SIGO_DEV_USER_DATA";

export interface DevWorkbench {
  /** Vite 开发服务器 origin，如 `http://127.0.0.1:5173`。 */
  webOrigin: string;
  userData: string;
}

/**
 * 读开发模式配置。没设 `SIGO_DEV_WEB_ORIGIN` 或是打包产物时返回 undefined（生产行为）。
 * 设了但不合格（非回环、无端口、userData 不是绝对路径）直接抛错：开发入口传错了，不悄悄退回生产模式。
 */
export function readDevWorkbench(
  env: NodeJS.ProcessEnv,
  packaged: boolean,
): DevWorkbench | undefined {
  const webOrigin = env[WEB_ORIGIN_VARIABLE];
  if (packaged || !webOrigin) return undefined;
  if (!isLoopbackOrigin(webOrigin) || !new URL(webOrigin).port)
    throw new Error(
      `${WEB_ORIGIN_VARIABLE} must be a loopback http origin with a port: ${webOrigin}`,
    );
  const userData = env[USER_DATA_VARIABLE];
  if (!userData || !isAbsolute(userData))
    throw new Error(`${USER_DATA_VARIABLE} must be an absolute path.`);
  return { webOrigin, userData };
}

/**
 * 开发模式页面的 CSP：在生产 CSP 上（含数据通道的回环 WebSocket）只为这一个 Vite 来源放行 HMR WebSocket（另与生产相同地放行账号服务的中继），并放开 Vite 开发页面需要的
 * 内联脚本（React Refresh 前导、路由注水脚本）与内联样式（CSS 热替换以 `<style>` 注入）。
 * 只用于开发服务器回来的页面与静态文件；`/api` 回复仍带生产安全头。
 */
export function devContentSecurityPolicy(webOrigin: string, service?: URL): string {
  const hmr = new URL(webOrigin);
  hmr.protocol = "ws:";
  // 账号服务的中继 WebSocket 与生产一样放行（SIGO-167：渲染进程经中继打开其他电脑）。
  const relay = service ? ` ${relayConnectSource(service)}` : "";
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    `connect-src 'self' ${RECORDS_CONNECT_SOURCE} ${hmr.origin}${relay}`,
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
    "form-action 'self'",
  ].join("; ");
}

/** 转给 Vite 的请求头：只带决定回复形态的几项（Vite 按 Accept / Sec-Fetch-Dest 区分 CSS 模块与样式表）。 */
const FORWARDED_REQUEST_HEADERS = ["accept", "accept-language", "sec-fetch-dest", "sec-fetch-mode"];
/** Vite 回复里不交给渲染进程的头：逐跳头、长度编码由 Electron 重新决定，安全头换成开发 CSP。 */
const DROPPED_RESPONSE_HEADERS = [
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-length",
  "set-cookie",
  "content-security-policy",
  "x-content-type-options",
];

/**
 * 协议里一条页面或静态文件请求（调用方已核对窗口身份、确认不是 `/api/`），原样转给 Vite 开发服务器。
 * 只请求这一个 origin，路径与查询串取自协议 URL；Vite 连不上时回 502。
 */
export async function serveDevPage(
  request: Request,
  webOrigin: string,
  service?: URL,
): Promise<Response> {
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, webOrigin);
  const headers: Record<string, string> = {};
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  const policy = {
    ...WORKBENCH_HEADERS,
    ...CROSS_ORIGIN_ISOLATION_HEADERS,
    "Content-Security-Policy": devContentSecurityPolicy(webOrigin, service),
  };
  let reply: Response;
  try {
    reply = await loopbackFetch(target, { method: "GET", headers, signal: request.signal });
  } catch (error: unknown) {
    if (!request.signal.aborted) console.error(error);
    return new Response(null, { status: 502, headers: policy });
  }
  const replyHeaders = new Headers(reply.headers);
  for (const name of DROPPED_RESPONSE_HEADERS) replyHeaders.delete(name);
  for (const [name, value] of Object.entries(policy)) replyHeaders.set(name, value);
  return new Response(reply.body, {
    status: reply.status,
    statusText: reply.statusText,
    headers: replyHeaders,
  });
}
