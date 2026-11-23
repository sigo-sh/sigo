import { PUBLIC_READ_PATH_PREFIXES } from "@sigla/observability";

import {
  CLIENT_APP_VERSION_HEADER,
  CLIENT_APP_VERSION_QUERY,
  CLIENT_VERSION_UNSUPPORTED,
  formatAppVersion,
  parseUnsupportedBody,
  type ClientAppVersion,
  type ClientVersionUnsupported,
} from "./appVersion";

/**
 * 客户端的版本传输（ADR-0319 §6，落地修订 ADR-0357）：壳在 boot 最早处装一次，给**自家 Worker**（api / bot / strategy 的 origin）的每个请求带上
 * `X-Sigla-App-Version`、每条 WS 握手 URL 带上 `sigla_app`，并认出 426 `CLIENT_VERSION_UNSUPPORTED` 交给壳处置。
 *
 * 装在传输层（包一层全局 `fetch` / `WebSocket`，同 Sentry 的 fetch 埋点与 trace 头）而不是只在 contract-kit 客户端里加：
 * 第一方请求还有大量不经 `createContractClient` 的路径（ky / 裸 fetch / partysocket / 各 context 的 WS），漏带一个 = 该请求
 * 恒 426。值由壳注入（web = 部署序号、mobile = 原生版本、desktop = App 版本），本模块不判断自己跑在哪个壳。
 *
 * - 匿名公开读端（`PUBLIC_READ_PATH_PREFIXES`）不带头：带自定义头的跨源 GET 不再是简单请求、每次多一趟预检，且这些响应在
 *   边缘按 URL 共享缓存，按版本拒也拒不住；服务端闸同样豁免它们。
 * - 第一次认出 426 后进入「已拒」：之后发往自家 Worker 的请求不再发出，直接以 `ClientVersionUnsupportedError` 失败，
 *   WS 握手同样在构造时抛它（partysocket 等重连器的重试停在本地，不再握手）——mobile 强升页 / desktop 更新框 / web 提示页
 *   期间不再打服务端。WS 握手被 426 拒时浏览器只给 `error` 事件、读不到体，「已拒」只能由 HTTP 认出。
 */

export class ClientVersionUnsupportedError extends Error {
  readonly info: ClientVersionUnsupported;

  constructor(info: ClientVersionUnsupported) {
    super(CLIENT_VERSION_UNSUPPORTED);
    this.name = "ClientVersionUnsupportedError";
    this.info = info;
  }
}

type WebSocketCtor = new (url: string | URL, ...rest: never[]) => WebSocket;

export interface ClientVersionTransportTarget {
  fetch: typeof globalThis.fetch;
  WebSocket?: WebSocketCtor | undefined;
  readonly location?: { readonly href: string; readonly origin: string } | undefined;
}

export interface ClientVersionTransportOptions {
  readonly appVersion: ClientAppVersion;
  /** 自家 Worker 的 origin；`undefined` 项（未注入 = 同源）按 `location.origin` 算。 */
  readonly origins: readonly (string | undefined)[];
  readonly onUnsupported: (info: ClientVersionUnsupported) => void;
  /** 缺省 = `globalThis`（测试注入替身）。 */
  readonly target?: ClientVersionTransportTarget;
}

function originOf(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function requestUrl(input: RequestInfo | URL, base: string | undefined): URL | null {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try {
    return base === undefined ? new URL(raw) : new URL(raw, base);
  } catch {
    return null;
  }
}

export function installClientVersionTransport(options: ClientVersionTransportOptions): () => void {
  const target = options.target ?? globalThis;
  const location = target.location;
  const origins = new Set<string>();
  for (const value of options.origins) {
    const origin = value === undefined ? (location?.origin ?? null) : originOf(value);
    if (origin !== null) origins.add(origin);
  }
  const headerValue = formatAppVersion(options.appVersion);
  let rejected: ClientVersionUnsupported | null = null;

  const firstParty = (url: URL | null): url is URL =>
    url !== null &&
    origins.has(url.origin) &&
    !PUBLIC_READ_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));

  const reject = (info: ClientVersionUnsupported) => {
    if (rejected !== null) return;
    rejected = info;
    options.onUnsupported(info);
  };

  const originalFetch = target.fetch;
  const wrappedFetch: typeof globalThis.fetch = async (input, init) => {
    const url = requestUrl(input, location?.href);
    if (!firstParty(url)) return originalFetch(input, init);
    if (rejected !== null) throw new ClientVersionUnsupportedError(rejected);
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    headers.set(CLIENT_APP_VERSION_HEADER, headerValue);
    const response = await originalFetch(input, { ...init, headers });
    if (response.status === 426) {
      const info = parseUnsupportedBody(
        await response
          .clone()
          .json()
          .catch(() => null),
      );
      if (info !== null) reject(info);
    }
    return response;
  };
  target.fetch = wrappedFetch;

  const OriginalWebSocket = target.WebSocket;
  if (OriginalWebSocket !== undefined) {
    // 子类而非 Proxy：保留 `instanceof` 与静态常量（CONNECTING / OPEN …），RN 的 WebSocket 同样可继承。
    class VersionedWebSocket extends OriginalWebSocket {
      constructor(url: string | URL, ...rest: never[]) {
        const parsed = requestUrl(url, location?.href);
        const httpish = parsed === null ? null : new URL(parsed.href);
        // origin 表记的是 http(s)：握手 URL 换回同主机的 http(s) 再比。
        if (httpish?.protocol === "wss:") httpish.protocol = "https:";
        else if (httpish?.protocol === "ws:") httpish.protocol = "http:";
        if (parsed !== null && firstParty(httpish)) {
          if (rejected !== null) throw new ClientVersionUnsupportedError(rejected);
          parsed.searchParams.set(CLIENT_APP_VERSION_QUERY, headerValue);
          super(parsed.href, ...rest);
        } else super(url, ...rest);
      }
    }
    target.WebSocket = VersionedWebSocket;
  }

  return () => {
    if (target.fetch === wrappedFetch) target.fetch = originalFetch;
    if (OriginalWebSocket !== undefined) target.WebSocket = OriginalWebSocket;
  };
}
