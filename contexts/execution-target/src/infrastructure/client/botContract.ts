// apps/bot 客户端 HTTP 的契约传输（ADR-0319 §2，SIG-228）：ky 带上所有者 Bearer（每次请求现读后传进来，不缓存）、不自动重试
//（写操作不能被静默补发，读的重试交给 React Query），包成 contract-kit 的 `ContractHttp`。端点路径、入参编码与响应解析全由
// 本 context `/contract` 的描述符派生（同 `@sigla/bot` 的 `botContractClient`）；HTTP 错误原样抛 ky 的 `HTTPError`，各端点模块按状态码 / `{ error }` 归一成自己的错误类型。
import ky from "ky";

import type { AnyEndpoint } from "@sigla/contract-kit";
import { createContractClient, type ContractClient } from "@sigla/contract-kit/client";

const DEFAULT_TIMEOUT_MS = 15_000;

export function botContractClient<C extends Readonly<Record<string, AnyEndpoint>>>(
  origin: string,
  accessToken: string,
  endpoints: C,
  timeout: number = DEFAULT_TIMEOUT_MS,
): ContractClient<C> {
  const http = ky.create({
    headers: { authorization: `Bearer ${accessToken}` },
    timeout,
    retry: 0,
  });
  return createContractClient(http, endpoints, { baseUrl: origin.replace(/\/$/, "") });
}
