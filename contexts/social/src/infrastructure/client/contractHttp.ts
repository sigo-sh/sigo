// 社交 HTTP 的契约客户端传输（ADR-0319 §2）：把 fetch 包成 contract-kit 的 `ContractHttp`，带上 users 会话 Bearer、
// 401 交给壳的会话收口、非 2xx 按 `{ error }` 抛调用方自己的错误类型。端点路径、入参与响应解析全由 `@sigla/social/contract` 的描述符派生。
import type { AnyEndpoint } from "@sigla/contract-kit";
import {
  createContractClient,
  type ContractClient,
  type ContractHttp,
} from "@sigla/contract-kit/client";

import type { SocialClientOptions } from "./socialClient";

export interface ContractTransportOptions {
  /** 未登录也能读的公开面（SIGLA-2297）：没 token 就不带 Authorization（写路径由服务端回 401）；否则直接 401。 */
  readonly anonymous: boolean;
  readonly toError: (status: number, code: string) => Error;
}

function contractHttp(
  options: SocialClientOptions,
  transport: ContractTransportOptions,
): ContractHttp {
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  return (url, init) => {
    const response = (async () => {
      const token = await options.readAccessToken();
      if (token === null && !transport.anonymous) throw transport.toError(401, "SESSION_INVALID");
      const query =
        init.searchParams === undefined
          ? ""
          : `?${new URLSearchParams(init.searchParams).toString()}`;
      const result = await doFetch(`${url}${query}`, {
        method: init.method,
        headers: {
          ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
          ...(init.json === undefined ? {} : { "Content-Type": "application/json" }),
          ...init.headers,
        },
        ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
        ...(init.signal === undefined ? {} : { signal: init.signal }),
      });
      if (result.status === 401 && token !== null) options.onUnauthorized?.();
      if (!result.ok) {
        const body = (await result.json().catch(() => ({}))) as { error?: unknown };
        throw transport.toError(
          result.status,
          typeof body.error === "string" ? body.error : "INTERNAL_ERROR",
        );
      }
      return result;
    })();
    // 同一个 promise 既是「响应到达」也挂着 `json()`：contract-kit 对 204 只等它，其余走 `json()` 再按 schema 解析。
    return Object.assign(response, { json: () => response.then((result) => result.json()) });
  };
}

/** API origin 每次请求现读（壳可能在启动后才注入 / 切换网络），故每次调用现建客户端（只是一张函数表）。 */
export function socialContractClient<C extends Readonly<Record<string, AnyEndpoint>>>(
  options: SocialClientOptions,
  endpoints: C,
  transport: ContractTransportOptions,
): () => ContractClient<C> {
  const http = contractHttp(options, transport);
  return () =>
    createContractClient(http, endpoints, { baseUrl: options.origin().replace(/\/$/, "") });
}
