import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Companion 的 loopback 监听（ADR-0014）：只绑 127.0.0.1，同时服务本机工作台页面、本机认证端点、
// 工作台 API 与中继隧道转入的请求。所有请求先过这里的 Host / Origin 规则，再按调用方分流。

/** 中继隧道转入本机监听时带的请求头：值是 Companion 每次启动在内存里生成的随机串，不落盘。 */
export const TUNNEL_HEADER = "x-sigo-tunnel";

/** 回环页面来源：`http://127.0.0.1:<端口>` 或 `http://localhost:<端口>`。 */
const loopbackOrigin = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/;

/** 校验额外放行的页面来源（如开发服务器）：只接受回环来源，否则抛错。 */
export function readPageOrigins(origins: readonly string[] = []): ReadonlySet<string> {
  for (const origin of origins)
    if (!loopbackOrigin.test(origin)) throw new Error(`Page origin must be loopback: ${origin}`);
  return new Set(origins);
}

/**
 * 本机请求的 Host / Origin 规则；不满足时返回拒绝原因（调用方回 403）：
 * - `Host` 必须是 `127.0.0.1:<端口>` 或 `localhost:<端口>`（挡 DNS rebinding）；
 * - 非 GET / HEAD 的 `Origin` 必须是本机页面（与 Host 同源），或显式放行的回环页面来源（开发服务器代理）。
 */
export function loopbackRefusal(
  request: { method: string | undefined; host: string | undefined; origin: string | undefined },
  port: number,
  pageOrigins: ReadonlySet<string>,
): "wrong_host" | "wrong_origin" | undefined {
  const { host, origin } = request;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return "wrong_host";
  const method = request.method ?? "GET";
  if (method === "GET" || method === "HEAD") return undefined;
  if (origin === `http://${host}` || (origin !== undefined && pageOrigins.has(origin)))
    return undefined;
  return "wrong_origin";
}

/** 请求是不是本 Companion 的中继隧道转入的（常量时间比较）。 */
export function isTunnelRequest(header: string | string[] | undefined, key: string): boolean {
  if (typeof header !== "string") return false;
  const given = Buffer.from(header);
  const expected = Buffer.from(key);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** API 回复的安全头：不是页面，不允许任何内容。 */
export const API_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

/**
 * 本机工作台页面的安全头：与托管 Web 一致，直接读 Web 产物里的 `_headers`（`apps/web/public/_headers`）。
 * 托管 CSP 不限制 `connect-src`，同源 `/api` 无需另外放行。读不到时退回同样严格的 CSP。
 */
export function pageHeaders(assets: string): Readonly<Record<string, string>> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  };
  let text: string;
  try {
    text = readFileSync(join(assets, "_headers"), "utf8");
  } catch {
    // 产物不完整：用上面的默认值，页面本身会因缺文件报错。
    return headers;
  }
  let inAll = false;
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      inAll = line.trim() === "/*";
      continue;
    }
    if (!inAll) continue;
    const separator = line.indexOf(":");
    if (separator > 0) headers[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return headers;
}

/** 本机工作台的 SPA 壳注入本机环境标记：Web 据此判定「有本机环境连接」，本机电脑走同源 `/api`。 */
export const LOCAL_ENVIRONMENT_META = "sigo-local-environment";
/** 这台电脑所用的 Sigo 服务（账号与中继）：本机页面登录账号、经中继打开其他电脑时默认用它。 */
export const LOCAL_SERVICE_META = "sigo-local-service";

/** `service` 是规范化的 origin（`URL.origin`），不含引号和尖括号，可以直接放进属性。 */
export function markLocalEnvironment(html: string, environmentId: string, service?: URL): string {
  let meta = `<meta name="${LOCAL_ENVIRONMENT_META}" content="${environmentId}">`;
  if (service) meta += `<meta name="${LOCAL_SERVICE_META}" content="${service.origin}">`;
  return html.includes("</head>") ? html.replace("</head>", `${meta}</head>`) : meta + html;
}
